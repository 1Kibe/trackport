# Arquitetura

## Visão geral

```
link ─► sources ─► matcher ─► downloader ─► tagger
        (lista)    (YT Music;  (yt-dlp +     (ID3 +
                   SoundCloud   ffmpeg)       capa)
                   se faltar)
```

| Módulo | Responsabilidade |
|---|---|
| `trackport/cli.py` | Linha de comando: argumentos, downloads em paralelo, resumo |
| `trackport/sources/` | Lê a lista de faixas de cada serviço. `resolve(link)` escolhe a fonte pelo formato do link |
| `trackport/sources/spotify.py` | Página embed pública (sem credenciais nem login, até 100 músicas) e oEmbed (capa por faixa) |
| `trackport/sources/spotify_list.py` | Lista colada: tira do texto só os códigos das músicas (em ordem, sem repetir), conta as repetidas e as linhas que não servem, com os limites de 10.000 músicas e 1 MB. As regras e os exemplos ficam em `tests/fixtures/spotify_list_cases.json`, testado também pela interface (`web/src/lists/parse.ts`). Também reconhece o texto da página do Spotify (o que o Ctrl+A copia no navegador, sem links de música) para dar um aviso próprio; exemplos em `tests/fixtures/spotify_page_text_cases.json` e uma página inteira do player, inventada, em `tests/fixtures/spotify_web_player_page.txt`, também testados pela interface |
| `trackport/sources/spotify_reader.py` | Lê as músicas da lista pela página pública de cada uma: duas por vez, uma lista por vez, pausa compartilhada a cada recusa (`Retry-After`), parada depois de 10 bloqueios seguidos e pausar/cancelar durante as esperas |
| `trackport/sources/spotify_cache.py` | Cache das músicas lidas (`spotify_tracks.json` na pasta de dados): gravação atômica, limite de tamanho e tolerância a arquivo danificado |
| `trackport/listjob.py` | O fim de um job de lista colada: a ordem da playlist com o que não foi lido, as músicas que saíram da lista e a retirada só depois de confirmar, conferindo uma foto da playlist |
| `trackport/datadir.py` | Pasta de dados (`TRACKPORT_CACHE` ou `~/.cache/trackport`), gravação privada de JSON e a limpeza, na abertura, dos dois arquivos que a versão antiga do Spotify deixou |
| `trackport/sources/deezer.py` | API pública do Deezer, com paginação |
| `trackport/sources/youtube.py` | Playlists e vídeos do YouTube/YouTube Music via yt-dlp, sem baixar |
| `trackport/matcher.py` | Compara os resultados do YouTube Music e, quando lá não há um certo, do SoundCloud (duração, artista, título, versões alternativas) e separa o que é certo do que a pessoa precisa conferir |
| `trackport/lookahead.py` | Busca adiantada: enquanto umas faixas baixam, as próximas já são procuradas (até 6 buscas ao mesmo tempo somando todos os downloads, até 40 faixas à frente), e a faixa só entra na vaga de download com o resultado pronto |
| `trackport/soundcloud.py` | Busca (`scsearch`) e leitura de uma faixa do SoundCloud pelo yt-dlp, sem conta e sem cookie; confere os links colados (só `https://soundcloud.com/<artista>/<faixa>`) e reconhece a prévia de 30 s das faixas Go+ |
| `trackport/downloader.py` | Baixa o melhor áudio com yt-dlp (do YouTube Music ou do SoundCloud, nunca a prévia de 30 s) e converte para MP3 com ffmpeg |
| `trackport/tagger.py` | Grava as tags ID3 v2.3 e escolhe a melhor capa disponível |
| `trackport/identity.py` | Tags de identidade (`TRACKPORT_SPOTIFY`, `_ISRC`, `_VIDEO`, `_DURATION`): dizem se um arquivo é a mesma gravação de uma faixa |
| `trackport/codeindex.py` | Índice em memória dos MP3 de "Todas as músicas" pelos códigos de identidade: acha a música já baixada quando o arquivo tem outro nome (`naming` consulta só depois de não achar pelo nome) |
| `trackport/origin.py` | Origem da música e do áudio baixado, em tags próprias, separadas da identidade; valida os códigos antes de montar qualquer endereço |
| `trackport/review.py` | Músicas que esperam a escolha da pessoa (arquivo `.trackport-review.json`) e a fila que baixa o que foi escolhido e faz as trocas de áudio |
| `trackport/swap.py` | Troca do áudio de uma música já baixada: ordem fixa, volta de tudo se algo falhar, apagar o áudio antigo só depois de conferir e recuperação na abertura |
| `trackport/songlock.py` | Trava por música: a mesma música nunca é baixada nem trocada por duas threads ao mesmo tempo |
| `trackport/ytmusic.py` | Cliente único do ytmusicapi (busca e capa quadrada do álbum) |
| `trackport/net.py` | Ponto único das requisições HTTP simples (facilita testes) |

