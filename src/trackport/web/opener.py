"""Abrir a página do app e as pastas no programa padrão do sistema, sem herdar o terminal.

No Linux, o navegador aberto pelo `xdg-open` herdava o terminal do TrackPort e escrevia nele os próprios
avisos. O Chrome, por exemplo, escreve "Abrindo em uma sessão de navegador existente." e dois erros do
"zygote" quando entrega a página à janela que já estava aberta. São inofensivos, mas pareciam erros do
TrackPort. Agora o que esses programas escrevem vai para o nada.
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import webbrowser
from pathlib import Path

# o programa aberto segue sozinho: sem o terminal do TrackPort e fora do grupo dele (um Ctrl+C no
# terminal não fecha o navegador nem o gerenciador de arquivos)
_QUIET = {
    "stdin": subprocess.DEVNULL,
    "stdout": subprocess.DEVNULL,
    "stderr": subprocess.DEVNULL,
    "start_new_session": True,
}


def _desktop_opener() -> str | None:
    """O `xdg-open` de uma sessão com tela (X11 ou Wayland). None num servidor sem tela: lá o
    `webbrowser` pode escolher um navegador de texto, que precisa do terminal."""
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        return None
    return shutil.which("xdg-open")


def open_page(url: str) -> None:
    """Abre a interface no navegador padrão."""
    opener = _desktop_opener() if platform.system() == "Linux" else None
    # quem escolheu o navegador em $BROWSER continua com ele (o webbrowser respeita essa variável)
    if opener and not os.environ.get("BROWSER"):
        subprocess.Popen([opener, url], **_QUIET)
    else:
        webbrowser.open(url)


def open_folder(path: Path) -> None:
    """Abre a pasta no gerenciador de arquivos."""
    system = platform.system()
    if system == "Windows":
        os.startfile(path)  # type: ignore[attr-defined]
    elif system == "Darwin":
        subprocess.Popen(["open", str(path)], **_QUIET)
    else:
        subprocess.Popen(["xdg-open", str(path)], **_QUIET)
