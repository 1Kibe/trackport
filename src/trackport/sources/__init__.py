"""De onde vêm as listas de faixas. `resolve()` escolhe a fonte pelo link."""

from __future__ import annotations

from urllib.parse import urlsplit

import requests

from trackport import net
from trackport.models import Collection
from trackport.sources import deezer, spotify, youtube
from trackport.sources.spotify_api import SpotifyError

# Só estes sites são acessados a partir de um link. Validar antes de qualquer requisição
# impede que um link montado faça o TrackPort acessar endereços internos da rede (SSRF).
ALLOWED_HOSTS = {
    "open.spotify.com",
    "deezer.com",
    "www.deezer.com",
    "link.deezer.com",
    "deezer.page.link",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
}
DEEZER_HOSTS = {"deezer.com", "www.deezer.com"}
LIKED_ALIASES = {"liked", "spotify:liked"}


def host_of(link: str) -> str | None:
    """Host em minúsculas de um link http(s) sem usuário/senha nem porta estranha; senão None."""
    try:
        parts = urlsplit(link)
        port = parts.port
    except ValueError:
        return None
    if (
        parts.scheme not in ("http", "https")
        or parts.username
        or parts.password
        or port not in (None, 80, 443)
    ):
        return None
    return (parts.hostname or "").lower() or None


def validate_link(link: str) -> str:
    link = link.strip()
    if link in LIKED_ALIASES or host_of(link) in ALLOWED_HOSTS:
        return link
    raise ValueError(f"Link não reconhecido: {link}")


def resolve(link: str, spotify_api=None, youtube_browser: str | None = None) -> Collection:
    """Lê a lista do link. ValueError (mensagem para a pessoa) se o link não trouxer faixas."""
    col = _resolve(link, spotify_api, youtube_browser)
    if not col.tracks:
        raise ValueError("Não encontrei nenhuma faixa nesse link. Confira se ele está público e completo.")
    return col


def _from_spotify(api, kind: str, sid: str) -> Collection:
    """Pela API, se houver. Se ela recusar a lista (app bloqueado por falta de Premium, playlist de
    outra pessoa), tenta a página pública, como sem credenciais. Se nem a página pública trouxer as
    faixas, vale o motivo da API: a lista é privada, e quem já fez login precisa saber o que houve."""
    if not api:
        return spotify.from_embed(kind, sid)
    try:
        return spotify.from_api(api, kind, sid)
    except SpotifyError as e:
        if e.status not in (403, 404):
            raise
        refused = e
    try:
        col = spotify.from_embed(kind, sid)
    except (ValueError, RuntimeError, requests.RequestException):
        raise refused from None
    if not col.tracks:
        raise refused
    return col


def _resolve(link: str, spotify_api=None, youtube_browser: str | None = None) -> Collection:
    """spotify_api: instância de SpotifyAPI ou None (usa a página embed pública).
    youtube_browser: navegador de onde ler a sessão do YouTube (curtidas e playlists privadas)."""
    link = validate_link(link)
    if host_of(link) in ("link.deezer.com", "deezer.page.link"):  # link curto: segue o redirecionamento
        link = net.final_url(link, allowed=lambda u: host_of(u) in ALLOWED_HOSTS)
        if host_of(link) not in DEEZER_HOSTS:
            raise ValueError(f"Link curto do Deezer levou a um endereço inesperado: {link}")
    if spotify.LIKED_RE.search(link):
        if not spotify_api or not getattr(spotify_api, "user_auth", False):
            raise ValueError(
                "Músicas Curtidas precisam da API do Spotify com login: entre com a conta em "
                "Configurações (ou use --spotify-login)"
            )
        return spotify.from_api(spotify_api, "liked")
    if m := spotify.LINK_RE.search(link):
        return _from_spotify(spotify_api, *m.groups())
    if m := deezer.LINK_RE.search(link):
        return deezer.fetch(*m.groups())
    if m := deezer.PROFILE_RE.search(link):
        return deezer.favorites(m.group(1))
    if youtube.LINK_RE.search(link):
        return youtube.fetch(link, youtube_browser)
    raise ValueError(f"Link não reconhecido: {link}")