### Escolha da faixa

`matcher.find()` compara cada resultado do YouTube Music com a faixa e dá um veredito:

- **certa** (`sure`): quase todas as palavras do título nos dois sentidos (80%), números iguais, artista no canal e duração até 3 s de diferença. Só essa é baixada sem perguntar;
- **conferir** (`review`): pelo menos 60% das palavras pedidas e duração até 10 s de diferença (ou até 3 s se o artista não aparece). Não baixa: espera a escolha da pessoa;
- **recusada** (`rejected`): o resto. Nunca entra na lista automática.

Versões alternativas (ao vivo, cover, karaokê, remix, 8D, slowed, sped up, nightcore e outras) no resultado, e não na faixa, recusam o resultado. Carinhas (`</3`) e ruído entre parênteses ("official video", "feat.") não contam no título. As comparações ignoram maiúsculas, acentos e pontuação e consideram palavras inteiras.

Títulos em dois idiomas ("メフィスト - Mephisto", "紅蓮華 - Gurenge"): quando o título do resultado tem exatamente duas partes separadas por traço (sem contar a que é só o nome do artista), uma em outra escrita e a outra só com letras latinas, cada parte é comparada com o título pedido, e a que passar nos 80% nos dois sentidos, com os números iguais, vale no lugar do título inteiro. A regra não vale com uma marca de versão em outra escrita no título ("歌ってみた", "インスト", "カラオケ", "サイズ", "커버"...), nem quando a outra parte traz um número ou uma palavra latina entre parênteses que a parte comparada não tem ("メフィスト2", "メフィスト (Off Vocal)"); a mesma anotação dos dois lados ("(Sped Up Version)") não atrapalha. As versões continuam conferidas no título inteiro. Artista no canal e duração até 3 s seguem obrigatórios para ser certa.

ISRC como reserva: quando nenhuma busca por texto deu um resultado **certo** e pelo menos uma respondeu, e a faixa tem ISRC (hoje só o Deezer dá, nas playlists e nas faixas avulsas; a página pública do Spotify e as listas do álbum e das favoritas do Deezer não trazem), `find()` faz **uma** busca pelo código (maiúsculas, sem espaços nem hífens, conferido com o formato `AA` + 3 letras ou números + 7 números antes de sair) nas músicas oficiais. Essa busca devolve a gravação misturada com resultados sem relação, então cada um é julgado como os outros; o de áudio oficial, no canal do artista, com a duração até 3 s, sem versão a mais e com os mesmos números vira **certo** mesmo com outro título, desde que a diferença se explique (outra escrita, como "紅蓮華" e "Gurenge", ou o mesmo título com um acréscimo, até o nível de "conferir"), que o título pedido não seja só de símbolos e que seja o **único** resultado nessa situação: com dois ou mais, ou com algum já certo pelas regras normais, nenhum sobe. Um certo pelo ISRC é baixado sozinho mesmo que uma busca por texto tenha falhado, porque é a própria gravação. Versão a menos não impede ("(Cover)" na origem e sem a palavra no YouTube). Uma busca pelo ISRC com erro é ignorada. Com um certo pelo texto, ela nem acontece: nada que já saía certo muda.

