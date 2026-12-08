"""De onde vêm as listas de faixas. `resolve()` escolhe a fonte pelo link."""

from __future__ import annotations

import re
from urllib.parse import urlsplit

import requests

from trackport import net
from trackport.errors import LIKED_NEEDS_LIST, PASTE_LIST_AGAIN, CodedError
from trackport.models import Collection
from trackport.sources import deezer, spotify, youtube

# Só estes sites são acessados a partir de um link. Validar antes de qualquer requisição
# impede que um link montado faça o TrackPort acessar endereços internos da rede (SSRF).
ALLOWED_HOSTS = {
    "open.spotify.com",
    "spotify.link",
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
SPOTIFY_HOSTS = {"open.spotify.com"}
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
# links curtos de compartilhamento: o destino é descoberto seguindo o redirecionamento
SHORT_HOSTS = {"link.deezer.com": "Deezer", "deezer.page.link": "Deezer", "spotify.link": "Spotify"}
SPOTIFY_URI_RE = re.compile(r"^spotify:(playlist|album|track):([A-Za-z0-9]+)$")
ACCEPTED = "Aceito links de playlist, álbum ou faixa do Spotify, do Deezer, do YouTube e do YouTube Music."
LIKED_ALIASES = {"liked", "spotify:liked"}
LIST_SOURCE = "lista:spotify"  # `source` guardado numa playlist que veio de uma lista colada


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


def check_saved_source(link: str) -> None:
    """O `source` de uma playlist salva (ou um link) que não dá para ler de novo: as Curtidas do
    Spotify e as listas coladas. CodedError com a orientação; nada é acessado."""
    link = link.strip()
    if link == LIST_SOURCE:
        raise CodedError(PASTE_LIST_AGAIN)
    if spotify.LIKED_RE.search(link):
        raise CodedError(LIKED_NEEDS_LIST)


def validate_link(link: str) -> str:
    """Confere o endereço (sem acessar nada). O URI do Spotify (spotify:playlist:ID) vira o link
    de open.spotify.com."""
    link = link.strip()
    if m := SPOTIFY_URI_RE.match(link):
        return f"https://open.spotify.com/{m.group(1)}/{m.group(2)}"
    if link in LIKED_ALIASES or host_of(link) in ALLOWED_HOSTS:
        return link
    if link.lower().startswith("spotify:"):
        raise ValueError(not_a_list("Spotify"))
    raise ValueError(f"Link não reconhecido: {link}. {ACCEPTED}")


def not_a_list(platform: str) -> str:
    """O endereço é de um site aceito, mas de outro tipo de página (artista, podcast, canal...)."""
    return (
        f"Esse link do {platform} não é de playlist, álbum ou faixa. "
        "Cole o link de uma playlist, de um álbum ou de uma música."
    )


def _expand_short(link: str, platform: str, final_hosts: set[str]) -> str:
    """Segue o link curto de compartilhamento até a página de verdade. Só endereços da lista
    ALLOWED_HOSTS são acessados (SSRF); o destino final precisa ser do próprio serviço."""
    expired = ValueError(
        f"O link curto do {platform} expirou ou é inválido. Abra o link no {platform} "
        "e copie o endereço completo da playlist, do álbum ou da faixa."
    )
    try:
        final = net.final_url(link, allowed=lambda u: host_of(u) in ALLOWED_HOSTS)
    except requests.RequestException:
        raise expired from None
    if host_of(final) not in final_hosts or "deezer-links-404" in final:
        raise expired
    return final


def resolve(link: str, youtube_browser: str | None = None) -> Collection:
    """Lê a lista do link. ValueError (mensagem para a pessoa) se o link não trouxer faixas."""
    col = _resolve(link, youtube_browser)
    if not col.tracks:
        raise ValueError("Não encontrei nenhuma faixa nesse link. Confira se ele está público e completo.")
    return col


def _resolve(link: str, youtube_browser: str | None = None) -> Collection:
    """youtube_browser: navegador de onde ler a sessão do YouTube (curtidas e playlists privadas)."""
    if link.strip() == LIST_SOURCE:
        raise CodedError(PASTE_LIST_AGAIN)
    link = validate_link(link)
    if platform := SHORT_HOSTS.get(host_of(link) or ""):  # link curto: segue o redirecionamento
        link = _expand_short(link, platform, DEEZER_HOSTS if platform == "Deezer" else SPOTIFY_HOSTS)
    if spotify.LIKED_RE.search(link):
        raise CodedError(LIKED_NEEDS_LIST)
    if m := spotify.LINK_RE.search(link):
        return spotify.from_embed(*m.groups())
    if m := deezer.LINK_RE.search(link):
        return deezer.fetch(*m.groups())
    if m := deezer.PROFILE_RE.search(link):
        return deezer.favorites(m.group(1))
    if youtube.LINK_RE.search(link):
        return youtube.fetch(link, youtube_browser)
    host = host_of(link)
    for platform, hosts in (("Spotify", SPOTIFY_HOSTS), ("Deezer", DEEZER_HOSTS), ("YouTube", YOUTUBE_HOSTS)):
        if host in hosts:
            raise ValueError(not_a_list(platform))
    raise ValueError(f"Link não reconhecido: {link}. {ACCEPTED}")
