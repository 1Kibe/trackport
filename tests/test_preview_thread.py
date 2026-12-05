"""A prévia no Android: sem outro processo Python, o mesmo worker roda numa thread do servidor. O prazo, o
tamanho e o cancelamento continuam valendo daqui. Nenhum teste acessa a rede: o yt-dlp é falso."""

from __future__ import annotations

import os
import threading
from pathlib import Path

import pytest

from test_preview_fetch import Clock, until
from test_preview_worker import MAX_BYTES, VID, FakeYDL, info
from trackport.preview import errors, fetch, worker
from trackport.preview.errors import PreviewError
from trackport.preview.fetch import Control
from trackport.preview.folder import Slot


class FolderYDL(FakeYDL):
    """O yt-dlp falso que grava na pasta que o servidor mandou (`paths.home`), não na pasta atual."""

    def process_info(self, got):
        self.processed = got
        done = 0
        target = Path(self.opts["paths"]["home"]) / self.opts["outtmpl"]["default"]
        with open(target, "wb") as f:
            for n in self.chunks:
                f.write(b"\0" * n)
                done += n
                for hook in self.opts["progress_hooks"]:
                    hook({"status": "downloading", "downloaded_bytes": done, "total_bytes": self.total})


class StallYDL(FakeYDL):
    """Grava um pouco e para de responder, sem chamar o gancho (uma leitura de rede parada)."""

    release = None

    def process_info(self, got):
        Path(self.opts["paths"]["home"], self.opts["outtmpl"]["default"]).write_bytes(b"\0" * 10)
        self.started.set()
        self.release.wait(10)


class SlowYDL(FakeYDL):
    """Baixa devagar, chamando o gancho a cada bloco: é onde o cancelamento chega."""

    def process_info(self, got):
        Path(self.opts["paths"]["home"], self.opts["outtmpl"]["default"]).write_bytes(b"\0" * 10)
        self.started.set()
        gate = threading.Event()
        for _ in range(2000):
            gate.wait(0.005)
            for hook in self.opts["progress_hooks"]:
                hook({"status": "downloading", "downloaded_bytes": 10, "total_bytes": None})


def go(slot, control, ydl, max_bytes=MAX_BYTES, video=VID):
    return fetch.download(
        video,
        slot,
        slot.folder.parent / "sandbox",
        control,
        max_seconds=1200,
        max_bytes=max_bytes,
        poll=0.01,
        in_process=True,
        ydl_class=ydl,
    )


@pytest.fixture(autouse=True)
def no_process(monkeypatch):
    """Na thread nada abre outro processo: se abrisse, o teste falha."""

    def boom(*a, **k):
        raise AssertionError("abriu um processo")

    monkeypatch.setattr(fetch, "_spawn", boom)
    monkeypatch.setattr(fetch, "default_command", boom)


@pytest.fixture
def slot(tmp_path):
    folder = tmp_path / "Prévias çã" / "dono-x"
    folder.mkdir(parents=True)
    return Slot(folder, "0123456789abcdef0123456789abcdef")


def request_for(slot):
    return {"video": VID, "name": slot.audio.name, "seconds": 1200, "bytes": MAX_BYTES, "deadline": 60}


def test_a_preview_downloads_in_a_thread_into_the_preview_folder(slot, tmp_path):
    cwd = os.getcwd()
    ydl = FolderYDL(info())
    go(slot, Control(60), ydl)
    assert slot.audio.stat().st_size == 2000
    assert os.getcwd() == cwd  # a pasta atual é do app todo: nunca muda
    assert ydl.opts["paths"] == {"home": str(slot.folder)}
    assert ydl.opts["outtmpl"] == {"default": slot.audio.name}
    assert sorted(p.name for p in slot.folder.iterdir()) == [slot.audio.name]
    assert not any(t.name == "preview-thread" and t.is_alive() for t in threading.enumerate())


def test_the_thread_keeps_the_same_yt_dlp_restrictions(slot):
    ydl = FolderYDL(info())
    go(slot, Control(60), ydl)
    opts = ydl.opts
    assert opts["cookiefile"] is None and opts["cookiesfrombrowser"] is None
    assert opts["usenetrc"] is False and opts["cachedir"] is False
    assert opts["postprocessors"] == [] and opts["allowed_extractors"] == ["youtube"]
    assert opts["max_filesize"] == MAX_BYTES
    assert opts["socket_timeout"] == fetch.THREAD_SOCKET_TIMEOUT < worker.SOCKET_TIMEOUT
    assert os.environ[worker.PLUGINS_OFF] == "1"