O YouTube Music vem primeiro. Só quando nenhuma das buscas dele deu um resultado **certo**, `find()` busca no SoundCloud (`soundcloud.search`, o `scsearch` do yt-dlp, só a lista), com as mesmas consultas e mais uma com o título sem o subtítulo (a busca do SoundCloud quer todas as palavras), e julga cada faixa com as mesmas regras; o "canal" é quem publicou a faixa (resultado do SoundCloud nunca é "oficial"). Uma faixa certa do SoundCloud é baixada sozinha, mas só se todas as buscas do YouTube Music responderam: com alguma em erro, ela fica entre as opções (`sure` vazio), porque o áudio oficial pode estar na busca que falhou. Na dúvida, as opções dos dois serviços vão juntas para a pessoa, cada uma com o serviço (`Candidate.service`), e o SoundCloud guarda até 3 lugares entre as 10. Sem resposta do YouTube Music, nada é decidido (`SearchError`) e o SoundCloud nem é procurado; se só o SoundCloud falhou e não sobrou opção, o erro diz que foi ele. A prévia de 30 s das faixas Go+ é recusada na busca (formatos marcados como prévia ou duração de 30 s quando a música tem outra), antes de baixar (só formatos de prévia: `PreviewOnly`, e as outras opções vão para a pessoa) e depois (MP3 bem mais curto que a faixa).

O id do áudio diz o serviço: 11 caracteres para o vídeo do YouTube (nunca com barra) e `artista/faixa`, o caminho da página pública, para o SoundCloud (sempre com uma barra). O serviço também é gravado junto (`origin.valid_audio` confere os dois). Escolhas e tags de antes, só com o id do YouTube, valem como YouTube Music, sem migração. O id do SoundCloud nunca é código de identidade: `identity.py` não muda.

### Caminho completo de uma música

1. A origem dá os **dados da música** (`Track`): título, artistas, álbum, duração, capa, ISRC, e o serviço e o código dela (`source` e `source_id`: Spotify, Deezer ou YouTube). Spotify e Deezer não fornecem áudio. Quando a origem é o YouTube, a faixa já traz o vídeo (`video_id`) e ele é baixado direto, sem busca nem comparação.
2. `matcher.find()` busca no YouTube Music (músicas oficiais, depois vídeos, e de novo sem símbolos do título) e dá o veredito de cada resultado; sem um certo, busca pelo ISRC da faixa (se ela tem) e, se ainda faltar, no SoundCloud. Se todas as buscas do YouTube Music falham, levanta `SearchError`: a faixa **falha**, nunca vira "não encontrada".
3. Com um resultado **certo**, `downloader.download()` baixa pelo yt-dlp e converte para MP3 numa pasta temporária. Sem resultado certo mas com opções, levanta `NeedsChoice` **antes de criar pasta ou arquivo**: o job grava uma pendência e segue com as outras faixas. Sem opções: `NOT_FOUND`.
4. As tags são gravadas (identidade, origem e áudio, ver abaixo), o volume é medido e o MP3 só ganha o nome final inteiro e pronto, sem nunca sobrescrever outro arquivo.
5. A faixa entra em "Todas as músicas" uma vez só e em cada playlist como link físico (cópia se não der).

### Quando espera a pessoa

Pendências ficam em `<pasta das músicas>/.trackport-review.json` (junto das outras anotações da biblioteca), uma por música, mesmo que ela esteja em várias playlists. Cada uma guarda todos os dados da faixa (inclusive a origem), as playlists, o nome planejado do arquivo em cada uma e as opções. Escolher baixa uma música por vez (fila própria), coloca o arquivo em todas as playlists da pendência que ainda existem, na posição que ele tinha na lista (`order` no `.trackport.json`), e só então tira a pendência. A escolha fica em `choices` (o id do áudio, o serviço e a origem) e vale para os próximos downloads da mesma música. O áudio escolhido nunca vira código de identidade: ele só diz à busca qual áudio baixar (`audio_id`).

