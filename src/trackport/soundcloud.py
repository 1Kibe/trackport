"""SoundCloud: a busca e a leitura de uma faixa, pelo yt-dlp, sem conta e sem cookie.

O áudio de uma faixa do SoundCloud é guardado como `artista/faixa`, o caminho do endereço público
(`https://soundcloud.com/artista/faixa`). Esse caminho sempre tem uma barra, e o id de um vídeo do YouTube
nunca tem: os dois nunca se confundem. Ele só diz de onde baixar o áudio; nunca é código de identidade da
gravação.

Um link colado só é aceito se for exatamente `https://soundcloud.com/<artista>/<faixa>` (também com
`www.` ou `m.`): sem usuário, senha ou porta, sem sets (playlists), perfis, encurtadores
(`on.soundcloud.com`) ou outros caminhos. O endereço colado nunca é acessado do jeito que veio: o pedido é
montado só com o caminho conferido, sem os parâmetros (`?si=`, `?utm_source=`...).

Faixas do SoundCloud Go+ só tocam 30 s sem assinatura. O extrator do yt-dlp (`extractor/soundcloud.py`)
marca esses formatos com `_preview` no `format_id` (a transcodificação vem com `snipped` ou o endereço
tem `/preview/`), e a busca informa a duração do trecho (30 s) em vez da faixa inteira.
"""

from __future__ import annotations

import re
from urllib.parse import urlsplit

from trackport import ytdlp

SERVICE = "soundcloud"
BASE = "https://soundcloud.com/"
HOSTS = frozenset({"soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"})
SHORT_HOSTS = frozenset({"on.soundcloud.com", "snd.sc"})  # encurtadores: o destino não dá para conferir
SEARCH_LIMIT = 10
TIMEOUT = 15  # segundos por pedido ao SoundCloud
PREVIEW_SECONDS = 30  # a prévia das faixas Go+
MAX_PATH = 200  # caracteres de `artista/faixa` (cabe inteiro numa tag de texto do áudio)

_USER = re.compile(r"[A-Za-z0-9_-]{1,100}")
_TRACK = re.compile(r"[A-Za-z0-9_-]{1,255}")
# primeiros pedaços que são páginas do site, e não artistas
_SITE_PAGES = frozenset(
    {
        "charts",
        "discover",
        "feed",
        "imprint",
        "jobs",
        "logout",
        "messages",
        "mobile",
        "notifications",
        "pages",
        "people",
        "pro",
        "search",
        "settings",
        "signin",
        "stations",
        "stream",
        "tags",
        "terms-of-use",
        "upload",
        "you",
    }
)
# segundos pedaços que são partes do perfil, e não faixas
_PROFILE_PAGES = frozenset(
    {
        "albums",
        "comments",
        "followers",
        "following",
        "likes",
        "popular-tracks",
        "reposts",
        "sets",
        "spotlight",
        "toptracks",
        "tracks",
    }
)


class BadLink(ValueError):
    """O link é do SoundCloud, mas não é de uma faixa que o TrackPort aceita."""


class Unavailable(LookupError):
    """A faixa não existe ou não pôde ser lida."""


def valid_path(path: object) -> bool:
    """`artista/faixa` no formato do SoundCloud, e não uma página do site ou do perfil."""
    if not isinstance(path, str) or path.count("/") != 1 or len(path) > MAX_PATH:
        return False
    user, track = path.split("/")
    return (
        _USER.fullmatch(user) is not None
        and _TRACK.fullmatch(track) is not None
        and user.lower() not in _SITE_PAGES
        and track.lower() not in _PROFILE_PAGES
    )


def page_url(path: str) -> str | None:
    """O endereço público da faixa, montado só com um caminho conferido (senão, None)."""
    return f"{BASE}{path}" if valid_path(path) else None


def is_host(host: str) -> bool:
    """O endereço é do SoundCloud (inclusive dos encurtadores, que são recusados)."""
    return host in HOSTS or host in SHORT_HOSTS


def path_from_link(link: str) -> str:
    """O caminho `artista/faixa` de um link do SoundCloud. Só olha o texto do link. BadLink se não for o
    link de uma faixa."""
    try:
        parts = urlsplit(link.strip())
        host, port = (parts.hostname or "").lower(), parts.port
    except ValueError:
        raise BadLink("link inválido") from None
    if parts.scheme != "https" or parts.username or parts.password or port is not None:
        raise BadLink("link inválido")
    if host in SHORT_HOSTS:
        raise BadLink("link encurtado")
    if host not in HOSTS:
        raise BadLink("não é do SoundCloud")
    path = parts.path[1:] if parts.path.startswith("/") else parts.path
    path = path[:-1] if path.endswith("/") else path
    if not valid_path(path):
        raise BadLink("não é o link de uma faixa")
    return path


