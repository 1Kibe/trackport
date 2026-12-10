"""Busca adiantada: as faixas são procuradas antes de terem vaga de download."""

from __future__ import annotations

import concurrent.futures as cf
import threading
import time
from pathlib import Path

import pytest

import fakes
from test_duplicates import WAIT, track
from test_naming import tagged
from trackport import downloader, library, lookahead, loudness, matcher, review, tagger
from trackport.downloader import Cancelled
from trackport.jobs import CANCELLED, DONE, FAILED, MSG_SEARCH, REVIEW, SKIPPED, JobManager
from trackport.models import Collection


def until(pred, timeout=WAIT):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred():
            return True
        time.sleep(0.005)
    return False


class Fake:
    """Busca e conversão de mentira: o download de verdade roda, sem rede."""

    def __init__(self, monkeypatch) -> None:
        self.searched: list[str] = []
        self.converted: list[str] = []
        self.search_gate: dict[str, threading.Event] = {}  # título -> a busca espera este evento
        self.hold = threading.Event()  # os downloads esperam
        self.hold.set()
        self.answers: dict[str, object] = {}  # título -> Result ou exceção
        self.jobs: list[tuple[JobManager, str]] = []
        self._lock = threading.Lock()

        def find(t):
            with self._lock:
                self.searched.append(t.title)
            gate = self.search_gate.get(t.title)
            if gate is not None:
                assert gate.wait(WAIT)
            answer = self.answers.get(t.title, fakes.sure(f"vid{t.title}"))
            if isinstance(answer, Exception):
                raise answer
            return answer(t) if callable(answer) else answer

        def convert(t, vid, work, bitrate, notify, cancelled):
            with self._lock:
                self.converted.append(t.title)
            assert self.hold.wait(WAIT)
            mp3 = work / "audio.mp3"
            mp3.write_bytes(b"\xff\xfb" + t.title.encode())
            return mp3, {}

        monkeypatch.setattr(matcher, "find", find)
        monkeypatch.setattr(downloader, "_convert", convert)
        monkeypatch.setattr(tagger, "tag_mp3", lambda *a, **kw: None)
        monkeypatch.setattr(loudness, "apply", lambda path: None)


@pytest.fixture
def fake(monkeypatch):
    f = Fake(monkeypatch)
    yield f
    # antes de o monkeypatch ser desfeito: nenhuma thread de um teste que falhou chega ao yt-dlp de verdade
    for gate in (f.hold, *f.search_gate.values()):
        gate.set()
    for manager, job in f.jobs:
        manager.cancel(job)
        manager.wait(job, WAIT)


def start(fake, tmp_path: Path, tracks, **kw) -> tuple[JobManager, str]:
    col = Collection("L", list(tracks))
    manager = JobManager(tmp_path, resolver=lambda link: col, cover=lambda s: "", **kw)
    job = manager.create("fake://lista").id
    fake.jobs.append((manager, job))
    return manager, job


def statuses(manager, job_id):
    return [t["status"] for t in manager.snapshot(job_id)["tracks"]]


def songs(*titles):
    return [track(t, sid=f"id{t}", dur=100) for t in titles]


def test_searches_run_ahead_while_the_slot_is_busy(tmp_path, fake):
    fake.hold.clear()
    manager, job = start(fake, tmp_path, songs(*"abcdefgh"), workers=1)
    # todas buscadas com o primeiro ainda baixando (a única vaga)
    assert until(lambda: len(fake.searched) == 8 and len(fake.converted) == 1)
    fake.hold.set()
    assert manager.wait(job, WAIT)
    assert statuses(manager, job) == [DONE] * 8
    assert sorted(fake.searched) == list("abcdefgh")  # uma busca por faixa


def test_a_slow_search_does_not_hold_a_slot(tmp_path, fake):
    fake.search_gate["a"] = threading.Event()
    manager, job = start(fake, tmp_path, songs(*"abcd"), workers=1)
    assert until(lambda: len(fake.converted) == 3)  # as outras baixam enquanto a primeira busca
    assert "a" not in fake.converted
    fake.search_gate["a"].set()
    assert manager.wait(job, WAIT)
    assert statuses(manager, job) == [DONE] * 4


def test_search_errors_and_choices_stay_as_before(tmp_path, fake):
    fake.answers["a"] = matcher.SearchError("sem rede")
    fake.answers["b"] = fakes.needs_choice("opcao")
    manager, job = start(fake, tmp_path, songs(*"abc"))
    assert manager.wait(job, WAIT)
    tracks = manager.snapshot(job)["tracks"]
    assert [t["status"] for t in tracks] == [FAILED, REVIEW, DONE]
    assert tracks[0]["error"] == MSG_SEARCH
    assert sorted(fake.searched) == list("abc")  # o erro não vira uma segunda busca
    manager.close()


def test_what_is_in_the_library_or_repeated_is_not_searched_again(tmp_path, fake):
    lib = library.all_songs_dir(tmp_path)
    tracks = songs("a", "b", "b")
    tagged(lib / "A - a.mp3", tracks[0])
    manager, job = start(fake, tmp_path, tracks)
    assert manager.wait(job, WAIT)
    assert statuses(manager, job)[0] == SKIPPED
    assert fake.searched == ["b"]


def test_cancel_does_not_wait_for_searches_to_finish(tmp_path, fake):
    gate = fake.search_gate["a"] = threading.Event()
    manager, job = start(fake, tmp_path, songs("a"), workers=1)
    assert until(lambda: fake.searched == ["a"])
    manager.cancel(job)
    assert manager.wait(job, WAIT)
    assert statuses(manager, job) == [CANCELLED]
    assert not fake.converted
    gate.set()


def test_a_fake_download_keeps_the_old_path(tmp_path):
    manager = JobManager(tmp_path, download=lambda *a, **kw: (downloader.OK, "x"))
    assert manager.search_workers == 0


# ───────────── a fila das buscas ─────────────


def make(pool, count, found, **kw):
    kw.setdefault("key", review.track_key)
    return lookahead.Lookahead(pool, count, lambda i: track(str(i), sid=f"s{i}"), found, **kw)


def test_only_a_window_is_searched_ahead():
    seen: list[str] = []
    with cf.ThreadPoolExecutor(2) as pool:
        ahead = make(pool, 100, lambda t: seen.append(t.title) or matcher.Result(), ahead=3)
        ahead.wait(0, lambda: False)
        assert until(lambda: len(seen) == 4)
        ahead.wait(5, lambda: False)
        assert until(lambda: len(seen) == 9)
        ahead.close()


def test_waiting_can_be_cancelled_and_a_closed_queue_searches_on_the_spot():
    gate = threading.Event()
    with cf.ThreadPoolExecutor(1) as pool:
        ahead = make(pool, 3, lambda t: gate.wait(WAIT) and matcher.Result())
        with pytest.raises(Cancelled):
            ahead.wait(2, lambda: True)
        ahead.close()
        gate.set()
        assert ahead.finder(2)(track("2", sid="s2")) == matcher.Result()