**Escolher o áudio** de uma música não encontrada cria a mesma pendência, sem opções (a pessoa busca nos dois serviços ou cola um link): pelo download (`POST /api/jobs/{id}/tracks/{n}/choose`, a faixa passa a "Para conferir") ou pelo aviso da playlist na Biblioteca (`POST /api/library/failed/choose`, achada pelo nome planejado). Para isso, cada falha do `.trackport.json` guarda também a faixa inteira (`track`); falhas de antes só têm título e artista, e a pendência é montada com eles.

**Ignorar** (`POST /api/review/{id}/ignore`) move a pendência inteira, com as opções, de `items` para `ignored` no mesmo arquivo; `restore` a devolve. No começo de um download, a faixa ignorada que ainda não está na biblioteca termina como `ignored` sem ser buscada, e `library.compare` a devolve à parte, fora de novas e falhas. Pedir a música de propósito (o link dela ou **Escolher o áudio**) a tira das ignoradas. Uma versão antiga do app descarta `ignored` e só volta a perguntar.

### Músicas postas à mão numa playlist

`POST /api/playlists/add` liga o arquivo de "Todas as músicas" à pasta da playlist (existente ou nova) e grava o nome dele, sem `.mp3`, em `mine` no `.trackport.json`. Toda gravação dos dados mantém `mine`; `library.compare` não conta essas músicas como removidas, e a lista refeita no fim de um download as deixa no lugar em que estavam (no Android, o `.m3u8` é a única ligação da música com a playlist). `POST /api/playlists/remove` só aceita uma música de `mine` que não esteja em `order`: a da origem voltaria na próxima atualização. Uma playlist criada à mão tem `source` vazio e nenhum `order`; se ficar sem músicas, a pasta some (`gone` na resposta).

O link de uma música só (`Collection.single`) pode levar o destino em `POST /api/jobs`: `loose`, `playlist` ou `new_playlist`. Solta, nenhuma lista é gravada; com playlist, a música é baixada para "Todas as músicas" e entra pela mesma função do menu. Se ela ficar esperando a escolha do áudio, a pendência guarda a playlist em `by_hand`, para entrar em `mine` quando for baixada.

### Trocar o áudio (`swap.py`)

Mexe na música da pessoa e apaga o áudio antigo, e a API não tem senha. Por isso, as opções, a busca, o link e a escolha da troca só valem neste computador (`require_local`), e a interface esconde a troca quando `health.local` é falso. "Está certa" e as pendências continuam valendo de fora. A ordem é fixa, e cada passo que muda algo tem volta:

