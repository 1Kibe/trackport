"""De onde vêm as listas de faixas. `resolve()` escolhe a fonte pelo link."""

from __future__ import annotations

from trackport import net
from trackport.models import Collection
from trackport.sources import deezer, spotify, youtube


def resolve(link: str, spotify_api=None) -> Collection:
    """spotify_api: instância de SpotifyAPI ou None (usa a página embed pública)."""
    if deezer.SHORT_RE.search(link):  # link curto: segue o redirecionamento
        link = net.final_url(link)
    if spotify.LIKED_RE.search(link):
        if not spotify_api:
            raise ValueError("Músicas Curtidas precisam da API do Spotify com login (--spotify-login)")
        return spotify.from_api(spotify_api, "liked")
    if m := spotify.LINK_RE.search(link):
        if spotify_api:
            return spotify.from_api(spotify_api, *m.groups())
        return spotify.from_embed(*m.groups())
    if m := deezer.LINK_RE.search(link):
        return deezer.fetch(*m.groups())
    if youtube.LINK_RE.search(link):
        return youtube.fetch(link)
    raise ValueError(f"Link não reconhecido: {link}")
