"""Pasta das músicas: padrão por sistema (Músicas/TrackPort), escolha salva e seletor nativo.

Funciona no Windows, no macOS e no Linux:

* Windows: a pasta Músicas oficial (SHGetKnownFolderPath), que pode ter sido movida para o
  OneDrive ou outro disco; o seletor é o do Tk (diálogo nativo "Selecionar pasta").
* macOS: ``~/Music``; o seletor é o ``choose folder`` do sistema (osascript).
* Linux: ``XDG_MUSIC_DIR`` (``~/.config/user-dirs.dirs``, por exemplo ``~/Música``); o seletor é
  o zenity ou o kdialog, com o Tk como reserva.
"""

from __future__ import annotations

import contextlib
import json
import os
import platform
import re
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

from trackport.sources.spotify_api import default_cache, write_private_json

APP_FOLDER = "TrackPort"
PICK_TITLE = "Pasta das músicas do TrackPort"
PICK_TIMEOUT = 600  # segundos com o seletor aberto


# ───────────── pasta padrão ─────────────


def _windows_music() -> Path | None:
    import ctypes
    from ctypes import wintypes

    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", wintypes.DWORD),
            ("Data2", wintypes.WORD),
            ("Data3", wintypes.WORD),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    # FOLDERID_Music = {4BD8D571-6D19-48D3-BE97-422220080E43}
    music = GUID(
        0x4BD8D571, 0x6D19, 0x48D3, (ctypes.c_ubyte * 8)(0xBE, 0x97, 0x42, 0x22, 0x20, 0x08, 0x0E, 0x43)
    )
    out = ctypes.c_wchar_p()
    if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(music), 0, None, ctypes.byref(out)) != 0:
        return None
    try:
        return Path(out.value) if out.value else None
    finally:
        ctypes.windll.ole32.CoTaskMemFree(out)