1. com a trava da música, baixa e converte o áudio novo numa pasta temporária (`.trackport-tmp-*`) dentro de "Todas as músicas". Nenhum fragmento pode faltar (`skip_unavailable_fragments=False`), e o MP3 precisa abrir e ter, no máximo, 3 s a menos que o vídeo: os hashes dos próximos passos provam que as cópias são iguais, não que o áudio veio inteiro;
2. copia as tags do arquivo antigo para o novo (título, artista, álbum, faixa, capa, letra, códigos), atualiza só a parte do áudio, tira o ReplayGain antigo e mede o novo. `.lrc`, nome, favoritas, histórico e posição na playlist não mudam;
3. com as travas das playlists envolvidas, acha as cópias: "Todas as músicas" e cada pasta de playlist da biblioteca com o mesmo nome **só se for o mesmo arquivo** (link físico) ou tiver conteúdo idêntico. Nome igual com conteúdo diferente e link simbólico não são tocados e voltam em `kept`;
4. guarda o antigo em `.trackport-audios-antigos/<AAAAMMDD-HHMMSS>-<aleatório>/` (uma pasta única na raiz da biblioteca, uma subpasta por troca; se a pasta única for link ou não for pasta, a troca nem começa). A subpasta tem o MP3 antigo (link físico ou cópia conferida) e o `manifest.json`: SHA-256 do antigo e do novo, as pastas exatas (só nomes de pasta de playlist e "Todas as músicas", nunca caminhos absolutos), o carimbo dos temporários e o estado. Prepara ao lado de cada cópia o arquivo novo e o de desfazer (nomes `.part` ocultos), grava em disco (com `fsync`) o MP3 novo, as cópias completas e o manifesto e só então troca cada cópia por substituição atômica (`os.replace`), as playlists primeiro e "Todas as músicas" por último. Se o manifesto não pôde ser gravado, nada é trocado;
5. qualquer erro: todas as trocas já feitas voltam (e são conferidas byte a byte contra o antigo). "Arquivo em uso" no Windows (`PermissionError`) vira o aviso "A música está em uso" e nada muda;
6. com tudo certo, grava a marca de conclusão (arquivo `concluida` e estado `swapped`) e **apaga o áudio antigo de vez**, sem Lixeira. Com as travas ainda seguradas, força as pastas trocadas para o disco (onde o sistema permite) e confere tudo por último. Só apaga se: as pastas foram gravadas; a marca está em disco; toda cópia registrada existe, é arquivo comum (não link simbólico) e tem exatamente o SHA-256 do áudio novo; nenhuma é o mesmo arquivo (inode) da cópia de segurança; a cópia de segurança ainda tem o SHA-256 do antigo e os dois hashes diferem; e a subpasta só tem os arquivos que a troca criou. Apaga o MP3 primeiro e o manifesto e a marca por último, depois `rmdir` da subpasta e da pasta única se ficar vazia (sem `rmtree`, sem curingas). Qualquer falha ou dúvida: nada é apagado, `backup_kept: true`, e a troca nunca é desfeita por isso. O mesmo vale depois de uma volta verificada (todas as cópias com o áudio antigo): a cópia de segurança sai com as mesmas conferências, e nunca é o último nome do áudio antigo;
7. a escolha é guardada e a lista é relida.

Por isso, **depois de uma troca conferida o áudio antigo não existe mais** (e não é recuperável pelo TrackPort). Ele só continua guardado quando algo não pôde ser conferido (por exemplo, arquivo em uso).

Recuperação (`swap.recover`, antes de qualquer download, troca ou sincronização da biblioteca: na abertura do servidor e ao trocar a pasta das músicas; `ensure_recovered` faz os jobs, as escolhas e as trocas esperarem por ela):

- só **desfaz** uma troca que não terminou (estado `swapping` ou `rollback_failed`, sem a marca `concluida`); `created`, `swapped` e `rolled_back` nunca são restauradas, então uma música apagada depois de uma troca concluída nunca volta;
- com as mesmas travas da troca, restaura cada cópia registrada só se for arquivo comum cujo SHA-256 é exatamente o do áudio novo daquela troca: faz uma cópia conferida do antigo ao lado, troca por substituição atômica e confere. Cópia que sumiu não é recriada e conteúdo diferente não é tocado;
- se todas as cópias registradas têm o áudio novo, a troca já tinha terminado (a queda foi só antes da marca): é marcada como concluída e não desfeita. Quando nem a marca nem o estado puderam ser gravados e falta alguma cópia, não há como provar: só as cópias com o áudio novo são restauradas e nada mais é feito (risco documentado);
- depois de uma recuperação completa, marca `rolled_back`, remove só os `.part` daquela troca (pelo carimbo, nas pastas registradas) e apaga a cópia de segurança se toda cópia registrada voltou ao áudio antigo; uma limpeza que parou no meio também é terminada, repetindo todas as conferências do passo 6;
- tudo que vem do manifesto é validado (nomes simples, sem `..`, separadores, caminho absoluto, unidade do Windows ou link simbólico; pastas reais da biblioteca). Falhas (arquivo em uso, por exemplo) não impedem o programa de abrir: ficam para a próxima vez, e rodar de novo é seguro.

