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

REAL_TAG = tagger.tag_mp3  # antes de o `fake` trocar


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
    assert sorted(fake.searched) == ["a", "a", "b", "c"]  # a que falhou é buscada de novo na hora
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


def test_an_early_search_error_does_not_fail_a_download_that_can_search_now(tmp_path, fake):
    answers = iter([matcher.SearchError("a rede caiu"), fakes.sure("vida")])

    def flaky(t):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer(t)

    fake.answers["a"] = flaky
    manager, job = start(fake, tmp_path, songs("a"))
    assert manager.wait(job, WAIT)
    assert statuses(manager, job) == [DONE]


def test_direct_tracks_do_not_wait_for_the_searches_of_another_job(tmp_path, fake):
    gates = [threading.Event() for _ in range(8)]
    slow = songs(*"abcdefgh")
    for t, gate in zip(slow, gates, strict=True):
        fake.search_gate[t.title] = gate
    manager, _first = start(fake, tmp_path, slow)
    assert until(lambda: len(fake.searched) == manager.search_workers)  # as buscas estão todas ocupadas
    direct = [track(f"v{i}", vid=f"video{i:06d}", dur=100) for i in range(4)]
    manager._resolve = lambda link: Collection("Diretas", list(direct))
    second = manager.create("fake://diretas").id
    fake.jobs.append((manager, second))
    assert manager.wait(second, WAIT)
    assert statuses(manager, second) == [DONE] * 4


def test_same_name_recordings_download_in_list_order(tmp_path, fake, monkeypatch):
    # tags de verdade: sem elas o arquivo da primeira gravação valeria para a segunda
    monkeypatch.setattr(tagger, "tag_mp3", REAL_TAG)
    monkeypatch.setattr(tagger, "fetch_cover", lambda *a, **kw: None)
    twins = [track("T", sid="s1", dur=100), track("T", sid="s2", dur=200)]
    gate = threading.Event()
    fake.search_gate["liberar"] = gate  # o fim do teste solta, se ele falhar antes

    def find(t):
        if t.spotify_id == "s1":
            assert gate.wait(WAIT)
        return fakes.sure(t.spotify_id)(t)

    monkeypatch.setattr(matcher, "find", find)
    manager, job = start(fake, tmp_path, twins)
    time.sleep(0.3)
    assert not fake.converted  # a segunda, já buscada, espera a primeira
    gate.set()
    assert manager.wait(job, WAIT)
    files = [Path(t["file"]).name for t in manager.snapshot(job)["tracks"]]
    assert files == ["A - T.mp3", "A - T (3m20s).mp3"]


def alive(job_id: str) -> list[str]:
    """As threads de busca e de faixa do download que ainda existem."""
    prefixes = (f"busca-{job_id}_", f"dl-{job_id}_")
    return [t.name for t in threading.enumerate() if t.name.startswith(prefixes)]


def blocked_list(fake, tmp_path, count: int = 60) -> tuple[JobManager, str, threading.Event]:
    """Uma lista maior que a janela de busca, com todas as buscas presas no mesmo portão."""
    tracks = songs(*(f"m{i:02d}" for i in range(count)))
    gate = threading.Event()
    for t in tracks:
        fake.search_gate[t.title] = gate
    manager, job = start(fake, tmp_path, tracks, workers=2)
    assert until(lambda: len(fake.searched) == manager.search_workers)
    return manager, job, gate


def test_closing_in_the_middle_of_a_list_leaves_no_thread_behind(tmp_path, fake):
    manager, job, gate = blocked_list(fake, tmp_path)
    assert alive(job)
    manager.cancel(job)  # o que a janela faz ao fechar: cancela os downloads e fecha
    manager.close()
    assert manager.wait(job, WAIT)  # sem esperar as buscas que estão na rede
    gate.set()
    assert until(lambda: not alive(job))
    assert len(fake.searched) == manager.search_workers  # nenhuma busca começou depois
    assert not fake.converted
    assert set(statuses(manager, job)) == {CANCELLED}


def test_pausing_in_the_middle_of_a_list_starts_no_new_search(tmp_path, fake):
    manager, job, gate = blocked_list(fake, tmp_path)
    assert manager.pause(job)
    gate.set()  # as que já estavam na rede terminam
    time.sleep(0.5)
    assert len(fake.searched) == manager.search_workers
    assert not fake.converted
    assert manager.resume(job)
    assert manager.wait(job, WAIT)
    assert statuses(manager, job) == [DONE] * 60
    assert until(lambda: not alive(job))


def test_cancelling_a_paused_list_ends_every_thread(tmp_path, fake):
    manager, job, gate = blocked_list(fake, tmp_path)
    assert manager.pause(job)
    gate.set()
    time.sleep(0.3)  # as threads de busca ficam esperando a pausa acabar
    assert alive(job)
    manager.cancel(job)
    manager.close()
    assert manager.wait(job, WAIT)
    assert until(lambda: not alive(job))
    assert len(fake.searched) == manager.search_workers
    assert set(statuses(manager, job)) == {CANCELLED}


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
