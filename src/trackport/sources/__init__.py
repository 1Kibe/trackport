"""De onde vêm as listas de faixas. `resolve()` escolhe a fonte pelo link."""

from __future__ import annotations

from urllib.parse import urlsplit

from trackport import net
from trackport.errors import LIKED_NEEDS_LIST, PASTE_LIST_AGAIN, CodedError
from trackport.models import Collection
from trackport.sources import deezer, spotify, youtube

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
    link = link.strip()
    if link in LIKED_ALIASES or host_of(link) in ALLOWED_HOSTS:
        return link
    raise ValueError(f"Link não reconhecido: {link}")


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
    if host_of(link) in ("link.deezer.com", "deezer.page.link"):  # link curto: segue o redirecionamento
        link = net.final_url(link, allowed=lambda u: host_of(u) in ALLOWED_HOSTS)
        if host_of(link) not in DEEZER_HOSTS:
            raise ValueError(f"Link curto do Deezer levou a um endereço inesperado: {link}")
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
    raise ValueError(f"Link não reconhecido: {link}")