**Telas e player** (`web/src`): a lista de `/api/review` (pendências e trocas) é lida ao abrir o app, atualizada pelos eventos `review` (lista completa) e `review_progress` (só andamento) e relida quando o SSE reconecta. A lógica pura (contagens por playlist, rótulos, junção de opções sem repetir vídeo, com o limite de 10 só para as que o TrackPort achou, navegação entre músicas, textos dos avisos, checagem de endereços) fica em `review/logic.ts`, e as regras do player durante a troca em `swapGuard.ts`, ambas com testes. Antes de pedir uma troca, o player bloqueia a música, para e **solta o arquivo em todos os `<audio>`** que podem segurá-lo (o que toca, o da próxima pré-carregada ou do crossfade e qualquer endereço que não dê para identificar); o bloqueio só acaba quando o servidor termina ou desiste da troca (também se a página for recarregada no meio). O endereço do áudio ganha uma versão (`?v=<tamanho>-<contador local de trocas>`, guardado no navegador) para o navegador nunca reaproveitar o arquivo antigo (a rota manda `max-age=3600`); o service worker só guarda arquivos da interface (nada de `/api`), então não mexe nisso. Só abrem endereços devolvidos pelo servidor se forem `https` de `open.spotify.com`, `www.deezer.com`, `music.youtube.com` ou `soundcloud.com`; o endereço do **Ouvir** é montado só com um id válido (11 caracteres do YouTube ou `artista/faixa` do SoundCloud), e a interface manda o serviço junto com a escolha.

A pasta `.trackport-audios-antigos` começa com ponto, então `playlist_dirs`, a leitura da biblioteca e a sincronização a ignoram; o nome não é o dos temporários de download, então a limpeza de 24 h não a alcança.

### O que fica gravado no MP3

Três grupos de tags `TXXX`, separados de propósito:

| Grupo | Tags | Observação |
|---|---|---|
| Identidade | `TRACKPORT_SPOTIFY`, `TRACKPORT_ISRC`, `TRACKPORT_VIDEO`, `TRACKPORT_DURATION` | Provam que duas músicas são a mesma gravação. `TRACKPORT_VIDEO` só existe quando a origem é o YouTube; o vídeo do áudio nunca entra aqui |
| Origem da música | `TRACKPORT_ORIGIN` (`spotify`, `deezer`, `youtube`), `TRACKPORT_ORIGIN_ID` | Para mostrar e abrir a página da música |
| Áudio baixado | `TRACKPORT_AUDIO_SERVICE` (`youtube_music` ou `soundcloud`), `TRACKPORT_AUDIO_VIDEO` (o id do vídeo ou `artista/faixa`), `_TITLE`, `_CHANNEL`, `_DURATION`, `_ARTIST_CHANNEL` (`1`/`0`), `_CHOSEN` (`1`/`0`) | O que o yt-dlp contou do áudio realmente baixado (no SoundCloud, o canal é quem publicou). Sem `_SERVICE` (arquivos de antes), vale o YouTube Music. Títulos e canais têm até 200 caracteres, sem caracteres de controle. A troca atualiza só este grupo |

O link colado e parâmetros como `pt=` e `si=` nunca são gravados no MP3. O link da playlist fica no campo `source` do `.trackport.json` da pasta dela, como sempre ficou, para a atualização (sem o `pt=`, uma playlist privada compartilhada pode não abrir). As tags podem ser editadas por outros programas, então os códigos lidos delas são conferidos de novo (Spotify: letras e números; Deezer: só dígitos; YouTube: 11 caracteres `[A-Za-z0-9_-]`; SoundCloud: `artista/faixa`, conferido com o serviço gravado) antes de virar endereço ou resposta da API; um valor inválido é tratado como "não registrado". **Arquivos de antes não têm origem nem áudio**: a API devolve `null` e a interface mostra "Não registrada"; nada é adivinhado nem buscado sozinho, e o áudio passa a ser registrado se for trocado.

### Ordem das travas

Quem segura uma nunca pede uma anterior:

