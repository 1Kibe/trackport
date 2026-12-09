"""Aviso de versão nova para quem roda o TrackPort pelo terminal (`trackport`, interface no navegador).

O app do Windows e o APK se atualizam sozinhos (update.py e a casca Android). Pelo terminal não há o
que instalar daqui: o aviso diz qual é a versão nova e, se o TrackPort veio da instalação de uma linha
(uv tool install), mostra a mesma linha, que atualiza por cima. Este módulo só consulta o GitHub: nada
é baixado nem rodado.
"""

from __future__ import annotations

import json
import logging
import sys
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

import requests

from trackport import net, update

log = logging.getLogger("trackport.notice")

SITE = "https://1kibe.github.io/trackport"
INSTALL_LINES = {
    "windows": f"irm {SITE}/instalar.ps1 | iex",
    "posix": f"curl -fsSL {SITE}/instalar.sh | sh",
}
# a interface procura ao abrir e a cada 12 h: várias abas abertas não repetem a consulta ao GitHub
CACHE_SECONDS = 15 * 60
# sem rede ou com o GitHub fora, a falha também fica guardada um pouco: cada pedido não espera de novo
# os 8 s da consulta, nem ocupa uma thread do servidor esperando a vez
ERROR_SECONDS = 60
# a preferência "Avisar quando houver versão nova" da interface (updateFlow.ts), que fica também no
# servidor (uiprefs.py): desligada, o terminal também não procura
NOTICE_PREF = "trackport:update-notice"


def wheel_name(version: str) -> str:
    return f"trackport-{version}-py3-none-any.whl"


@dataclass(frozen=True)
class Release:
    version: str
    page_url: str


def select(release: object, installed: str) -> Release | None:
    """A versão nova que a instalação de uma linha traria: a release publicada (sem rascunho nem
    pré-lançamento), mais nova que `installed`, com o pacote Python e o SHA256SUMS.txt anexados. Sem
    eles, rodar a linha ainda não traria a versão nova (o instalador baixa os dois)."""
    if not isinstance(release, Mapping):
        return None
    if release.get("draft") is not False or release.get("prerelease") is not False:
        return None
    tag = release.get("tag_name")
    offered, current = update.parse_version(tag), update.parse_version(installed)
    if offered is None or current is None or offered <= current:
        return None
    version = ".".join(map(str, offered))
    assets = release.get("assets")
    names = [a.get("name") for a in assets if isinstance(a, Mapping)] if isinstance(assets, list) else []
    if names.count(wheel_name(version)) != 1 or names.count(update.CHECKSUMS) != 1:
        return None
    return Release(version=version, page_url=f"{update.RELEASES}/tag/{tag}")


def fetch_latest() -> object | None:
    """O último Release na API do GitHub; None se nenhum foi publicado (404)."""
    try:
        r = net.get(
            update.LATEST_RELEASE_URL,
            hosts=update.API_HOSTS,
            max_bytes=update.MAX_RELEASE_BYTES,
            deadline=update.CHECK_SECONDS,
        )
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 404:
            return None
        raise
    return json.loads(r.content)


def install_line(prefix: str = sys.prefix, platform: str = sys.platform) -> str | None:
    """A linha que atualiza este TrackPort, se ele veio da instalação de uma linha: o uv deixa um
    uv-receipt.toml no ambiente de cada ferramenta. Rodando pelo código, pelo pip ou no Docker: None."""
    if not (Path(prefix) / "uv-receipt.toml").is_file():
        return None
    return INSTALL_LINES["windows" if platform == "win32" else "posix"]


class Checker:
    """A última busca, guardada por CACHE_SECONDS; uma falha, por ERROR_SECONDS."""

    def __init__(
        self,
        installed: str,
        fetch: Callable[[], object | None] = fetch_latest,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._installed = installed
        self._fetch = fetch
        self._clock = clock
        self._lock = threading.Lock()
        self._at: float | None = None
        self._found: Release | None = None
        self._failure: tuple[float, Exception] | None = None  # quando falhou e o erro

    def latest(self) -> Release | None:
        """A versão nova, ou None se esta já é a mais recente. Erros de rede sobem para quem chamou."""
        with self._lock:  # duas abas ao mesmo tempo fazem uma consulta só
            now = self._clock()
            if self._at is not None and now - self._at < CACHE_SECONDS:
                return self._found
            if self._failure is not None and now - self._failure[0] < ERROR_SECONDS:
                raise self._failure[1]
            try:
                found = select(self._fetch(), self._installed)
            except Exception as e:  # guardada e relançada: quem chamou decide
                self._failure = (now, e)
                raise
            self._found, self._at, self._failure = found, now, None
            return found


def wanted(prefs: Mapping[str, str]) -> bool:
    """A pessoa não desligou o aviso na interface."""
    return prefs.get(NOTICE_PREF) != "0"


def announce(checker: Checker, installed: str, out: Callable[[str], None] = print) -> None:
    """Para o terminal, ao abrir: avisa da versão nova. Sem rede, ou com o GitHub fora, fica quieto."""
    try:
        found = checker.latest()
        if found is None:
            return
        line = install_line()
        out(f"  Versão nova do TrackPort: {found.version} (esta é a {installed}).")
        if line:
            out(f"  Para atualizar, rode: {line}")
        out(f"  Novidades: {found.page_url}\n")
    except Exception as e:  # noqa: BLE001 — um aviso nunca derruba nada (nem um terminal sem UTF-8)
        log.debug("aviso de versão nova falhou: %s", e)
