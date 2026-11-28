"""App de janela: o mesmo servidor local, numa janela própria em vez do navegador.

Usa o pywebview (no Windows, o Edge WebView2, que já vem no sistema). Fechar a janela encerra o
TrackPort; com download em andamento, ele pergunta antes. ``trackport --app`` abre assim, e o
instalador do Windows abre direto nesse modo.
"""

from __future__ import annotations

import contextlib
import os
import sys
import threading
import time
from pathlib import Path

from trackport import folders as fold
from trackport.sources.spotify_api import default_cache

ACTIVE = ("resolving", "running", "paused")
ICON = Path(__file__).parent / "assets" / "trackport.ico"
APP_ID = "1Kibe.TrackPort"  # agrupa a janela na barra de tarefas como TrackPort, com o ícone dele
START_TIMEOUT = 15.0  # segundos esperando o servidor começar a escutar


def data_dir() -> Path:
    """Pasta de dados do app (perfil da janela e log): %LOCALAPPDATA%\\TrackPort no Windows."""
    local = os.environ.get("LOCALAPPDATA")
    return Path(local) / "TrackPort" if local else default_cache().parent


def use_bundled_tools() -> None:
    """No app empacotado, o ffmpeg e o runtime JS do yt-dlp vêm na pasta bin/ ao lado do
    programa: entram na frente do PATH (o yt-dlp e a tela de Configurações procuram por lá)."""
    base = getattr(sys, "_MEIPASS", None)
    if base and (Path(base) / "bin").is_dir():
        os.environ["PATH"] = f"{Path(base) / 'bin'}{os.pathsep}{os.environ.get('PATH', '')}"


def log_to_file() -> None:
    """Sem console (app empacotado), print e erros vão para um arquivo em vez de sumir."""
    if not getattr(sys, "frozen", False) and sys.stdout is not None and sys.stderr is not None:
        return
    folder = data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "trackport.log"
    if path.is_file() and path.stat().st_size > 1_000_000:  # não cresce sem fim
        path.replace(folder / "trackport.old.log")
    log = open(path, "a", encoding="utf-8", buffering=1)  # noqa: SIM115
    sys.stdout = sys.stderr = log


def _active(manager) -> list[dict]:
    return [j for j in manager.list_jobs() if j["status"] in ACTIVE]


def closing_question(manager) -> str | None:
    """O que perguntar antes de fechar a janela; None se nada está baixando (fecha direto)."""
    n = len(_active(manager))
    if not n:
        return None
    text = "1 download em andamento" if n == 1 else f"{n} downloads em andamento"
    return f"{text}. Se fechar agora, ele para; as faixas já baixadas ficam na pasta."


def run(**options) -> int:
    """Abre a janela com o servidor rodando numa thread. options: os mesmos de server.prepare."""
    try:
        import webview
    except ImportError:
        print(
            "A janela precisa do pywebview: instale com `uv sync --extra desktop` "
            "(ou `pip install 'trackport[desktop]'`), ou rode sem --app para usar o navegador.",
            file=sys.stderr,
        )
        return 2
    import uvicorn

    from trackport.web.server import prepare

    if options.get("allow_hosts") or options.get("host", "127.0.0.1") not in ("127.0.0.1", "localhost"):
        print("A janela roda só neste computador: sem --host nem --allow-host com --app.", file=sys.stderr)
        return 2
    options = {**options, "host": "127.0.0.1", "allow_hosts": None}
    p = prepare(**options)
    # timeout_graceful_shutdown: ao fechar, não espera a conexão de eventos ao vivo terminar sozinha
    config = uvicorn.Config(
        p.app, host="127.0.0.1", port=p.port, log_level="warning", timeout_graceful_shutdown=1
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, name="trackport-server", daemon=True)
    thread.start()
    deadline = time.monotonic() + START_TIMEOUT
    while not server.started and thread.is_alive() and time.monotonic() < deadline:
        time.sleep(0.05)
    if not server.started:
        print("O servidor do TrackPort não iniciou.", file=sys.stderr)
        return 1

    # ?desktop=1: a interface sabe que está na janela (sem service worker, links no navegador)
    window = webview.create_window(
        "TrackPort",
        f"{p.url}/?desktop=1",
        width=1280,
        height=840,
        min_size=(380, 560),
        background_color="#05061a",
    )

    def pick(start: Path) -> str | None:
        chosen = window.create_file_dialog(webview.FileDialog.FOLDER, directory=str(start))
        return str(chosen[0]) if chosen else None

    fold.use_picker(pick)

    def on_closing() -> bool:
        question = closing_question(p.manager)
        # False cancela o fechamento
        return question is None or window.create_confirmation_dialog("Fechar o TrackPort?", question)

    window.events.closing += on_closing
    storage = data_dir() / "webview"
    storage.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        import ctypes

        with contextlib.suppress(Exception):  # sem isso, rodando pelo python.exe, vira "Python"
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    try:
        # private_mode=False: tema e preferências da interface ficam salvos entre aberturas
        webview.start(
            private_mode=False, storage_path=str(storage), icon=str(ICON) if ICON.is_file() else None
        )
    finally:
        fold.use_picker(None)
        for job in _active(p.manager):
            p.manager.cancel(job["id"])
        server.should_exit = True
        thread.join(timeout=3)
    return 0
