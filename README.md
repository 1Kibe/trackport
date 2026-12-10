<div align="center">

**English** · [Português](README.pt-BR.md)

<img src="assets/brand/trackport-icon.svg" alt="" width="104" height="104">

# TrackPort

**Your music, back to you.**

Paste a Spotify, Deezer or YouTube Music playlist link and get a folder of MP3s with cover art and tags.<br>
Free, open source, no account and no one else's server in between.

<p>
<a href="https://github.com/1Kibe/trackport/releases/latest"><img src="https://img.shields.io/github/v/release/1Kibe/trackport?label=version&labelColor=1e1e2e&color=313244" alt="Version"></a>
<a href="https://github.com/1Kibe/trackport/releases"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2F1kibe.github.io%2Ftrackport%2Fselos%2Fdownloads.json&labelColor=1e1e2e&color=313244" alt="Downloads of the Windows installer and the APK"></a>
<a href="https://github.com/1Kibe/trackport/stargazers"><img src="https://img.shields.io/github/stars/1Kibe/trackport?style=flat&label=stars&labelColor=1e1e2e&color=313244" alt="Stars"></a>
<img src="https://img.shields.io/badge/Windows%20%C2%B7%20Android%20%C2%B7%20macOS%20%C2%B7%20Linux-313244?labelColor=1e1e2e" alt="Windows, Android, macOS and Linux">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-313244?labelColor=1e1e2e" alt="MIT license"></a>
</p>

