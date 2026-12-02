"""Fila única de downloads: várias escolhas e trocas ao mesmo tempo, dentro do limite de vagas. Sem rede:
os downloads são falsos e contam quantos acontecem juntos."""

from __future__ import annotations

import contextlib
import threading
import time
from pathlib import Path

import pytest
from mutagen.id3 import ID3

from test_review import cand
from test_swap import NEW_AUDIO, NEW_SECONDS, VID, write_song
from trackport import downloader, library, loudness, review, songlock, swap
from trackport.models import Track
from trackport.slots import DownloadSlots

OTHER = "bbbbbbbbbbb"


def wait(pred, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.005)
    return False


def start(target, *args, **kw):
    t = threading.Thread(target=target, args=args, kwargs=kw, daemon=True)
    t.start()
    return t


class Lab:
    def __init__(self, tmp_path: Path, monkeypatch, limit: int = 4):
        self.root = tmp_path / "TrackPort"
        self.lib = library.all_songs_dir(self.root)
        self.lib.mkdir(parents=True)
        (self.root / "Lista").mkdir()
        monkeypatch.setattr(loudness, "measure", lambda path: (-2.0, 0.5))
        self.slots = DownloadSlots(limit)
        self.gates: dict[str, threading.Event] = {}
        self.fail: set[str] = set()
        self.order: list[str] = []  # quem começou a baixar, na ordem
        self.now = self.peak = 0
        self._count = threading.Lock()
        self.events: list[tuple[str, dict]] = []
        self.queue = review.ReviewQueue(
            lambda: self.root,
            lambda: "0",
            self.download,
            lambda e, d: self.events.append((e, d)),
            fetch_audio=self.fetch_audio,
            slots=self.slots,
        )

    # downloads falsos

    def _enter(self, label: str, cancelled) -> None:
        with self._count:
            self.now += 1
            self.peak = max(self.peak, self.now)
            self.order.append(label)

    def _leave(self) -> None:
        with self._count:
            self.now -= 1

    def _hold(self, label: str, cancelled) -> None:
        gate = self.gates.get(label)
        while gate is not None and not gate.is_set():
            if cancelled():
                raise downloader.Cancelled
            time.sleep(0.005)
        if label in self.fail:
            raise RuntimeError("falhou")

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        self._enter(t.title, should_cancel)
        try:
            if on_progress:
                on_progress(downloader.DOWNLOADING, 0.5, 1.0)
            self._hold(t.title, should_cancel or (lambda: False))
            time.sleep(0.01)
            name = name or downloader.file_name(t)
            (outdir / f"{name}.mp3").write_bytes(b"mp3 " + t.audio_id.encode())
            return downloader.OK, name
        finally:
            self._leave()

    def fetch_audio(self, track, vid, work, bitrate, notify, cancelled):
        self._enter(track.title, cancelled)
        try:
            notify(downloader.DOWNLOADING, 0.5, None)
            self._hold(track.title, cancelled)
            time.sleep(0.01)
            out = work / "audio.mp3"
            out.write_bytes(NEW_AUDIO)
            return out, {"title": "Novo", "channel": "Art", "duration": NEW_SECONDS}
        finally:
            self._leave()

    # músicas

    def song(self, title: str) -> str:
        """Uma música em "Todas as músicas"; devolve o nome do arquivo."""
        name = f"Art - {title}.mp3"
        write_song(self.lib / name, title=title)
        return name

    def swap(self, title: str, video: str = VID) -> str:
        name = self.song(title)
        return self.queue.choose_swap(title, name, swap.track_from_file(self.lib / name), video)

    def pend(self, title: str) -> str:
        t = Track(title, ["Art"], duration=100, spotify_id=f"sp-{title}")
        return review.add(self.root, t, "Lista", downloader.file_name(t), [cand("aaaaaaaaaaa")])

    def state(self, item_id: str, kind: str | None = None) -> str | None:
        for i in self.queue.items():
            if i["id"] == item_id and (kind is None or i["type"] == kind):
                return i["state"]
        return None

    def playlist_fetch(self, title: str, **kw):
        t = Track(title, ["Art"], duration=100)
        return library.fetch(self.download, t, self.root, None, "0", slots=self.slots, kind="playlist", **kw)

    def audio_of(self, name: str) -> bytes:
        path = self.lib / name
        return path.read_bytes()[ID3(path).size :]


