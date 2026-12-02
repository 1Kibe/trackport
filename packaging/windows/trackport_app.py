"""Ponto de entrada do app do Windows (PyInstaller): abre o TrackPort na janela própria."""

import sys

from trackport import desktop
from trackport.preview import worker

worker.run_if_requested()  # o mesmo app vira o processo que baixa a prévia (sem abrir janela)
desktop.log_to_file()  # sem console: print e erros vão para %LOCALAPPDATA%\TrackPort\trackport.log
desktop.use_bundled_tools()  # ffmpeg e runtime JS que vêm junto, na pasta bin/

from trackport.cli import main  # noqa: E402 — depois de ajustar a saída e o PATH

sys.exit(main(["--app", *sys.argv[1:]]))
