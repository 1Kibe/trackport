# Changelog

Todas as mudanças relevantes para quem usa o TrackPort ficam registradas aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [versionamento semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

### Adicionado

- Linha de comando `trackport` para baixar playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3, com tags ID3 e capa.
- Spotify pela página pública, sem credenciais nem login: playlists, álbuns e faixas, até 100 músicas por playlist.
- Capa por faixa nas playlists do Spotify lidas pela embed (oEmbed, 640 px) e capa quadrada do álbum para faixas vindas do YouTube.
- Node.js e Bun aceitos como runtime JS do yt-dlp, além do Deno.
- Imagem Docker e `compose.yaml`.
- Interface visual: `trackport` sem link sobe um servidor local em `127.0.0.1:8765` e abre o navegador. Importa o link, mostra o progresso de cada faixa em tempo real e permite pausar, continuar, cancelar e abrir a pasta. Tema claro e escuro, layout para celular e instalação como app (PWA).
- Vidro líquido nos painéis da interface, com a lente do liquidGL (MIT): o miolo amplia o fundo, a borda refrata com separação de cores (no estilo da demo chromatic-aberration), o vidro é limpo, sem fosco, e painéis dentro de painéis (campo de link, cartão do menu, item ativo) refratam o vidro de fora. Perto do ponteiro, o vidro escorrega alguns pixels com o movimento e volta devagar (desligado com movimento reduzido). Desenhado no mesmo shader do fundo (WebGPU, com versão em WebGL). `?render=webgl` ou `?render=css` na URL força um modo.
- Capas das faixas do Spotify aparecem na interface logo que a lista é lida, não só depois do download.
- Biblioteca: as músicas ficam por padrão na pasta Músicas do sistema, em `TrackPort/` (Windows, macOS e Linux), com `Todas as músicas/` guardando cada faixa uma vez e uma pasta por playlist com links físicos para ela (cópia se o link não for possível) e uma lista `.m3u8` na ordem da playlist. Faixas repetidas entre playlists não são baixadas de novo, e pastas de playlist antigas entram em "Todas as músicas" sozinhas.
- Tela Biblioteca na interface: todas as músicas e cada playlist, com capa, busca e botão para abrir a pasta.
- Player rápido na Biblioteca: clique numa música (ou em Tocar) e ela toca do próprio computador, com fila na ordem da lista, barra de progresso, volume, espaço para pausar e controles do sistema (teclas de mídia, central de mídia do Windows, tela bloqueada do celular).
- Atualizar playlist: em Biblioteca (ou colando o link de novo), o TrackPort compara a playlist na origem com a pasta e mostra quantas entraram, quantas falharam da outra vez e quantas saíram, e pergunta se tira essas da pasta da playlist (continuam em "Todas as músicas"). As faixas não encontradas aparecem na playlist com o botão Tentar de novo. O link de origem e as falhas ficam num `.trackport.json` na pasta da playlist.
- Lista colada do Spotify, sem o limite de 100: copie a lista no app do Spotify (`Ctrl+A` e `Ctrl+C`) e cole no Início, ou abra um arquivo `.txt`. Serve para playlists grandes, privadas e as Curtidas, sem login e sem Premium. Só os links de música são aproveitados, e o endereço lido é montado com o código de cada uma (nada do que foi colado é acessado); até 10.000 músicas e 1 MB de texto. A leitura usa a página pública de cada música, duas por vez, com pausa compartilhada quando o Spotify recusa, e para depois de 10 bloqueios seguidos; dá para pausar e cancelar. O que já foi lido fica em `spotify_tracks.json` na pasta de dados, e colar de novo lê só as novas. Músicas não lidas aparecem com Tentar de novo e nunca viram remoção; as que saíram da lista só saem da playlist com confirmação, neste computador. Rotas `POST /api/lists`, `/api/jobs/{id}/retry` e `/api/jobs/{id}/remove-missing`.
- Guias do Spotify na tela, escolhidos pelo código do erro: playlist que parece privada (com Tentar de novo e Prefiro colar a lista, e o lembrete de voltar a deixá-la privada quando tudo terminar), playlist que voltou a ser privada, link que chega a 100 músicas (escolher antes de baixar) e o guia compacto para copiar a lista no computador e no celular.
- Favoritas sem link: em Início, "Não tem um link? O que você quer baixar?" com Curtidas do Spotify e Playlist grande ou privada (as duas abrem o guia da lista colada), favoritas do Deezer (pelo link do perfil público, sem login) e curtidas do YouTube Music. Essa última usa a sessão do navegador escolhido em Configurações (ou `--youtube-cookies`), só para listar as faixas, desligada por padrão e nunca com a interface exposta à rede.
- App para Windows: instalador que traz o ffmpeg, o runtime JavaScript do yt-dlp e a interface, sem precisar de Python nem Node. Abre numa janela própria (Edge WebView2); fechar a janela encerra o TrackPort e, com download em andamento, pergunta antes. Montado e publicado nas releases pelo GitHub Actions. `trackport --app` abre a mesma janela pela linha de comando.
- Player completo: aleatório, repetir, fila editável (arrastar, tirar, tocar a seguir, adicionar), continuar de onde parou, atalhos de teclado, timer para dormir, favoritas, recentes e mais tocadas, playlists na barra lateral e tocar direto dos Downloads.
- Tela Tocando agora com um CD holográfico em shader (vgpu): capa impressa girando, inclinação pelo ponteiro, difração de arco-íris que segue a luz e o lado de dados ao clicar, com a posição do "laser" na música. Na troca de música o disco dá uma volta e troca a impressão de costas. Sem WebGPU, um CD em CSS.
- Cartão Tocando agora na lateral direita (telas largas), com a prévia da letra na cor da capa.
- Letras sincronizadas pelo LRCLIB, salvas em `.lrc` ao lado do MP3 para funcionar sem internet.
- Tamanho de cada playlist na barra lateral, ao lado da quantidade de músicas (por exemplo, `94 · 1,4 GB`).
- Mini player por cima das outras janelas, no app do Windows e no Chrome/Edge (Picture-in-Picture).
- Som: volume igualado (ReplayGain medido pelo ffmpeg), transição sem pausa ou crossfade, equalizador e fundo que reage ao grave.
- Cores do fundo em Configurações: Original, Oceano, Floresta, Pôr do sol ou cores próprias (Personalizada), separadas para o tema claro e o escuro. As combinações prontas mantêm as cores vivas e nunca mostram aviso; a Personalizada avisa quando a leitura pode piorar. No app do Windows, a barra de título acompanha a cor Base no tema escuro (a Original e o tema claro ficam como antes), e o mini player, no app e na janela flutuante do Chrome/Edge, usa as cores escolhidas. A tela de abertura continua fixa.
- Pasta das músicas configurável em Configurações, com o seletor de pastas do sistema; `-o` na linha de comando continua valendo para aquela execução.
- Escolha do áudio com conferência: o TrackPort compara título, artista, canal e duração de cada resultado. Só baixa sozinho o que é certo; quando há dúvida, a música fica **Para conferir** (sem baixar nem entrar na biblioteca) e as outras seguem. Até 5 opções (até 10 com "Mostrar mais"), mais o que você buscar à mão ou colar como link, ou decidir depois; a escolha é lembrada. Uma busca que falha por inteiro faz a faixa falhar em vez de ser dada como não encontrada.
- Trocar o áudio de uma música já baixada, com opções, busca e link, só no computador onde o TrackPort está aberto. O áudio novo é preparado antes de mexer em qualquer arquivo e, se algo falhar, tudo volta. Só troca as cópias que são o mesmo arquivo; nome igual com conteúdo diferente e links simbólicos ficam como estão. Título, capa, letra, `.lrc`, nome, favoritas, histórico e posição na playlist não mudam. **Depois de uma troca conferida (hashes do áudio novo em todas as cópias), o áudio antigo é apagado de vez, sem Lixeira, e não dá para recuperá-lo.** Com qualquer dúvida ele fica na pasta `.trackport-audios-antigos` (uma subpasta por troca), que a interface abre por `POST /api/library/open-old-audios`. Se o programa parar no meio de uma troca, a abertura seguinte desfaz o que ficou pela metade, só nas cópias que ainda têm exatamente o áudio novo; uma música apagada depois de uma troca nunca volta.
- Músicas já baixadas com a duração diferente da origem (mais de 3 s) aparecem na conferência da playlist; dá para conferir ou dizer que está certa (o aviso só volta se o áudio do arquivo mudar). Nunca troca sozinho.
- Telas da escolha e da troca de áudio: aviso "N músicas esperam sua escolha" com **Conferir** em Downloads e na Biblioteca, contagem no menu lateral e na barra do celular, janela **Qual é o áudio certo?** (uma música por vez, até 10 opções, **Ouvir**, busca e link, **Decidir depois**), **Trocar áudio** e **Detalhes da música** no menu da música, e músicas com duração diferente (**Conferir** e **Está certa**) ao atualizar uma playlist. O player para e solta a música antes de trocá-la e não a toca até a troca terminar; depois, o endereço do áudio muda para nunca usar o arquivo antigo do cache do navegador.
- Origem gravada em cada MP3: de qual serviço (Spotify, Deezer ou YouTube) e qual código a música veio, e, do áudio baixado, o vídeo, o título, o canal, a duração, se o canal é o do artista e se a escolha foi sua. Detalhes da música pela API (`/api/library/song/{id}`) e resumo do áudio nas músicas concluídas dos downloads. Músicas baixadas antes não têm esse registro e aparecem como "Não registrada". O MP3 não guarda o link colado.
- Tirar da playlist uma música que saiu da origem não apaga mais um arquivo só porque há outro com o mesmo nome em "Todas as músicas": se o áudio for diferente, ele fica na playlist.

### Alterado

- A API do Spotify foi removida, junto com as credenciais, o login e a configuração na interface. Os links públicos continuam funcionando (até 100 músicas por playlist). Playlists privadas precisam ficar públicas até o download terminar, ou entram pela lista colada, assim como as Músicas Curtidas, que não são mais lidas pelo link. Na primeira vez que esta versão abre, ela apaga `spotify_app.json` e `spotify_token.json` da pasta de dados (`~/.cache/trackport` ou `TRACKPORT_CACHE`); as playlists que você já baixou continuam na Biblioteca. Saíram também as opções `--spotify-api`, `--no-spotify-api`, `--spotify-login` e `--no-browser`, as variáveis `SPOTIFY_*` e a porta 8888 do Docker.
- A pasta padrão deixou de ser `./Downloads` e passou a ser `Músicas/TrackPort`.
- Vários artistas ficam separados por ", " na tag de artista (antes, "/").
- Logo nova: um pendrive com o play e o plugue de fone. É preta no repositório, nos ícones e no tema escuro, e amarela no tema claro. Nos tamanhos pequenos, o desenho é mais simples.
- A interface aparece de uma vez quando o fundo com o vidro está pronto.
- API local (FastAPI) com eventos em tempo real (SSE), usada pela interface.
- Opções `--host`, `--port`, `--no-open` e `--allow-host` para a interface.
- A interface é compilada sozinha a partir do código-fonte na primeira execução e quando o código dela muda (num `git pull`, por exemplo). As telas anteriores só saem quando as novas estão prontas. Isso acontece se o Node.js estiver instalado; a imagem Docker e o pacote já vêm com ela pronta.

### Corrigido

- Favoritas, reproduções e "Está certa": se o arquivo existe mas não dá para ler (em uso, sem permissão, corrompido), o TrackPort não o trata mais como vazio nem o sobrescreve; a gravação é recusada com um aviso e o arquivo fica intacto.
- "Analisar volume" não grava mais as tags direto no MP3: espera a trava da música, grava numa cópia conferida e a coloca pela troca segura de áudio (links físicos mantidos). Falha, queda ou troca de áudio no meio deixam o MP3 original inteiro.
- "O TrackPort prefere pular a baixar a música errada" não era bem verdade: ele podia baixar um resultado parecido com outro canal, outra versão ou palavras a mais. Agora só baixa o que é certo e espera a sua escolha nos casos de dúvida (nenhuma comparação é perfeita).
- A conversão para MP3 comprime o áudio de novo, com uma pequena perda que costuma ser difícil de notar; a documentação já não diz que o MP3 "preserva tudo" da fonte, e o TrackPort segue sem anunciar "320 kbps".
- Escolha da faixa não aceita mais um resultado em que nem o artista nem o título batem (antes podia baixar outra música com duração parecida); comparação ignora acentos e pontuação.
- A mesma música não é mais baixada duas vezes ao mesmo tempo (dois downloads, ou a mesma faixa repetida numa lista): um baixa e os outros esperam e usam o arquivo pronto. Quem espera ainda pode pausar e cancelar, e, se o primeiro falhar ou for cancelado, o próximo tenta.
- O MP3 só aparece com o nome final quando está pronto (áudio, tags e volume): o download trabalha numa pasta temporária `.trackport-tmp-*` e nunca sobrescreve um arquivo que já exista. Cancelar ou falhar um download não afeta outro, e as sobras de downloads interrompidos há mais de 24 h são apagadas.
- Gravações diferentes com o mesmo artista e título (versão ao vivo e de estúdio, com durações que diferem em mais de 5 s) ficam em arquivos separados, com a duração no nome, como `Artista - Título (4m12s)`. A mesma gravação com ids diferentes (single e álbum) continua sendo um arquivo só.
- Nomes muito longos (movimentos de obras clássicas) que só diferem depois de 120 caracteres não viram mais o mesmo arquivo: o nome novo termina com um código curto. Os arquivos que você já tem não são renomeados nem baixados de novo, e um arquivo antigo de nome cortado só é reaproveitado se for mesmo a mesma música.
- Um arquivo que só muda nas maiúsculas ou na forma como o acento foi gravado (comum no Linux e em arquivos vindos do macOS) é reconhecido com o nome que já tem, em vez de ser baixado de novo.
- Rodar a mesma lista de novo, em qualquer ordem, não muda nomes nem baixa nada; "Atualizar", a lista `.m3u8` e as faixas que falharam usam os mesmos nomes do download.
- Erro de encoding no Windows com a saída redirecionada para arquivo ou pipe.
- Nomes de arquivo reservados do Windows (`CON`, `NUL`, `COM1`…) e `%` no título não quebram mais o download.
- Bordas dos painéis de vidro mais regulares, com menos serrilhado nos cantos.
- Cantos dos painéis de vidro sem linhas: nem na diagonal, nem perto da borda da tela.

### Segurança

- Pedidos que chegam por um proxy reverso no próprio computador não usam a sessão do YouTube.
- Na rede ou por proxy, a lista de downloads e os eventos ao vivo mostram só o nome da pasta da playlist e de cada arquivo, sem o caminho completo do servidor (antes, só as configurações e a biblioteca escondiam).
- A API local só aceita os nomes de host esperados (contra DNS rebinding) e recusa escrita vinda de outra origem; na rede, exige `--allow-host`.
- Só são aceitos links do Spotify, Deezer e YouTube, e cada redirecionamento de link curto é conferido.
- A biblioteca não segue links simbólicos ao ligar, copiar ou listar faixas, e a sincronização de pastas antigas só usa link físico (não copia em massa). A pasta das músicas não pode ser a pasta pessoal inteira nem uma pasta do sistema. Em modo rede, a API não mostra os caminhos completos do servidor e "abrir pasta" também é recusado atrás de proxy.
- Lista colada: o tamanho do pedido é conferido antes de ler o corpo inteiro (413), e os erros nunca devolvem o texto colado (nem o 422). O texto não é gravado nem vai para os logs; o cache guarda só código, título, artistas e duração. Um nome de playlist que viraria pasta escondida é recusado, e o `.m3u8` e o `.trackport.json` que são links simbólicos não são lidos nem trocados.
