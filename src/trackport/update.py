"""Atualização da janela do app pelo último Release do GitHub (o mesmo que o APK usa).

No Windows: procura a versão nova, baixa o instalador, confere o SHA-256 publicado junto na release
(SHA256SUMS.txt) e roda o Inno Setup em modo silencioso: ele espera este processo fechar, instala
por cima e abre o TrackPort de novo. Só o app que veio do instalador se atualiza.

No Linux e no Mac, a janela que veio da instalação de uma linha (um ambiente do `uv tool`): baixa o
pacote Python (o wheel) da release, confere o SHA-256 do mesmo jeito, instala por cima com o
`uv tool install`, como a própria linha faz, e abre o TrackPort de novo depois que este processo sai.

Rodando pelo código, a interface só avisa que há versão nova.

Tudo passa pela ponte da janela (desktop.Bridge), nunca por uma rota HTTP: nenhuma página, de fora
ou da rede, consegue pedir uma instalação.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

import requests

from trackport import net

REPOSITORY = "1Kibe/trackport"
RELEASES = f"https://github.com/{REPOSITORY}/releases"
LATEST_RELEASE_URL = f"https://api.github.com/repos/{REPOSITORY}/releases/latest"

API_HOSTS = frozenset({"api.github.com"})
# o download começa no github.com, que redireciona para um dos servidores de arquivos dele
DOWNLOAD_HOSTS = frozenset(
    {"github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"}
)

CHECKSUMS = "SHA256SUMS.txt"
MAX_RELEASE_BYTES = 1024 * 1024
MAX_CHECKSUMS_BYTES = 64 * 1024
MAX_INSTALLER_BYTES = 400 * 1024 * 1024
CHECK_SECONDS = 8  # a interface espera a busca parada: ela tem de ser curta
DOWNLOAD_SECONDS = 30 * 60
BUSY_POLL_SECONDS = 2.0  # instalador baixado, downloads em andamento: de quanto em quanto olha de novo

_NUMBER = r"(0|[1-9][0-9]{0,3})"
_VERSION = re.compile(rf"v?{_NUMBER}\.{_NUMBER}\.{_NUMBER}")
_CHECKSUM_LINE = re.compile(r"([0-9a-fA-F]{64})[ \t]+\*?(\S+)")

log = logging.getLogger("trackport.update")


class UpdateError(Exception):
    """A atualização não pôde seguir (release estranha, hash que não confere, app não instalado)."""


@dataclass(frozen=True)
class Installer:
    """O instalador baixado e o que ele tem de ser: conferido de novo na hora de abrir."""

    path: Path
    size: int
    sha256: str


@dataclass(frozen=True)
class Update:
    """Uma versão nova que dá para instalar. Os endereços são montados aqui, não copiados da API."""

    version: str
    installer: str
    installer_url: str
    installer_size: int
    checksums_url: str
    page_url: str


def parse_version(text: object) -> tuple[int, int, int] | None:
    """ "1.2.3" ou "v1.2.3"; qualquer outra coisa (inclusive sufixo de pré-lançamento) é None."""
    if not isinstance(text, str):
        return None
    m = _VERSION.fullmatch(text)
    return (int(m[1]), int(m[2]), int(m[3])) if m else None


def installer_name(version: str) -> str:
    return f"TrackPort-{version}-windows-x64.exe"


def wheel_name(version: str) -> str:
    return f"trackport-{version}-py3-none-any.whl"


def select(release: object, installed: str, asset: Callable[[str], str] = installer_name) -> Update | None:
    """O que o último Release oferece a quem tem a versão `installed`; None se não há o que instalar.
    `asset`: o nome do arquivo que instala (o instalador do Windows ou o wheel)."""
    if not isinstance(release, Mapping):
        return None
    if release.get("draft") is not False or release.get("prerelease") is not False:
        return None
    tag = release.get("tag_name")
    offered, current = parse_version(tag), parse_version(installed)
    if offered is None or current is None or offered <= current:
        return None
    version = ".".join(map(str, offered))
    name = asset(version)
    sizes: dict[str, list[int]] = {}
    assets = release.get("assets")
    for asset in assets if isinstance(assets, list) else ():
        if isinstance(asset, Mapping) and isinstance(asset.get("name"), str):
            size = asset.get("size")
            if isinstance(size, int) and not isinstance(size, bool):
                sizes.setdefault(asset["name"], []).append(size)
    installer, checksums = sizes.get(name, []), sizes.get(CHECKSUMS, [])
    if len(installer) != 1 or not 0 < installer[0] <= MAX_INSTALLER_BYTES:
        return None
    if len(checksums) != 1 or not 0 < checksums[0] <= MAX_CHECKSUMS_BYTES:
        return None
    base = f"{RELEASES}/download/{tag}"
    return Update(
        version=version,
        installer=name,
        installer_url=f"{base}/{name}",
        installer_size=installer[0],
        checksums_url=f"{base}/{CHECKSUMS}",
        page_url=f"{RELEASES}/tag/{tag}",
    )


def parse_checksums(text: str, name: str) -> str | None:
    """O hash de `name` num SHA256SUMS.txt (formato do sha256sum), em minúsculas. None se a lista
    estiver fora do formato, ou se `name` não aparecer exatamente uma vez."""
    found: list[str] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        m = _CHECKSUM_LINE.fullmatch(line.rstrip())
        if m is None:
            return None
        if m[2] == name:
            found.append(m[1].lower())
    return found[0] if len(found) == 1 else None


def check(installed: str, asset: Callable[[str], str] = installer_name) -> Update | None:
    """Procura no último Release. None: já está na mais nova (ou não há release publicada)."""
    try:
        r = net.get(LATEST_RELEASE_URL, hosts=API_HOSTS, max_bytes=MAX_RELEASE_BYTES, deadline=CHECK_SECONDS)
    except requests.HTTPError as e:
        # 404: nenhuma release publicada (ou só rascunhos e pré-lançamentos)
        if e.response is not None and e.response.status_code == 404:
            return None
        raise
    return select(json.loads(r.content), installed, asset)


def check_wheel(installed: str) -> Update | None:
    """A busca do Linux e do Mac: a versão nova é o wheel da release."""
    return check(installed, wheel_name)


def installable(
    executable: str | None = None, frozen: bool | None = None, platform: str = sys.platform
) -> bool:
    """O app do Windows que veio do instalador (o desinstalador do Inno fica ao lado do .exe)."""
    frozen = getattr(sys, "frozen", False) if frozen is None else frozen
    if platform != "win32" or not frozen:
        return False
    folder = Path(executable or sys.executable).parent
    return any(folder.glob("unins*.exe"))


def clean(folder: Path) -> None:
    """Apaga os instaladores de antes. O que estiver em uso (o instalador que acabou de abrir este
    TrackPort) fica para a próxima vez."""
    if not folder.is_dir():
        return
    for item in folder.iterdir():
        try:
            if item.is_file():
                item.unlink()
        except OSError:
            pass


def fetch_installer(update: Update, folder: Path, progress: Callable[[int], None] | None = None) -> Installer:
    """Baixa o instalador e confere tamanho e SHA-256 com os da release; só então ele ganha o nome
    final. Qualquer diferença apaga o arquivo e levanta UpdateError."""
    folder.mkdir(parents=True, exist_ok=True)
    clean(folder)
    sums = net.get(update.checksums_url, hosts=DOWNLOAD_HOSTS, max_bytes=MAX_CHECKSUMS_BYTES, deadline=60)
    expected = parse_checksums(sums.content.decode("utf-8", "replace"), update.installer)
    if expected is None:
        raise UpdateError(f"{CHECKSUMS} não traz o hash de {update.installer}")
    part = folder / f"{update.installer}.part"
    try:
        got = net.download(
            update.installer_url,
            part,
            hosts=DOWNLOAD_HOSTS,
            max_bytes=update.installer_size,
            deadline=DOWNLOAD_SECONDS,
            progress=progress,
        )
        if part.stat().st_size != update.installer_size:
            raise UpdateError("o instalador baixado não tem o tamanho da release")
        if not hmac.compare_digest(got, expected):
            raise UpdateError("o SHA-256 do instalador não confere com o da release")
        final = folder / update.installer
        part.replace(final)
        return Installer(final, update.installer_size, expected)
    except BaseException:
        part.unlink(missing_ok=True)
        raise


def installer_env(environ: Mapping[str, str]) -> dict[str, str]:
    """O ambiente do instalador, que repassa ao TrackPort que ele abre no fim: sem as marcas do
    PyInstaller deste processo, para o novo subir como um app novo, e não como filho deste."""
    env = {k: v for k, v in environ.items() if not k.upper().startswith(("_PYI_", "_MEIPASS"))}
    env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    return env


def installer_args(installer: Path, pid: int) -> list[str]:
    """Modo silencioso (só a barra de progresso do Inno), esperando este processo (WAITPID) e abrindo o
    TrackPort no fim (UPDATE=1); ver packaging/windows/trackport.iss."""
    return [
        str(installer),
        "/SILENT",
        "/SUPPRESSMSGBOXES",
        "/NORESTART",
        "/CLOSEAPPLICATIONS",
        f"/WAITPID={pid}",
        "/UPDATE=1",
    ]


@contextlib.contextmanager
def held(path: Path) -> Iterator[BinaryIO]:
    """Abre o arquivo para leitura sem deixar outro processo escrever nele, renomeá-lo ou apagá-lo
    enquanto o bloco roda (no Windows; nos outros sistemas, só abre)."""
    if sys.platform != "win32":
        with open(path, "rb") as f:
            yield f
        return
    import ctypes
    import msvcrt
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel32.CreateFileW
    create.restype = wintypes.HANDLE
    create.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.LPVOID,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    generic_read, share_read, open_existing, normal = 0x80000000, 0x1, 3, 0x80
    # só FILE_SHARE_READ: o Windows ainda consegue abrir o instalador para executar, ninguém escreve
    handle = create(str(path), generic_read, share_read, None, open_existing, normal, None)
    if handle is None or handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    with os.fdopen(msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY), "rb") as f:
        yield f


def _same(f: BinaryIO, size: int, sha256: str) -> bool:
    digest, total = hashlib.sha256(), 0
    for chunk in iter(lambda: f.read(net.CHUNK), b""):
        digest.update(chunk)
        total += len(chunk)
    return total == size and hmac.compare_digest(digest.hexdigest(), sha256)


def launch_installer(installer: Installer, pid: int, popen: Callable[..., object] = subprocess.Popen) -> None:
    """Confere de novo o instalador e o abre sem soltar o arquivo: entre baixar e instalar pode
    passar muito tempo (downloads de música), e o que abre é exatamente o que foi conferido."""
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    with held(installer.path) as f:
        if not _same(f, installer.size, installer.sha256):
            raise UpdateError("o instalador mudou depois de conferido")
        popen(
            installer_args(installer.path, pid),
            env=installer_env(os.environ),
            cwd=str(installer.path.parent),
            creationflags=flags,
            close_fds=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


IDLE, DOWNLOADING, WAITING, INSTALLING, FAILED = "idle", "downloading", "waiting", "installing", "failed"


class Updater:
    """O botão de atualizar da janela: procura, baixa e confere numa thread, espera os downloads de
    música terminarem e então abre o instalador e fecha o TrackPort (``close``)."""

    def __init__(
        self,
        installed: str,
        folder: Path,
        *,
        busy: Callable[[], bool],
        close: Callable[[], None],
        can_install: Callable[[], bool] = installable,
        find: Callable[[str], Update | None] = check,
        fetch: Callable[..., Installer] = fetch_installer,
        launch: Callable[[Installer, int], None] = launch_installer,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._installed = installed
        self._folder = folder
        self._busy = busy
        self._close = close
        self._can_install = can_install
        self._find = find
        self._fetch = fetch
        self._launch = launch
        self._sleep = sleep
        self._lock = threading.Lock()
        self._offered: Update | None = None  # a última versão oferecida: é ela que o botão instala
        self._state = IDLE
        self._done = 0

    def check(self) -> str:
        """A resposta para a interface, no formato do APK: {"latest": null} ou {"latest", "url",
        "install"}; "" quando não deu para procurar."""
        try:
            update = self._find(self._installed)
        except Exception as e:  # noqa: BLE001 — sem internet, GitHub fora, resposta estranha
            log.warning("não consegui procurar atualização: %s", e.__class__.__name__)
            return ""
        with self._lock:
            # com uma atualização em andamento, o andamento continua falando da versão que está baixando
            if self._state in (IDLE, FAILED):
                self._offered = update
        if update is None:
            return json.dumps({"latest": None})
        return json.dumps({"latest": update.version, "url": update.page_url, "install": self._can_install()})

    def start(self) -> bool:
        """Começa a baixar a versão oferecida; False se não há o que instalar ou se já começou."""
        with self._lock:
            update = self._offered
            if update is None or self._state not in (IDLE, FAILED) or not self._can_install():
                return False
            self._state, self._done = DOWNLOADING, 0
        threading.Thread(target=self._run, args=(update,), name="trackport-update", daemon=True).start()
        return True

    def status(self) -> dict:
        with self._lock:
            update = self._offered
            return {
                "state": self._state,
                "version": update.version if update else None,
                "done": self._done,
                "total": update.installer_size if update else 0,
            }

    def _progress(self, done: int) -> None:
        with self._lock:
            self._done = done

    def _set(self, state: str) -> None:
        with self._lock:
            self._state = state

    def _run(self, update: Update) -> None:
        try:
            installer = self._fetch(update, self._folder, self._progress)
            # nunca interrompe um download de música: o instalador espera eles terminarem
            while self._busy():
                self._set(WAITING)
                self._sleep(BUSY_POLL_SECONDS)
            self._set(INSTALLING)
            self._launch(installer, os.getpid())
        except Exception as e:  # noqa: BLE001 — a interface mostra que falhou; o motivo fica no log
            log.warning("a atualização falhou: %s: %s", e.__class__.__name__, e)
            self._set(FAILED)
            return
        self._close()


# ───────────── Linux e Mac: o ambiente do uv tool ─────────────

UV_SECONDS = 20 * 60  # o uv baixa de novo o que mudou (no Linux, a janela do Qt pode ter ~200 MB)


def tool_requirements(platform: str = sys.platform) -> list[str]:
    """O que a instalação de uma linha põe ao lado do TrackPort (site/instalar.sh): o Deno do yt-dlp e
    a janela (no Linux, com o Qt). As duas listas têm de andar juntas."""
    window = "pywebview[qt]>=5.3" if platform.startswith("linux") else "pywebview>=5.3"
    return ["yt-dlp[deno]", window]


def uv_tool_env(prefix: str = sys.prefix) -> bool:
    """True se este Python é o ambiente que o `uv tool install` criou (ele deixa o recibo ali)."""
    return (Path(prefix) / "uv-receipt.toml").is_file()


def find_uv(environ: Mapping[str, str] = os.environ, home: Path | None = None) -> str | None:
    """O comando uv. Aberto pelo ícone do menu, o PATH pode não ter a pasta onde a linha o instalou."""
    found = shutil.which("uv", path=environ.get("PATH"))
    if found:
        return found
    home = home or Path.home()
    bins = [environ.get("XDG_BIN_HOME"), str(home / ".local" / "bin"), str(home / ".cargo" / "bin")]
    for folder in filter(None, bins):
        candidate = Path(folder) / "uv"
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def tool_installable(platform: str = sys.platform, prefix: str = sys.prefix) -> bool:
    """A janela do Linux ou do Mac que veio da instalação de uma linha, com o uv à mão."""
    return platform in ("linux", "darwin") and uv_tool_env(prefix) and find_uv() is not None


def tool_install_args(uv: str, wheel: Path, requirements: list[str]) -> list[str]:
    args = [uv, "tool", "install", "--force"]
    for requirement in requirements:
        args += ["--with", requirement]
    return [*args, str(wheel)]


def relaunch_args(pid: int, trackport: str, app: Path | None) -> list[str]:
    """Espera este processo sair e abre o TrackPort de novo (no Mac, pelo .app, para o Dock mostrar
    o ícone dele); antes, refaz o ícone do menu com a versão nova."""
    reopen = 'exec open "$3"' if app is not None else 'exec "$2" --app'
    script = (
        'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; '
        '"$2" --install-shortcut >/dev/null 2>&1; ' + reopen
    )
    return ["/bin/sh", "-c", script, "trackport-update", str(pid), trackport, str(app or "")]


def install_wheel(
    installer: Installer,
    pid: int,
    run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
    popen: Callable[..., object] = subprocess.Popen,
    platform: str = sys.platform,
    home: Path | None = None,
) -> None:
    """Confere de novo o wheel, instala por cima com o uv (como a linha de instalação: sem o Deno para
    este sistema, vai sem ele) e deixa pronto quem abre o TrackPort de novo quando este processo sair."""
    uv = find_uv()
    if uv is None:
        raise UpdateError("o uv não foi encontrado")
    with held(installer.path) as f:
        if not _same(f, installer.size, installer.sha256):
            raise UpdateError("o pacote mudou depois de conferido")
        quiet = {"stdin": subprocess.DEVNULL, "capture_output": True, "timeout": UV_SECONDS, "check": False}
        wanted = tool_requirements(platform)
        for requirements in (wanted, wanted[1:]):
            done = run(tool_install_args(uv, installer.path, requirements), **quiet)
            if done.returncode == 0:
                break
            log.warning("o uv não instalou com %s: %s", requirements, done.stderr[-500:])
        else:
            raise UpdateError("o uv não conseguiu instalar a versão nova")
    found = run([uv, "tool", "dir", "--bin"], **quiet)
    folder = found.stdout.decode("utf-8", "replace").strip() if found.returncode == 0 else ""
    trackport = Path(folder) / "trackport" if folder else None
    if trackport is None or not trackport.is_file():
        raise UpdateError("a versão nova foi instalada, mas o comando trackport não apareceu")
    app = (home or Path.home()) / "Applications" / "TrackPort.app"
    popen(
        relaunch_args(pid, str(trackport), app if platform == "darwin" and app.is_dir() else None),
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
    )
