<div align="center">

<img src="assets/brand/trackport-icon.svg" alt="" width="104" height="104">

# TrackPort

**Baixe playlists, álbuns e faixas do Spotify, Deezer e YouTube Music em MP3, com título, artista, álbum, número da faixa e capa.**

[![CI](https://github.com/1Kibe/trackport/actions/workflows/ci.yml/badge.svg)](https://github.com/1Kibe/trackport/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![Plataformas](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey)

</div>

---

TrackPort é um programa **livre e de código aberto** que roda no seu próprio computador. Você cola o link de uma playlist e ele monta uma pasta de MP3 organizada, com as tags e a capa de cada música. Não tem conta, assinatura, limite de faixas nem servidor de terceiros no meio.

Qualquer pessoa pode usar: basta clonar o repositório e rodar um comando, no Windows, no macOS ou no Linux.

> **Status:** em desenvolvimento ativo. Hoje o TrackPort funciona pela **linha de comando**. Uma **interface visual** (app web instalável, que abre com um comando) está a caminho; veja o [roadmap](#roadmap).

## Recursos

- **Spotify, Deezer e YouTube Music**: playlists, álbuns e faixas avulsas.
- **Sem chave de API** para começar. A API oficial do Spotify é opcional e libera playlists privadas, Músicas Curtidas e playlists com mais de 100 faixas.
- **Escolha cuidadosa da faixa**: compara duração, artista e título, e evita versões ao vivo, covers, karaokê, remix, 8D, slowed e afins quando a original não é uma delas. Se não achar a música certa, avisa em vez de baixar outra.
- **Tags completas** (ID3 v2.3): título, artistas, álbum, nº da faixa, ISRC e capa em alta resolução.
- **Downloads em paralelo**, uma pasta por playlist, e arquivos já baixados são pulados.
- **Roda local**, inclusive em Docker.

## Começo rápido

Você precisa de três coisas instaladas: o [uv](https://docs.astral.sh/uv/) (gerencia o Python e as dependências sozinho), o **ffmpeg** e um **runtime JavaScript** (Deno, Node.js 20+ ou Bun), que o yt-dlp usa para lidar com o YouTube.

<details open>
<summary><b>Windows</b> (PowerShell)</summary>

```powershell
winget install astral-sh.uv Gyan.FFmpeg DenoLand.Deno
```
</details>

<details>
<summary><b>macOS</b> (Homebrew)</summary>

```bash
brew install uv ffmpeg deno
```
</details>

<details>
<summary><b>Linux</b></summary>

```bash
# Debian/Ubuntu: ffmpeg pelo apt
sudo apt install ffmpeg
# uv e Deno pelos instaladores oficiais
curl -LsSf https://astral.sh/uv/install.sh | sh
curl -fsSL https://deno.land/install.sh | sh
```
Outras distribuições: instale `ffmpeg`, [uv](https://docs.astral.sh/uv/getting-started/installation/) e [Deno](https://docs.deno.com/runtime/getting_started/installation/) pelo gerenciador de pacotes da sua distro.
</details>

Depois, em qualquer sistema:

```bash
git clone https://github.com/1Kibe/trackport.git
cd trackport
uv run trackport "https://open.spotify.com/playlist/..."
```

Na primeira vez o uv baixa o Python certo e as dependências; depois é instantâneo. As músicas ficam em `Downloads/<nome da playlist>/`.

## Uso

```bash
uv run trackport <link> [<link> ...] [opções]
```

| Opção | Padrão | Descrição |
|---|---|---|
| `-o`, `--out` | `Downloads` | pasta de saída |
| `-j`, `--jobs` | `4` | downloads em paralelo |
| `--bitrate` | `0` | `0` = MP3 VBR V0 (~245 kbps, recomendado) ou `128`/`192`/`256`/`320` CBR |
| `--list` | — | só lista as faixas, sem baixar |
| `--version` | — | mostra a versão |

Exemplos:

```bash
# só ver o que tem na playlist
uv run trackport --list "https://www.deezer.com/br/playlist/5207214368"

# várias de uma vez, em outra pasta
uv run trackport -o ~/Música "https://music.youtube.com/playlist?list=..." "https://open.spotify.com/album/..."
```

Links aceitos:

| Serviço | Formatos |
|---|---|
| Spotify | `open.spotify.com/playlist/…`, `/album/…`, `/track/…` (com ou sem `intl-xx/`) e `liked` (Músicas Curtidas, exige login) |
| Deezer | `deezer.com/[xx/]playlist/…`, `/album/…`, `/track/…` e links curtos `link.deezer.com/…` |
| YouTube / YouTube Music | `youtube.com/playlist?list=…`, `music.youtube.com/playlist?list=…`, `watch?v=…`, `youtu.be/…` |

### Docker

Não precisa instalar Python, ffmpeg nem Deno, só o Docker:

```bash
docker compose build
docker compose run --rm trackport "https://open.spotify.com/playlist/..."
docker compose run --rm trackport --list "https://www.deezer.com/br/playlist/..."
```

As músicas ficam em `./musicas/<nome da playlist>/`.

## Spotify API (opcional)

Sem credenciais, o Spotify é lido pela página pública de incorporação (embed), que traz até ~100 faixas e não informa o álbum. Com credenciais, a API oficial passa a ser usada automaticamente:

1. Crie um app em <https://developer.spotify.com/dashboard>.
2. Cadastre a Redirect URI `http://127.0.0.1:8888/callback` (o Spotify não aceita `localhost`).
3. Copie `.env.example` para `.env` e preencha.

| Modo | Precisa de | Libera |
|---|---|---|
| App (client credentials) | `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` | playlists públicas, álbuns e faixas, sem limite e com metadados completos |
| Usuário (`--spotify-login`, PKCE) | `SPOTIFY_CLIENT_ID` | tudo acima + playlists privadas e **Músicas Curtidas** |

```bash
uv run trackport --spotify-login liked
uv run trackport --spotify-login "https://open.spotify.com/playlist/<privada>"

# Docker: --service-ports libera a porta 8888 para o retorno do login
docker compose run --rm --service-ports trackport --spotify-login --no-browser liked
```

No primeiro login o link de autorização aparece no terminal (e abre no navegador, exceto com `--no-browser`). O token fica em `~/.cache/trackport/spotify_token.json` (no Docker, em `./cache/`), legível só pelo seu usuário, e é renovado sozinho.

> Rodando num servidor via SSH e autorizando pelo navegador do seu PC? Abra um túnel antes: `ssh -L 8888:127.0.0.1:8888 usuario@servidor`.

## Como funciona

```
link ─► lista de faixas ─► busca no YouTube Music ─► yt-dlp ─► ffmpeg (MP3) ─► mutagen (tags + capa)
```

| Origem | Como a lista é lida |
|---|---|
| Spotify (padrão) | Página pública `open.spotify.com/embed/…`, sem chave de API. A capa de cada faixa vem do oEmbed público |
| Spotify (API) | Spotify Web API, sem limite e com álbum, nº da faixa e ISRC |
| Deezer | API pública `api.deezer.com`, com paginação |
| YouTube / YouTube Music | `yt-dlp`, sem baixar nada para listar |

O Spotify e o Deezer fornecem só os **metadados**; o áudio sempre vem do YouTube Music. Detalhes em [docs/arquitetura.md](docs/arquitetura.md).

### Sobre a qualidade do áudio

A fonte do YouTube tem por volta de 130–160 kbps (Opus/AAC). O padrão do TrackPort é **MP3 VBR V0** (~245 kbps), que já preserva tudo o que a fonte tem. Converter com `--bitrate 320` só deixa o arquivo maior, sem ganho de qualidade; por isso o TrackPort não anuncia "320 kbps".

## Solução de problemas

| Sintoma | O que fazer |
|---|---|
| `ffmpeg não encontrado no PATH` | Instale o ffmpeg (veja o [começo rápido](#começo-rápido)) e abra um terminal novo. |
| Faixa marcada como `não encontrado` | A música não foi achada no YouTube Music com segurança. O TrackPort prefere pular a baixar a música errada. |
| Erros do YouTube (`Sign in to confirm`, formatos ausentes, 403) | Atualize o yt-dlp: `uv sync --upgrade-package yt-dlp`. Confira também se o Deno (ou Node 20+) está instalado. |
| Spotify com só 100 faixas ou sem álbum | Limite da página pública. Configure a [Spotify API](#spotify-api-opcional). |

Não achou a resposta? [Abra uma issue](https://github.com/1Kibe/trackport/issues/new/choose).

## Desenvolvimento

```bash
uv sync                    # cria o ambiente com as dependências de desenvolvimento
uv run pytest              # testes (sem internet)
uv run ruff check          # lint
uv run ruff format         # formatação
```

Veja o [guia de contribuição](CONTRIBUTING.md) e o [histórico de mudanças](CHANGELOG.md).

## Roadmap

- [x] Linha de comando com Spotify, Deezer e YouTube Music
- [x] Spotify via API oficial (playlists privadas, Curtidas, mais de 100 faixas)
- [ ] **Interface visual**: app web local, instalável como app (PWA) no Windows, macOS e Linux, que abre com um único comando
- [ ] Progresso por faixa em tempo real, prévia e download da pasta pela interface
- [ ] Executáveis prontos para Windows, macOS e Linux, sem precisar instalar Python
- [ ] Usar o ISRC para melhorar a escolha da faixa
- [ ] Cache de busca, para não procurar a mesma faixa de novo
- [ ] Opção de manter o áudio original (Opus/M4A) sem recodificar
- [ ] Exportar `.m3u` por playlist

## Aviso legal

O TrackPort é uma ferramenta para uso pessoal. Use só com conteúdo que você tem direito de baixar; baixar do YouTube, Spotify ou Deezer pode violar os termos de uso desses serviços. O projeto não tem relação com nenhum deles.

## Licença

[MIT](LICENSE). Feito com [yt-dlp](https://github.com/yt-dlp/yt-dlp), [ytmusicapi](https://github.com/sigma67/ytmusicapi), [mutagen](https://github.com/quodlibet/mutagen) e [ffmpeg](https://ffmpeg.org).