def path_from_page(url: object) -> str | None:
    """O caminho de um endereço que o SoundCloud devolveu (`permalink_url`), ou None. As mesmas regras do
    link colado: o que vem do serviço também é conferido antes de virar endereço."""
    if not isinstance(url, str):
        return None
    try:
        path = path_from_link(url)
    except BadLink:
        return None
    return path if not urlsplit(url).query else None


def _options(**extra) -> dict:
    """Sem conta, sem cookie, sem netrc e sem mostrar nada."""
    return ytdlp.options(
        quiet=True,
        no_warnings=True,
        noprogress=True,
        cookiefile=None,
        cookiesfrombrowser=None,
        usenetrc=False,
        netrc_cmd=None,
        socket_timeout=TIMEOUT,
        **extra,
    )


def is_preview_format(fmt: object) -> bool:
    return isinstance(fmt, dict) and "preview" in str(fmt.get("format_id") or "")


def only_preview(info: dict) -> bool:
    """Todos os formatos que o yt-dlp achou são a prévia de 30 s (faixa Go+)."""
    formats = info.get("formats") or []
    return bool(formats) and all(is_preview_format(f) for f in formats)


def _seconds(value: object) -> float:
    try:
        secs = float(value or 0)
    except (TypeError, ValueError):
        return 0.0
    return secs if 0 < secs < 1e7 else 0.0


def _entry(info: dict) -> dict | None:
    """O que interessa de uma faixa, com o caminho conferido; None se não der para usar."""
    path = path_from_page(info.get("webpage_url"))
    title = info.get("title")
    if not path or not isinstance(title, str) or not title.strip():
        return None
    return {
        "id": path,
        "title": title,
        "uploader": str(info.get("uploader") or ""),
        "duration": _seconds(info.get("duration")),
        "preview": only_preview(info),
    }


def search(query: str, limit: int = SEARCH_LIMIT) -> list[dict]:
    """Busca faixas no SoundCloud (`scsearch` do yt-dlp, só a lista, sem abrir cada faixa). Levanta o erro
    do yt-dlp se a busca não respondeu."""
    import yt_dlp

    opts = _options(extract_flat="in_playlist", allowed_extractors=["soundcloud:search"])
    with yt_dlp.YoutubeDL(opts) as ydl:
        found = ydl.extract_info(f"scsearch{int(limit)}:{query}", download=False)
    out = []
    for item in (found or {}).get("entries") or []:
        entry = _entry(item) if isinstance(item, dict) else None
        if entry and entry["id"] not in {e["id"] for e in out}:
            out.append(entry)
    return out


def _missing(exc: BaseException) -> bool:
    """A faixa não existe (404/410), olhando a exceção e as causas dela (o yt-dlp embrulha a original)."""
    from yt_dlp.networking.exceptions import HTTPError

    todo, seen = [exc], set()
    while todo and len(seen) < 20:
        x = todo.pop()
        if x is None or id(x) in seen:
            continue
        seen.add(id(x))
        if isinstance(x, HTTPError) and x.status in (404, 410):
            return True
        info = getattr(x, "exc_info", None)
        todo += [info[1] if info else None, getattr(x, "cause", None), x.__cause__, x.__context__]
    return False


def track(path: str) -> dict:
    """A faixa de um caminho já conferido: {"id", "title", "uploader", "duration", "preview"}. O "id" é o
    caminho que o SoundCloud devolveu (o nome pode ter mudado). Unavailable se ela não existe; o erro do
    yt-dlp se o SoundCloud não respondeu."""
    import yt_dlp
    from yt_dlp.utils import DownloadError

    url = page_url(path)
    if url is None:
        raise Unavailable("caminho inválido")
    opts = _options(noplaylist=True, allowed_extractors=["soundcloud"])
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False, process=False)
    except DownloadError as e:
        if _missing(e) or "Unsupported URL" in str(e):
            raise Unavailable("faixa não encontrada") from None
        raise
    if not isinstance(info, dict) or info.get("_type", "video") != "video":
        raise Unavailable("não é uma faixa")
    entry = _entry(info)
    if entry is None:
        raise Unavailable("faixa sem dados")
    return entry
