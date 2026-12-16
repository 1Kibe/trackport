"""A janela do app: nasce maximizada, cabe na tela e volta do mini player como estava."""

import pytest

from trackport import desktop


@pytest.mark.parametrize(
    ("screen", "size"),
    [
        (None, (1280, 840)),  # tela desconhecida: o tamanho de sempre
        ((1920, 1080), (1280, 840)),  # cabe: o tamanho de sempre
        ((1366, 768), (1229, 691)),  # notebook: 90% da tela, sem passar da borda
        ((200, 200), desktop.MIN_SIZE),  # nunca menor que o mínimo da janela
    ],
)
def test_window_fits_the_screen(screen, size):
    assert desktop.window_size(screen) == size


class Event:
    def __init__(self):
        self.handlers = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self

    def set(self):
        for handler in self.handlers:
            handler()


class Events:
    def __init__(self):
        self.maximized, self.restored = Event(), Event()


class FakeWindow:
    """A janela do pywebview fora do Windows: anota o que a ponte pediu."""

    def __init__(self):
        self.events = Events()
        self.calls = []
        self._on_top = False

    @property
    def on_top(self):
        return self._on_top

    @on_top.setter
    def on_top(self, value):
        self._on_top = value
        self.calls.append(("on_top", value))

    def resize(self, w, h):
        self.calls.append(("resize", w, h))

    def restore(self):
        self.calls.append(("restore",))
        self.events.restored.set()

    def maximize(self):
        self.calls.append(("maximize",))
        self.events.maximized.set()


@pytest.fixture
def linux(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "linux")


def test_mini_player_leaves_maximized_and_comes_back_maximized(linux):
    window = FakeWindow()
    bridge = desktop.Bridge(normal_size=(1000, 700))
    bridge.attach(window)
    assert bridge.mini(True)
    assert window.calls == [("restore",), ("on_top", True), ("resize", *desktop.MINI_SIZE)]
    window.calls.clear()
    assert bridge.mini(False)
    assert window.calls == [("on_top", False), ("resize", 1000, 700), ("maximize",)]


def test_mini_player_keeps_a_window_that_was_not_maximized(linux):
    window = FakeWindow()
    bridge = desktop.Bridge(normal_size=(1000, 700))
    bridge.attach(window)
    window.events.restored.set()  # a pessoa tirou do maximizado
    bridge.mini(True)
    bridge.mini(False)
    assert ("restore",) not in window.calls
    assert ("maximize",) not in window.calls
    assert window.calls[-1] == ("resize", 1000, 700)


def test_mini_player_without_a_window(linux):
    assert desktop.Bridge().mini(True) is False


class FakeWin32:
    """As chamadas do Windows: uma janela maximizada em 2560x1400, com o tamanho de antes 1000x700."""

    RESTORE, MAXIMIZE = desktop._Win32.RESTORE, desktop._Win32.MAXIMIZE

    def __init__(self, zoomed=True, scale=1.5):
        self.is_zoomed, self._scale = zoomed, scale
        self.box = (0, 0, 2560, 1400) if zoomed else (300, 200, 1000, 700)
        self.calls = []

    def find(self):
        return 42

    def rect(self, hwnd):
        return self.box

    def scale(self, hwnd):
        return self._scale

    def zoomed(self, hwnd):
        return self.is_zoomed

    def show(self, hwnd, command):
        self.calls.append(("show", command))
        if command == self.RESTORE:
            self.is_zoomed, self.box = False, (300, 200, 1000, 700)
        elif command == self.MAXIMIZE:
            self.is_zoomed = True

    def place(self, hwnd, on_top, x, y, w, h):
        self.calls.append(("place", on_top, x, y, w, h))
        self.box = (x, y, w, h)


@pytest.fixture
def windows(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "win32")


def test_windows_mini_player_restores_first_and_maximizes_again(windows):
    win = FakeWin32(zoomed=True)
    bridge = desktop.Bridge()
    bridge._win32 = win
    assert bridge.mini(True)
    mini = (int(desktop.MINI_SIZE[0] * 1.5), int(desktop.MINI_SIZE[1] * 1.5))
    assert win.calls == [("show", win.RESTORE), ("place", True, 300, 200, *mini)]
    win.calls.clear()
    assert bridge.mini(False)
    assert win.calls == [("place", False, 300, 200, 1000, 700), ("show", win.MAXIMIZE)]
    assert win.is_zoomed


def test_windows_mini_player_keeps_a_window_that_was_not_maximized(windows):
    win = FakeWin32(zoomed=False)
    bridge = desktop.Bridge()
    bridge._win32 = win
    bridge.mini(True)
    bridge.mini(False)
    assert [c for c in win.calls if c[0] == "show"] == []
    assert win.calls[-1] == ("place", False, 300, 200, 1000, 700)


def test_windows_mini_player_twice_keeps_the_first_size(windows):
    win = FakeWin32(zoomed=True)
    bridge = desktop.Bridge()
    bridge._win32 = win
    bridge.mini(True)
    bridge.mini(True)  # o mini player pedido de novo não troca o tamanho guardado pelo do mini
    win.calls.clear()
    bridge.mini(False)
    assert win.calls == [("place", False, 300, 200, 1000, 700), ("show", win.MAXIMIZE)]
