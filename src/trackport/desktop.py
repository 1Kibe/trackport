"""App de janela: o mesmo servidor local, numa janela própria em vez do navegador.

Usa o pywebview (no Windows, o Edge WebView2, que já vem no sistema). Fechar a janela encerra o
TrackPort; com download em andamento, ele pergunta antes. ``trackport --app`` abre assim, e o
instalador do Windows abre direto nesse modo.
"""

from __future__ import annotations

import contextlib
import os
import re
import sys
import threading
import time
from pathlib import Path

import trackport
from trackport import folders as fold
from trackport import update
from trackport.datadir import data_dir as cache_dir

ACTIVE = ("resolving", "running", "paused")
ICON = Path(__file__).parent / "assets" / "trackport.ico"
APP_ID = "1Kibe.TrackPort"  # agrupa a janela na barra de tarefas como TrackPort, com o ícone dele
START_TIMEOUT = 15.0  # segundos esperando o servidor começar a escutar


def data_dir() -> Path:
    """Pasta de dados do app (perfil da janela e log): %LOCALAPPDATA%\\TrackPort no Windows."""
    local = os.environ.get("LOCALAPPDATA")
    return Path(local) / "TrackPort" if local else cache_dir()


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


MINI_SIZE = (340, 500)
MIN_SIZE = (240, 320)  # pequeno o bastante para o mini player


def _find_hwnd(title: str) -> int:
    """Janela visível deste processo com esse título (Windows)."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    pid = os.getpid()
    found = ctypes.c_void_p(0)

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def check(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, buf, 256)
            if buf.value == title:
                found.value = hwnd
                return False
        return True

    user32.EnumWindows(check, 0)
    return found.value or 0


def _rgb(hex_color: str) -> int:
    """#rrggbb para COLORREF do Windows (0x00bbggrr)."""
    r, g, b = (int(hex_color[i : i + 2], 16) for i in (1, 3, 5))
    return r | (g << 8) | (b << 16)


# barra de título no tema: preta no escuro, branca no claro (cores do fundo e do texto do app)
TITLE_BAR = {
    "dark": {"caption": "#05061a", "text": "#f4f3f8"},
    "light": {"caption": "#ffffff", "text": "#17131f"},
}

_HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")  # só ASCII: \d e int() aceitariam algarismos de outros alfabetos


def _luminance(code: str) -> float:
    """Luminância relativa do WCAG 2 de um #rrggbb."""

    def linear(v: float) -> float:
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    r, g, b = (linear(int(code[i : i + 2], 16) / 255) for i in (1, 3, 5))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _contrast(a: str, b: str) -> float:
    la, lb = _luminance(a), _luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def title_bar_colors(name: str, base: object = None) -> dict[str, object]:
    """Cores da barra de título: ``caption`` (fundo), ``text`` e ``dark`` (botões da janela claros).

    No tema escuro, ``base`` (a cor Base das cores do fundo, mandada pela página) vira o fundo da
    barra, com o texto claro ou escuro conforme o contraste. Sem ``base``, ou com qualquer coisa que
    não seja ``#rrggbb``, vale a barra de sempre (é o caso da Original). No tema claro a barra
    continua branca, com ou sem ``base``.
    """
    fixed = TITLE_BAR[name]
    if name != "dark" or not isinstance(base, str) or not _HEX_COLOR.fullmatch(base):
        return {**fixed, "dark": name == "dark"}
    caption = base.lower()
    light, dark = TITLE_BAR["dark"]["text"], TITLE_BAR["light"]["text"]
    text = light if _contrast(light, caption) >= _contrast(dark, caption) else dark
    return {"caption": caption, "text": text, "dark": text == light}


def _dwm_set(hwnd: int, attr: int, value: int) -> None:
    """DwmSetWindowAttribute com um valor inteiro (Windows 10 e 11)."""
    import ctypes
    from ctypes import wintypes

    v = wintypes.DWORD(value)
    ctypes.windll.dwmapi.DwmSetWindowAttribute(wintypes.HWND(hwnd), attr, ctypes.byref(v), ctypes.sizeof(v))


