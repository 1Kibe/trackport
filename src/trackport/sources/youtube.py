"""YouTube e YouTube Music: o yt-dlp lista a playlist sem baixar nada.

As músicas curtidas (playlist ``LM`` no YouTube Music, ``LL`` no YouTube) e as playlists privadas
só aparecem com a sessão da conta. Opcionalmente, o yt-dlp lê os cookies do navegador onde você
entrou no YouTube (``cookiesfrombrowser``): só para ler a lista, nunca nos downloads, e só se você
ligar. Os cookies não são copiados nem guardados pelo TrackPort.
"""

from __future__ import annotations

import re

from trackport import ytdlp
from trackport.models import Collection, Track

LINK_RE = re.compile(
    r"(?:music\.)?youtube\.com/(?:playlist\?list=|watch\?v=|shorts/[\w-]+|browse/MPREb_)|youtu\.be/"
)
SHORTS_RE = re.compile(r"youtube\.com/shorts/([\w-]+)")
LIKED_RE = re.compile(r"[?&]list=(?:LM|LL)(?:&|$)")
LIKED_URL = "https://music.youtube.com/playlist?list=LM"
LIKED_NAME = "Curtidas do YouTube Music"
# navegadores de onde o yt-dlp sabe ler a sessão (yt_dlp.cookies.SUPPORTED_BROWSERS)
BROWSERS = {
    "firefox": "Firefox",
    "chrome": "Chrome",
    "edge": "Edge",
    "brave": "Brave",
    "chromium": "Chromium",
    "opera": "Opera",
    "vivaldi": "Vivaldi",
    "safari": "Safari",
    "whale": "Whale",
}


# títulos que o YouTube coloca no lugar de vídeos removidos ou privados
PLACEHOLDER_TITLES = {"[Deleted video]", "[Private video]"}


def _unavailable(e: dict) -> bool:
    """Vídeo removido ou privado: a lista rasa traz a entrada sem título (ou com título de aviso)."""
    title = e.get("track") or e.get("title")
    return not title or title in PLACEHOLDER_TITLES


def normalize(url: str) -> str:
    """Um Short é um vídeo comum: vira o link watch?v= do mesmo vídeo."""
    if m := SHORTS_RE.search(url):
        return f"https://www.youtube.com/watch?v={m.group(1)}"
    return url


NETWORK_HINTS = ("urlopen error", "getaddrinfo", "timed out", "connection", "network is unreachable")


def check_browser(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    value = value.strip().lower()
    if value not in BROWSERS:
        raise ValueError(f"navegador não suportado: {value} (use {', '.join(BROWSERS)})")
    return value


def _session_error(e: Exception, browser: str) -> ValueError | None:
    """Erro de leitura da sessão vira um aviso que diz o que fazer; outros erros seguem."""
    name = BROWSERS.get(browser, browser)
    text = str(e).lower()
    if "does not exist" in text or "sign in" in text or "login" in text:
        return ValueError(
            f"O YouTube não reconheceu a sessão do {name}. Entre na sua conta do YouTube nesse "
            "navegador e tente de novo."
        )
    if any(k in text for k in ("cookie", "decrypt", "dpapi", "keyring", "local state", "profile")):
        return ValueError(
            f"Não consegui ler a sessão do {name}. No Windows, Chrome, Edge e outros navegadores "
            "baseados no Chromium protegem os cookies e o yt-dlp não consegue lê-los; use o Firefox."
        )
    return None


def fetch(url: str, browser: str | None = None) -> Collection:
    import yt_dlp
    from yt_dlp.utils import DownloadError

    url = normalize(url)
    liked = bool(LIKED_RE.search(url))
    if liked and not browser:
        raise ValueError(
            "As músicas curtidas do YouTube Music são privadas: ligue a sessão do navegador em "
            "Configurações (ou use --youtube-cookies firefox na linha de comando)."
        )
    # no_warnings: o yt-dlp avisa que redireciona music.youtube.com pra www.youtube.com (inofensivo)
    opts = ytdlp.options(quiet=True, no_warnings=True, extract_flat="in_playlist", skip_download=True)
    if browser:
        opts["cookiesfrombrowser"] = (browser, None, None, None)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as e:
        friendly = _session_error(e, browser) if browser else None
        if friendly:
            raise friendly from None
        if isinstance(e, DownloadError) and not any(k in str(e).lower() for k in NETWORK_HINTS):
            raise ValueError(
                "Não consegui ler esse link no YouTube. A playlist pode ser privada ou ter sido apagada, "
                "ou o link está incompleto. Confira se ele abre em modo anônimo."
            ) from None
        raise
    tracks = []
    for e in info.get("entries") or [info]:
        if not e or _unavailable(e):
            continue
        artist = e.get("artist") or e.get("uploader") or e.get("channel") or "Desconhecido"
        artist = re.sub(r"\s*-\s*Topic$", "", artist)
        thumbs = e.get("thumbnails") or []
        tracks.append(
            Track(
                title=e.get("track") or e["title"],
                artists=[artist],
                album=e.get("album", ""),
                duration=int(e.get("duration") or 0),
                cover_url=thumbs[-1]["url"] if thumbs else "",
                video_id=e.get("id", ""),
                source="youtube" if e.get("id") else "",
                source_id=e.get("id", "") or "",
            )
        )
    return Collection(LIKED_NAME if liked else info.get("title") or "YouTube", tracks)