1. `songlock` da música (por nome base e, na troca, também pelo nome do arquivo): dentro de `library.fetch`, durante toda a troca de áudio e na recuperação;
2. `library.playlist_lock` da pasta de cada playlist (reentrante; várias, sempre em ordem de nome): lê, muda e grava o `.m3u8` e o `.trackport.json`, e na troca e na recuperação cobre a fase de achar as cópias, trocar os nomes e apagar o áudio antigo. Nunca durante um download;
3. `review._store_lock`: uma leitura ou gravação do arquivo de pendências;
4. `ReviewQueue._cv` e `_emit_lock`: listas em memória e avisos.

`JobManager._lock` (RLock) é pedida dentro da trava 2 só para copiar o estado das faixas.

### Capa

Em ordem de preferência:

1. origem YouTube: capa quadrada do álbum no YouTube Music (1200 px), quando existe;
2. capa informada pela fonte (Deezer 1000 px, álbum da embed do Spotify);
3. playlist pela embed do Spotify: capa por faixa via oEmbed, pedindo 640 px e caindo para 300 px.
4. sem nenhuma delas (só título e artista, como num aviso de não encontrada antigo): a capa do próprio áudio baixado. Do YouTube Music, a quadrada do álbum, se o vídeo for uma música dele (a miniatura 16:9 do vídeo não vira capa). Do SoundCloud, a capa da faixa que o yt-dlp informou, pedida em 500 px: só `https://i*.sndcdn.com/artworks-…`, até 2 MB e 30 s, e só se for JPEG ou PNG (a foto do perfil, que o yt-dlp dá quando a faixa não tem capa, fica de fora).

A troca de áudio mantém a capa do arquivo antigo. Se ele não tinha nenhuma, ganha a do novo áudio, pelas mesmas regras; sem capa, a troca vale do mesmo jeito.

## Interface visual (planejada)

O TrackPort vai continuar sendo um programa local, que cada pessoa roda no próprio computador. A interface é um app web servido pelo próprio TrackPort.

### Como vai funcionar para quem usa

```bash
uv run trackport           # sem link: abre a interface
uv run trackport <link>    # com link: linha de comando, como hoje
```

1. O comando sobe um servidor local em `http://127.0.0.1:<porta>`, acessível só pelo próprio computador.
2. A interface abre sozinha no navegador padrão; com Chrome ou Edge, em janela própria, sem barra de endereço.
3. O terminal também mostra o endereço, clicável, caso o navegador não abra (`--no-open` desliga a abertura automática).
4. `Ctrl+C` no terminal encerra o TrackPort.

Na interface, o navegador oferece **Instalar app** (PWA). Instalado, o TrackPort ganha ícone no menu Iniciar, no Dock ou no lançador, e abre em janela própria. Se o servidor não estiver rodando, o app mostra como iniciá-lo. Os executáveis planejados (bandeja do sistema, com opção de iniciar junto com o computador) eliminam esse passo.

Para usar em outros dispositivos da rede (um servidor doméstico acessado pelo celular, por exemplo), o servidor escuta em todas as interfaces com `--host 0.0.0.0`. Nesse caso, instalar como app e os efeitos com WebGPU exigem HTTPS, que os navegadores só dispensam em `localhost`: use um proxy reverso com certificado (Caddy, Tailscale Serve ou similar).

### Componentes

| Parte | Tecnologia |
|---|---|
| Backend | FastAPI reaproveitando os módulos atuais; progresso por faixa via Server-Sent Events |
| Frontend | App web estático servido pelo backend; fundo de seda e vidro líquido dos painéis num único shader em [vgpu](https://github.com/vercel-labs/vgpu) (WebGPU), com versão em WebGL e alternativas em CSS quando nenhum dos dois estiver disponível, e respeito a `prefers-reduced-motion` |
| PWA | Manifesto + service worker (instalação e tela de "servidor parado") |
| Distribuição | `uv run trackport` a partir do código, imagem Docker e, depois, executáveis por sistema |

## Android

O app para Android (o TrackPort inteiro rodando no celular, inclusive o download) está descrito em [android.md](android.md).
