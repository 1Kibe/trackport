<div align="center">

<img src="assets/brand/trackport-icon.svg" alt="" width="104" height="104">

# TrackPort

**Sua música, de volta pra você.**

Baixe playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3, com título, artista, álbum, número da faixa e capa.

[![CI](https://github.com/1Kibe/trackport/actions/workflows/ci.yml/badge.svg)](https://github.com/1Kibe/trackport/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![Plataformas](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey)

**[Site do projeto](https://1kibe.github.io/trackport/)**

<a href="https://1kibe.github.io/trackport/"><img src="docs/imagens/apresentacao.webp" alt="Demonstração do TrackPort: colar o link de uma playlist, acompanhar o download, ver a pasta com os MP3, tocar com a capa no fundo e personalizar as cores e o tema"></a>

</div>

---

TrackPort é um programa **livre e de código aberto** que roda no seu próprio computador ou celular. Você cola o link de uma playlist e ele monta uma pasta de MP3 organizada, com as tags e a capa de cada música. Não tem conta, assinatura, limite de faixas nem servidor de terceiros no meio.

Qualquer pessoa pode usar: no Windows, baixe o instalador; no Android, instale o APK; no Windows, no macOS ou no Linux, cole uma linha no terminal.

## Baixar

**Windows:** [baixe o instalador](https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-windows-x64.exe) e abra. Ele já traz tudo junto e se atualiza pelo próprio app (veja [App para Windows](#app-para-windows)).

**Android:** abra a [última versão](https://github.com/1Kibe/trackport/releases/latest) no celular, baixe o `TrackPort-<versão>-android.apk` e abra (veja [App para Android](#app-para-android)).

**Linha de comando**, com uma linha só. No Windows, no PowerShell:

```powershell
irm https://1kibe.github.io/trackport/instalar.ps1 | iex
```

No macOS e no Linux, no Terminal:

```bash
curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh
```

Depois, `trackport` abre a interface no navegador e `trackport "https://open.spotify.com/playlist/…"` baixa direto pelo terminal. Veja [o que a linha faz](#instalação-com-uma-linha).

## Recursos

- **Interface visual** que abre no navegador e pode ser instalada como app: progresso de cada faixa em tempo real, pausar, continuar e cancelar, tema claro e escuro.
- **Spotify, Deezer e YouTube Music**: playlists, álbuns e faixas avulsas.
- **Sem chave de API nem login**: o Spotify é lido pela página pública, então a playlist precisa estar pública (até 100 músicas por playlist). Para playlists maiores, privadas ou as Curtidas, cole a lista de músicas copiada do app do Spotify instalado no computador, sem esse limite.
- **Escolha cuidadosa da faixa**: compara duração, artista e título, e evita versões ao vivo, covers, karaokê, remix, 8D, slowed e afins quando a original não é uma delas. Reconhece títulos escritos em dois idiomas (japonês e inglês, por exemplo) e, nas listas do Deezer, usa o código ISRC da gravação quando a busca pelo nome não basta. Se não achar a música certa, avisa em vez de baixar outra.
- **Tags completas** (ID3 v2.3): título, artistas, álbum, nº da faixa, ISRC e capa em alta resolução.
- **Biblioteca organizada**: uma pasta com todas as músicas e uma pasta por playlist (com lista `.m3u8` na ordem certa), sem ocupar espaço duas vezes. Na interface, a tela Biblioteca mostra todas as músicas e cada playlist, com busca.
- **Downloads em paralelo**, e faixas que você já tem são reaproveitadas, mesmo vindas de outra playlist.
- **Roda local**, inclusive em Docker.

## App para Windows

O instalador `TrackPort-<versão>-windows-x64.exe` (veja [Baixar](#baixar)) instala só para o seu usuário (sem pedir administrador), cria o atalho no menu Iniciar e já traz tudo junto: o ffmpeg, o runtime JavaScript do yt-dlp e a interface. Não precisa instalar Python, Node nem ffmpeg.

O TrackPort abre numa janela própria. Fechar a janela encerra o programa; se houver download em andamento, ele pergunta antes. A interface, a Biblioteca e o player funcionam sem internet; baixar e atualizar playlists precisam dela.

- Na primeira vez, o Windows pode mostrar **"O Windows protegeu o computador"**, porque o instalador ainda não é assinado digitalmente. Clique em **Mais informações** e em **Executar assim mesmo**. O SHA-256 de cada instalador está no arquivo `SHA256SUMS.txt` da release.
- O app usa o Microsoft Edge WebView2, que já vem no Windows 11. Em alguns Windows 10 o instalador avisa e indica onde baixá-lo.
- As músicas e as configurações são os mesmos da linha de comando. A janela guarda o tema e as preferências em `%LOCALAPPDATA%\TrackPort`, junto com o log (`trackport.log`).
- Para atualizar, abra **Configurações > Sistema** e clique em **Procurar atualização**. O app baixa a versão nova da última release, confere o tamanho e o SHA-256 publicados junto e instala por cima, sem perguntar de novo; o TrackPort fecha e abre sozinho. Com músicas baixando, a instalação espera elas terminarem. Vale a pena de tempos em tempos: o YouTube muda e o yt-dlp, que vem dentro do app, acompanha.

No macOS e no Linux, use a [linha de comando](#instalação-com-uma-linha).

## App para Android

O APK `TrackPort-<versão>-android.apk` (veja [Baixar](#baixar)) roda o TrackPort inteiro no celular, inclusive o download: você cola o link e as músicas chegam com capa e tags, sem depender de um computador ligado. Precisa de Android 11 ou mais novo, num celular de 64 bits (arm64), como praticamente todos os de hoje.

- Na primeira instalação, o Android pede para liberar a instalação de apps pelo navegador ou pelo gerenciador de arquivos de onde você abriu o APK. O SHA-256 de cada APK está no arquivo `.sha256` publicado ao lado.
- As músicas ficam em `Música/TrackPort`, onde os outros players do celular também enxergam, e continuam lá se o app for desinstalado. Cada playlist vira uma lista `.m3u8` nessa pasta.
- O download continua com a tela apagada ou com o app em segundo plano, e o player toca com os controles na notificação e na tela de bloqueio.
- Para atualizar, abra **Configurações > Sistema** e toque em **Procurar atualização**: o app baixa a versão nova, confere o SHA-256 e abre o instalador do Android. Na primeira vez, o Android pede para liberar a instalação de apps pelo TrackPort.
- O app não está na Play Store, que não aceita apps que baixam do YouTube.

## Instalação com uma linha

A linha do [Baixar](#baixar) roda um script do site do TrackPort, publicado a partir deste repositório: o [`instalar.ps1`](site/instalar.ps1) no Windows e o [`instalar.sh`](site/instalar.sh) no macOS e no Linux. Dá para lê-lo antes pelos links. Ele:

1. instala o que faltar: o [uv](https://docs.astral.sh/uv/), pelo instalador oficial da Astral, e o ffmpeg, pelo winget no Windows, pelo Homebrew no macOS e pelo apt, dnf, pacman ou zypper no Linux (esses pedem a senha do sudo);
2. baixa o pacote do TrackPort da última release e confere o SHA-256 dele no `SHA256SUMS.txt` publicado junto; se não bater, para sem instalar nada;
3. instala o comando `trackport` com o uv, junto com o Deno, o runtime JavaScript que o yt-dlp usa para o YouTube. Não precisa de Node.js nem de clonar o repositório.

No Windows, o comando já funciona na mesma janela; no macOS e no Linux, abra um terminal novo. Para atualizar o TrackPort e o yt-dlp, cole a mesma linha de novo. Para desinstalar, `uv tool uninstall trackport` (as músicas ficam onde estão).

Rode `trackport` e a interface abre no navegador. As músicas ficam na pasta Músicas do seu sistema, em `TrackPort/` (dá para trocar em Configurações):

```
Músicas/TrackPort/
  Todas as músicas/     ← cada faixa, uma vez só
  Minha playlist/       ← as faixas da playlist + Minha playlist.m3u8
```

Cada playlist recebe um link físico (hardlink) para os arquivos de "Todas as músicas": eles aparecem como arquivos normais nas duas pastas, mas o espaço em disco conta uma vez só. Se o link não for possível (outro disco, pendrive), o arquivo é copiado.

A playlist mudou na origem? Em Biblioteca, abra a playlist e clique em **Atualizar** (ou cole o link de novo em Início). O TrackPort compara a lista com a pasta e mostra o que mudou: as novas são baixadas, as que não foram encontradas da outra vez são tentadas de novo, e para as que saíram ele pergunta se deve tirá-las da pasta da playlist. Tirar não apaga a música: ela continua em "Todas as músicas". O link de origem e as faixas que falharam ficam guardados num `.trackport.json` dentro da pasta da playlist. A página pública do Spotify mostra só as 100 primeiras faixas; nesse caso nada é dado como removido, e a tela oferece colar a lista completa. Uma playlist que veio de uma [lista colada](#lista-colada) se atualiza colando a lista inteira de novo.

Prefere o terminal? Passe o link direto: `trackport "https://open.spotify.com/playlist/…"`.

## Rodar pelo código-fonte

Para mexer no TrackPort ou acompanhar a `main`. Você precisa de três coisas instaladas: o [uv](https://docs.astral.sh/uv/) (gerencia o Python e as dependências sozinho), o **ffmpeg** e o **Node.js 20+**. O Node é o runtime JavaScript que o yt-dlp usa para lidar com o YouTube e também compila a interface na primeira execução. Deno ou Bun também servem para o yt-dlp, mas aí a interface precisa do Node para ser compilada.

<details open>
<summary><b>Windows</b> (PowerShell)</summary>

```powershell
winget install astral-sh.uv Gyan.FFmpeg OpenJS.NodeJS.LTS
```
</details>

<details>
<summary><b>macOS</b> (Homebrew)</summary>

```bash
brew install uv ffmpeg node
```
</details>

<details>
<summary><b>Linux</b></summary>

```bash
# Debian/Ubuntu: ffmpeg pelo apt e uv pelo instalador oficial
sudo apt install ffmpeg
curl -LsSf https://astral.sh/uv/install.sh | sh
```
Instale o Node.js 20+ pelo [guia oficial](https://nodejs.org/en/download) (as versões do apt costumam ser antigas). Outras distribuições: instale `ffmpeg`, [uv](https://docs.astral.sh/uv/getting-started/installation/) e Node.js pelo gerenciador de pacotes da sua distro.
</details>

Depois, em qualquer sistema:

```bash
git clone https://github.com/1Kibe/trackport.git
cd trackport
uv run trackport
```

A interface abre no navegador. Na primeira vez o uv baixa o Python certo e as dependências e a interface é compilada (cerca de um minuto); depois é instantâneo. Se a interface mudar (num `git pull` ou numa troca de branch), basta abrir de novo: ela é recompilada sozinha. Se algo falhar, o TrackPort avisa e abre com as telas anteriores. As músicas, as pastas e a atualização de playlists funcionam como na [instalação com uma linha](#instalação-com-uma-linha). Nos exemplos do [Uso](#uso), troque `trackport` por `uv run trackport`; para atualizar, `git pull`.

## Uso

### Interface

`trackport` sem link sobe o TrackPort em `http://127.0.0.1:8765` (só este computador acessa) e abre o navegador. Cole um link (ou uma [lista de músicas do Spotify](#lista-colada)), acompanhe cada faixa em tempo real, pause, continue ou cancele, e abra a pasta quando terminar. Na **Biblioteca** ficam todas as suas músicas e cada playlist, com capa e busca, e um player rápido: clique numa música para ouvir (espaço pausa; as teclas de mídia do teclado funcionam); em **Configurações** você escolhe a pasta das músicas (o botão "Escolher…" abre o seletor de pastas do sistema). `Ctrl+C` no terminal encerra.

### Player

Clique numa música da Biblioteca (ou num download terminado) e ela toca do próprio computador, também no celular pela rede de casa.

- **Fila**: aleatório, repetir (a fila ou uma música), a fila visível para arrastar, tirar ou pular, e, no clique direito (ou no botão ⋯), **Tocar a seguir**, **Adicionar à fila** e **Favoritar**. Pular por cima de uma música que você adicionou à mão tira ela da fila, como no Spotify.
- **Continua de onde parou**: ao abrir de novo, volta a mesma música, no mesmo ponto, com a mesma fila.
- **Atalhos**: espaço pausa; ← e → andam 5 s; Shift+← e Shift+→ trocam de música; ↑ e ↓ mudam o volume; M silencia. As teclas de mídia e a tela bloqueada do celular também funcionam.
- **Tocando agora**: clique na capa do player. Um CD holográfico desenhado num shader (vgpu, WebGPU): a capa impressa no rótulo gira enquanto toca, o disco inclina seguindo o ponteiro e o arco-íris de difração acompanha a luz. Clique no disco para virar e ver o lado de dados, com uma linha marcando onde o "laser" está na música. Na troca de música o disco dá uma volta e a impressão troca enquanto ele está de costas (com movimento reduzido, um fade). Pausado e parado, ele não gasta nada da GPU. Sem WebGPU (Firefox), aparece um CD em CSS.
- **Cartão lateral** (telas largas): de onde a música está tocando, a capa, a favorita, a prévia da letra na cor da capa e a próxima da fila. O X esconde e o botão na barra do player mostra de novo.
- **Letras sincronizadas**: buscadas primeiro no YouTube Music, pelo vídeo de onde o áudio veio (só o id desse vídeo é enviado). Se lá não houver letra com tempo, ou se a música não tiver esse id (arquivos antigos e áudios do SoundCloud), a busca vai ao [LRCLIB](https://lrclib.net), que recebe só o artista, o título, o álbum e a duração. A letra é salva como `.lrc` ao lado do MP3 e, depois disso, funciona sem internet. Embaixo da letra aparece de onde ela veio, e **Buscar na outra fonte** troca pela letra da outra fonte (por exemplo, quando a letra é de outra gravação). Um `.lrc` antigo ou feito à mão só é trocado depois de confirmar.
- **Mini player**: uma janelinha que fica por cima das outras, com o CD. No app do Windows a própria janela encolhe; no Chrome e no Edge abre uma janela flutuante (Picture-in-Picture). No Firefox não há essa opção.
- **Favoritas, recentes e mais tocadas**: na Biblioteca e na barra lateral, que também lista as playlists.
- **Som** (Configurações > Player): volume igualado entre as músicas (ReplayGain, medido pelo ffmpeg no download; as antigas são medidas pelo botão **Medir**), transição sem pausa ou crossfade de até 12 s, equalizador com modos prontos e o fundo que reage ao grave. No iPhone e no iPad esses quatro ficam desligados, porque o Safari pararia a música com a tela bloqueada.
- **Timer para dormir**: 15 a 90 minutos (o volume baixa antes de pausar) ou no fim da música.

No Chrome ou no Edge, use **Instalar app** na barra de endereço: o TrackPort ganha ícone no menu Iniciar, no Dock ou no lançador e abre em janela própria (o servidor precisa estar rodando).

| Opção | Padrão | Descrição |
|---|---|---|
| `--app` | — | abre numa janela própria em vez do navegador (pelo código-fonte, depois de `uv sync --extra desktop`; no Linux, precisa também do GTK ou do Qt para o [pywebview](https://pywebview.flowrl.com/)) |
| `--port` | `8765` | porta (usa outra livre se estiver ocupada) |
| `--no-open` | — | não abre o navegador |
| `--host` | `127.0.0.1` | endereço do servidor; `0.0.0.0` expõe na rede |
| `--allow-host` | — | nome ou IP pelo qual a interface é acessada na rede (obrigatório com `--host 0.0.0.0`) |

> Para usar de outro dispositivo da rede (um servidor em casa acessado pelo celular, por exemplo), rode com `--host 0.0.0.0 --allow-host <IP ou nome>`. Fora de casa, coloque um proxy reverso com HTTPS na frente.

### Linha de comando

```bash
trackport <link> [<link> ...] [opções]
```

| Opção | Padrão | Descrição |
|---|---|---|
| `-o`, `--out` | `Músicas/TrackPort` | pasta das músicas (sem `-o`, vale a escolhida na interface); com `-o`, a interface não troca a pasta |
| `-j`, `--jobs` | `4` | downloads em paralelo |
| `--bitrate` | `0` | `0` = MP3 VBR V0 (~245 kbps, recomendado) ou `128`/`192`/`256`/`320` CBR |
| `--list` | — | só lista as faixas, sem baixar |
| `--version` | — | mostra a versão |

Exemplos:

```bash
# só ver o que tem na playlist
trackport --list "https://www.deezer.com/br/playlist/…"

# várias de uma vez, em outra pasta
trackport -o ~/Música "https://music.youtube.com/playlist?list=…" "https://open.spotify.com/album/…"
```

Links aceitos:

| Serviço | Formatos |
|---|---|
| Spotify | `open.spotify.com/playlist/…`, `/album/…`, `/track/…` (com ou sem `intl-xx/`) (a playlist precisa estar pública, até 100 músicas) |
| Deezer | `deezer.com/[xx/]playlist/…`, `/album/…`, `/track/…`, `/profile/…` (faixas favoritas do perfil) e links curtos `link.deezer.com/…` |
| YouTube / YouTube Music | `youtube.com/playlist?list=…`, `music.youtube.com/playlist?list=…`, `watch?v=…`, `youtu.be/…`, `youtube.com/shorts/…` e `music.youtube.com/browse/MPREb_…` (página de álbum). As curtidas do YouTube Music são privadas: coloque as músicas numa playlist "Não listada" e cole o link dela |

### Favoritas e curtidas

Nenhum dos três serviços dá um link para copiar das favoritas. Em Início, **Não tem um link? O que você quer baixar?** tem uma opção para cada caso:

- **Curtidas do Spotify** e **Playlist grande ou privada**: abrem o guia da [lista colada](#lista-colada). O TrackPort não lê a conta do Spotify; você copia a lista no app do Spotify instalado no computador e cola aqui, sem login, sem Premium e sem o limite de 100. Playlists que você já baixou antes continuam na Biblioteca.
- **Favoritas do Deezer**: cole o link do seu perfil (no site, clique na sua foto e em Meu perfil; algo como `deezer.com/br/profile/…`). A API pública do Deezer lê as favoritas sem login, desde que o perfil seja público.
- **Curtidas do YouTube Music**: a lista é privada e o TrackPort não lê a sua conta do YouTube. No YouTube, adicione as músicas a uma playlist "Não listada" (qualquer pessoa com o link vê) e cole o link dela em Início.

Depois do primeiro download, cada uma vira uma playlist na Biblioteca ("Músicas Curtidas", "Favoritas do Deezer") e o botão **Atualizar** traz as novas.


### Docker

Não precisa instalar Python, ffmpeg nem Deno, só o Docker:

```bash
docker compose build
docker compose run --rm trackport "https://open.spotify.com/playlist/…"
docker compose run --rm trackport --list "https://www.deezer.com/br/playlist/…"
```

As músicas ficam em `./musicas/`, com `Todas as músicas/` e uma pasta por playlist.

## Spotify

O TrackPort lê o Spotify só pela página pública (a mesma de incorporação), sem chave de API, sem credenciais e sem login. Isso vale para playlists, álbuns e faixas.

- A playlist precisa estar **pública** até o download terminar; depois, pode voltar para privada. Se ela parecer privada, o TrackPort explica o que fazer, oferece tentar de novo ou colar a lista e, no fim do download, lembra que já dá para deixá-la privada de novo.
- A página pública traz **até 100 músicas por playlist** e, nas playlists, não informa o álbum. Com 100 músicas, o TrackPort pergunta antes de baixar se você quer só essas ou colar a lista completa.
- As **Músicas Curtidas** são privadas e não são lidas pelo link: use a lista colada.

### Lista colada

Para playlists com mais de 100 músicas, playlists privadas e as Curtidas, copie a lista no **app do Spotify instalado no computador** e cole no TrackPort (só na interface):

1. No app do Spotify instalado no computador, abra a lista e clique uma vez em uma música, num espaço vazio da linha (fora do nome e do artista).
2. Aperte `Ctrl+A` (no Mac, `⌘A`) para selecionar todas e `Ctrl+C` (`⌘C`) para copiar. Cada música vira um link.
3. Cole no campo do Início (ou no guia de **Curtidas do Spotify**), dê um nome à playlist e confirme. No celular, mande a lista para você por mensagem ou e-mail e cole lá; um arquivo `.txt` também serve.

**Não funciona pelo navegador (open.spotify.com):** lá o `Ctrl+A` copia o texto da página inteira, sem os links das músicas, e selecionar com `Shift`+clique também não traz a lista. Se você colar esse texto, o TrackPort avisa que ele parece o texto da página do Spotify e pede para copiar de novo no app instalado.

Como funciona:

- Do texto, o TrackPort só aproveita os links de música (`open.spotify.com/[intl-xx/]track/…` e `spotify:track:…`). Linhas repetidas e linhas que não são músicas ficam de fora e aparecem na contagem, e **nada do que você colou é acessado**: o endereço lido é montado só com o código de cada música. Limite: 10.000 músicas e 1 MB de texto.
- Cada música é lida na página pública dela, duas por vez e uma lista por vez, esperando mais quando o Spotify recusa (respeitando o `Retry-After`). Leva por volta de 0,7 s por música: 238 músicas, uns 3 minutos. Dá para pausar e cancelar durante a leitura. Se o Spotify bloquear 10 vezes seguidas, a leitura para e o resto fica para tentar de novo.
- O que já foi lido fica em `spotify_tracks.json`, na pasta de dados (`~/.cache/trackport`, ou a de `TRACKPORT_CACHE`): colar de novo lê só as músicas novas. O texto colado não é guardado.
- Música que não pôde ser lida aparece em **Não lidas**, com **Tentar de novo**, e **nunca** é tratada como removida.
- Para atualizar, clique em **Atualizar** na playlist e cole a lista **inteira** de novo: as novas são baixadas, e as que saíram da lista só saem da pasta da playlist depois que você confirmar (só no computador onde o TrackPort está aberto). Elas continuam em "Todas as músicas".

Versões anteriores guardavam as credenciais e o login do Spotify em `spotify_app.json` e `spotify_token.json`, na pasta de dados (`~/.cache/trackport`, ou a de `TRACKPORT_CACHE`). Na primeira vez que a versão nova abre, ela apaga esses dois arquivos, e só eles. As variáveis `SPOTIFY_*` do `.env` não são mais usadas e podem ser apagadas.

## Como funciona

```
link ─► lista de faixas ─► busca no YouTube Music ─► comparação ─► yt-dlp ─► ffmpeg (MP3) ─► mutagen (tags + capa)
                                      │                 │
                                      │                 └─ sem certeza ─► espera a sua escolha (Para conferir)
                                      └─ nada certo ─► busca no SoundCloud ─► mesma comparação
```

| Origem | Como a lista é lida |
|---|---|
| Spotify | Página pública `open.spotify.com/embed/…`, sem chave de API nem login. A capa de cada faixa vem do oEmbed público. Na lista colada, a página pública de cada música, montada só com o código dela |
| Deezer | API pública `api.deezer.com`, com paginação |
| YouTube / YouTube Music | `yt-dlp`, sem baixar nada para listar |

### O que cada serviço fornece

- **Spotify e Deezer** fornecem só os **dados da música**: título, artistas, álbum, duração, capa e códigos como o ISRC. O áudio nunca vem deles: vem do YouTube Music ou, quando ele não tem a música, do SoundCloud.
- **YouTube e YouTube Music**: o vídeo do link é o próprio áudio. O TrackPort baixa exatamente aquele vídeo, sem buscar outro.

### Como o áudio é escolhido

Para links do Spotify e do Deezer, o TrackPort busca a música no YouTube Music (primeiro nas músicas oficiais, depois nos vídeos) e compara cada resultado com os dados que a origem deu:

- as palavras do título, nos dois sentidos (palavras a mais ou a menos pesam), e os números do título;
- se o artista aparece, e principalmente se o **canal** é o do artista;
- a duração (a diferença conta em segundos);
- versões diferentes no resultado, como ao vivo, cover, karaokê, remix, slowed ou nightcore.

Só baixa sozinho um resultado **certo**: título quase igual, artista no canal e duração até 3 segundos de diferença. Nenhuma comparação é perfeita: ela reduz o risco de baixar a música errada, não o elimina. Por isso existe a troca de áudio, descrita abaixo.

O YouTube Music vem sempre primeiro. **Só quando ele não tem um resultado certo**, o TrackPort busca também no **SoundCloud** (pelo yt-dlp, sem conta e sem cookie) e compara cada faixa do mesmo jeito; ali, "publicado pelo artista" é quando o perfil que publicou a faixa é o do artista. Uma faixa certa do SoundCloud é baixada sozinha, no melhor formato que ele oferece; se alguma busca do YouTube Music falhou, ela vai para **Para conferir**, porque o áudio oficial pode estar na busca que falhou. A prévia de 30 segundos das faixas Go+ (só para assinantes) nunca é baixada: ela é recusada na busca e conferida de novo depois do download. Se o YouTube Music não responder, o TrackPort não decide nada pelo SoundCloud: a música falha e pode ser tentada de novo.

### Quando o TrackPort espera por você

Se nenhum resultado é certo, mas há opções parecidas (outro canal, alguns segundos de diferença, uma palavra a mais no título), a música **não é baixada** nem entra na biblioteca ou na playlist: ela fica **Para conferir**. As outras músicas da lista continuam normalmente. Em Downloads (no cartão do download, com ele ainda rodando também) e na Biblioteca (na playlist aberta) aparece o aviso "3 músicas esperam sua escolha" com o botão **Conferir**, e o menu lateral e a barra do celular mostram quantas esperam; músicas que sobraram de antes de reiniciar o programa também ficam alcançáveis em Downloads. A janela **Qual é o áudio certo?** mostra uma música por vez ("1 de 3"), com a música da sua playlist no topo e até 5 opções (com **Mostrar mais**, até 10), cada uma com o serviço de onde vem (YouTube Music ou SoundCloud), o canal ou o perfil que publicou, a duração, a diferença para a sua música e o motivo da dúvida. Dá para **Ouvir** (abre o áudio no YouTube Music ou no SoundCloud em outra aba e pausa o player), **Buscar com outras palavras** (nos dois serviços), **Colar outro link** (de um vídeo do YouTube ou de uma faixa do SoundCloud) ou **Decidir depois** (que nunca apaga a música da espera). O que você busca ou cola aparece sempre, além dessas opções, e os resultados recusados mostram o que não combina. Nenhuma opção vem marcada, e nada é baixado até você apertar **Usar este áudio**; depois disso a janela passa para a próxima música enquanto a anterior baixa. Se não aparece nada plausível em nenhum dos dois, a música é marcada como **não encontrada**; se todas as buscas falham (por exemplo, sem internet), ela falha, em vez de ser dada como não encontrada. A sua escolha é lembrada para essa música nos próximos downloads.

Uma música **não encontrada** ganha o botão **Escolher o áudio**, em Downloads (na lista do download) e na Biblioteca (no aviso das faixas que não foram baixadas, na playlist aberta). Ele abre a mesma janela, sem opções prontas: você busca com outras palavras ou cola um link, ouve e escolhe. O áudio escolhido é baixado, entra na playlist e fica lembrado como os outros.

Do SoundCloud, só são aceitos links de uma faixa, no formato `https://soundcloud.com/<artista>/<faixa>` (também com `www.` ou `m.`). Links com usuário, senha ou porta, de playlists (`/sets/`), de perfis, encurtados (`on.soundcloud.com`) e de outros endereços são recusados. O TrackPort nunca abre o link como foi colado: ele monta o endereço de novo só com o artista e a faixa.

Na linha de comando, o TrackPort não baixa essas músicas: no fim, mostra quantas e quais ficaram para conferir, e a escolha é feita na interface.

### Trocar o áudio de uma música

Uma música já baixada pode estar com o áudio errado (versão diferente, vídeo de outro artista). Como a troca apaga o áudio antigo, ela **só funciona no computador onde o TrackPort está aberto**: se você abri-lo para a rede (`--host` ou `--allow-host`), os outros aparelhos não veem essa opção. No menu da música, **Trocar áudio** abre a mesma janela para uma música só (o áudio atual aparece como "Áudio atual" e não pode ser escolhido), e deixa buscar à mão ou colar um link. **Detalhes** (no mesmo menu e no botão de informação de Tocando agora) mostra de onde veio a música e de onde veio o áudio, com atalhos para abrir os dois. Na hora de **Atualizar a playlist**, o TrackPort também avisa das músicas já baixadas cuja duração difere da da origem em mais de 3 segundos; você pode conferir ou dizer que "Está certa", e o aviso não volta enquanto o áudio daquele arquivo for o mesmo. O TrackPort nunca troca sozinho.

Antes de trocar, a tela avisa: **"O áudio atual será apagado quando o novo estiver pronto. Não será possível recuperá-lo."** É isso mesmo que acontece: a troca baixa e prepara o áudio novo antes de mexer em qualquer coisa. Depois, guarda o áudio antigo por um instante e troca, de uma vez só, "Todas as músicas" e cada pasta de playlist que tenha o **mesmo arquivo** (o mesmo link físico ou conteúdo idêntico). Um arquivo com o mesmo nome, mas diferente, não é tocado, e a tela diz em quais playlists isso aconteceu. Se algo falhar no meio, tudo volta ao áudio antigo. Título, artista, álbum, capa, letra, `.lrc`, nome do arquivo, favoritas, histórico e posição na playlist não mudam; o volume (ReplayGain) é medido de novo. No Windows, um MP3 tocando não pode ser substituído: por isso o player do TrackPort para a música e solta o arquivo antes de pedir a troca, e ela só volta a tocar depois que a troca termina (e nunca começa a tocar sozinha). Se outro programa estiver com o arquivo aberto, a troca para com o aviso "A música está em uso" e não muda nada; é só tentar de novo.

**Depois de uma troca conferida, o áudio antigo é apagado de vez** (não vai para a Lixeira, e o TrackPort não tem como recuperá-lo). Antes de trocar, o TrackPort confere se o MP3 novo abre e não ficou mais curto que o vídeo, e grava o arquivo no disco. Só apaga o antigo depois de conferir, pelos hashes, que todas as cópias trocadas são iguais ao novo; qualquer dúvida e o antigo **fica guardado** na pasta `.trackport-audios-antigos` da pasta das músicas (uma subpasta por troca), e a tela avisa. Você pode abri-la pelo botão da tela ou pela rota `POST /api/library/open-old-audios`, e apagá-la à mão quando quiser. O TrackPort tenta de novo a limpeza na próxima abertura; se o programa for fechado no meio de uma troca, ele desfaz a troca pela metade na abertura, só nas cópias que ainda têm exatamente o áudio novo (nunca recria uma música que você apagou e nunca sobrescreve outra coisa).

### O que fica gravado em cada arquivo

Além do título, artistas, álbum, número da faixa, capa e volume, o MP3 guarda tags próprias (`TXXX`), em três grupos separados:

| Grupo | Tags | Para quê |
|---|---|---|
| Identidade | `TRACKPORT_SPOTIFY`, `TRACKPORT_ISRC`, `TRACKPORT_VIDEO` (só quando a origem é o YouTube), `TRACKPORT_DURATION` | Saber se dois arquivos são a mesma gravação. O vídeo do áudio nunca entra aqui |
| Origem da música | `TRACKPORT_ORIGIN` (`spotify`, `deezer` ou `youtube`) e `TRACKPORT_ORIGIN_ID` | Mostrar de onde veio a música e abrir a página dela |
| Áudio baixado | `TRACKPORT_AUDIO_SERVICE` (`youtube_music` ou `soundcloud`), `TRACKPORT_AUDIO_VIDEO` (o vídeo, ou `artista/faixa` no SoundCloud), `_TITLE`, `_CHANNEL`, `_DURATION`, `_ARTIST_CHANNEL` (veio do canal ou do perfil do artista) e `_CHOSEN` (foi escolha sua) | Mostrar de onde veio o áudio e abri-lo no YouTube Music ou no SoundCloud. Arquivos sem `TRACKPORT_AUDIO_SERVICE`, de antes, contam como YouTube Music |

O MP3 **não** guarda o link que você colou nem parâmetros como `pt=` e `si=`: os endereços são montados só com os códigos, depois de conferidos. O link da playlist inteira fica só no `.trackport.json` da pasta dela, porque **Atualizar** precisa dele (uma playlist privada compartilhada pode depender do `pt=`). Se for compartilhar essa pasta, lembre que o link vai junto. Em **Detalhes da música** (menu da música ou botão em Tocando agora), a tela mostra "Música escolhida em…" e "Áudio baixado de…" com **Abrir** e **Trocar áudio**; em Downloads, as músicas concluídas ganham uma linha curta como "Áudio: YouTube Music · canal" ou "Áudio: SoundCloud · perfil".

**Músicas baixadas antes dessa versão não têm origem nem áudio registrados**: aparecem como "Não registrada". O TrackPort não adivinha nem busca isso sozinho; o áudio passa a ser registrado se você o trocar.

Mais detalhes em [docs/arquitetura.md](docs/arquitetura.md).

### Sobre a qualidade do áudio

A fonte do YouTube tem por volta de 130–160 kbps (Opus/AAC); a do SoundCloud costuma ser parecida ou menor (AAC ou MP3 de 128 kbps, conforme a faixa), e o TrackPort pega o melhor formato que ela oferecer. Converter para MP3 comprime o áudio de novo, com uma pequena perda que costuma ser difícil de notar. O padrão do TrackPort é **MP3 VBR V0** (~245 kbps), uma taxa maior que a da fonte, para essa perda ser pequena. O MP3 nunca fica melhor que a fonte. Converter com `--bitrate 320` só deixa o arquivo maior, sem ganho de qualidade; por isso o TrackPort não anuncia "320 kbps" nem promete som idêntico ao do serviço de origem.

## Solução de problemas

| Sintoma | O que fazer |
|---|---|
| `ffmpeg não encontrado no PATH` | Cole de novo a [linha de instalação](#instalação-com-uma-linha), que instala o ffmpeg, ou instale-o pelo gerenciador de pacotes do sistema, e abra um terminal novo. |
| Faixa marcada como `não encontrado` | Nenhum resultado parecido o bastante apareceu no YouTube Music nem no SoundCloud. O TrackPort não baixa um resultado só por ser o primeiro: com dúvida, a música fica **Para conferir** e espera a sua escolha; sem nenhuma opção plausível, fica como não encontrada. Use **Escolher o áudio** (em Downloads ou na Biblioteca) para buscar com outras palavras ou colar um link. Nenhuma comparação é perfeita: se uma música baixada estiver com o áudio errado, use **Trocar áudio**. |
| Música em `Para conferir` | O TrackPort achou opções, mas nenhuma certa. Use o botão **Conferir** na tela Downloads ou na Biblioteca e escolha uma opção (ou busque, ou cole o link de um vídeo do YouTube ou de uma faixa do SoundCloud); nada é baixado até lá. |
| `A música está em uso` ao trocar o áudio | No Windows, outro programa (ou o próprio player) está com o arquivo aberto. Pare a música e tente de novo; nada foi mudado. |
| Pasta `.trackport-audios-antigos` na pasta das músicas | Guarda o áudio antigo de uma troca que não pôde ser apagada com segurança (arquivo em uso, cópia que mudou, dúvida na conferência). O TrackPort tenta limpá-la de novo na próxima abertura; você também pode apagá-la quando tiver certeza de que o áudio novo está bom. |
| Erros do YouTube (`Sign in to confirm`, formatos ausentes, 403) | Atualize o yt-dlp: cole de novo a [linha de instalação](#instalação-com-uma-linha); no app do Windows, **Procurar atualização**; pelo código-fonte, `uv sync --upgrade-package yt-dlp`. Confira também se o Deno (ou Node 20+) está instalado. |
| Spotify com só 100 faixas ou sem álbum | É o limite da página pública do Spotify. Para trazer todas, cole a lista (veja [Lista colada](#lista-colada)). |
| `Sua playlist parece estar privada` | Deixe a playlist pública no Spotify até o download terminar; depois, pode voltar para privada. Ou cole a lista. |
| `As Músicas Curtidas são privadas` | O TrackPort não lê as Músicas Curtidas pelo link: cole a lista delas (veja [Lista colada](#lista-colada)). |
| `Isso parece o texto da página do Spotify` | Você copiou com `Ctrl+A` no Spotify aberto no navegador, que copia a página inteira, sem os links das músicas. Copie de novo no app do Spotify instalado no computador (veja [Lista colada](#lista-colada)). |
| `Cole a lista inteira de novo para atualizar esta playlist` | A playlist veio de uma lista colada: copie a lista de novo no app do Spotify instalado no computador e cole inteira. |
| Lista colada com músicas em **Não lidas** | O Spotify não respondeu por elas. Espere um pouco e use **Tentar de novo**; elas nunca são tiradas da playlist por isso. |
| `Interface não compilada` ao abrir (pelo código-fonte) | Instale o Node.js 20+ e rode `uv run trackport` de novo, ou compile à mão: `cd web`, `npm ci`, `npm run build`. |
| `O TrackPort abre com as telas anteriores` | A interface mudou, mas não deu para atualizá-la. O motivo aparece logo acima: sem Node.js 20+ ou internet, erro na compilação ou outro TrackPort aberto (feche-o). Resolva e abra de novo; as telas anteriores continuam funcionando. |

Não achou a resposta? [Abra uma issue](https://github.com/1Kibe/trackport/issues/new/choose).

## Desenvolvimento

```bash
uv sync                    # cria o ambiente com as dependências de desenvolvimento
uv run pytest              # testes (sem internet)
uv run ruff check          # lint
uv run ruff format         # formatação
```

A interface fica em `web/` (React, Vite e TypeScript). Para desenvolver com recarga automática, deixe a API rodando num terminal e o Vite em outro; ele repassa `/api` para a porta 8765:

```bash
uv run trackport --no-open   # API em 127.0.0.1:8765
cd web
npm ci
npm run dev                  # interface em http://localhost:5173
npm test                     # testes da interface
npm run build                # compila para src/trackport/web/static
```

### App do Windows

O instalador é montado pelo workflow [App do Windows](.github/workflows/windows.yml): em pull request que mexe em `packaging/windows/`, ele só monta e guarda como artefato; numa tag `v*` igual à versão do `pyproject.toml`, publica a release. Para montar no seu Windows:

```powershell
uv sync --extra desktop --group build
cd web; npm ci; npm run build; cd ..
# build\bin precisa ter ffmpeg.exe, ffprobe.exe (com as DLLs, se for a versão "shared") e deno.exe
uv run pyinstaller packaging/windows/trackport.spec --noconfirm   # dist\TrackPort\TrackPort.exe
iscc /DAppVersion=0.3.3 packaging\windows\trackport.iss           # dist\TrackPort-0.3.3-windows-x64.exe (Inno Setup 6)
```

O ícone (`src/trackport/assets/trackport.ico`) sai de `web/public/icon.svg` e, até 24 px, de `assets/brand/trackport-icon-mini.svg`: `node packaging/windows/make-icon.mjs`.

Veja o [guia de contribuição](CONTRIBUTING.md) e o [histórico de mudanças](CHANGELOG.md).

## Aviso legal

O TrackPort é uma ferramenta para uso pessoal. Use só com conteúdo que você tem direito de baixar; baixar do YouTube, Spotify ou Deezer pode violar os termos de uso desses serviços. O projeto não tem relação com nenhum deles.

## Licença

[MIT](LICENSE). Feito com [yt-dlp](https://github.com/yt-dlp/yt-dlp), [ytmusicapi](https://github.com/sigma67/ytmusicapi), [mutagen](https://github.com/quodlibet/mutagen) e [ffmpeg](https://ffmpeg.org).