**[Website](https://1kibe.github.io/trackport/)** · **[Install](#install)** · **[Full guide](docs/guia.md)** (in Portuguese)

<a href="https://1kibe.github.io/trackport/"><img src="docs/imagens/apresentacao.webp" alt="TrackPort demo: a playlist link turns into covers, the songs download, each MP3 shows its cover, tags and audio, the cover melts into the silk with the CD spinning, each song paints the background, and the equalizer and background colors change"></a>

<img src="docs/imagens/celular-1-inicio.webp" width="32%" alt="TrackPort on a phone, Home screen: paste a link and the whole playlist becomes MP3s with cover art and tags">
<img src="docs/imagens/celular-2-biblioteca.webp" width="32%" alt="TrackPort on a phone, Library screen: Favorites, the playlists and every downloaded song, organized by playlist">
<img src="docs/imagens/celular-3-tocando.webp" width="32%" alt="TrackPort on a phone, Now playing: the CD with the cover, lyrics from two sources, the 6-band equalizer and the format badge">

<img src="docs/imagens/celular-pasta.webp" width="97%" alt="From streaming to your folder: playlists, albums and songs from Spotify, Deezer and YouTube Music become MP3s in Music/TrackPort, each song stored once in All songs and each playlist with its own .m3u8">

</div>

> [!TIP]
> Only download TrackPort from this repository's [releases page](https://github.com/1Kibe/trackport/releases) or from the [website](https://1kibe.github.io/trackport/). Copies from anywhere else may have been tampered with.

---

## Install

### Windows

1. Download the [installer](https://github.com/1Kibe/trackport/releases/latest/download/TrackPort-windows-x64.exe) and open it.
2. If you see **"Windows protected your PC"**, click **More info** and then **Run anyway**. The warning shows up because the installer isn't digitally signed yet.
3. Done. TrackPort is in the Start menu and comes with everything it needs: no admin rights, Python or ffmpeg required.

Or with [Scoop](https://scoop.sh), which keeps it up to date with `scoop update trackport`:

```powershell
scoop bucket add 1kibe https://github.com/1Kibe/scoop-bucket
scoop install 1kibe/trackport
```

### Android

1. On your phone, open the [latest release](https://github.com/1Kibe/trackport/releases/latest) and download `TrackPort-<version>-android.apk`.
2. Open the file. Android asks you to allow installs from your browser: allow it (you can turn it off afterwards).
3. Done. Your songs go to `Music/TrackPort`, where the phone's other music players can see them too.

Requires Android 11 or newer on a 64-bit phone, like almost every phone today.

### macOS and Linux

Paste this in the Terminal:

```bash
curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh
```

On Windows, the same install from PowerShell:

```powershell
irm https://1kibe.github.io/trackport/instalar.ps1 | iex
```

The line installs whatever is missing (uv and ffmpeg), downloads the latest TrackPort release and checks its SHA-256 before installing. Then `trackport` opens the interface in your browser. See [what the line does](docs/guia.md#instalação-com-uma-linha) (in Portuguese).

TrackPort is also on [PyPI](https://pypi.org/project/trackport/), if you already have [uv](https://docs.astral.sh/uv/) and ffmpeg: `uv tool install trackport --with "yt-dlp[deno]"`.

### Updating

The app tells you when a new version is out. On Windows, **Configurações > Geral > Procurar atualização** (Settings > General > Check for updates; on Android, **Configurações > Sistema > Procurar atualização**) downloads, verifies and installs it over the old one, without losing anything. If you installed with the line, TrackPort lets you know in the terminal and in the interface, with the line to copy: paste the same line again.

---

## Usage

1. **Paste the link** to a playlist, album or song on the **Início** (Home) screen.
2. **Follow** each track as it downloads. You can pause, resume and cancel.
3. **Listen** in the **Biblioteca** (Library), with a queue, synced lyrics and the spinning CD on **Tocando agora** (Now playing).

| Service | What you can download |
|---|---|
| Spotify | Public playlists (up to 100 songs from the link), albums and songs. Bigger or private playlists, or your Liked Songs: [paste the list](#big-or-private-playlists-and-liked-songs-on-spotify). |
| Deezer | Playlists, albums, songs and the favorites of a public profile. |
| YouTube Music | Playlists, albums, videos and Shorts. |

### Big or private playlists and Liked Songs on Spotify

1. In the **Spotify desktop app**, open the list and click a song, on an empty spot of its row.
2. Press `Ctrl+A` and `Ctrl+C` (on a Mac, `⌘A` and `⌘C`).
3. Paste it into TrackPort, name the playlist and confirm.

On a phone, send the list to yourself in a message and paste it into the app. It doesn't work from the Spotify website: there, `Ctrl+A` copies the page, without the song links.

---

## FAQ

**Is the app in English?**

Not yet: the interface is in Portuguese for now. Help with translations is welcome, [open an issue](https://github.com/1Kibe/trackport/issues/new/choose) to get started.

**Do I need an account or a login?**

No. TrackPort only reads the services' public pages. It never asks for a password, has no account of its own and runs entirely on your computer or phone.

**Where does the audio come from? Is the quality good?**

Spotify and Deezer only provide the song's details: title, artist, album and cover. The audio comes from YouTube Music or, when it doesn't have the song, from SoundCloud. The MP3 is encoded at VBR V0 (~245 kbps), above the source, which sits around 130 to 160 kbps. It can never sound better than the source, which is why TrackPort doesn't promise "320 kbps".

**What if I get the wrong song?**

TrackPort only downloads on its own when the title, artist and duration match. When in doubt, the song waits in **Para conferir** (To review) for you to choose. If a song you already downloaded came out wrong, use **Trocar áudio** (Change audio) in its menu.

**Where are my songs?**

In your system's Music folder, under `TrackPort/` (you can change it in **Configurações**). Each song is stored once in `Todas as músicas` (All songs), and each playlist gets a folder with its tracks and a `.m3u8` list, without taking up space twice.

**The playlist changed. Do I have to download everything again?**

No. In the Library, open the playlist and click **Atualizar** (Update): only the new songs are downloaded. For songs that were removed, TrackPort asks before taking them out of the playlist folder, and they stay in `Todas as músicas`.

**YouTube gave me an error ("Sign in to confirm", 403).**

Update TrackPort: the bundled yt-dlp keeps up with YouTube's changes. Other errors and how to fix them are in [troubleshooting](docs/guia.md#solução-de-problemas) (in Portuguese).

**Why isn't it on the Play Store?**

The Play Store doesn't accept apps that download from YouTube.

---

## For developers

Running from source, tests and the Windows build are in [docs/desenvolvimento.md](docs/desenvolvimento.md), and how TrackPort works inside is in [docs/arquitetura.md](docs/arquitetura.md). Want to help? Read the [contributing guide](CONTRIBUTING.md). These docs are in Portuguese for now. Found a bug? [Open an issue](https://github.com/1Kibe/trackport/issues/new/choose) with the version, your system and what happened.

---

## Legal notice

TrackPort is a tool for personal use and is not affiliated with Spotify, Deezer, YouTube or SoundCloud. It doesn't host or distribute music: it looks each song up on those services when you ask. Only use it with content you have the right to download; downloading from these services may violate their terms of use.

## Built with

[yt-dlp](https://github.com/yt-dlp/yt-dlp), [ytmusicapi](https://github.com/sigma67/ytmusicapi), [mutagen](https://github.com/quodlibet/mutagen), [ffmpeg](https://ffmpeg.org) and lyrics from [LRCLIB](https://lrclib.net). Code under the [MIT](LICENSE) license.

---

## Star History

<a href="https://www.star-history.com/?repos=1kibe%2Ftrackport&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&legend=top-left" />
   <img alt="TrackPort stars over time" src="https://api.star-history.com/chart?repos=1kibe/trackport&type=date&legend=top-left" />
 </picture>
</a>

<div align="center">
  <sub>If TrackPort helped you, leave a star on the repository. It helps a lot!</sub>
</div>