@pytest.fixture
def lab(tmp_path, monkeypatch):
    made: list[Lab] = []

    def make(limit: int = 4) -> Lab:
        lab = Lab(tmp_path / f"l{len(made)}", monkeypatch, limit)
        made.append(lab)
        return lab

    yield make
    for lab in made:
        for gate in lab.gates.values():
            gate.set()
        lab.queue.close()


# ───────────── o limite vale para tudo junto ─────────────


def test_never_more_than_the_limit_between_playlists_swaps_and_choices(lab):
    x = lab(limit=2)
    playlists = [start(x.playlist_fetch, f"P{i}") for i in range(5)]
    for i in range(4):
        x.swap(f"S{i}")
    for i in range(3):
        assert x.queue.choose(x.pend(f"C{i}"), OTHER) == "queued"
    for t in playlists:
        t.join(10)
    assert x.queue.wait_idle(10)
    assert x.peak == 2 and len(x.order) == 12 and x.slots.in_use == 0
    assert {i["state"] for i in x.queue.items() if i["type"] == "swap"} == {"done"}
    assert review.entries(x.root) == []


def test_with_one_slot_playlists_and_swaps_take_turns(lab):
    x = lab(limit=1)
    x.gates["P0"] = threading.Event()
    x.gates["P1"] = threading.Event()
    first = start(x.playlist_fetch, "P0")
    assert wait(lambda: x.order == ["P0"])
    rest = []
    for title in ("P1", "P2"):
        rest.append(start(x.playlist_fetch, title))
        assert wait(lambda: x.slots.waiting == len(rest))
    x.swap("S1")
    x.swap("S2")
    assert wait(lambda: x.slots.waiting == 3)  # P1, P2 e a primeira troca
    x.gates["P0"].set()  # a vez é de uma troca, mesmo com duas playlists na frente
    assert wait(lambda: x.order[:3] == ["P0", "S1", "P1"])
    assert wait(lambda: x.slots.waiting == 2)  # P2 e a segunda troca
    x.gates["P1"].set()  # a vez volta para as trocas
    first.join(5)
    for t in rest:
        t.join(10)
    assert x.queue.wait_idle(10)
    assert x.order == ["P0", "S1", "P1", "S2", "P2"]
    assert x.peak == 1


# ───────────── música travada ─────────────


def test_busy_song_gives_the_slot_back_and_the_others_go_on(lab, monkeypatch):
    x = lab(limit=2)
    name = x.song("A")
    attempts: dict[str, int] = {}
    real = swap.run

    def counting(root, file, *args, **kw):
        attempts[file] = attempts.get(file, 0) + 1
        return real(root, file, *args, **kw)

    monkeypatch.setattr(swap, "run", counting)
    keys = swap._lock_keys(x.lib, swap.track_from_file(x.lib / name), name)
    with contextlib.ExitStack() as held:
        for key in keys:
            held.enter_context(songlock.hold(key))
        x.queue.choose_swap("A", name, swap.track_from_file(x.lib / name), VID)
        x.swap("B")
        x.swap("C")
        assert wait(lambda: x.state("B") == "done" and x.state("C") == "done")
        assert x.state("A") == "queued" and x.slots.in_use == 0  # a vaga voltou
        time.sleep(0.4)
        assert attempts["Art - A.mp3"] == 1  # sem laço: não tenta de novo enquanto a trava está presa
        assert x.queue.active() == 1
        assert songlock.users(keys[0]) == 1  # ninguém da fila espera com a trava na mão
    assert wait(lambda: x.state("A") == "done")
    assert attempts["Art - A.mp3"] == 2 and x.queue.wait_idle(5)


