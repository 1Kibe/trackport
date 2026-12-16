"""O ícone do TrackPort no menu de aplicativos (Linux) e na pasta Aplicativos (Mac).

``trackport --install-shortcut`` cria o ícone que abre a janela do app (``trackport --app``). A
instalação de uma linha (site/instalar.sh) chama no fim, e a atualização pela janela chama de novo.
Tudo fica na pasta da pessoa, sem senha de administrador:

* Linux: ``~/.local/share/applications/trackport.desktop`` e o ícone em
  ``~/.local/share/icons/hicolor/256x256/apps/trackport.png`` (ou sob ``$XDG_DATA_HOME``);
* Mac: ``~/Applications/TrackPort.app``, um pacote pequeno que roda ``trackport --app``.

No Windows, o ícone vem do instalador do app.
"""

from __future__ import annotations

import os
import plistlib
import shlex
import shutil
import struct
import sys
from pathlib import Path

import trackport

ICO = Path(__file__).parent / "assets" / "trackport.ico"
APP_NAME = "TrackPort"
DESKTOP_ID = "trackport"  # o nome do .desktop e a classe da janela no Linux: os dois juntam o ícone


class ShortcutError(Exception):
    """O ícone não pôde ser criado (sistema sem ícone de menu, janela não instalada)."""


def ico_png(size: int = 256, ico: Path = ICO) -> bytes:
    """A imagem PNG de `size` px guardada no .ico do app (a maior, se não houver essa)."""
    data = ico.read_bytes()
    reserved, kind, count = struct.unpack_from("<HHH", data)
    if reserved != 0 or kind != 1 or count == 0:
        raise ShortcutError("ícone do app ilegível")
    best: tuple[int, bytes] | None = None
    for i in range(count):
        w, _h, _c, _r, _p, _b, length, offset = struct.unpack_from("<BBBBHHII", data, 6 + 16 * i)
        image = data[offset : offset + length]
        if not image.startswith(b"\x89PNG"):
            continue
        width = w or 256
        if width == size:
            return image
        if best is None or width > best[0]:
            best = (width, image)
    if best is None:
        raise ShortcutError("o ícone do app não traz PNG")
    return best[1]


def icns(png: bytes) -> bytes:
    """Um .icns com uma imagem só: o PNG de 256 px (tipo ic08), que o Finder e o Dock ampliam."""
    entry = b"ic08" + struct.pack(">I", 8 + len(png)) + png
    return b"icns" + struct.pack(">I", 8 + len(entry)) + entry


def trackport_command(argv0: str | None = None) -> str:
    """O caminho absoluto do comando trackport que está rodando (o da instalação de uma linha)."""
    first = Path(argv0 if argv0 is not None else sys.argv[0])
    if first.name.startswith("trackport") and first.is_file():
        return str(first.absolute())
    found = shutil.which("trackport")
    if found is None:
        raise ShortcutError("o comando trackport não foi encontrado no PATH")
    return found


def _desktop_quote(arg: str) -> str:
    """Um argumento do Exec= de um .desktop, pela especificação do freedesktop: % vira %% (senão seria
    um código de campo), e com caractere reservado vai entre aspas, com " ` $ \\ escapados. O valor
    inteiro ainda passa pelo escape de texto do arquivo, que dobra as barras ("\\$" vira "\\\\$")."""
    if any(c in arg for c in "\n\r"):
        raise ShortcutError("o caminho do comando trackport tem quebra de linha")
    arg = arg.replace("%", "%%")
    if not any(c in arg for c in " \t\"'\\><~|&;$*?#()`"):
        return arg
    escaped = "".join("\\" + c if c in '"`$\\' else c for c in arg)
    return '"' + escaped.replace("\\", "\\\\") + '"'


def desktop_entry(command: str, icon: Path) -> str:
    return "\n".join(
        [
            "[Desktop Entry]",
            "Type=Application",
            f"Name={APP_NAME}",
            "Comment=Baixe playlists do Spotify, Deezer e YouTube Music em MP3",
            f"Exec={_desktop_quote(command)} --app",
            f"Icon={icon}",
            "Terminal=false",
            "Categories=AudioVideo;Audio;Music;",
            f"StartupWMClass={DESKTOP_ID}",
            "StartupNotify=true",
            "",
        ]
    )


def _write(path: Path, data: bytes, mode: int = 0o644) -> None:
    """Grava por um arquivo temporário ao lado: um ícone pela metade nunca aparece no menu."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.write_bytes(data)
    part.chmod(mode)
    part.replace(path)


def install_linux(command: str, home: Path, environ: dict[str, str]) -> list[Path]:
    data = Path(environ.get("XDG_DATA_HOME") or home / ".local" / "share")
    icon = data / "icons" / "hicolor" / "256x256" / "apps" / f"{DESKTOP_ID}.png"
    entry = data / "applications" / f"{DESKTOP_ID}.desktop"
    _write(icon, ico_png(256))
    _write(entry, desktop_entry(command, icon).encode("utf-8"), 0o755)
    return [entry, icon]


def install_mac(command: str, home: Path) -> list[Path]:
    app = home / "Applications" / f"{APP_NAME}.app"
    contents = app / "Contents"
    info = {
        "CFBundleName": APP_NAME,
        "CFBundleDisplayName": APP_NAME,
        "CFBundleIdentifier": "io.github.1kibe.trackport",
        "CFBundleExecutable": APP_NAME,
        "CFBundleIconFile": "trackport",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": trackport.__version__,
        "CFBundleVersion": trackport.__version__,
        "LSMinimumSystemVersion": "11.0",
        "NSHighResolutionCapable": True,
    }
    _write(contents / "Info.plist", plistlib.dumps(info))
    launcher = f"#!/bin/sh\nexec {shlex.quote(command)} --app\n"
    _write(contents / "MacOS" / APP_NAME, launcher.encode("utf-8"), 0o755)
    _write(contents / "Resources" / "trackport.icns", icns(ico_png(256)))
    os.utime(app)  # o Finder relê o pacote (e o ícone) quando a data muda
    return [app]


def window_ready(platform: str = sys.platform) -> bool:
    """A janela própria está instalada? (o pywebview e, no Linux, o motor do Qt)."""
    try:
        import webview  # noqa: F401

        if platform.startswith("linux"):
            from qtpy import QtWebEngineWidgets  # noqa: F401
    except Exception:  # noqa: BLE001 — sem o pacote, ou com o Qt sem uma biblioteca do sistema
        return False
    return True


def install(
    platform: str = sys.platform,
    home: Path | None = None,
    command: str | None = None,
    environ: dict[str, str] | None = None,
) -> list[Path]:
    """Cria (ou refaz) o ícone deste sistema e devolve o que foi gravado."""
    home = home or Path.home()
    environ = dict(os.environ if environ is None else environ)
    if platform.startswith("linux"):
        return install_linux(command or trackport_command(), home, environ)
    if platform == "darwin":
        return install_mac(command or trackport_command(), home)
    raise ShortcutError("no Windows, o ícone vem do instalador do app (TrackPort-windows-x64.exe)")


def main() -> int:
    if not window_ready():
        print(
            "A janela do TrackPort não está instalada: rode a linha de instalação de novo "
            "(https://1kibe.github.io/trackport/instalar.sh).",
            file=sys.stderr,
        )
        return 2
    try:
        made = install()
    except (ShortcutError, OSError) as e:
        print(f"Não deu para criar o ícone do TrackPort: {e}", file=sys.stderr)
        return 1
    for path in made:
        print(f"  {path}")
    return 0