def _xdg_music(env: dict | os._Environ = os.environ) -> Path | None:
    if env.get("XDG_MUSIC_DIR"):
        return Path(env["XDG_MUSIC_DIR"]).expanduser()
    config = Path(env.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "user-dirs.dirs"
    with contextlib.suppress(OSError):
        for line in config.read_text(encoding="utf-8").splitlines():
            m = re.match(r'\s*XDG_MUSIC_DIR\s*=\s*"(.*)"\s*$', line)
            if m:
                value = m.group(1).replace("$HOME", str(Path.home()))
                if value.rstrip("/") != str(Path.home()):  # "$HOME/" significa "sem pasta própria"
                    return Path(value)
    return None


def music_dir() -> Path:
    """A pasta Músicas do usuário, conforme o sistema."""
    found = None
    system = platform.system()
    if system == "Windows":
        with contextlib.suppress(Exception):  # ctypes indisponível ou API falhou: usa o padrão
            found = _windows_music()
    elif system == "Linux":
        found = _xdg_music()
    return found or Path.home() / "Music"


def default_output_dir() -> Path:
    return music_dir() / APP_FOLDER


# ───────────── escolha salva ─────────────


class FolderSettings:
    """Guarda a pasta escolhida pela interface em settings.json, ao lado do token do Spotify."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self.file = (Path(base_dir) if base_dir else default_cache().parent) / "settings.json"

    def _load(self) -> dict:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def saved(self) -> Path | None:
        value = self._load().get("output_dir")
        return Path(value) if isinstance(value, str) and value else None

    def save(self, path: Path | None) -> None:
        data = self._load()
        if path is None:
            data.pop("output_dir", None)
        else:
            data["output_dir"] = str(path)
        write_private_json(self.file, data)


def resolve_output(cli_out: str | None, settings: FolderSettings) -> tuple[Path, bool]:
    """(pasta, travada). O -o da linha de comando vale para aquela execução e trava a escolha na
    interface; sem ele, vale a pasta salva pela interface e, sem ela, Músicas/TrackPort."""
    if cli_out:
        return Path(cli_out).expanduser(), True
    return settings.saved() or default_output_dir(), False


def _system_dirs() -> list[Path]:
    """Pastas do sistema onde a biblioteca nunca deve ser criada."""
    if platform.system() == "Windows":
        names = [
            os.environ.get(k) for k in ("SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData")
        ]
        return [Path(n).resolve() for n in names if n]
    candidates = [
        "/bin",
        "/boot",
        "/dev",
        "/etc",
        "/lib",
        "/proc",
        "/sbin",
        "/sys",
        "/usr",
        "/var",
        "/System",
    ]
    return [Path(p) for p in candidates]


def check_output_dir(raw: str) -> Path:
    """Valida a pasta digitada ou escolhida: absoluta, não a raiz do disco, criável e gravável."""
    path = Path(raw.strip()).expanduser()
    if not raw.strip() or not path.is_absolute():
        raise ValueError("Informe o caminho completo da pasta")
    path = path.resolve()
    if path.parent == path:
        raise ValueError("Escolha uma pasta, não a raiz do disco")
    if path == Path.home().resolve():
        # cada subpasta (Documentos, Área de Trabalho...) viraria uma "playlist" na biblioteca
        raise ValueError("Escolha uma pasta dentro da sua pasta pessoal, não ela inteira")
    if any(path == p or p in path.parents for p in _system_dirs()):
        raise ValueError("Essa é uma pasta do sistema: escolha outra")
    if path.exists() and not path.is_dir():
        raise ValueError("Esse caminho é um arquivo, não uma pasta")
    try:
        path.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path, prefix=".trackport-", delete=True):
            pass
    except OSError as e:
        raise ValueError(f"Não consigo gravar nessa pasta: {e.strerror or e}") from None
    return path


# ───────────── seletor nativo ─────────────


def _has_display() -> bool:
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _has_tk() -> bool:
    try:
        import tkinter  # noqa: F401
    except ImportError:
        return False
    return True


# seletor trocado por quem roda a interface (a janela do app usa o diálogo dela)
_picker: Callable[[Path], str | None] | None = None


def use_picker(picker: Callable[[Path], str | None] | None) -> None:
    global _picker
    _picker = picker


def can_pick_folder() -> bool:
    if _picker:
        return True
    system = platform.system()
    if system == "Darwin":
        return bool(shutil.which("osascript"))
    if system == "Linux":
        return _has_display() and bool(shutil.which("zenity") or shutil.which("kdialog") or _has_tk())
    return _has_tk()


def _run_picker(cmd: list[str]) -> str | None:
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=PICK_TIMEOUT)
    if r.returncode != 0:  # cancelado
        return None
    return r.stdout.strip() or None


def _tk_pick(initial: Path | None) -> str | None:
    import tkinter
    from tkinter import filedialog

    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)  # sem isso o diálogo pode abrir atrás do navegador
    try:
        chosen = filedialog.askdirectory(
            parent=root, title=PICK_TITLE, initialdir=str(initial or Path.home()), mustexist=False
        )
    finally:
        root.destroy()
    return chosen or None


def pick_folder(initial: Path | None = None) -> str | None:
    """Abre o seletor de pastas do sistema neste computador. None se o usuário cancelar."""
    system = platform.system()
    start = initial if initial and initial.is_dir() else Path.home()
    if _picker:
        return _picker(start)
    if system == "Darwin":
        script = (
            f'POSIX path of (choose folder with prompt "{PICK_TITLE}" '
            f'default location POSIX file "{str(start).replace(chr(34), "")}")'
        )
        return _run_picker(["osascript", "-e", script])
    if system == "Linux":
        if shutil.which("zenity"):
            return _run_picker(
                ["zenity", "--file-selection", "--directory", f"--title={PICK_TITLE}", f"--filename={start}/"]
            )
        if shutil.which("kdialog"):
            return _run_picker(["kdialog", "--getexistingdirectory", str(start), "--title", PICK_TITLE])
    return _tk_pick(start)
