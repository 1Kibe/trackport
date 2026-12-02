"""Prévias: só opções mostradas, uma por vez, código temporário, leitura com Range e limpeza.
O download é falso (sem rede e sem processo): cada teste controla quando ele começa, cresce e termina."""

from __future__ import annotations

import gc
import os
import re
import threading
from pathlib import Path

import pytest
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.testclient import TestClient
from starlette.background import BackgroundTask

import trackport.preview.manager as mmod
from test_preview_media import mp4, trak
from trackport.preview import PreviewError, Previews, RangeNotSatisfiable, byte_range, errors, range_headers
from trackport.preview.folder import PreviewFolder

A, B, C = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"
SONG, OTHER = "swap:0123456789abcdef", "review:fedcba9876543210"
AUDIO = mp4(traks=[trak(stts=((200, 1000),))])  # 200 s


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class FakeFetch:
    """Baixa `content` para o lugar da prévia. Com `hold`, espera o teste liberar (e o cancelamento)."""

    def __init__(self) -> None:
        self.content: dict[str, bytes] = {}
        self.error: dict[str, str] = {}
        self.hold: dict[str, threading.Event] = {}
        self.started: dict[str, threading.Event] = {}
        self.partial = b"\0" * 100
        self.calls: list[str] = []

    def __call__(self, video, slot, sandbox, control, *, max_seconds, max_bytes):
        self.calls.append(video)
        assert Path(sandbox).parent.name.endswith(".trava")
        self.started.setdefault(video, threading.Event()).set()
        if video in self.hold:
            slot.audio.write_bytes(self.partial)  # já começou a baixar
            while not self.hold[video].is_set():
                control.check()
                control.wait(0.01)
        control.check()
        if video in self.error:
            raise PreviewError(self.error[video])
        slot.audio.write_bytes(self.content.get(video, AUDIO))


class Watcher:
    """Recebe os avisos de mudança e deixa o teste esperar por um estado, sem sleep."""

    def __init__(self) -> None:
        self.cv = threading.Condition()
        self.seen: list[dict] = []

    def __call__(self, snap: dict) -> None:
        with self.cv:
            self.seen.append(snap)
            self.cv.notify_all()

    def wait(self, previews: Previews, pid: str, state: str, timeout: float = 10) -> dict:
        with self.cv:
            ok = self.cv.wait_for(lambda: previews.status(pid)["state"] == state, timeout)
        snap = previews.status(pid)
        assert ok, snap
        return snap


@pytest.fixture
def env(tmp_path):
    clock, fetch, watcher = Clock(), FakeFetch(), Watcher()
    base = tmp_path / "Prévias ção"
    p = Previews(base, fetch=fetch, clock=clock, on_change=watcher, free_space=lambda path: 10**12)
    p.open()
    yield p, fetch, clock, watcher
    p.close()


def files(p: Previews) -> list[str]:
    return sorted(x.name for x in p.folder.owner_dir.iterdir())


def settle(p: Previews) -> None:
    """Espera a faxina terminar. A thread das prévias pode estar apagando o mesmo arquivo neste instante,
    e o antivírus do Windows pode segurar por milissegundos um arquivo recém-fechado (nova tentativa)."""
    gate = threading.Event()
    for _ in range(500):
        p.maintain()
        with p._cv:
            if not p._trash:
                return
            for t in p._trash:
                t.due = min(t.due, p._clock())  # sem esperar o intervalo entre tentativas
        gate.wait(0.01)


def read_all(f) -> bytes:
    try:
        return b"".join(f.stream(0, f.size - 1))
    finally:
        f.close()


# ───────────── só as opções que o servidor mostrou ─────────────


@pytest.mark.parametrize(
    ("key", "video"),
    [
        (SONG, B),  # id válido, mas não mostrado
        (OTHER, A),  # mostrado para outra música
        (SONG, "https://www.youtube.com/watch?v=aaaaaaaaaaa"),
        (SONG, "../../" + A),
        (SONG, None),
    ],
)
def test_options_not_shown_for_that_song_are_refused(env, key, video):
    p, fetch, *_ = env
    p.allow(SONG, [A])
    with pytest.raises(PreviewError) as e:
        p.start(key, video)
    assert e.value.code == errors.NOT_ALLOWED
    assert fetch.calls == [] and p.current() is None


