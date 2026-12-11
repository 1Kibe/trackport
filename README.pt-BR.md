<div align="center">

[English](README.md) · **Português**

<img src="assets/brand/trackport-icon.svg" alt="" width="104" height="104">

# TrackPort

**Sua música, de volta pra você.**

Cole o link de uma playlist do Spotify, do Deezer ou do YouTube Music e receba uma pasta de MP3 com capa e tags.<br>
Livre, de código aberto, sem conta e sem servidor de ninguém no meio.

<p>
<a href="https://github.com/1Kibe/trackport/releases/latest"><img src="https://img.shields.io/github/v/release/1Kibe/trackport?label=vers%C3%A3o&labelColor=1e1e2e&color=313244" alt="Versão"></a>
<a href="https://github.com/1Kibe/trackport/releases"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2F1kibe.github.io%2Ftrackport%2Fselos%2Fdownloads.json&labelColor=1e1e2e&color=313244" alt="Downloads do instalador do Windows, do APK e da instalação de uma linha"></a>
<a href="https://github.com/1Kibe/trackport/stargazers"><img src="https://img.shields.io/github/stars/1Kibe/trackport?style=flat&label=estrelas&labelColor=1e1e2e&color=313244" alt="Estrelas"></a>
<img src="https://img.shields.io/badge/Windows%20%C2%B7%20Android%20%C2%B7%20macOS%20%C2%B7%20Linux-313244?labelColor=1e1e2e" alt="Windows, Android, macOS e Linux">
<a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-313244?labelColor=1e1e2e" alt="Licença MIT"></a>
</p>

