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
NORMAL_SIZE = (1280, 840)  # a janela fora de maximizada, se couber na tela
SCREEN_SHARE = 0.9  # numa tela menor, a janela fora de maximizada ocupa no máximo isto dela


def window_size(screen: tuple[int, int] | None) -> tuple[int, int]:
    """Tamanho da janela quando ela não está maximizada: 1280×840, ou 90% da tela se ela for menor
    (sem isso, numa tela de notebook a janela passava da borda). None: tela desconhecida."""
    if not screen:
        return NORMAL_SIZE
    fit = (int(screen[0] * SCREEN_SHARE), int(screen[1] * SCREEN_SHARE))
    return (
        max(MIN_SIZE[0], min(NORMAL_SIZE[0], fit[0])),
        max(MIN_SIZE[1], min(NORMAL_SIZE[1], fit[1])),
    )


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

    A janela nasce maximizada. O mini player sai do maximizado para encolher, e ao voltar devolve a
    janela como estava: maximizada, ou no tamanho e no lugar de antes.

    O pywebview expõe à página todo atributo público: o que não é para ela começa com "_"."""

    def __init__(
        self, updater: update.Updater | None = None, normal_size: tuple[int, int] = NORMAL_SIZE
    ) -> None:
        self._window = None
        self._normal: tuple[int, int, int, int] | None = None  # x, y, largura, altura (físicos)
        self._normal_size = normal_size
        self._maximized = True  # a janela nasce maximizada
        self._minimized = False
        self._was_maximized = False  # estado de antes do mini player
        self._updater = updater
        self._win32: _Win32 | None = None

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
        # fora do Windows, quem diz se a janela está maximizada são os eventos do pywebview
        events = getattr(window, "events", None)
        for name, handler in (
            ("maximized", self._on_maximized),
            ("minimized", self._on_minimized),
            ("restored", self._on_restored),
        ):
            event = getattr(events, name, None)
            if event is not None:
                event += handler

    def _on_maximized(self) -> None:
        self._maximized, self._minimized = True, False

    def _on_minimized(self) -> None:
        self._minimized = True

    def _on_restored(self) -> None:
        if self._minimized:  # voltou da barra de tarefas: continua maximizada ou não, como estava
            self._minimized = False
        else:
            self._maximized = False

    def _front(self) -> bool:
        """Traz a janela para a frente, de volta da barra de tarefas se preciso (outra abertura do
        TrackPort pediu). Fica fora da página: começa com "_"."""
        if sys.platform == "win32":
            win = self._win32 or _Win32()
            self._win32 = win
            hwnd = win.find()
            if not hwnd:
                return False
            win.front(hwnd)
            return True
        w = self._window
        if w is None:
            return False
        if self._minimized:
            was_maximized = self._maximized
            w.restore()  # no Qt, volta ao tamanho normal; no Mac, só sai do Dock
            if was_maximized and sys.platform != "darwin":
                w.maximize()
        w.show()
        return True

    def mini(self, on: bool) -> bool:
        if sys.platform == "win32":
            return self._mini_windows(bool(on))
        w = self._window
        if w is None:
            return False
        if on:
            self._was_maximized = self._maximized
            if self._maximized:
                w.restore()
            w.on_top = True
            w.resize(*MINI_SIZE)
        else:
            w.on_top = False
            w.resize(*self._normal_size)
            if self._was_maximized:
                w.maximize()
            self._was_maximized = False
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
        win = self._win32 or _Win32()
        self._win32 = win
        hwnd = win.find()
        if not hwnd:
            return False
        scale = win.scale(hwnd)
        if on:
            if self._normal is None:
                # maximizada, a janela primeiro volta ao tamanho de antes: é ele que fica guardado, e um
                # SetWindowPos numa janela maximizada a deixaria pequena, mas ainda marcada como maximizada
                self._was_maximized = win.zoomed(hwnd)
                if self._was_maximized:
                    win.show(hwnd, _Win32.RESTORE)
                self._normal = win.rect(hwnd)
            x, y, _, _ = win.rect(hwnd)
            win.place(hwnd, True, x, y, int(MINI_SIZE[0] * scale), int(MINI_SIZE[1] * scale))
        else:
            w, h = (int(v * scale) for v in self._normal_size)
            x, y, w, h = self._normal or (100, 100, w, h)
            win.place(hwnd, False, x, y, w, h)
            if self._was_maximized:
                win.show(hwnd, _Win32.MAXIMIZE)
            self._normal = None
            self._was_maximized = False
        return True


class _Win32:
    """As chamadas do Windows que o mini player usa (os testes põem uma de mentira no lugar)."""

    RESTORE, MAXIMIZE = 9, 3  # SW_RESTORE, SW_MAXIMIZE

    def __init__(self) -> None:
        import ctypes
        from ctypes import wintypes

        self._ctypes, self._wintypes = ctypes, wintypes
        self._user32 = ctypes.windll.user32

    def find(self) -> int:
        return _find_hwnd("TrackPort")

    def rect(self, hwnd: int) -> tuple[int, int, int, int]:
        r = self._wintypes.RECT()
        self._user32.GetWindowRect(hwnd, self._ctypes.byref(r))
        return (r.left, r.top, r.right - r.left, r.bottom - r.top)

    def scale(self, hwnd: int) -> float:
        return (self._user32.GetDpiForWindow(hwnd) or 96) / 96

    def zoomed(self, hwnd: int) -> bool:
        return bool(self._user32.IsZoomed(hwnd))

    def show(self, hwnd: int, command: int) -> None:
        self._user32.ShowWindow(hwnd, command)

    def front(self, hwnd: int) -> None:
        if self._user32.IsIconic(hwnd):  # minimizada: volta como estava (maximizada ou não)
            self._user32.ShowWindow(hwnd, self.RESTORE)
        self._user32.SetForegroundWindow(hwnd)

    def place(self, hwnd: int, on_top: bool, x: int, y: int, w: int, h: int) -> None:
        no_activate = 0x0010  # SWP_NOACTIVATE
        after = self._wintypes.HWND(-1 if on_top else -2)  # HWND_TOPMOST, HWND_NOTOPMOST
        self._user32.SetWindowPos(hwnd, after, x, y, w, h, no_activate)


def _active(manager) -> list[dict]:
    return [j for j in manager.list_jobs() if j["status"] in ACTIVE]


def closing_question(manager) -> str | None:
    """O que perguntar antes de fechar a janela; None se nada está baixando (fecha direto)."""
    n = len(_active(manager)) + manager.review.active()  # playlists, escolhas e trocas de áudio
    if not n:
        return None
    text = "1 download em andamento" if n == 1 else f"{n} downloads em andamento"
    return f"{text}. Se fechar agora, ele para; as faixas já baixadas ficam na pasta."


def _screen(webview) -> tuple[int, int] | None:
    """Largura e altura da tela principal; None se o pywebview não souber dizer."""
    try:
        first = webview.screens[0]
        return (int(first.width), int(first.height))
    except Exception:  # noqa: BLE001 — cada sistema falha de um jeito: sem tela conhecida, tamanho de sempre
        return None


def _userns_restricted(proc: Path = Path("/proc/sys/kernel")) -> bool:
    """O Linux barra os namespaces sem privilégio (Ubuntu 24.04 em diante, pelo AppArmor), e a caixa de
    areia do Chromium do Qt não abre: a janela ficaria em branco ou fecharia sozinha."""

    def flag(name: str) -> str:
        try:
            return (proc / name).read_text().strip()
        except OSError:
            return ""

    return flag("apparmor_restrict_unprivileged_userns") == "1" or flag("unprivileged_userns_clone") == "0"


def prepare_gui(platform: str = sys.platform) -> None:
    """Ajustes de cada sistema antes de abrir a janela. Linux: o Qt (motor do Chrome), com o nome
    "trackport" para juntar a janela ao ícone do menu. Mac: nome e ícone do TrackPort no Dock e no menu,
    no lugar dos do Python."""
    if platform.startswith("linux"):
        os.environ.setdefault("PYWEBVIEW_GUI", "qt")
        if os.environ.get("WAYLAND_DISPLAY"):
            # direto no Wayland, sem depender das bibliotecas do X11; se ele falhar, o X11 (XWayland)
            os.environ.setdefault("QT_QPA_PLATFORM", "wayland;xcb")
        if _userns_restricted():
            # a página é a do próprio TrackPort, servida por ele mesmo neste computador
            os.environ.setdefault("QTWEBENGINE_DISABLE_SANDBOX", "1")
        sys.argv[0] = "trackport"  # o Qt tira daqui a classe da janela (StartupWMClass do .desktop)
    elif platform == "darwin":
        with contextlib.suppress(Exception):
            from AppKit import NSApplication, NSImage
            from Foundation import NSBundle, NSData

            from trackport.shortcut import ico_png

            info = NSBundle.mainBundle().infoDictionary()
            if info is not None:
                info["CFBundleName"] = "TrackPort"
            png = ico_png(256)
            image = NSImage.alloc().initWithData_(NSData.dataWithBytes_length_(png, len(png)))
            NSApplication.sharedApplication().setApplicationIconImage_(image)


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

    from trackport.web import server as web_server
    from trackport.web.server import prepare

    prepare_gui()  # antes de qualquer chamada ao pywebview: ela já escolhe o motor da janela
    if options.get("allow_hosts") or options.get("host", "127.0.0.1") not in ("127.0.0.1", "localhost"):
        print("A janela roda só neste computador: sem --host nem --allow-host com --app.", file=sys.stderr)
        return 2
    options = {**options, "host": "127.0.0.1", "allow_hosts": None}
    running = web_server.running_trackport("127.0.0.1", options.get("port", 8765))
    if running:  # o ícone clicado de novo: a janela que já existe vem para a frente
        web_server.reuse_running(running, open_browser=True)
        return 0
    bridges: list[Bridge] = []  # a ponte nasce depois do servidor; o pedido da outra abertura a procura aqui
    p = prepare(**options, window_front=lambda: bool(bridges) and bridges[0]._front())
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

    # no Linux e no Mac, a versão nova é o wheel da release, instalado pelo uv (ver update.py)
    tool = (
        {}
        if sys.platform == "win32"
        else {
            "can_install": update.tool_installable,
            "find": update.check_wheel,
            "launch": update.install_wheel,
        }
    )
    updater = update.Updater(
        trackport.__version__,
        updates,
        busy=lambda: closing_question(p.manager) is not None,
        close=close_for_update,
        **tool,
    )

    size = window_size(_screen(webview))
    bridge = Bridge(updater, size)
    bridges.append(bridge)
    window = webview.create_window(
        "TrackPort",
        page_url(p.url),
        width=size[0],
        height=size[1],
        maximized=True,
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
        p.close()
    return 0