def test_swap_waiting_for_a_slot_holds_no_song_lock(lab):
    x = lab(limit=1)
    name = x.song("A")
    track = swap.track_from_file(x.lib / name)
    keys = swap._lock_keys(x.lib, track, name)
    x.slots.acquire("playlist")  # a única vaga está com um download de playlist
    x.queue.choose_swap("A", name, track, VID)
    assert wait(lambda: x.slots.waiting == 1)
    assert not any(songlock.is_held(k) for k in keys)
    assert x.state("A") == "queued"
    x.slots.release()
    assert wait(lambda: x.state("A") == "done")


def test_all_busy_waits_for_a_release_without_spinning(lab, monkeypatch):
    x = lab(limit=2)
    names = [x.song("A"), x.song("B")]
    attempts = []
    real = swap.run
    monkeypatch.setattr(
        swap, "run", lambda root, file, *a, **kw: attempts.append(file) or real(root, file, *a, **kw)
    )
    with contextlib.ExitStack() as held:
        for n in names:
            for key in swap._lock_keys(x.lib, swap.track_from_file(x.lib / n), n):
                held.enter_context(songlock.hold(key))
        for t in ("A", "B"):
            x.queue.choose_swap(t, f"Art - {t}.mp3", swap.track_from_file(x.lib / f"Art - {t}.mp3"), VID)
        assert wait(lambda: len(attempts) >= 2)
        time.sleep(0.4)
        assert len(attempts) == 2  # uma tentativa cada, e espera
    assert x.queue.wait_idle(5) and x.state("A") == x.state("B") == "done"


# ───────────── estados ─────────────


def test_cancel_queued_leaves_the_started_ones_and_pending_comes_back(lab):
    x = lab(limit=1)
    x.gates["S1"] = threading.Event()
    x.swap("S1")
    assert wait(lambda: x.state("S1") == "downloading")
    x.swap("S2")
    pid = x.pend("C1")
    x.queue.choose(pid, VID)
    assert x.queue.cancel_queued() == 2
    assert x.state("S2") == "cancelled" and x.state(pid) == "pending"
    assert x.state("S1") == "downloading"  # a que já começou não é interrompida
    assert review.get(x.root, pid) is not None
    x.gates["S1"].set()
    assert x.queue.wait_idle(5) and x.state("S1") == "done"
    assert x.queue.cancel_queued() == 0
    assert x.order == ["S1"]


def test_cancel_queued_also_cancels_one_still_waiting_for_a_slot(lab):
    x = lab(limit=1)
    x.slots.acquire("playlist")
    x.swap("S1")
    assert wait(lambda: x.slots.waiting == 1)
    assert x.queue.cancel_queued() == 1
    assert wait(lambda: x.state("S1") == "cancelled")
    assert x.slots.waiting == 0 and x.slots.in_use == 1 and x.queue.active() == 0
    assert x.order == []
    x.slots.release()
    assert x.audio_of("Art - S1.mp3") != NEW_AUDIO  # nada foi trocado


def test_retry_only_for_errors_and_keeps_the_same_video(lab):
    x = lab(limit=2)
    x.fail.add("S1")
    x.swap("S1", video=OTHER)
    assert x.queue.wait_idle(5) and x.state("S1") == "error"
    x.fail.clear()
    assert x.queue.retry("S1") == "queued"
    assert x.queue.wait_idle(5) and x.state("S1") == "done"
    with pytest.raises(review.Conflict):
        x.queue.retry("S1")  # concluída não volta para a fila
    with pytest.raises(review.Unknown):
        x.queue.retry("nada")


def test_retry_of_a_failed_choice_downloads_the_same_video_again(lab):
    x = lab(limit=2)
    pid = x.pend("C1")
    x.fail.add("C1")
    x.queue.choose(pid, OTHER)
    assert x.queue.wait_idle(5) and x.state(pid) == "error"
    x.fail.clear()
    assert x.queue.retry(pid) == "queued"
    assert x.queue.wait_idle(5)
    assert (
        review.entries(x.root) == []
        and review.choice(x.root, Track("C1", ["Art"], duration=100, spotify_id="sp-C1")) == OTHER
    )


