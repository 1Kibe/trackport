# App para Android

Plano do TrackPort para Android: o que o app faz, como é montado e o que ainda está em aberto. Depois de pronto, este arquivo passa a descrever como o app funciona.

## O que é e por quê

O TrackPort inteiro rodando no celular, inclusive o download: colar um link do Spotify, Deezer ou YouTube Music e receber os MP3 com capa e tags no próprio aparelho, sem depender de um computador ligado.

O app é instalado à mão a partir do [Releases](https://github.com/1Kibe/trackport/releases), como o instalador do Windows, e tem um botão para se atualizar quando sai uma versão nova.

## Objetivos

- Baixar playlists, álbuns e faixas no celular, com o mesmo resultado do computador: MP3 VBR, tags ID3, capa, volume igualado (ReplayGain).
- A mesma interface do computador, em tela própria (sem navegador), adaptada ao celular.
- Funcionar offline para tocar a biblioteca; internet só para baixar.
- Download continuando com a tela apagada ou com o app em segundo plano.
- Player tocando com a tela apagada, com os controles na notificação e na tela de bloqueio.
- Músicas em `Música/TrackPort`, onde os outros players de música do celular também enxergam.
- Instalar e atualizar pelo Releases, com um botão "Atualizar" dentro do app.
- APK gerado pelo GitHub Actions a cada versão, como o do Windows.
- Uma base de código só: o mesmo servidor Python e a mesma interface do desktop.

## Fora desta versão

- Play Store (ela não aceita app que baixa do YouTube) e iPhone.
- Celulares de 32 bits (`armeabi-v7a`) e x86: só `arm64-v8a`, que cobre praticamente todos os celulares em uso. O Chaquopy só oferece Python 3.12+ em 64 bits.
- Modo rede (o celular servindo a interface para outros aparelhos).
- Escolher outra pasta para as músicas.
- Mini player em janela flutuante (Picture-in-Picture), widgets, Android Auto.

## Não pode acontecer

- Depender do computador ligado para baixar.
- Outro app do celular conseguir usar o servidor do TrackPort (ver [Segurança](#segurança)).
- Mandar dado da pessoa para qualquer lugar além dos serviços de música que ela usa.
- Quebrar ou complicar o TrackPort do computador.
- Prometer "320 kbps" na interface.

## O que o teste provou

Um APK descartável (branch `spike/android`) rodou num Redmi Note 12 com Android 15:

| Peça | Resultado |
|---|---|
| Python 3.13 no APK (Chaquopy 17.2) | Funciona, com yt-dlp, mutagen, requests e ytmusicapi |
| YouTube | O QuickJS resolve o desafio de JavaScript que o yt-dlp exige |
| Servidor do TrackPort (FastAPI + uvicorn) | Roda dentro do app; `/api/health` responde |
| pydantic | Não existe pydantic-core para Android. O pip escolhe o pydantic 1.10 (Python puro) e o FastAPI 0.125, o último que aceita essa versão. O TrackPort usa só `BaseModel` e `Field`, que funcionam igual nas duas |
| Interface em tela própria (WebView) | Abre com o fundo de seda, as abas e o player |
| ffmpeg de Linux comum (glibc, estático) | Roda pelo `adb shell`, mas dentro do app o Android o encerra (`SIGSYS`): o filtro de chamadas de sistema dos apps barra alguma chamada da glibc |
| ffmpeg compilado para Android | Roda dentro do app e converte para MP3: 3:33 de música, VBR ~264 kbps, 48 kHz |
| Executáveis no APK | Funcionam como `libXXX.so` na pasta de bibliotecas nativas (com `useLegacyPackaging`), a única de onde o Android 10+ deixa um app executar arquivos |

Também apareceram falhas intermitentes de DNS dentro do app, com uma VPN (Tailscale) ligada. Eram da rede: as consultas seguintes resolveram e o yt-dlp tenta de novo sozinho.

## Como é montado

```
┌──────────────────────── APK ────────────────────────┐
│ Activity (Kotlin)                                   │
│   WebView ── http://127.0.0.1:<porta> + token ──┐   │
│                                                 │   │
│ Serviço em primeiro plano (Kotlin)              │   │
│   Chaquopy: Python 3.13                         │   │
│     servidor do TrackPort (FastAPI + uvicorn) ◄─┘   │
│       yt-dlp ─► QuickJS (YouTube)                   │
│       ffmpeg (MP3 + ReplayGain) ─► Música/TrackPort │
│   notificação: download e player                    │
└─────────────────────────────────────────────────────┘
```

### Casca nativa

- **Kotlin**, num projeto Gradle novo em `android/`. O código do teste (Java, ID `app.trackport.spike`, chave de depuração) é descartado; não há instalação anterior para migrar.
- **Chaquopy 17.2**, Python 3.13, `minSdk 30` (Android 11), `targetSdk` atual, só `arm64-v8a`. Android 11 simplifica o acesso à pasta Música (ver [Músicas no celular](#músicas-no-celular)); abaixo disso o ganho de aparelhos é pequeno.
- **ID do app:** `app.trackport`. Fica fixo: trocar depois impede atualizar por cima.
- **Python:** o pacote `trackport` vem direto de `src/trackport` (sem cópia) e as dependências do `pyproject.toml`, com o FastAPI fixo em `<0.126` e o pydantic em `<2` só no Android.
- **Uma Activity** com o WebView em tela cheia. O WebView não passa por baixo das barras do sistema: a casca aplica as margens das barras (insets) e pinta a barra de status e a de navegação na cor do tema, que a interface informa pela ponte (como a barra de título do Windows).
- **Um serviço em primeiro plano** dono do Python e do servidor. Ele sobe com o app, fica vivo enquanto houver download ou música tocando e mostra a notificação exigida pelo Android (tipos `dataSync` para o download e `mediaPlayback` para o player). Assim o Android não mata o processo com a tela apagada; no Xiaomi e em outros, o app ainda pode pedir para sair da otimização de bateria.

### Modo Android no Python

- A casca não chama a linha de comando: chama um módulo novo, `trackport.android`, com tudo o que muda no celular. Ele recebe a pasta das músicas, a pasta interna do app, a pasta dos executáveis e o token, e sobe o servidor com `prepare(...)` numa porta livre escolhida na hora (a casca recebe a porta de volta).
- `prepare`/`create_app` ganham um parâmetro `android=True`, que liga o token obrigatório, as playlists por `.m3u8` e o QuickJS. Sem ele, nada muda no desktop.

### Ponte entre a interface e o Android

A interface já sabe quando está no app do Windows (`?desktop=1`) para esconder o que não faz sentido lá. No Android passa a existir o mesmo tipo de marca (`?android=1`) e um objeto `window.TrackPortAndroid` (JavaScript interface do WebView) com:

- `theme(name)`: cor das barras do sistema;
- `media(estado)`: título, artista, capa, tocando/pausado e posição, para a notificação do player e a tela de bloqueio; os botões da notificação voltam para a interface como eventos. Escondida e sem som por cerca de um minuto, a página fica congelada pelo WebView: o evento roda, mas o player só anda com ela visível. Por isso a casca deixa a página visível por 3 s a cada comando com a janela escondida; tocando, ela não congela de novo;
- `checkUpdate()` e `installUpdate()`: o botão "Atualizar";
- `share()`: receber links compartilhados (ver abaixo).

No app, a interface:

- usa os layouts de celular que ela já tem (abas embaixo, player compacto, Tocando agora em tela cheia); o trabalho é de ajuste, não de telas novas;
- não registra service worker (a interface vem dentro do APK, como no Windows);
- esconde "Abrir pasta", a escolha de pasta e o mini player em janela;
- troca "no seu computador" por "no celular" nos textos.

### Receber links pelo "Compartilhar"

O app aparece no menu "Compartilhar" do Android para links de texto. No Spotify, Deezer ou YouTube Music, "Compartilhar › TrackPort" abre o app com o link já colado na tela inicial, pronto para importar. É a forma natural de pegar um link no celular, onde copiar e colar é mais chato.

### Executáveis

- **ffmpeg próprio**, compilado no GitHub Actions com o NDK e guardado em cache (só recompila quando muda a versão do ffmpeg, do LAME ou do script): só o que o TrackPort usa. Isso inclui decodificar Opus, Vorbis, AAC e MP3 (WebM, MP4/M4A, Ogg), codificar MP3 com o LAME, gravar MP3, o filtro `ebur128` (ReplayGain) e ler capas. É um executável só, ligado apenas às bibliotecas do sistema, com licença LGPL (sem partes GPL), em uns poucos MB. O do youtubedl-android, usado no teste, puxa ~180 bibliotecas do Termux (~50 MB) e é GPL.
- **Sem ffprobe**: o TrackPort só usa o pós-processamento `FFmpegExtractAudio` do yt-dlp (as tags e a capa são gravadas pelo mutagen), e ele descobre o codec pelo próprio ffmpeg quando falta o ffprobe. Se algum caso precisar, o ffprobe sai do mesmo build.
- O LAME é LGPL e o ffmpeg com `--enable-libmp3lame` não exige `--enable-gpl`: o executável fica todo LGPL.
- **QuickJS-ng**: o binário oficial `qjs-linux-aarch64` (estático, musl), com versão e checksum fixos no workflow, como o Deno no Windows. Passou no teste.
- Os dois vão em `jniLibs/arm64-v8a/` como `libffmpeg.so` e `libqjs.so`. Na primeira execução o app cria links com os nomes `ffmpeg` e `qjs` numa pasta própria e põe essa pasta no `PATH` do Python.
- No TrackPort, `ytdlp.JS_RUNTIMES` passa a incluir o QuickJS quando houver o `qjs` (com o caminho explícito, que o yt-dlp aceita).

### Músicas no celular

- Pasta fixa: `Música/TrackPort` (`/storage/emulated/0/Music/TrackPort`); a versão de depuração usa `Música/TrackPort-Teste`, para nunca mexer na biblioteca de verdade. No Android 11+, o app cria e lê os próprios arquivos ali por caminho normal, sem permissão. Depois de criar, trocar ou apagar uma música, uma playlist ou uma letra, o app avisa o índice de músicas do Android (`MediaScannerConnection.scanFile`): sem isso, os outros players veem a música nova como pendente.
- A pasta Música só aceita áudio, `.m3u8` e `.lrc` (medido num Android 15: `.json`, `.tmp`, `.part`, `.webm` e arquivos sem extensão dão `EPERM`). Por isso o download acontece numa pasta da área interna do app e só o MP3 pronto é copiado para a biblioteca, com um nome oculto ao lado (`.trackport-novo-….mp3`) que depois vira o nome final, sem sobrescrever outro arquivo.
- Músicas e playlists ficam na pasta mesmo se o app for desinstalado. Ler as de uma instalação anterior, e decidir o que fazer com elas, depende de um teste ainda não feito; até lá o app não pede a permissão de ler áudio.
- Trocar o áudio de uma música e analisar o volume das músicas antigas ficam desligados no Android até os testes do celular para eles (o download já grava o volume).
- **Playlists:** o armazenamento compartilhado do Android não aceita links físicos, e hoje o TrackPort copiaria cada faixa para a pasta de cada playlist, ocupando o espaço de novo. No Android, cada playlist vira só o arquivo `.m3u8` (que os players de música abrem), com caminhos relativos para `Todas as músicas` (`../Todas as músicas/Faixa.mp3`), como já é hoje. A pasta da playlist guarda só esse arquivo.
- A leitura da biblioteca, no desktop e no Android, passa a montar a playlist pelo `.m3u8` quando a pasta não tem os MP3. Assim uma biblioteca copiada do celular para o computador abre normal, e a do computador (com links ou cópias) continua abrindo no celular. A forma de gravar no desktop não muda.
- As anotações que no computador ficam junto da biblioteca (favoritas, reproduções, fila Conferir, áudios confirmados e o `.trackport.json` de cada playlist) ficam na área interna do app, em `biblioteca/`, com os mesmos nomes e a mesma organização por pasta. Desinstalar o app ou limpar os dados dele apaga essas anotações, mas não as músicas. As configurações do app também ficam na pasta interna, que só ele lê.

### Segurança

No computador, o servidor em `127.0.0.1` só é alcançado pelo próprio usuário. No Android, qualquer outro app instalado também alcança `127.0.0.1`, e o Android trata os apps como estranhos entre si. Por isso:

- A cada abertura, a casca gera um token aleatório e o entrega ao Python e ao WebView (num cookie `HttpOnly` gravado pelo `CookieManager` antes de carregar a página).
- O servidor recusa qualquer pedido sem o token, inclusive os de áudio e capa. Isso vale só no modo Android; o desktop não muda.
- Não há login nem credenciais do Spotify: o app lê só o que é público (link da playlist ou lista colada), como no computador.
- O WebView carrega só o endereço do servidor. Links externos abrem no navegador do sistema, e a ponte JavaScript só responde a páginas do próprio servidor.
- Antes da primeira versão pública, revisão de segurança dessas superfícies novas (servidor exposto a outros apps, ponte JavaScript, instalação de atualizações).

### Atualizar

- O botão "Atualizar" consulta a última versão no Releases do GitHub (ignorando pré-lançamentos) e compara com a versão do app.
- Se houver versão nova, baixa o `TrackPort-<versão>-android.apk`, confere com o `TrackPort-<versão>-android.apk.sha256` publicado junto e abre o instalador do Android. Na primeira vez, o Android pede para liberar "instalar apps desta fonte" para o TrackPort; depois disso, só a confirmação da instalação.
- O checksum protege contra download corrompido. Contra uma versão adulterada, quem protege é a assinatura: o Android só instala por cima se o APK novo tiver a mesma chave do instalado.
- Os APKs são assinados sempre com a mesma chave, guardada nos segredos do environment `assinatura` do GitHub, que só os libera para tags `v*`. A assinatura roda num job à parte, num runner limpo, sem npm, pip nem Gradle, e confere o certificado contra `packaging/android/certificado-sha256.txt`. Sem a mesma chave o Android recusa atualizar por cima, e perder a chave obriga quem usa a desinstalar e instalar de novo, perdendo as configurações. Por isso a chave também fica guardada fora do GitHub. Quem cria a chave e cadastra os segredos é a pessoa dona do repositório, seguindo o passo a passo de `packaging/android/ASSINATURA.md`.

### Gerar o APK

- Workflow `android.yml`, irmão do `windows.yml`: roda ao publicar uma versão, à mão e nos PRs que mexem no app (nesses, só monta).
- Passos: compilar a interface (Node), compilar o ffmpeg com o NDK (com cache, menos na release), baixar o QuickJS com checksum, conferir o `gradle-wrapper.jar`, montar o APK de release com o Gradle e as dependências Python de `packaging/android/requirements.txt` (versão exata de todas, conferida no APK); depois, noutro job, assinar e anexar ao Release com o checksum. Num PR que mexe no app, só monta, sem assinar.
- `versionName` vem da versão do `pyproject.toml`; `versionCode` = `MAJOR × 10000 + MINOR × 100 + PATCH` (0.1.0 → 100), que sempre cresce de uma versão para a seguinte.
- Um aviso de licenças (`THIRD-PARTY.txt`) vai dentro do APK e fica acessível em Ajustes: Python, Chaquopy, ffmpeg e LAME (LGPL, com link para o código-fonte exato e o script de build), QuickJS, yt-dlp, entre outros.
- Não entra como verificação obrigatória da `main`: é lento e só faz sentido ao publicar. Os testes Python do que é específico do Android rodam no CI normal.

### Testes

- **Python** (no CI de sempre): playlists por `.m3u8` sem links físicos, token obrigatório no modo Android, lista de runtimes com o QuickJS e a remoção dos arquivos antigos do Spotify na abertura.
- **Interface:** o que some e o que muda de texto com `?android=1`.
- **No aparelho**, a cada versão, um roteiro manual: instalar por cima da anterior, baixar uma playlist, tocar com a tela apagada, compartilhar um link do Spotify, atualizar pelo botão.
- **Onde testar:** o Redmi Note 12 (Android 15) pelo cabo, e o emulador do Android 11 (o mínimo) e da versão mais nova, para o que não depende de fabricante.

### Pronto para a primeira versão quando

- baixar uma playlist inteira funciona com a tela apagada e com o app em segundo plano;
- a música continua tocando com a tela apagada, com controles na notificação;
- instalar uma versão nova por cima pelo botão "Atualizar" mantém biblioteca e configurações;
- outro app do celular não consegue usar o servidor (testado com um pedido sem o token);
- a revisão de segurança não deixou nada pendente.

Tempo de início e a otimização de bateria dos fabricantes podem ficar como problema conhecido, se não impedirem os itens acima.

## Abordagens consideradas

| Abordagem | Como seria | Por que não (ou sim) |
|---|---|---|
| **APK com o servidor Python atual dentro** (escolhida) | Chaquopy roda o mesmo servidor; a interface num WebView | Reaproveita quase todo o código; desktop e Android com uma base só. Riscos que o teste já derrubou: pydantic, YouTube, ffmpeg, executáveis |
| App nativo em Kotlin reescrevendo o motor | yt-dlp pelo youtubedl-android, lógica refeita em Kotlin | Duas versões de tudo para manter; o youtubedl-android ainda não resolve o runtime JavaScript do YouTube |
| Termux, sem APK próprio | O projeto atual instalado no Termux, interface no navegador | Instalação manual por terminal; não é "baixar o APK e usar" |
| App que só abre o TrackPort do PC | Interface do celular conversando com o PC pela rede | Depende do computador ligado, que é justamente o que não pode acontecer |

## Em aberto

- **Tamanho do APK:** o teste deu 79 MB, quase tudo do ffmpeg do Termux. Com o ffmpeg próprio a expectativa é bem menos; o número real sai do primeiro build.
- **Tempo de início:** quanto o Python leva para subir num celular mais simples, e se a interface precisa de uma tela de espera nativa enquanto isso.
- **Otimização de bateria do Xiaomi e de outros fabricantes:** se o serviço em primeiro plano basta ou se vale guiar a pessoa a liberar o app.
- **Player com a tela apagada:** o áudio continua dentro do WebView, com o serviço `mediaPlayback` mantendo o processo vivo. É a primeira coisa a validar no aparelho, porque é critério de pronto: se o WebView pausar o som em segundo plano, o plano B é tocar por um player nativo (Media3) comandado pela interface, o que aumenta bem o trabalho.
