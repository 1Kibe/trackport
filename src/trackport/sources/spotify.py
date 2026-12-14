"""Spotify: só a página embed pública (sem credenciais, sem login)."""

from __future__ import annotations

import json
import re

import requests

from trackport import net
from trackport.errors import PRIVATE_PLAYLIST, CodedError
from trackport.models import Collection, Track
from trackport.utils import find_key

LINK_RE = re.compile(r"open\.spotify\.com/(?:intl-\w+/)?(playlist|album|track)/([A-Za-z0-9]+)")
LIKED_RE = re.compile(r"open\.spotify\.com/(?:intl-\w+/)?collection/tracks|^spotify:liked$|^liked$")
_NEXT_DATA = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
EMBED_LIMIT = 100  # a página embed não traz mais que isso
NOT_FOUND_TEXT = {
    "album": "Não encontrei esse álbum no Spotify. Confira se o link está completo e correto.",
    "track": "Não encontrei essa música no Spotify. Confira se o link está completo e correto.",
}


class MissingPage(ValueError):
    """A própria página diz que esse álbum ou essa música não existe (ou saiu do ar)."""


def parse_embed(html: str, kind: str = "playlist", strict: bool = False) -> Collection:
    """A página embed do Spotify é pública e traz a lista em __NEXT_DATA__.
    Não precisa de chave de API. Limite: a embed traz até ~100 faixas.
    strict: RuntimeError se a página não traz conteúdo nem diz que ele não existe (um bloqueio, talvez)."""
    m = _NEXT_DATA.search(html)
    if not m:
        raise RuntimeError("Spotify: não achei __NEXT_DATA__ na página embed")
    data = json.loads(m.group(1))
    entity = find_key(data, "entity") or {}
    # playlist privada (inclusive a compartilhada por link, com "pt=") ou removida: a página
    # pública responde 404 sem a lista. Álbum e música não ficam "privados": o link está errado
    # ou o conteúdo saiu do ar, e o aviso de playlist privada seria enganoso.
    if not entity and str(find_key(data, "status") or "") == "404":
        if kind == "playlist":
            raise CodedError(PRIVATE_PLAYLIST)
        raise MissingPage(NOT_FOUND_TEXT.get(kind, NOT_FOUND_TEXT["track"]))
    if strict and not entity:
        raise RuntimeError("Spotify: a página não diz se o conteúdo existe")
    name = entity.get("name") or entity.get("title") or "Spotify"
    cover = ""
    sources = (entity.get("coverArt") or {}).get("sources") or []
    if sources:
        cover = max(sources, key=lambda s: s.get("width") or 0).get("url", "")
    # a página de uma música pode trazer outra lista (recomendações): ali só vale a entity do tipo música
    items = [] if kind == "track" else entity.get("trackList") or find_key(data, "trackList") or []
    album_name = name if entity.get("type") == "album" else ""
    tracks = []
    for i, t in enumerate(items, 1):
        artists = [a.strip() for a in (t.get("subtitle") or "").split(",") if a.strip()]
        uri = t.get("uri") or ""
        sid = uri.split(":")[-1] if uri.startswith("spotify:track:") else ""
        tracks.append(
            Track(
                title=t.get("title", ""),
                artists=artists or ["Desconhecido"],
                album=album_name,
                duration=int((t.get("duration") or 0) / 1000),
                # a capa da entity só é a do álbum quando a entity é um álbum;
                # numa playlist é o mosaico da própria playlist
                cover_url=cover if album_name else "",
                track_no=i if album_name else None,
                source="spotify" if sid else "",
                source_id=sid,
                spotify_id=sid,
            )
        )
    if not tracks and entity.get("type") == "track":
        tracks.append(
            Track(
                title=entity.get("name", ""),
                artists=[a.get("name") for a in entity.get("artists", []) if a.get("name")]
                or ["Desconhecido"],
                duration=int((entity.get("duration") or 0) / 1000),
                cover_url=cover,
                source="spotify" if entity.get("id") else "",
                source_id=entity.get("id", ""),
                spotify_id=entity.get("id", ""),
            )
        )
    truncated = len(tracks) >= EMBED_LIMIT
    return Collection(
        name,
        tracks,
        truncated=truncated,
        page_limit=EMBED_LIMIT if truncated else 0,
        single=kind == "track" and len(tracks) == 1,
    )


def from_embed(kind: str, sid: str, strict: bool = False, **limits) -> Collection:
    """limits: os limites do pedido (`hosts`, `max_bytes`, `deadline` de `net.get`); sem eles, como sempre."""
    return parse_embed(net.get(f"https://open.spotify.com/embed/{kind}/{sid}", **limits).text, kind, strict)


def cover(track_id: str) -> str:
    """Capa do álbum de uma faixa pelo oEmbed público do Spotify (300 px)."""
    try:
        r = net.get(
            "https://open.spotify.com/oembed",
            params={"url": f"https://open.spotify.com/track/{track_id}"},
        )
        return r.json().get("thumbnail_url") or ""
    except (requests.RequestException, ValueError):
        return ""
