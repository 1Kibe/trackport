#!/usr/bin/env python3
"""
playlist-dl — versão aberta do "Playlist Converter Pro".

Mesmo pipeline que o programa deles usa por dentro:
  1. lê a lista de faixas (Spotify via Web API — opcional — ou página embed,
     Deezer via API pública, YouTube Music via yt-dlp)
  2. procura cada faixa no YouTube Music (ytmusicapi), escolhendo pela duração
  3. baixa o áudio com yt-dlp
  4. converte para MP3 com ffmpeg
  5. grava tags ID3 + capa com mutagen

Uso:
  python playlist_dl.py <link> [<link> ...] [-o pasta] [-j 4] [--bitrate 0|128|192|256|320]

Use só com conteúdo que você tem direito de baixar.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import re
import shutil
import sys
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

import requests

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36"}

# O yt-dlp precisa de um runtime JS pro YouTube e, por padrão, só habilita o deno.
# Habilitando os outros, ele usa o primeiro que achar no PATH (na ordem abaixo).
JS_RUNTIMES = ("deno", "node", "bun")


def ydl_opts(**extra) -> dict:
    return {"js_runtimes": {rt: {} for rt in JS_RUNTIMES}, **extra}


# ─────────────────────────── modelo ───────────────────────────

@dataclass
class Track:
    title: str
    artists: list[str]
    album: str = ""
    duration: int = 0          # segundos
    cover_url: str = ""
    track_no: int | None = None
    isrc: str = ""
    video_id: str = ""         # preenchido quando a origem já é YouTube
    spotify_id: str = ""       # embed de playlist não traz capa: buscada por faixa no download

    @property
    def artist(self) -> str:
        return ", ".join(self.artists)


@dataclass
class Collection:
    name: str
    tracks: list[Track] = field(default_factory=list)


# ─────────────────────────── utilidades ───────────────────────────

_BAD = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def safe_name(s: str, limit: int = 120) -> str:
    s = _BAD.sub("_", s).strip().rstrip(".")
    return (s or "sem_nome")[:limit]


def get(url: str, **kw) -> requests.Response:
    r = requests.get(url, headers=UA, timeout=20, **kw)
    r.raise_for_status()
    return r


def find_key(obj, key):
    """Busca recursiva por uma chave num JSON aninhado."""
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        for v in obj.values():
            hit = find_key(v, key)
            if hit is not None:
                return hit
    elif isinstance(obj, list):
        for v in obj:
            hit = find_key(v, key)
            if hit is not None:
                return hit
    return None


# ─────────────────────────── fontes ───────────────────────────

SPOTIFY_RE = re.compile(r"open\.spotify\.com/(?:intl-\w+/)?(playlist|album|track)/([A-Za-z0-9]+)")
SPOTIFY_LIKED_RE = re.compile(r"open\.spotify\.com/(?:intl-\w+/)?collection/tracks|^spotify:liked$|^liked$")
DEEZER_RE = re.compile(r"deezer\.com/(?:\w{2}/)?(playlist|album|track)/(\d+)")
DEEZER_SHORT_RE = re.compile(r"(?:link\.deezer\.com|deezer\.page\.link)/")
YT_RE = re.compile(r"(?:music\.)?youtube\.com/(?:playlist\?list=|watch\?v=)|youtu\.be/")


def parse_spotify_embed(html: str) -> Collection:
    """A página embed do Spotify é pública e traz a lista em __NEXT_DATA__.
    Não precisa de chave de API. Limite: a embed traz até ~100 faixas."""
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        raise RuntimeError("Spotify: não achei __NEXT_DATA__ na página embed")
    data = json.loads(m.group(1))
    entity = find_key(data, "entity") or {}
    name = entity.get("name") or entity.get("title") or "Spotify"
    cover = ""
    sources = (entity.get("coverArt") or {}).get("sources") or []
    if sources:
        cover = max(sources, key=lambda s: s.get("width") or 0).get("url", "")
    items = entity.get("trackList") or find_key(data, "trackList") or []
    album_name = name if entity.get("type") == "album" else ""
    tracks = []
    for i, t in enumerate(items, 1):
        artists = [a.strip() for a in (t.get("subtitle") or "").split(",") if a.strip()]
        uri = t.get("uri") or ""
        tracks.append(Track(
            title=t.get("title", ""),
            artists=artists or ["Desconhecido"],
            album=album_name,
            duration=int((t.get("duration") or 0) / 1000),
            # a capa da entity é a do álbum só quando a entity é um álbum; numa playlist é o mosaico dela
            cover_url=cover if album_name else "",
            track_no=i if album_name else None,
            spotify_id=uri.split(":")[-1] if uri.startswith("spotify:track:") else "",
        ))
    if not tracks and entity.get("type") == "track":
        tracks.append(Track(
            title=entity.get("name", ""),
            artists=[a.get("name") for a in entity.get("artists", []) if a.get("name")] or ["Desconhecido"],
            duration=int((entity.get("duration") or 0) / 1000),
            cover_url=cover,
            spotify_id=entity.get("id", ""),
        ))
    return Collection(name, tracks)


def spotify_cover(track_id: str) -> str:
    """Capa do álbum de uma faixa pelo oEmbed público do Spotify (300 px)."""
    try:
        r = get("https://open.spotify.com/oembed", params={"url": f"https://open.spotify.com/track/{track_id}"})
        return r.json().get("thumbnail_url") or ""
    except (requests.RequestException, ValueError):
        return ""


_SP_IMG_300, _SP_IMG_640 = "ab67616d00001e02", "ab67616d0000b273"


_GOOGLE_SIZE = re.compile(r"=w\d+-h\d+")


def cover_candidates(url: str):
    """URLs a tentar, da maior pra menor. Imagens do Spotify têm o mesmo ID em 300 e 640 px;
    as do YT Music (googleusercontent) aceitam o tamanho na própria URL."""
    if _SP_IMG_300 in url:
        yield url.replace(_SP_IMG_300, _SP_IMG_640)
    elif "googleusercontent.com" in url and _GOOGLE_SIZE.search(url):
        yield _GOOGLE_SIZE.sub("=w1200-h1200", url)
    if url:
        yield url


def from_spotify(kind: str, sid: str) -> Collection:
    html = get(f"https://open.spotify.com/embed/{kind}/{sid}").text
    return parse_spotify_embed(html)


def _sp_track(t: dict, album: dict | None = None) -> Track:
    alb = album or t.get("album") or {}
    imgs = alb.get("images") or []
    return Track(
        title=t.get("name", ""),
        artists=[a["name"] for a in t.get("artists", []) if a.get("name")] or ["Desconhecido"],
        album=alb.get("name", ""),
        duration=int((t.get("duration_ms") or 0) / 1000),
        cover_url=max(imgs, key=lambda i: i.get("width") or 0)["url"] if imgs else "",
        track_no=t.get("track_number"),
        isrc=(t.get("external_ids") or {}).get("isrc", ""),
    )


def from_spotify_api(api, kind: str, sid: str = "") -> Collection:
    """Spotify Web API: sem limite de 100 faixas, com álbum/nº/ISRC;
    com login também lê playlists privadas e Músicas Curtidas."""
    if kind == "liked":
        name, items = api.liked()
        return Collection(name, [_sp_track(t) for t in items])
    if kind == "playlist":
        name, items = api.playlist(sid)
        return Collection(name, [_sp_track(t) for t in items])
    if kind == "album":
        name, items, alb = api.album(sid)
        return Collection(name, [_sp_track(t, alb) for t in items])
    t = api.track(sid)
    return Collection(t.get("name", "Spotify"), [_sp_track(t)])


def _deezer_track(t: dict, album: dict | None = None) -> Track:
    alb = album or t.get("album") or {}
    contributors = [c["name"] for c in t.get("contributors", []) if c.get("name")]
    return Track(
        title=t.get("title", ""),
        artists=contributors or [t.get("artist", {}).get("name", "Desconhecido")],
        album=alb.get("title", ""),
        duration=int(t.get("duration") or 0),
        cover_url=alb.get("cover_xl") or alb.get("cover_big") or "",
        track_no=t.get("track_position"),
        isrc=t.get("isrc", ""),
    )


def from_deezer(kind: str, did: str) -> Collection:
    base = f"https://api.deezer.com/{kind}/{did}"
    data = get(base).json()
    if "error" in data:
        raise RuntimeError(f"Deezer: {data['error'].get('message')}")
    if kind == "track":
        return Collection(data.get("title", "Deezer"), [_deezer_track(data)])
    album = data if kind == "album" else None
    raw = list(data.get("tracks", {}).get("data", []))
    nxt = data.get("tracks", {}).get("next")
    while nxt:                       # paginação (playlists > 400 faixas)
        page = get(nxt).json()
        raw += page.get("data", [])
        nxt = page.get("next")
    tracks = []
    for i, t in enumerate(raw, 1):
        tr = _deezer_track(t, album)
        if album and not tr.track_no:
            tr.track_no = i
        tracks.append(tr)
    return Collection(data.get("title", "Deezer"), tracks)


def from_youtube(url: str) -> Collection:
    """Playlists do YouTube/YouTube Music: o yt-dlp já lista sem baixar."""
    import yt_dlp
    # no_warnings: o yt-dlp avisa que redireciona music.youtube.com → www.youtube.com (inofensivo)
    with yt_dlp.YoutubeDL(ydl_opts(quiet=True, no_warnings=True, extract_flat="in_playlist",
                                   skip_download=True)) as ydl:
        info = ydl.extract_info(url, download=False)
    entries = info.get("entries") or [info]
    tracks = []
    for e in entries:
        if not e:
            continue
        artist = e.get("artist") or e.get("uploader") or e.get("channel") or "Desconhecido"
        artist = re.sub(r"\s*-\s*Topic$", "", artist)
        thumbs = e.get("thumbnails") or []
        tracks.append(Track(
            title=e.get("track") or e.get("title", ""),
            artists=[artist],
            album=e.get("album", ""),
            duration=int(e.get("duration") or 0),
            cover_url=thumbs[-1]["url"] if thumbs else "",
            video_id=e.get("id", ""),
        ))
    return Collection(info.get("title") or "YouTube", tracks)


def resolve(link: str, spotify_api=None) -> Collection:
    """spotify_api: instância de SpotifyAPI ou None (usa a página embed pública)."""
    if DEEZER_SHORT_RE.search(link):                 # link curto → segue redirect
        link = requests.head(link, headers=UA, allow_redirects=True, timeout=20).url
    if SPOTIFY_LIKED_RE.search(link):
        if not spotify_api:
            raise ValueError("Músicas Curtidas precisam da API do Spotify com login (--spotify-login)")
        return from_spotify_api(spotify_api, "liked")
    if m := SPOTIFY_RE.search(link):
        if spotify_api:
            return from_spotify_api(spotify_api, *m.groups())
        return from_spotify(*m.groups())
    if m := DEEZER_RE.search(link):
        return from_deezer(*m.groups())
    if YT_RE.search(link):
        return from_youtube(link)
    raise ValueError(f"Link não reconhecido: {link}")


# ─────────────────────────── busca no YouTube Music ───────────────────────────

_BAD_WORDS = ("live", "ao vivo", "cover", "karaoke", "remix", "8d", "slowed", "sped up")


def norm(s: str) -> str:
    """Minúsculas, sem acento e com pontuação virando espaço: 'Teku-Ising' == 'teku ising'."""
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return " ".join(re.sub(r"[\W_]+", " ", s).split())


def has_words(text: str, words: str) -> bool:
    """`words` aparece em `text` como palavras inteiras (ambos já normalizados)."""
    return bool(words) and f" {words} " in f" {text} "


def score(track: Track, result: dict) -> float:
    """Quanto menor, melhor. Penaliza diferença de duração, artista/título diferentes
    e versões alternativas (ao vivo, cover, remix...)."""
    dur = result.get("duration_seconds") or 0
    d = abs(dur - track.duration) if track.duration and dur else 15
    res_title = norm(result.get("title") or "")
    res_artists = norm(" ".join(a.get("name", "") for a in result.get("artists") or []))
    my_title = norm(track.title)
    base_title = norm(re.split(r" \(| \[| - ", track.title)[0])
    artist_hit = any(has_words(res_artists, norm(a)) for a in track.artists)
    title_hit = has_words(res_title, base_title)
    bad = any(has_words(res_title, w) and not has_words(my_title, w) for w in _BAD_WORDS)
    return (d + (0 if artist_hit else 30) + (0 if title_hit else 15) + (40 if bad else 0)
            + (0 if artist_hit or title_hit else 100))   # nem artista nem título: outra música


def pick_best(track: Track, results: list[dict]) -> dict | None:
    cands = [r for r in results if r.get("videoId")]
    if not cands:
        return None
    best = min(cands, key=lambda r: score(track, r))
    return best if score(track, best) < 60 else None


_ytm = None


def ytmusic():
    global _ytm
    if _ytm is None:
        from ytmusicapi import YTMusic
        _ytm = YTMusic()
    return _ytm


def ytm_cover(video_id: str) -> str:
    """Capa quadrada do YT Music. Só existe pra faixas de áudio ("songs");
    clipes têm só thumbnail 16:9 e aí devolve vazio."""
    try:
        thumbs = ytmusic().get_song(video_id)["videoDetails"]["thumbnail"]["thumbnails"]
    except Exception:  # noqa: BLE001 — sem capa não impede o download
        return ""
    big = max(thumbs, key=lambda t: t.get("width") or 0, default=None)
    return big["url"] if big and big.get("width") and big.get("width") == big.get("height") else ""


def find_video(track: Track) -> str | None:
    if track.video_id:
        return track.video_id
    q = f"{track.artists[0]} {track.title}"
    for flt in ("songs", "videos"):
        try:
            hit = pick_best(track, ytmusic().search(q, filter=flt, limit=10))
        except Exception:
            hit = None
        if hit:
            return hit["videoId"]
    return None


# ─────────────────────────── download + tags ───────────────────────────

def fetch_cover(t: Track) -> bytes | None:
    urls = []
    if t.video_id:                      # origem YouTube: capa quadrada do álbum, se houver
        urls += cover_candidates(ytm_cover(t.video_id))
    urls += cover_candidates(t.cover_url or (spotify_cover(t.spotify_id) if t.spotify_id else ""))
    for u in urls:
        try:
            return get(u).content
        except requests.RequestException:
            continue
    return None


def tag_mp3(path: Path, t: Track) -> None:
    from mutagen.id3 import ID3, TIT2, TPE1, TALB, TRCK, APIC, TSRC, ID3NoHeaderError
    try:
        tags = ID3(path)
    except ID3NoHeaderError:
        tags = ID3()
    tags.delall("APIC")
    tags.add(TIT2(encoding=3, text=t.title))
    tags.add(TPE1(encoding=3, text=t.artists))
    if t.album:
        tags.add(TALB(encoding=3, text=t.album))
    if t.track_no:
        tags.add(TRCK(encoding=3, text=str(t.track_no)))
    if t.isrc:
        tags.add(TSRC(encoding=3, text=t.isrc))
    img = fetch_cover(t)
    if img:
        mime = "image/png" if img[:4] == b"\x89PNG" else "image/jpeg"
        tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=img))
    tags.save(path, v2_version=3)


def download(t: Track, outdir: Path, bitrate: str) -> tuple[str, str]:
    name = safe_name(f"{t.artist} - {t.title}")
    final = outdir / f"{name}.mp3"
    if final.exists():
        return "pulado", name
    vid = find_video(t)
    if not vid:
        return "não encontrado", name
    import yt_dlp
    opts = ydl_opts(
        quiet=True, no_warnings=True, noprogress=True,
        format="bestaudio/best",
        outtmpl=str(outdir / f"{name}.%(ext)s"),
        postprocessors=[{"key": "FFmpegExtractAudio", "preferredcodec": "mp3",
                         "preferredquality": bitrate}],
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.download([f"https://music.youtube.com/watch?v={vid}"])
    if not final.exists():
        return "falhou", name
    tag_mp3(final, t)
    return "ok", name


# ─────────────────────────── CLI ───────────────────────────

def load_dotenv(path: str | Path = ".env") -> None:
    """Carrega KEY=VALUE de um .env (sem sobrescrever variáveis já definidas)."""
    import os
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("'\""))


def utf8_console() -> None:
    """No Windows, com a saída redirecionada (pipe/arquivo), o Python usa cp1252
    e quebra em caracteres como ▶ e ✔. Força UTF-8 sem derrubar o programa."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def main(argv=None) -> int:
    utf8_console()
    ap = argparse.ArgumentParser(description="Baixa playlists do Spotify/Deezer/YouTube Music em MP3.")
    ap.add_argument("links", nargs="+", help="links de playlist, álbum ou faixa")
    ap.add_argument("-o", "--out", default="Downloads", help="pasta de saída (padrão: ./Downloads)")
    ap.add_argument("-j", "--jobs", type=int, default=4, help="downloads em paralelo (padrão: 4)")
    ap.add_argument("--bitrate", default="0",
                    help="0 = VBR V0 (~245 kbps, recomendado) ou 128/192/256/320 CBR. "
                         "Fonte do YouTube tem ~130-160 kbps: 320 não melhora nada, só aumenta o arquivo.")
    ap.add_argument("--list", action="store_true", help="só lista as faixas, não baixa")
    sp = ap.add_argument_group("Spotify API (opcional)",
        "Sem isso, o Spotify é lido pela página embed pública (até ~100 faixas, sem álbum). "
        "Configure SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET (env ou arquivo .env).")
    sp.add_argument("--spotify-api", action="store_true",
                    help="exige a API (erro se não houver credenciais). Com credenciais, a API já é usada por padrão")
    sp.add_argument("--no-spotify-api", action="store_true", help="ignora credenciais e usa a página embed")
    sp.add_argument("--spotify-login", action="store_true",
                    help="login do usuário (PKCE): playlists privadas e Músicas Curtidas (link 'liked')")
    sp.add_argument("--no-browser", action="store_true", help="não abre o navegador no login (só imprime o link)")
    args = ap.parse_args(argv)

    load_dotenv()
    spotify_api = None
    if not args.no_spotify_api:
        from spotify_api import SpotifyAPI
        spotify_api = SpotifyAPI.from_env(user_auth=args.spotify_login, open_browser=not args.no_browser)
        if (args.spotify_api or args.spotify_login) and not spotify_api:
            print("Credenciais do Spotify ausentes: defina SPOTIFY_CLIENT_ID"
                  + ("" if args.spotify_login else " e SPOTIFY_CLIENT_SECRET") + " (veja .env.example).",
                  file=sys.stderr)
            return 2

    if not args.list and not shutil.which("ffmpeg"):
        print("ffmpeg não encontrado no PATH.", file=sys.stderr)
        return 2

    for link in args.links:
        col = resolve(link, spotify_api)
        print(f"\n▶ {col.name} — {len(col.tracks)} faixas")
        if args.list:
            for i, t in enumerate(col.tracks, 1):
                print(f"  {i:3}. {t.artist} - {t.title} ({t.duration}s)")
            continue
        outdir = Path(args.out) / safe_name(col.name)
        outdir.mkdir(parents=True, exist_ok=True)
        stats: dict[str, int] = {}
        t0 = time.time()
        with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futs = {pool.submit(download, t, outdir, args.bitrate): t for t in col.tracks}
            for n, f in enumerate(cf.as_completed(futs), 1):
                try:
                    status, name = f.result()
                except Exception as e:  # noqa: BLE001
                    status, name = f"erro: {e.__class__.__name__}", futs[f].title
                stats[status.split(":")[0]] = stats.get(status.split(":")[0], 0) + 1
                print(f"  [{n}/{len(futs)}] {status:14} {name}")
        print(f"  ✔ {stats} em {time.time() - t0:.0f}s → {outdir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