def test_clear_finished_drops_done_and_cancelled_but_keeps_files_and_errors(lab):
    x = lab(limit=1)
    x.fail.add("E")
    x.swap("D")
    x.swap("E")
    assert x.queue.wait_idle(5)
    x.slots.acquire("playlist")
    x.swap("K")
    assert wait(lambda: x.slots.waiting == 1)
    x.queue.cancel_queued()
    assert wait(lambda: x.state("K") == "cancelled")
    x.slots.release()
    before = x.audio_of("Art - D.mp3")
    assert before == NEW_AUDIO  # trocada de verdade
    assert x.queue.clear_finished() == 2
    swaps = {i["id"]: i["state"] for i in x.queue.items() if i["type"] == "swap"}
    assert swaps == {"E": "error"}
    assert x.audio_of("Art - D.mp3") == before and (x.lib / "Art - K.mp3").is_file()
    assert x.queue.clear_finished() == 0


def test_list_is_capped_by_dropping_the_oldest_done_never_errors_or_unfinished(lab, monkeypatch):
    monkeypatch.setattr(review, "MAX_SWAP_ITEMS", 4)
    x = lab(limit=1)
    x.fail.update({"E1", "E2"})
    for t in ("D1", "D2", "D3", "E1", "E2"):
        x.swap(t)
        assert x.queue.wait_idle(5)
    x.gates["G"] = threading.Event()
    x.swap("G")
    assert wait(lambda: x.state("G") == "downloading")
    x.swap("Q")
    ids = {i["id"] for i in x.queue.items() if i["type"] == "swap"}
    assert {"E1", "E2", "G", "Q"} <= ids  # erros e o que não terminou nunca saem
    x.gates["G"].set()
    assert x.queue.wait_idle(5)
    items = [i for i in x.queue.items() if i["type"] == "swap"]
    assert len(items) == 4 and {"E1", "E2"} <= {i["id"] for i in items}
    assert "D1" not in {i["id"] for i in items}  # a mais antiga concluída saiu primeiro
    x.queue._send()
    event = [d for e, d in x.events if e == "review"][-1]
    assert event["trimmed"] == 3
    assert event["totals"] == {"queued": 0, "downloading": 0, "done": 5, "cancelled": 0, "error": 2}
    assert len(event["items"]) == 4


def test_totals_count_each_state(lab):
    x = lab(limit=1)
    x.gates["S1"] = threading.Event()
    x.swap("S1")
    assert wait(lambda: x.state("S1") == "downloading")
    x.swap("S2")
    x.queue._send()
    event = [d for e, d in x.events if e == "review"][-1]
    assert event["totals"]["downloading"] == 1 and event["totals"]["queued"] == 1 and event["trimmed"] == 0
    x.gates["S1"].set()
    assert x.queue.wait_idle(5)


# ───────────── fechar ─────────────


def test_close_discards_the_queued_and_stops_the_running_with_nothing_half_done(lab):
    x = lab(limit=1)
    x.gates["S1"] = threading.Event()
    name = x.song("S1")
    original = x.audio_of(name)
    x.queue.choose_swap("S1", name, swap.track_from_file(x.lib / name), VID)
    assert wait(lambda: x.state("S1") == "downloading")
    x.swap("S2")
    pid = x.pend("C1")
    x.queue.choose(pid, VID)
    assert x.queue.active() == 3
    x.queue.close()
    assert x.queue.active() == 0 and x.queue.wait_idle(1)
    assert all(not t.is_alive() for t in x.queue._threads)
    assert x.audio_of(name) == original  # o que rodava parou sem mudar o arquivo
    assert x.audio_of("Art - S2.mp3") != NEW_AUDIO
    assert review.get(x.root, pid) is not None  # a pendência continua no arquivo
    assert x.order == ["S1"]  # as da fila nunca começaram
    assert not [p for p in x.lib.iterdir() if p.name.startswith(".")]
    with pytest.raises(review.Conflict):
        x.queue.choose(pid, VID)


def test_active_counts_choices_and_swaps_in_the_queue_or_downloading(lab):
    x = lab(limit=1)
    assert x.queue.active() == 0
    x.gates["S1"] = threading.Event()
    x.swap("S1")
    x.queue.choose(x.pend("C1"), VID)
    assert x.queue.active() == 2
    x.gates["S1"].set()
    assert x.queue.wait_idle(5) and x.queue.active() == 0