**[Site](https://1kibe.github.io/trackport/)** · **[Como instalar](#como-instalar)** · **[Guia completo](docs/guia.md)**

<a href="https://1kibe.github.io/trackport/"><img src="docs/imagens/apresentacao.webp" alt="Apresentação do TrackPort: o link de uma playlist vira capas, as músicas baixam, cada MP3 mostra capa, tags e áudio, a capa se desfaz na seda com o CD girando, cada música pinta o fundo, e o equalizador e as cores do fundo mudam"></a>

<img src="docs/imagens/celular-1-inicio.webp" width="32%" alt="TrackPort no celular, tela Início: cole um link e a playlist inteira vira MP3, com capa e tags">
<img src="docs/imagens/celular-2-biblioteca.webp" width="32%" alt="TrackPort no celular, tela Biblioteca: Favoritas, as playlists e todas as músicas baixadas, organizadas por playlist">
<img src="docs/imagens/celular-3-tocando.webp" width="32%" alt="TrackPort no celular, Tocando agora: o CD com a capa, a letra buscada em duas fontes, o equalizador de 6 faixas e o selo do formato">

<img src="docs/imagens/celular-pasta.webp" width="97%" alt="Do streaming para a sua pasta: playlists, álbuns e músicas do Spotify, do Deezer e do YouTube Music viram MP3 em Música/TrackPort, cada música uma vez só em Todas as músicas e cada playlist com a sua .m3u8">

</div>

> [!TIP]
> Baixe o TrackPort só pela [página de versões](https://github.com/1Kibe/trackport/releases) deste repositório ou pelo [site](https://1kibe.github.io/trackport/). Cópias de outros lugares podem vir alteradas.

---

## Como instalar

### Windows

1. Baixe o [instalador](https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-windows-x64.exe) e abra.
2. Se aparecer **"O Windows protegeu o computador"**, clique em **Mais informações** e em **Executar assim mesmo**. O aviso aparece porque o instalador ainda não tem assinatura digital.
3. Pronto. O TrackPort fica no menu Iniciar e já traz tudo junto: não precisa de administrador, Python nem ffmpeg.

Ou pelo [Scoop](https://scoop.sh), que mantém atualizado com `scoop update trackport`:

```powershell
scoop bucket add 1kibe https://github.com/1Kibe/scoop-bucket
scoop install 1kibe/trackport
```

### Android

1. No celular, baixe o [APK](https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-android.apk).
2. Abra o arquivo. O Android pede para liberar instalações pelo navegador: aceite (dá para desligar depois).
3. Pronto. As músicas ficam em `Música/TrackPort`, onde os outros players do celular também enxergam.

Precisa de Android 11 ou mais novo, num celular de 64 bits, como quase todos os de hoje.

### macOS e Linux

Cole no Terminal:

```bash
curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh
```

No Windows, a mesma instalação pelo PowerShell:

```powershell
irm https://1kibe.github.io/trackport/instalar.ps1 | iex
```

A linha instala o que faltar (uv e ffmpeg), baixa o TrackPort da última versão e confere o SHA-256 antes de instalar. Depois, `trackport` abre a interface no navegador. Veja [o que a linha faz](docs/guia.md#instalação-com-uma-linha).

O TrackPort também está no [PyPI](https://pypi.org/project/trackport/), para quem já tem o [uv](https://docs.astral.sh/uv/) e o ffmpeg: `uv tool install trackport --with "yt-dlp[deno]"`.

### Atualizar

O app avisa quando sai versão nova. No Windows, **Configurações > Geral > Procurar atualização** (no Android, **Configurações > Sistema > Procurar atualização**) baixa, confere e instala por cima, sem perder nada. Pela linha, o TrackPort avisa no terminal e na interface, com a linha para copiar: cole a mesma linha de novo.

---

## Como usar

1. **Cole o link** de uma playlist, de um álbum ou de uma música no Início.
2. **Acompanhe** o download de cada faixa. Dá para pausar, continuar e cancelar.
3. **Ouça** na Biblioteca, com fila, letras sincronizadas e o CD girando no Tocando agora.

| Serviço | O que dá para baixar |
|---|---|
| Spotify | Playlists públicas (até 100 músicas pelo link), álbuns e músicas. Playlist maior, privada ou as Curtidas: [cole a lista](#playlist-grande-privada-ou-curtidas-do-spotify). |
| Deezer | Playlists, álbuns, músicas e as favoritas de um perfil público. |
| YouTube Music | Playlists, álbuns, vídeos e Shorts. |

### Playlist grande, privada ou Curtidas do Spotify

1. No **app do Spotify instalado no computador**, abra a lista e clique numa música, num espaço vazio da linha.
2. Aperte `Ctrl+A` e `Ctrl+C` (no Mac, `⌘A` e `⌘C`).
3. Cole no TrackPort, dê um nome à playlist e confirme.

No celular, mande a lista para você por mensagem e cole no app. Pelo site do Spotify não funciona: lá o `Ctrl+A` copia a página, sem os links das músicas.

---

## Perguntas frequentes

**Preciso de conta ou de login?**

Não. O TrackPort lê só as páginas públicas dos serviços. Ele não pede senha de nenhum deles, não tem conta própria e roda inteiro no seu computador ou celular.

**De onde vem o áudio? A qualidade é boa?**

O Spotify e o Deezer dão só os dados da música: título, artista, álbum e capa. O áudio vem do YouTube Music ou, quando ele não tem a música, do SoundCloud. O MP3 sai em VBR V0 (~245 kbps), acima da fonte, que fica por volta de 130 a 160 kbps. Ele nunca fica melhor que a fonte, por isso o TrackPort não promete "320 kbps".

**E se vier a música errada?**

O TrackPort só baixa sozinho quando o título, o artista e a duração batem. Na dúvida, a música fica em **Para conferir** e espera você escolher. Se uma música já baixada veio errada, use **Trocar áudio** no menu dela.

**Onde ficam as músicas?**

Na pasta Músicas do sistema, em `TrackPort/` (dá para trocar em Configurações). Cada música fica uma vez só em `Todas as músicas`, e cada playlist ganha uma pasta com as faixas dela e uma lista `.m3u8`, sem ocupar espaço duas vezes.

**A playlist mudou. Preciso baixar tudo de novo?**

Não. Na Biblioteca, abra a playlist e clique em **Atualizar**: só as músicas novas são baixadas. Para as que saíram, o TrackPort pergunta antes de tirá-las da pasta da playlist, e elas continuam em `Todas as músicas`.

**O YouTube deu erro ("Sign in to confirm", 403).**

Atualize o TrackPort: o yt-dlp, que vem dentro dele, acompanha as mudanças do YouTube. Outros erros e o que fazer estão em [solução de problemas](docs/guia.md#solução-de-problemas).

**Por que não está na Play Store?**

A Play Store não aceita apps que baixam do YouTube.

---

## Para quem programa

Rodar pelo código-fonte, testes e o build do app do Windows estão em [docs/desenvolvimento.md](docs/desenvolvimento.md), e como o TrackPort funciona por dentro, em [docs/arquitetura.md](docs/arquitetura.md). Quer ajudar? Leia o [guia de contribuição](CONTRIBUTING.md). Achou um bug? [Abra uma issue](https://github.com/1Kibe/trackport/issues/new/choose) com a versão, o sistema e o que aconteceu.

---

## Aviso legal

O TrackPort é uma ferramenta para uso pessoal e não tem relação com o Spotify, o Deezer, o YouTube nem o SoundCloud. Ele não hospeda nem distribui músicas: busca cada uma nesses serviços quando você pede. Use só com conteúdo que você tem direito de baixar; baixar desses serviços pode violar os termos de uso deles.

## Feito com

[yt-dlp](https://github.com/yt-dlp/yt-dlp), [ytmusicapi](https://github.com/sigma67/ytmusicapi), [mutagen](https://github.com/quodlibet/mutagen), [ffmpeg](https://ffmpeg.org) e as letras do [LRCLIB](https://lrclib.net). Código sob a licença [MIT](LICENSE).

---

## Star History

<a href="https://www.star-history.com/?repos=1kibe%2Ftrackport&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&legend=top-left" />
   <img alt="Gráfico de estrelas do TrackPort ao longo do tempo" src="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&legend=top-left" />
 </picture>
</a>

<div align="center">
  <sub>Se o TrackPort te ajudou, deixe uma estrela no repositório. Ajuda muito!</sub>
</div>
