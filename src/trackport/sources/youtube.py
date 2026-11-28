"""YouTube e YouTube Music: o yt-dlp lista a playlist sem baixar nada."""

from __future__ import annotations

import re

from trackport import ytdlp
from trackport.models import Collection, Track

LINK_RE = re.compile(r"(?:music\.)?youtube\.com/(?:playlist\?list=|watch\?v=)|youtu\.be/")


def fetch(url: str) -> Collection:
    import yt_dlp

    # no_warnings: o yt-dlp avisa que redireciona music.youtube.com pra www.youtube.com (inofensivo)
    opts = ytdlp.options(quiet=True, no_warnings=True, extract_flat="in_playlist", skip_download=True)
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)
    tracks = []
    for e in info.get("entries") or [info]:
        if not e:
            continue
        artist = e.get("artist") or e.get("uploader") or e.get("channel") or "Desconhecido"
        artist = re.sub(r"\s*-\s*Topic$", "", artist)
        thumbs = e.get("thumbnails") or []
        tracks.append(
            Track(
                title=e.get("track") or e.get("title", ""),
                artists=[artist],
                album=e.get("album", ""),
                duration=int(e.get("duration") or 0),
                cover_url=thumbs[-1]["url"] if thumbs else "",
                video_id=e.get("id", ""),
            )
        )
    return Collection(info.get("title") or "YouTube", tracks)
