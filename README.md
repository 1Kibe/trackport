# playlist-dl

Baixa playlists, álbuns e faixas do **Spotify**, **Deezer** e **YouTube Music** em MP3 com título, artista, álbum, número da faixa e capa.

Usa só ferramentas open source: [yt-dlp](https://github.com/yt-dlp/yt-dlp), [ytmusicapi](https://github.com/sigma67/ytmusicapi), [mutagen](https://github.com/quodlibet/mutagen) e [ffmpeg](https://ffmpeg.org).

> Use só com conteúdo que você tem direito de baixar. Baixar do YouTube/Spotify/Deezer pode violar os termos de uso desses serviços.

## Como funciona

```
link ─► lista de faixas ─► busca no YouTube Music ─► yt-dlp ─► ffmpeg (MP3) ─► mutagen (tags + capa)
```

| Origem | Como a lista é lida |
|---|---|
| Spotify (padrão) | Página pública `open.spotify.com/embed/...` (`__NEXT_DATA__`), sem chave de API. Limite de ~100 faixas, sem álbum; a capa de cada faixa vem do oEmbed público |
| Spotify (API, opcional) | Spotify Web API: sem limite, com álbum/nº da faixa/ISRC. Com login: playlists privadas e Músicas Curtidas |
| Deezer | API pública `api.deezer.com`, com paginação |
| YouTube / YouTube Music | `yt-dlp` em modo flat |

O Spotify e o Deezer só fornecem os **metadados**. O áudio sempre vem do YouTube Music. Pra escolher a faixa, o script compara a duração e o artista e penaliza versões ao vivo, covers, karaokê, remix, etc.

### Sobre qualidade

A fonte do YouTube tem por volta de 130–160 kbps (Opus/AAC). O padrão aqui é **MP3 VBR V0** (~245 kbps), que já preserva tudo o que a fonte tem. Converter pra `--bitrate 320` só aumenta o arquivo, sem ganho de qualidade.

## Uso

### Docker (não precisa instalar nada no PC)

```bash
docker compose build
docker compose run --rm playlist-dl "https://open.spotify.com/playlist/..."
docker compose run --rm playlist-dl --list "https://www.deezer.com/br/playlist/..."
```

As músicas ficam em `./musicas/<nome da playlist>/`.

### Local

Precisa de Python 3.10+, `ffmpeg` no PATH e um runtime JS ([Deno](https://deno.com), Node ou Bun), que o yt-dlp usa pra lidar com o YouTube. O primeiro encontrado no PATH é usado, nessa ordem.

Linux/macOS:

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python playlist_dl.py "<link>" -o Downloads -j 4
```

Windows (PowerShell):

```powershell
winget install Gyan.FFmpeg DenoLand.Deno
py -3.12 -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python playlist_dl.py "<link>" -o Downloads -j 4
```

Opções:

| Flag | Padrão | Descrição |
|---|---|---|
| `-o`, `--out` | `Downloads` | pasta de saída |
| `-j`, `--jobs` | `4` | downloads em paralelo |
| `--bitrate` | `0` | `0` = VBR V0, ou `128/192/256/320` CBR |
| `--list` | — | só lista as faixas |

## Spotify API (opcional)

Sem credenciais, o Spotify é lido pela página embed pública. Com credenciais, a API passa a ser usada automaticamente.

1. Crie um app em <https://developer.spotify.com/dashboard>.
2. Cadastre a Redirect URI `http://127.0.0.1:8888/callback` (o Spotify não aceita `localhost`).
3. `cp .env.example .env` e preencha.

| Modo | Precisa de | Libera |
|---|---|---|
| App (client credentials) | `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` | playlists públicas, álbuns e faixas, sem limite e com metadados completos |
| Usuário (`--spotify-login`, PKCE) | `SPOTIFY_CLIENT_ID` | tudo acima + playlists privadas e **Músicas Curtidas** (link `liked` ou `open.spotify.com/collection/tracks`) |

```bash
python playlist_dl.py --spotify-login liked
python playlist_dl.py --spotify-login "https://open.spotify.com/playlist/<privada>"

# Docker: --service-ports libera a porta 8888 pro callback do login
docker compose run --rm --service-ports playlist-dl --spotify-login --no-browser liked
```

No primeiro login o link de autorização aparece no terminal (e abre no navegador, exceto com `--no-browser`). O token fica em `~/.cache/playlist-dl/spotify_token.json` (no Docker, em `./cache/`) e é renovado sozinho.

Flags: `--spotify-api` (exige a API), `--no-spotify-api` (força a embed), `--spotify-login`, `--no-browser`.

> Rodando no servidor (ex.: via SSH) e autorizando do teu PC: abra um túnel antes, `ssh -L 8888:127.0.0.1:8888 usuario@servidor`. Aí o callback em `127.0.0.1:8888` no teu navegador chega no container.

## Testes

Testes offline (sem rede): parsing do Spotify e do Deezer, escolha da faixa, e conversão + tags com um áudio gerado pelo ffmpeg.

```bash
python tests/test_offline.py
python tests/test_spotify_api.py   # API simulada + fluxo PKCE com callback local de verdade
```

## Roadmap

- [ ] Interface web (colar link pelo celular, acompanhar o progresso)
- [x] Spotify via API oficial (playlists privadas, Curtidas, mais de 100 faixas)
- [ ] Usar o ISRC (vindo da API) pra melhorar o matching no YouTube Music
- [ ] Cache de busca (não pesquisar de novo a mesma faixa)
- [ ] Opção de manter o áudio original (Opus/M4A) sem recodificar
- [ ] Exportar `.m3u` por playlist

## Licença

MIT