def test_a_refused_request_does_not_touch_the_current_preview(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    pid = p.start(SONG, A)["id"]
    w.wait(p, pid, "ready")
    with pytest.raises(PreviewError):
        p.start(SONG, B)
    assert p.status(pid)["state"] == "ready"


# ───────────── caminho feliz ─────────────


def test_ready_preview_has_a_random_code_and_no_path(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    first = p.start(SONG, A)
    assert first["state"] == "preparing" and first["audio"] is None
    snap = w.wait(p, first["id"], "ready")
    token = snap["audio"]["token"]
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", token)
    assert snap["audio"]["type"] == "audio/mp4"
    assert snap["audio"]["seconds"] == pytest.approx(200)
    assert snap["link"] == f"https://music.youtube.com/watch?v={A}"
    slot_names = files(p)
    text = repr(snap)
    assert str(p.folder.base) not in text and not any(n.split(".")[0] in text for n in slot_names)
    with p.open_audio(token) as f:
        assert read_all(f) == AUDIO


def test_each_preview_gets_a_different_code_and_file(env):
    p, _, _, w = env
    p.allow(SONG, [A, B])
    one = w.wait(p, p.start(SONG, A)["id"], "ready")
    two = w.wait(p, p.start(SONG, A)["id"], "ready")
    assert one["id"] != two["id"] and one["audio"]["token"] != two["audio"]["token"]


# ───────────── uma por vez ─────────────


def test_asking_for_another_cancels_the_previous_and_its_code(env):
    p, _, _, w = env
    p.allow(SONG, [A, B])
    one = w.wait(p, p.start(SONG, A)["id"], "ready")
    reader = p.open_audio(one["audio"]["token"])
    two = p.start(SONG, B)
    assert p.status(one["id"])["state"] == "cancelled"
    with pytest.raises(PreviewError) as e:
        p.open_audio(one["audio"]["token"])
    assert e.value.code == errors.NOT_FOUND
    assert reader.closed  # quem estava tocando é cortado
    w.wait(p, two["id"], "ready")
    settle(p)
    assert len([n for n in files(p) if n.endswith(".audio")]) == 1


@pytest.mark.parametrize("moment", ["waiting", "downloading", "checking"])
def test_cancel_works_at_every_moment_and_leaves_nothing(env, moment, monkeypatch):
    p, fetch, _, w = env
    p.allow(SONG, [A])
    gate = threading.Event()
    if moment == "waiting":
        monkeypatch.setattr(p.folder, "new_slot", _blocking(p.folder.new_slot, gate))
    elif moment == "downloading":
        fetch.hold[A] = gate
    else:
        monkeypatch.setattr(p, "_inspect", _blocking_inspect(gate))
    pid = p.start(SONG, A)["id"]
    assert _reached(p, fetch, moment, gate)
    assert p.cancel(pid)
    snap = w.wait(p, pid, "cancelled")
    assert snap["code"] == errors.CANCELLED
    gate.set()
    p.close()
    assert not p.folder.owner_dir.exists()
    assert not [t for t in threading.enumerate() if t.name.startswith("preview")]


def _blocking(real, gate):
    reached = threading.Event()

    def new_slot():
        reached.set()
        gate.wait(10)
        return real()

    new_slot.reached = reached
    return new_slot


def _blocking_inspect(gate):
    reached = threading.Event()

    def inspect(path, check):
        reached.set()
        while not gate.is_set():
            check()
            gate.wait(0.01)
        raise AssertionError("não devia chegar aqui")

    inspect.reached = reached
    return inspect


def _reached(p, fetch, moment, gate) -> bool:
    if moment == "waiting":
        return p.folder.new_slot.reached.wait(10)
    if moment == "downloading":
        return fetch.started.setdefault(A, threading.Event()).wait(10)
    return p._inspect.reached.wait(10)


def test_cancel_of_an_old_id_never_cancels_the_new_one(env):
    p, _, _, w = env
    p.allow(SONG, [A, B])
    old = p.start(SONG, A)["id"]
    new = p.start(SONG, B)["id"]
    assert not p.cancel(old)
    w.wait(p, new, "ready")


def test_simultaneous_requests_never_mix_files_or_codes(env):
    p, fetch, _, w = env
    ids = [f"{i:011d}" for i in range(8)]
    p.allow(SONG, ids)
    for v in ids:
        fetch.content[v] = mp4(traks=[trak(stts=((int(v) + 1, 1000),))])
    barrier = threading.Barrier(len(ids))
    got: dict[str, str] = {}

    def ask(v):
        barrier.wait()
        got[v] = p.start(SONG, v)["id"]

    threads = [threading.Thread(target=ask, args=(v,)) for v in ids]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    winner = p.current()
    snap = w.wait(p, winner["id"], "ready")
    # o áudio servido é exatamente o do vídeo que ganhou
    assert snap["audio"]["seconds"] == pytest.approx(int(winner["video"]) + 1)
    states = [p.status(got[v])["state"] for v in ids if got[v] != winner["id"]]
    assert states and set(states) == {"cancelled"}
    settle(p)
    assert len([n for n in files(p) if n.endswith(".audio")]) == 1


def test_a_late_result_of_a_replaced_preview_is_thrown_away(env):
    p, fetch, _, w = env
    p.allow(SONG, [A, B])
    gate = threading.Event()
    fetch.hold[A] = gate
    old = p.start(SONG, A)["id"]
    assert fetch.started.setdefault(A, threading.Event()).wait(10)
    new = p.start(SONG, B)["id"]
    gate.set()
    w.wait(p, new, "ready")
    assert p.status(old)["state"] == "cancelled" and p.status(old)["audio"] is None


# ───────────── a lista de opções muda ─────────────


def test_replacing_the_list_without_the_option_stops_it_downloading_or_playing(env):
    p, fetch, _, w = env
    p.allow(SONG, [A])
    gate = threading.Event()
    fetch.hold[A] = gate
    pid = p.start(SONG, A)["id"]
    assert fetch.started.setdefault(A, threading.Event()).wait(10)
    p.allow(SONG, [B])  # baixando
    assert w.wait(p, pid, "cancelled")["code"] == errors.NOT_ALLOWED
    gate.set()
    p.allow(SONG, [A])
    del fetch.hold[A]
    ready = w.wait(p, p.start(SONG, A)["id"], "ready")
    reader = p.open_audio(ready["audio"]["token"])
    p.forget(SONG)  # tocando
    assert reader.closed and p.status(ready["id"])["state"] == "cancelled"


def test_replacing_the_list_with_the_option_keeps_it(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    pid = w.wait(p, p.start(SONG, A)["id"], "ready")["id"]
    p.allow(SONG, [A, B])
    p.allow(OTHER, [C])  # outra música não mexe nesta
    p.forget(OTHER)
    assert p.status(pid)["state"] == "ready"


def test_expired_options_block_new_requests_but_not_the_current(env):
    p, _, clock, w = env
    p.allow(SONG, [A])
    pid = w.wait(p, p.start(SONG, A)["id"], "ready")["id"]
    clock.now += 31 * 60
    with pytest.raises(PreviewError):
        p.start(SONG, A)
    assert p.status(pid)["state"] in ("ready", "error")  # a prévia tem a validade própria


# ───────────── limites e erros ─────────────


@pytest.mark.parametrize(
    ("content", "code"),
    [
        (mp4(traks=[trak(stts=((1201, 1000),))]), errors.TOO_LONG),
        (b"<html>erro</html>", errors.UNSUPPORTED),
    ],
)
def test_content_is_checked_after_download(env, content, code):
    p, fetch, _, w = env
    p.allow(SONG, [A])
    fetch.content[A] = content
    snap = w.wait(p, p.start(SONG, A)["id"], "error")
    assert snap["code"] == code and snap["message"] == errors.MESSAGES[code]
    assert snap["link"].endswith(A)  # o YouTube Music continua como alternativa


def test_file_bigger_than_the_limit_is_refused_even_if_valid(tmp_path):
    fetch = FakeFetch()
    w = Watcher()
    p = Previews(
        tmp_path / "p", fetch=fetch, on_change=w, max_bytes=len(AUDIO) - 1, free_space=lambda x: 10**12
    )
    p.open()
    p.allow(SONG, [A])
    assert w.wait(p, p.start(SONG, A)["id"], "error")["code"] == errors.TOO_LARGE
    p.close()


@pytest.mark.parametrize("code", [errors.NETWORK, errors.NO_SPACE, errors.UNSUPPORTED, errors.TOO_LONG])
def test_download_errors_keep_their_code(env, code):
    p, fetch, _, w = env
    p.allow(SONG, [A])
    fetch.error[A] = code
    assert w.wait(p, p.start(SONG, A)["id"], "error")["code"] == code


def test_unexpected_exception_is_failed_without_its_text(env):
    p, _, _, w = env
    p.allow(SONG, [A])

    def boom(*a, **k):
        raise RuntimeError("C:\\Users\\alguem\\segredo")

    p._fetch = boom
    snap = w.wait(p, p.start(SONG, A)["id"], "error")
    assert snap["code"] == errors.FAILED and "segredo" not in repr(snap)


def test_timeout_shows_at_once_even_if_the_download_does_not_answer(env):
    p, fetch, clock, w = env
    p.allow(SONG, [A])
    gate = threading.Event()
    fetch.hold[A] = gate
    pid = p.start(SONG, A)["id"]
    assert fetch.started.setdefault(A, threading.Event()).wait(10)
    clock.now += 61
    p.maintain()
    assert p.status(pid)["code"] == errors.TIMEOUT
    gate.set()
    assert w.wait(p, pid, "error")["code"] == errors.TIMEOUT


def test_full_preview_folder_is_no_space(tmp_path):
    w = Watcher()
    p = Previews(tmp_path / "p", fetch=FakeFetch(), on_change=w, free_space=lambda x: 1)
    p.open()
    p.allow(SONG, [A])
    assert w.wait(p, p.start(SONG, A)["id"], "error")["code"] == errors.NO_SPACE
    p.close()


# ───────────── código, validade e leitura ─────────────


@pytest.mark.parametrize("token", ["", "x" * 43, "../../etc/passwd", "ç" * 43, None, 5])
def test_wrong_codes_open_nothing(env, token):
    p, _, _, w = env
    p.allow(SONG, [A])
    w.wait(p, p.start(SONG, A)["id"], "ready")
    with pytest.raises(PreviewError) as e:
        p.open_audio(token)
    assert e.value.code == errors.NOT_FOUND


def test_unused_preview_expires_and_its_file_goes_away(env):
    p, _, clock, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    clock.now += 29 * 60
    p.open_audio(snap["audio"]["token"]).close()  # usar renova
    clock.now += 29 * 60
    p.maintain()
    assert p.status(snap["id"])["state"] == "ready"
    clock.now += 2 * 60
    p.maintain()
    assert p.status(snap["id"])["code"] == errors.NOT_FOUND
    settle(p)
    assert not [n for n in files(p) if n.endswith(".audio")]


def test_a_file_swapped_or_deleted_from_outside_is_never_served(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    path = next(x for x in p.folder.owner_dir.iterdir() if x.name.endswith(".audio"))
    path.write_bytes(b"outro conteudo" * 10)
    with pytest.raises(PreviewError) as e:
        p.open_audio(snap["audio"]["token"])
    assert e.value.code == errors.NOT_FOUND
    assert p.status(snap["id"])["state"] == "error"


def test_link_in_place_of_the_file_is_never_followed(env, tmp_path):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    path = next(x for x in p.folder.owner_dir.iterdir() if x.name.endswith(".audio"))
    secret = tmp_path / "segredo.txt"
    secret.write_bytes(AUDIO)
    path.unlink()
    try:
        path.symlink_to(secret)
    except OSError:
        pytest.skip("o sistema não deixa criar links simbólicos")
    with pytest.raises(PreviewError):
        p.open_audio(snap["audio"]["token"])
    path.unlink()


def test_closing_while_a_chunk_is_being_read_waits_for_that_read_only(env, monkeypatch):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    reader = p.open_audio(snap["audio"]["token"])
    inside, finish = threading.Event(), threading.Event()
    real = os.read

    def slow(fd, n):
        inside.set()
        finish.wait(10)
        return real(fd, n)

    monkeypatch.setattr(mmod.os, "read", slow)
    out = {}
    t = threading.Thread(target=lambda: out.setdefault("chunks", list(reader.stream(0, reader.size - 1))))
    t.start()
    assert inside.wait(10)
    p.cancel(snap["id"])  # nenhuma trava espera a leitura do disco
    assert p.status(snap["id"])["state"] == "cancelled"
    assert not reader.closed  # o arquivo ainda está sendo lido
    finish.set()
    t.join(10)
    assert reader.closed and len(out["chunks"]) == 1  # o pedaço lido sai; os próximos não
    monkeypatch.setattr(mmod.os, "read", real)
    settle(p)
    assert not [n for n in files(p) if n.endswith(".audio")]


def test_file_in_use_is_deleted_on_a_later_try(env, monkeypatch):
    p, _, clock, w = env
    p.allow(SONG, [A, B])
    one = w.wait(p, p.start(SONG, A)["id"], "ready")
    tries = []
    real = p.folder.remove

    def busy(slot):
        tries.append(slot.name)
        return len(tries) > 2 and real(slot)

    monkeypatch.setattr(p.folder, "remove", busy)
    p.cancel(one["id"])
    p.maintain()
    p.maintain()  # antes da hora: não tenta de novo
    assert len(tries) == 1
    for _ in range(3):
        clock.now += 60
        p.maintain()
    assert len(tries) == 3
    assert not [n for n in files(p) if n.endswith(".audio")]


# ───────────── fechar ─────────────


def test_close_cancels_closes_readers_and_removes_everything(tmp_path):
    w = Watcher()
    p = Previews(tmp_path / "p", fetch=FakeFetch(), on_change=w, free_space=lambda x: 10**12)
    p.open()
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    reader = p.open_audio(snap["audio"]["token"])
    owner = p.folder.owner_dir
    p.close()
    assert reader.closed and not owner.exists()
    assert not [t for t in threading.enumerate() if t.name.startswith("preview")]
    with pytest.raises(PreviewError):
        p.start(SONG, A)


def test_two_trackports_on_the_same_folder_keep_their_own_previews(tmp_path):
    base = tmp_path / "p"
    w1, w2 = Watcher(), Watcher()
    one = Previews(base, fetch=FakeFetch(), on_change=w1, free_space=lambda x: 10**12)
    two = Previews(base, fetch=FakeFetch(), on_change=w2, free_space=lambda x: 10**12)
    one.open()
    two.open()
    one.allow(SONG, [A])
    snap = w1.wait(one, one.start(SONG, A)["id"], "ready")
    two.close()
    with one.open_audio(snap["audio"]["token"]) as f:
        assert read_all(f) == AUDIO
    one.close()


def test_a_listener_that_fails_does_not_stop_previews(tmp_path):
    seen = []

    def bad(snap):
        seen.append(snap["state"])
        raise RuntimeError("ouvinte com problema")

    p = Previews(tmp_path / "p", fetch=FakeFetch(), on_change=bad, free_space=lambda x: 10**12)
    p.open()
    p.allow(SONG, [A])
    pid = p.start(SONG, A)["id"]
    done = threading.Event()
    for _ in range(1000):
        if p.status(pid)["state"] == "ready":
            done.set()
            break
        done.wait(0.01)
    assert done.is_set() and "preparing" in seen
    p.close()


def test_a_reader_whose_stream_never_starts_is_closed_when_dropped(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    f = p.open_audio(snap["audio"]["token"])
    stream = f.stream(0, f.size - 1)  # o cliente saiu antes do primeiro next()
    assert p.readers(snap["id"]) == 1
    del stream
    gc.collect()
    assert f.closed and p.readers(snap["id"]) == 0


def test_stream_close_before_the_first_chunk_closes_the_reader(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    f = p.open_audio(snap["audio"]["token"])
    stream = f.stream(0, f.size - 1)
    stream.close()
    assert f.closed and p.readers(snap["id"]) == 0


def test_close_during_start_does_not_leave_the_folder_open(tmp_path, monkeypatch):
    base = tmp_path / "p"
    p = Previews(base, fetch=FakeFetch(), free_space=lambda x: 10**12)
    p.allow(SONG, [A])
    real = p.folder.open

    def open_after_close():
        p.close()  # o close() chega depois da conferência de `_closing` e antes de a pasta abrir
        real()

    monkeypatch.setattr(p.folder, "open", open_after_close)
    with pytest.raises(PreviewError) as e:
        p.start(SONG, A)
    assert e.value.code == errors.FAILED
    assert not list(base.glob("dono-*"))
    p.close()


def test_reserve_follows_max_bytes(tmp_path):
    w = Watcher()
    p = Previews(
        tmp_path / "p",
        fetch=FakeFetch(),
        on_change=w,
        max_bytes=len(AUDIO) + 10,
        free_space=lambda x: 5_000_000,
    )
    p.open()
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")  # com a reserva fixa de 41 MB: NO_SPACE
    assert snap["state"] == "ready"
    p.close()


# ───────────── Range ─────────────


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        (None, (0, 99, False)),
        ("", (0, 99, False)),
        ("bytes=0-", (0, 99, True)),
        ("bytes=10-19", (10, 19, True)),
        ("bytes=90-500", (90, 99, True)),
        ("bytes=-10", (90, 99, True)),
        ("bytes=-500", (0, 99, True)),
        ("bytes=5-1", (0, 99, False)),  # inválido: ignora
        ("bytes=0-1,5-6", (0, 99, False)),  # vários pedaços: manda tudo
        ("items=0-5", (0, 99, False)),
        ("bytes=" + "9" * 40 + "-", (0, 99, False)),
        ("bytes=٣-", (0, 99, False)),  # algarismo que não é 0-9 (\d aceitaria)
    ],
)
def test_byte_range(header, expected):
    r = byte_range(header, 100)
    assert (r.start, r.end, r.partial) == expected


@pytest.mark.parametrize("header", ["bytes=100-", "bytes=500-600", "bytes=-0"])
def test_unsatisfiable_range(header):
    with pytest.raises(RangeNotSatisfiable):
        byte_range(header, 100)


def endpoint_app(previews: Previews) -> FastAPI:
    """A rota que a integração vai criar (o guia mostra a mesma), sem o require_local."""
    app = FastAPI()

    @app.get("/api/preview/audio/{token}")
    def preview_audio(token: str, request: Request):
        try:
            f = previews.open_audio(token)
        except PreviewError as e:
            return JSONResponse(e.as_dict(), status_code=404)
        try:
            r = byte_range(request.headers.get("range"), f.size)
        except RangeNotSatisfiable:
            f.close()
            return Response(status_code=416, headers={"Content-Range": f"bytes */{f.size}"})
        return StreamingResponse(
            f.stream(r.start, r.end),
            status_code=206 if r.partial else 200,
            media_type=f.media_type,
            headers=range_headers(r, f.size),
            background=BackgroundTask(f.close),
        )

    return app


def test_endpoint_serves_ranges_and_releases_the_file(env):
    p, _, _, w = env
    p.allow(SONG, [A])
    snap = w.wait(p, p.start(SONG, A)["id"], "ready")
    url = f"/api/preview/audio/{snap['audio']['token']}"
    client = TestClient(endpoint_app(p))
    r = client.get(url)
    assert r.status_code == 200 and r.content == AUDIO
    assert r.headers["content-type"] == "audio/mp4" and r.headers["accept-ranges"] == "bytes"
    assert r.headers["cache-control"] == "no-store"
    r = client.get(url, headers={"Range": "bytes=10-19"})
    assert r.status_code == 206 and r.content == AUDIO[10:20]
    assert r.headers["content-range"] == f"bytes 10-19/{len(AUDIO)}"
    assert client.get(url, headers={"Range": f"bytes={len(AUDIO)}-"}).status_code == 416
    assert p.readers(snap["id"]) == 0  # todos os leitores fechados
    p.cancel(snap["id"])
    r = client.get(url)
    assert r.status_code == 404 and r.json()["code"] == errors.NOT_FOUND
    settle(p)
    assert not [n for n in files(p) if n.endswith(".audio")]


def test_folder_is_its_own_and_outside_the_library(tmp_path):
    library = tmp_path / "Músicas"
    p = Previews(library / "previas", avoid=lambda: [library], fetch=FakeFetch())
    with pytest.raises(PreviewError):
        p.open()
    assert isinstance(p.folder, PreviewFolder)
