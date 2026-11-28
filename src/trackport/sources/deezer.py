"""Deezer: API pública (api.deezer.com), sem credenciais."""

from __future__ import annotations

import re

from trackport import net
from trackport.models import Collection, Track

LINK_RE = re.compile(r"deezer\.com/(?:\w{2}/)?(playlist|album|track)/(\d+)")
SHORT_RE = re.compile(r"(?:link\.deezer\.com|deezer\.page\.link)/")


def _track(t: dict, album: dict | None = None) -> Track:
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


def fetch(kind: str, did: str) -> Collection:
    data = net.get(f"https://api.deezer.com/{kind}/{did}").json()
    if "error" in data:
        raise RuntimeError(f"Deezer: {data['error'].get('message')}")
    if kind == "track":
        return Collection(data.get("title", "Deezer"), [_track(data)])
    album = data if kind == "album" else None
    raw = list(data.get("tracks", {}).get("data", []))
    nxt = data.get("tracks", {}).get("next")
    while nxt:  # paginação (playlists grandes)
        page = net.get(nxt).json()
        raw += page.get("data", [])
        nxt = page.get("next")
    tracks = []
    for i, t in enumerate(raw, 1):
        tr = _track(t, album)
        if album and not tr.track_no:
            tr.track_no = i
        tracks.append(tr)
    return Collection(data.get("title", "Deezer"), tracks)
