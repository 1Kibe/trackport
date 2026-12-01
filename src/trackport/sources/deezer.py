"""Deezer: API pública (api.deezer.com), sem credenciais."""

from __future__ import annotations

import re
from urllib.parse import urlsplit

from trackport import net
from trackport.models import Collection, Track

LINK_RE = re.compile(r"deezer\.com/(?:\w{2}/)?(playlist|album|track)/(\d+)")
# perfil (deezer.com/br/profile/123, também .../loved): as faixas favoritas, que não têm link próprio
PROFILE_RE = re.compile(r"deezer\.com/(?:\w{2}/)?profile/(\d+)")
SHORT_RE = re.compile(r"(?:link\.deezer\.com|deezer\.page\.link)/")
API = "https://api.deezer.com"
FAVORITES = "Favoritas do Deezer"
MAX_PAGES = 200  # trava de segurança da paginação (200 páginas de 100 faixas)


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
        source="deezer" if t.get("id") else "",
        source_id=str(t.get("id") or ""),
    )


def fetch(kind: str, did: str) -> Collection:
    data = net.get(f"https://api.deezer.com/{kind}/{did}").json()
    if "error" in data:
        raise RuntimeError(f"Deezer: {data['error'].get('message')}")
    if kind == "track":
        return Collection(data.get("title", "Deezer"), [_track(data)])
    album = data if kind == "album" else None
    raw = list(data.get("tracks", {}).get("data", [])) + _pages(data.get("tracks", {}).get("next"))
    tracks = []
    for i, t in enumerate(raw, 1):
        tr = _track(t, album)
        if album and not tr.track_no:
            tr.track_no = i
        tracks.append(tr)
    return Collection(data.get("title", "Deezer"), tracks)


def _pages(nxt: str | None) -> list[dict]:
    """Segue a paginação da API (listas grandes). Só páginas da própria API do Deezer."""
    raw: list[dict] = []
    for _ in range(MAX_PAGES):
        if not nxt or urlsplit(nxt).scheme != "https" or urlsplit(nxt).hostname != "api.deezer.com":
            break
        page = net.get(nxt).json()
        raw += page.get("data", [])
        nxt = page.get("next")
    return raw


def favorites(user_id: str) -> Collection:
    """Faixas favoritas de um perfil (a lista "Faixas favoritas" do app). A API lê sem login
    quando o perfil é público; perfil privado ou inexistente volta como erro."""
    data = net.get(f"{API}/user/{user_id}/tracks", params={"limit": 100}).json()
    if "error" in data:
        raise ValueError(
            "Não consegui ler as favoritas desse perfil do Deezer. Confira o link e se o perfil "
            "está público no Deezer."
        )
    raw = list(data.get("data", [])) + _pages(data.get("next"))
    return Collection(FAVORITES, [_track(t) for t in raw])