@pytest.mark.parametrize(
    ("found", "code"),
    [
        (info(duration=1201), errors.TOO_LONG),
        (info(filesize=MAX_BYTES + 1), errors.TOO_LARGE),
        (info(protocol="m3u8_native"), errors.UNSUPPORTED),
        (info(id="outroooooo1"), errors.UNSUPPORTED),
    ],
)
def test_the_workers_own_checks_become_the_same_errors(slot, found, code):
    with pytest.raises(PreviewError) as e:
        go(slot, Control(60), FolderYDL(found))
    assert e.value.code == code
    assert not slot.audio.exists()


def test_a_file_growing_past_the_limit_is_stopped(slot):
    with pytest.raises(PreviewError) as e:
        go(slot, Control(60), FolderYDL(info(filesize=None), chunks=(1000,) * 10), max_bytes=3000)
    assert e.value.code == errors.TOO_LARGE


def test_an_empty_download_fails_and_a_crash_in_the_worker_is_not_fatal(slot):
    class Empty(FolderYDL):
        def process_info(self, got):
            Path(self.opts["paths"]["home"], self.opts["outtmpl"]["default"]).write_bytes(b"")

    with pytest.raises(PreviewError) as e:
        go(slot, Control(60), Empty(info()))
    assert e.value.code == errors.FAILED

    class Exits(FolderYDL):
        def extract_info(self, url, download=True):
            raise SystemExit(3)  # nunca pode encerrar o app inteiro

    with pytest.raises(PreviewError) as e:
        go(slot, Control(60), Exits(info()))
    assert e.value.code == errors.FAILED


def test_cancel_stops_the_thread_at_the_next_block(slot):
    control = Control(60)
    ydl = SlowYDL(info())
    ydl.started = threading.Event()
    seen = {}

    def run():
        try:
            go(slot, control, ydl)
        except PreviewError as e:
            seen["code"] = e.code

    t = threading.Thread(target=run)
    t.start()
    assert ydl.started.wait(10)
    control.cancel()
    t.join(10)
    assert not t.is_alive()
    assert seen["code"] == errors.CANCELLED
    assert until(lambda: not any(x.name == "preview-thread" and x.is_alive() for x in threading.enumerate()))


def test_kill_before_the_first_block_stops_the_worker_without_the_server(slot):
    ydl = SlowYDL(info())
    ydl.started = threading.Event()
    proc = fetch._InProcess(request_for(slot), slot.folder, ydl)
    assert ydl.started.wait(10)
    assert proc.poll() is None
    proc.kill()
    assert proc.wait(10) == errors.exit_code(errors.FAILED)
    assert proc.poll() == proc.returncode


def test_a_stalled_download_ends_by_the_deadline(slot):
    clock = Clock()
    control = Control(60, clock=clock)
    ydl = StallYDL(info())
    ydl.started, ydl.release = threading.Event(), threading.Event()
    seen = {}

    def run():
        try:
            go(slot, control, ydl)
        except PreviewError as e:
            seen["code"] = e.code

    t = threading.Thread(target=run)
    t.start()
    try:
        assert ydl.started.wait(10)
        clock.now = 61
        t.join(10)
        assert not t.is_alive()  # o servidor volta no prazo, mesmo com a thread presa na leitura
        assert seen["code"] == errors.TIMEOUT
    finally:
        ydl.release.set()


def test_thread_mode_follows_android_only(tmp_path, monkeypatch):
    from trackport import preview
    from trackport.jobs import JobManager
    from trackport.models import Collection
    from trackport.web import app as web

    made = []

    class Spy(preview.Previews):
        def __init__(self, *a, **k):
            made.append(k)
            super().__init__(*a, **k)

    monkeypatch.setattr(web.preview, "Previews", Spy)
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "dados"))
    manager = JobManager(tmp_path / "m", resolver=lambda link: Collection("L", []))
    web.create_app(manager, allowed_hosts=["testserver"], static_dir=None, android=True, token="t")
    web.create_app(manager, allowed_hosts=["testserver"], static_dir=None)
    assert [k.get("in_process") for k in made] == [True, False]


def test_previews_pass_the_mode_to_the_download(tmp_path, monkeypatch):
    from trackport import preview

    calls = []
    monkeypatch.setattr(fetch, "download", lambda *a, **k: calls.append(k))
    for flag in (True, False):
        previews = preview.Previews(tmp_path / f"p{flag}", in_process=flag)
        previews._fetch("x", None, None, None)
    assert [c["in_process"] for c in calls] == [True, False]


def test_without_the_flag_nothing_runs_in_a_thread(slot, tmp_path, monkeypatch):
    monkeypatch.setattr(fetch, "default_command", lambda: None)  # desktop sem Python: continua falhando
    with pytest.raises(PreviewError) as e:
        fetch.download(VID, slot, tmp_path / "s", Control(60), max_seconds=1, max_bytes=1)
    assert e.value.code == errors.FAILED
    assert not any(t.name == "preview-thread" for t in threading.enumerate())
