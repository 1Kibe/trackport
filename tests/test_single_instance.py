"""Uma instância só: abrir o TrackPort de novo reaproveita o que já roda na porta, em vez de subir um
segundo servidor numa porta aleatória."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport import desktop
from trackport.jobs import JobManager
from trackport.web import app as web
from trackport.web import instance, server


def make_client(tmp_path, window_front=None, local=True):
    m = JobManager(tmp_path, resolver=lambda link: collection(), download=fake_download, workers=1)
    app = web.create_app(
        m, allowed_hosts=["testserver"], local=local, static_dir=None, window_front=window_front
    )
    return TestClient(app)


def test_front_brings_the_window(tmp_path):
    asked = []
    client = make_client(tmp_path, window_front=lambda: asked.append(1) or True)
    r = client.post("/api/window/front")
    assert r.status_code == 200 and r.json() == {"window": True}
    assert asked == [1]


def test_front_without_a_window_says_so(tmp_path):
    assert make_client(tmp_path).post("/api/window/front").json() == {"window": False}


def test_front_refuses_from_outside(tmp_path):
    asked = []
    client = make_client(tmp_path, window_front=lambda: asked.append(1) or True, local=False)
    assert client.post("/api/window/front").status_code == 403
    assert asked == []


def test_front_refuses_another_site(tmp_path):
    asked = []
    client = make_client(tmp_path, window_front=lambda: asked.append(1) or True)
    r = client.post(
        "/api/window/front", headers={"Origin": "https://example.com", "Sec-Fetch-Site": "cross-site"}
    )
    assert r.status_code == 403
    assert asked == []


class Fake(BaseHTTPRequestHandler):
    health: object = {"status": "ok", "version": "0.7.2", "local": True, "dependencies": {}}
    front: object = {"window": True}
    posts: ClassVar[list[str]] = []
    proof: instance.Instance | None = None  # o segredo do TrackPort de verdade; None: um impostor
    redirect: str | None = None

    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/api/health" and self.redirect:
            self.send_response(302)
            self.send_header("Location", self.redirect)
            self.end_headers()
        elif url.path == "/api/health" and self.health is not None:
            body = self.health
            challenge = parse_qs(url.query).get("prova", [None])[0]
            if isinstance(body, dict) and self.proof is not None and challenge is not None:
                body = {**body, "prova": self.proof.respond(challenge)}
            self._send(200, body)
        else:
            self._send(404, {"detail": "Not Found"})

    def do_POST(self):
        type(self).posts.append(self.path)
        if self.path == "/api/window/front" and self.front is not None:
            self._send(200, self.front)
        else:
            self._send(404, {"detail": "Not Found"})

    def log_message(self, *args):
        pass


@pytest.fixture
def fake_server(monkeypatch, tmp_path):
    """Um servidor local que finge ser um TrackPort já aberto (com o segredo dele gravado na pasta de
    dados desta pessoa) ou outro programa."""
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "dados"))
    monkeypatch.setattr(Fake, "posts", [])
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    monkeypatch.setattr(Fake, "proof", instance.Instance(httpd.server_address[1]))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd.server_address[1]
    httpd.shutdown()
    httpd.server_close()


def test_finds_trackport_on_the_port(fake_server):
    assert server.running_trackport("127.0.0.1", fake_server) == f"http://127.0.0.1:{fake_server}"


@pytest.mark.parametrize(
    "health",
    [
        None,  # outro programa: sem /api/health
        {"status": "ok"},  # outro programa com um /api/health parecido
        ["status", "ok"],
    ],
)
def test_another_program_on_the_port_is_not_trackport(fake_server, monkeypatch, health):
    monkeypatch.setattr(Fake, "health", health)
    monkeypatch.setattr(Fake, "proof", None)  # outro programa não sabe responder ao desafio
    assert server.running_trackport("127.0.0.1", fake_server) is None


def test_an_impostor_with_the_same_health_is_not_trackport(fake_server, monkeypatch):
    """Outro programa (de outra pessoa do computador, ou malicioso) imitando o /api/health inteiro, mas
    sem o segredo que o TrackPort desta pessoa gravou: o app sobe o dele."""
    monkeypatch.setattr(Fake, "proof", instance.Instance(fake_server, folder=instance.data_dir() / "outro"))
    assert server.running_trackport("127.0.0.1", fake_server) is None


def test_without_a_secret_for_the_port_nothing_is_asked(fake_server):
    instance._file(fake_server).unlink()
    assert server.running_trackport("127.0.0.1", fake_server) is None


def test_a_redirect_is_not_followed(fake_server, monkeypatch):
    monkeypatch.setattr(Fake, "redirect", "http://example.com/api/health")
    assert server.running_trackport("127.0.0.1", fake_server) is None


def test_the_secret_file_is_only_for_this_person(fake_server):
    path = instance._file(fake_server)
    assert len(bytes.fromhex(path.read_text(encoding="ascii"))) == 32
    if instance.os.name == "posix":
        assert path.stat().st_mode & 0o077 == 0
        assert path.parent.stat().st_mode & 0o077 == 0


def test_closing_removes_only_its_own_secret(tmp_path):
    first = instance.Instance(9999, folder=tmp_path)
    second = instance.Instance(9999, folder=tmp_path)  # outro subiu na porta depois
    first.close()
    assert second.path.is_file()
    second.close()
    assert not second.path.exists()


@pytest.mark.parametrize("challenge", ["", "abc", "Z" * 32, "a" * 129, None, 123])
def test_odd_challenges_get_no_answer(tmp_path, challenge):
    assert instance.Instance(1, folder=tmp_path).respond(challenge) is None


def test_health_answers_the_challenge(tmp_path):
    proof = instance.Instance(4321, folder=tmp_path)
    m = JobManager(tmp_path, resolver=lambda link: collection(), download=fake_download, workers=1)
    client = TestClient(
        web.create_app(m, allowed_hosts=["testserver"], local=True, static_dir=None, instance=proof)
    )
    assert "prova" not in client.get("/api/health").json()
    challenge = "ab" * 16
    expected = instance.answer(bytes.fromhex(proof.path.read_text(encoding="ascii")), challenge)
    assert client.get(f"/api/health?prova={challenge}").json()["prova"] == expected
    assert client.get("/api/health?prova=nada").json()["prova"] is None


def test_free_port_is_not_trackport():
    port = server.pick_port("127.0.0.1", 0)
    assert server.running_trackport("127.0.0.1", port) is None


def test_only_this_computer():
    assert server.running_trackport("0.0.0.0", 8765) is None


@pytest.mark.parametrize(
    ("front", "window"), [({"window": True}, True), ({"window": False}, False), (None, False)]
)
def test_bring_to_front(fake_server, monkeypatch, front, window):
    monkeypatch.setattr(Fake, "front", front)  # None: versão de antes, sem a rota
    assert server.bring_to_front(f"http://127.0.0.1:{fake_server}") is window
    assert Fake.posts == ["/api/window/front"]


def test_terminal_reuses_the_running_trackport(fake_server, monkeypatch, capsys):
    monkeypatch.setattr(Fake, "front", {"window": False})  # o outro roda no navegador
    opened = []
    monkeypatch.setattr(server.opener, "open_page", opened.append)
    monkeypatch.setattr(server, "prepare", lambda **kw: pytest.fail("subiu um segundo servidor"))
    assert server.serve(out=None, host="127.0.0.1", port=fake_server, allow_hosts=[]) == 0
    assert opened == [f"http://127.0.0.1:{fake_server}"]
    assert "já está aberto" in capsys.readouterr().out


def test_terminal_brings_the_window_instead_of_the_browser(fake_server, monkeypatch):
    opened = []
    monkeypatch.setattr(server.opener, "open_page", opened.append)
    monkeypatch.setattr(server, "prepare", lambda **kw: pytest.fail("subiu um segundo servidor"))
    assert server.serve(out=None, host="127.0.0.1", port=fake_server, allow_hosts=[]) == 0
    assert opened == []
    assert Fake.posts == ["/api/window/front"]


def test_app_reuses_the_running_trackport(fake_server, monkeypatch):
    pytest.importorskip("webview")
    monkeypatch.setattr(server, "prepare", lambda **kw: pytest.fail("subiu um segundo servidor"))
    assert desktop.run(out=None, host="127.0.0.1", port=fake_server, allow_hosts=[]) == 0
    assert Fake.posts == ["/api/window/front"]


class Win32Front:
    RESTORE, MAXIMIZE = desktop._Win32.RESTORE, desktop._Win32.MAXIMIZE

    def __init__(self, hwnd=42):
        self.hwnd, self.calls = hwnd, []

    def find(self):
        return self.hwnd

    def front(self, hwnd):
        self.calls.append(("front", hwnd))


def test_bridge_front_on_windows(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "win32")
    bridge = desktop.Bridge()
    bridge._win32 = Win32Front()
    assert bridge._front() is True
    assert bridge._win32.calls == [("front", 42)]
    bridge._win32 = Win32Front(hwnd=0)
    assert bridge._front() is False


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
        self.maximized, self.minimized, self.restored = Event(), Event(), Event()


class Window:
    def __init__(self):
        self.events, self.calls = Events(), []

    def restore(self):
        self.calls.append("restore")

    def maximize(self):
        self.calls.append("maximize")

    def show(self):
        self.calls.append("show")


@pytest.mark.parametrize(
    ("platform", "maximized", "calls"),
    [
        ("linux", True, ["restore", "maximize", "show"]),  # o Qt volta ao normal: maximiza de novo
        ("linux", False, ["restore", "show"]),
        ("darwin", True, ["restore", "show"]),  # no Mac, sair do Dock já volta como estava
    ],
)
def test_bridge_front_brings_a_minimized_window_back_as_it_was(monkeypatch, platform, maximized, calls):
    monkeypatch.setattr(desktop.sys, "platform", platform)
    bridge, window = desktop.Bridge(), Window()
    bridge.attach(window)
    if not maximized:
        window.events.restored.set()  # a pessoa tirou do maximizado
    window.events.minimized.set()
    assert bridge._front() is True
    assert window.calls == calls


def test_bridge_front_of_a_visible_window_just_shows_it(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "linux")
    bridge, window = desktop.Bridge(), Window()
    bridge.attach(window)
    assert bridge._front() is True
    assert window.calls == ["show"]


def test_back_from_the_taskbar_keeps_maximized(monkeypatch):
    """Minimizar e voltar não conta como "tirou do maximizado" para o mini player."""
    monkeypatch.setattr(desktop.sys, "platform", "linux")
    bridge, window = desktop.Bridge(), Window()
    bridge.attach(window)
    window.events.minimized.set()
    window.events.restored.set()  # voltou da barra
    assert bridge._maximized is True
