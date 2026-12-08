"""YouTube e YouTube Music: o yt-dlp lista a playlist sem baixar nada.

Só playlists públicas ou "Não listadas": o TrackPort não usa a sessão (os cookies) de ninguém.
As músicas curtidas (playlist ``LM`` no YouTube Music, ``LL`` no YouTube) são privadas; a saída é
colocá-las numa playlist "Não listada".
"""

from __future__ import annotations

import re

from trackport import ytdlp
from trackport.models import Collection, Track

LINK_RE = re.compile(
    r"(?:music\.)?youtube\.com/(?:playlist\?list=|watch\?v=|shorts/[\w-]+|browse/MPREb_)|youtu\.be/"
)
SHORTS_RE = re.compile(r"youtube\.com/shorts/([\w-]+)")
LIKED_RE = re.compile(r"[?&]list=(?:LM|LL)(?:&|$)")
LIKED_MESSAGE = (
    'As músicas curtidas do YouTube Music são privadas. Adicione as músicas a uma playlist "Não listada" '
    "no YouTube e cole o link dela."
)
UNLISTED_HINT = 'Se ela é privada, mude para "Não listada" no YouTube e cole o link de novo.'

# títulos que o YouTube coloca no lugar de vídeos removidos ou privados
PLACEHOLDER_TITLES = {"[Deleted video]", "[Private video]"}


def _unavailable(e: dict) -> bool:
    """Vídeo removido ou privado: a lista rasa traz a entrada sem título (ou com título de aviso)."""
    title = e.get("track") or e.get("title")
    return not title or title in PLACEHOLDER_TITLES


def normalize(url: str) -> str:
    """Um Short é um vídeo comum: vira o link watch?v= do mesmo vídeo."""
    if m := SHORTS_RE.search(url):
        return f"https://www.youtube.com/watch?v={m.group(1)}"
    return url


NETWORK_HINTS = ("urlopen error", "getaddrinfo", "timed out", "connection", "network is unreachable")


def fetch(url: str) -> Collection:
    import yt_dlp
    from yt_dlp.utils import DownloadError

    url = normalize(url)
    liked = bool(LIKED_RE.search(url))
    if liked:
        raise ValueError(LIKED_MESSAGE)
    # no_warnings: o yt-dlp avisa que redireciona music.youtube.com pra www.youtube.com (inofensivo)
    opts = ytdlp.options(quiet=True, no_warnings=True, extract_flat="in_playlist", skip_download=True)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as e:
        if isinstance(e, DownloadError) and not any(k in str(e).lower() for k in NETWORK_HINTS):
            raise ValueError(
                "Não consegui ler esse link no YouTube. A playlist pode ser privada ou ter sido apagada, "
                f"ou o link está incompleto. {UNLISTED_HINT}"
            ) from None
        raise
    tracks = []
    for e in info.get("entries") or [info]:
        if not e or _unavailable(e):
            continue
        artist = e.get("artist") or e.get("uploader") or e.get("channel") or "Desconhecido"
        artist = re.sub(r"\s*-\s*Topic$", "", artist)
        thumbs = e.get("thumbnails") or []
        tracks.append(
            Track(
                title=e.get("track") or e["title"],
                artists=[artist],
                album=e.get("album", ""),
                duration=int(e.get("duration") or 0),
                cover_url=thumbs[-1]["url"] if thumbs else "",
                video_id=e.get("id", ""),
                source="youtube" if e.get("id") else "",
                source_id=e.get("id", "") or "",
            )
        )
    return Collection(info.get("title") or "YouTube", tracks)