class Bridge:
    """Funções que a página da janela pode chamar (window.pywebview.api): o mini player (encolher a
    janela e deixá-la por cima das outras, e voltar ao tamanho de antes), a cor da barra de título e
    a atualização do app (procurar, instalar e o andamento).

    No Windows usa o SetWindowPos direto: o pywebview muda o "sempre por cima" a partir da thread
    da chamada, fora da thread da janela, e isso travava a interface.

    O pywebview expõe à página todo atributo público: o que não é para ela começa com "_"."""

    def __init__(self, updater: update.Updater | None = None) -> None:
        self._window = None
        self._normal: tuple[int, int, int, int] | None = None  # x, y, largura, altura (físicos)
        self._updater = updater

    def check_update(self) -> str:
        """{"latest": null} ou {"latest", "url", "install"} (o formato do APK); "" sem resposta."""
        return self._updater.check() if self._updater else ""

    def install_update(self) -> bool:
        """Baixa a versão oferecida pela última busca, confere e instala; False se não começou."""
        return bool(self._updater and self._updater.start())

    def update_status(self) -> dict:
        """{"state", "version", "done", "total"}: o andamento que a interface mostra."""
        return self._updater.status() if self._updater else {"state": update.IDLE}

    def attach(self, window) -> None:
        self._window = window

    def mini(self, on: bool) -> bool:
        if sys.platform == "win32":
            return self._mini_windows(bool(on))
        w = self._window
        if w is None:
            return False
        w.on_top = bool(on)
        w.resize(*(MINI_SIZE if on else (1280, 840)))
        return True

    def theme(self, name: str, base: object = None) -> bool:
        """Pinta a barra de título como o tema da interface (Windows 10 e 11). No escuro, ``base``
        é a cor Base das cores do fundo (ver ``title_bar_colors``); a Original não manda nada."""
        if sys.platform != "win32" or name not in TITLE_BAR:
            return False
        hwnd = _find_hwnd("TrackPort")
        if not hwnd:
            return False
        colors = title_bar_colors(name, base)
        _dwm_set(hwnd, 20, 1 if colors["dark"] else 0)  # DWMWA_USE_IMMERSIVE_DARK_MODE: botões e borda
        _dwm_set(hwnd, 35, _rgb(str(colors["caption"])))  # DWMWA_CAPTION_COLOR (Windows 11)
        _dwm_set(hwnd, 36, _rgb(str(colors["text"])))  # DWMWA_TEXT_COLOR (Windows 11)
        return True

    def _mini_windows(self, on: bool) -> bool:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        hwnd = _find_hwnd("TrackPort")
        if not hwnd:
            return False
        topmost, notopmost = wintypes.HWND(-1), wintypes.HWND(-2)
        no_activate = 0x0010
        if on:
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            if self._normal is None:
                self._normal = (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)
            scale = (user32.GetDpiForWindow(hwnd) or 96) / 96
            w, h = int(MINI_SIZE[0] * scale), int(MINI_SIZE[1] * scale)
            user32.SetWindowPos(hwnd, topmost, rect.left, rect.top, w, h, no_activate)
        else:
            x, y, w, h = self._normal or (100, 100, 1280, 840)
            user32.SetWindowPos(hwnd, notopmost, x, y, w, h, no_activate)
            self._normal = None
        return True


def _active(manager) -> list[dict]:
    return [j for j in manager.list_jobs() if j["status"] in ACTIVE]


def closing_question(manager) -> str | None:
    """O que perguntar antes de fechar a janela; None se nada está baixando (fecha direto)."""
    n = len(_active(manager)) + manager.review.active()  # playlists, escolhas e trocas de áudio
    if not n:
        return None
    text = "1 download em andamento" if n == 1 else f"{n} downloads em andamento"
    return f"{text}. Se fechar agora, ele para; as faixas já baixadas ficam na pasta."


def page_url(base: str, version: str = trackport.__version__) -> str:
    """Endereço da interface na janela. ?desktop=1: ela sabe que está na janela (sem service worker,
    links no navegador). A versão no endereço faz cada versão nova abrir um endereço que a janela nunca
    guardou, então ela não reaproveita o index.html da versão anterior."""
    return f"{base}/?desktop=1&v={version}"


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

    # atualização: o instalador de antes sai; o novo só fecha a janela depois dos downloads de música
    updates = data_dir() / "updates"
    update.clean(updates)
    leaving = threading.Event()

    def close_for_update() -> None:
        leaving.set()
        window.destroy()

    updater = update.Updater(
        trackport.__version__,
        updates,
        busy=lambda: closing_question(p.manager) is not None,
        close=close_for_update,
    )

    bridge = Bridge(updater)
    window = webview.create_window(
        "TrackPort",
        page_url(p.url),
        width=1280,
        height=840,
        min_size=MIN_SIZE,
        background_color="#05061a",
        js_api=bridge,
    )
    bridge.attach(window)

    def pick(start: Path) -> str | None:
        chosen = window.create_file_dialog(webview.FileDialog.FOLDER, directory=str(start))
        return str(chosen[0]) if chosen else None

    fold.use_picker(pick)

    def on_closing() -> bool:
        if leaving.is_set():  # o instalador da versão nova já está esperando este processo sair
            return True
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
