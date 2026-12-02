"""Cliente do YouTube Music (ytmusicapi), criado uma vez e reaproveitado."""

from __future__ import annotations

import functools

_client = None
TIMEOUT = 15  # segundos por pedido ao YouTube Music


def client():
    global _client
    if _client is None:
        import requests
        from ytmusicapi import YTMusic

        session = requests.Session()
        session.request = functools.partial(session.request, timeout=TIMEOUT)  # type: ignore[method-assign]
        _client = YTMusic(requests_session=session)
    return _client


def cover(video_id: str) -> str:
    """Capa quadrada do álbum no YT Music. Só existe pra faixas de áudio ("songs");
    clipes têm só thumbnail 16:9 e aí devolve vazio."""
    try:
        thumbs = client().get_song(video_id)["videoDetails"]["thumbnail"]["thumbnails"]
    except Exception:  # noqa: BLE001 — sem capa não impede o download
        return ""
    big = max(thumbs, key=lambda t: t.get("width") or 0, default=None)
    if big and big.get("width") and big.get("width") == big.get("height"):
        return big["url"]
    return ""
