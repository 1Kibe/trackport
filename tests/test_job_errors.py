"""Um erro inesperado em qualquer ponto de um job: ele sempre termina, avisa a tela e não mostra detalhes."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import pytest

from spotify_fakes import http_error, sid, track_of
from test_list_jobs import LINK, WAIT, name_of, until
from test_list_review import ReviewLab
from trackport import jobs, library, origin, review, swap
from trackport.sources import spotify_list

SECRET = "detalhe interno em C:/Users/alguem/musicas"


class Strange(Exception):
    """Um erro que ninguém espera."""


def broken(*args, **kw):
    raise Strange(SECRET)


@pytest.fixture
def lab(tmp_path):
    lab = ReviewLab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def start(lab, kind: str, *numbers: int, **kw):
    """Começa a mesma playlist por link ou por lista colada (sem esperar)."""
    if kind == "list":
        return lab.start(numbers, update=True)
    lab.link_tracks = [track_of(sid(n)) for n in numbers]
    return lab.manager.create(LINK, **kw)


def ended(lab, job, status: str = "failed") -> dict:
    """O job terminou nesse estado, a tela foi avisada, nada do erro aparece e nenhuma thread ficou."""
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == status and snap["finished_at"] and snap["reading"] is None
    last = [d for e, d in lab.events if e == "job" and d["id"] == job.id][-1]
    assert last["status"] == status and last["error"] == snap["error"]
    assert "interno" not in json.dumps([d for _, d in lab.events]) and str(lab.root) not in snap["error"]
    assert all(t["status"] in jobs.FINISHED for t in snap["tracks"])
    assert snap["summary"]["active"] == snap["summary"]["queued"] == 0
    names = (f"job-{job.id}", f"dl-{job.id}", f"covers-{job.id}")
    assert until(lambda: not [t for t in threading.enumerate() if t.name.startswith(names)])
    # nada mais a pausar, continuar ou cancelar, e dá para tirar da tela
    manager = lab.manager
    assert not (manager.pause(job.id) or manager.resume(job.id) or manager.cancel(job.id))
    assert manager.remove(job.id)
    return snap


def content(lab) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in lab.folder.iterdir()}


BEFORE_THE_DOWNLOADS = {
    "recuperação": (swap, "ensure_recovered"),
    "limpeza": (library, "cleanup_temp"),
    "escolhas": (review, "choices"),
    "grupo de downloads": (jobs.cf, "ThreadPoolExecutor"),
}


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("where", BEFORE_THE_DOWNLOADS)
def test_an_error_before_the_downloads_ends_the_job_and_changes_nothing(lab, monkeypatch, kind, where):
    lab.run([1, 2])
    before = content(lab)
    lab.downloads.clear()
    owner, name = BEFORE_THE_DOWNLOADS[where]
    with monkeypatch.context() as patch:
        patch.setattr(owner, name, broken)
        snap = ended(lab, start(lab, kind, 1, 2, 3))
    assert snap["error"] == "Não consegui terminar: Strange" and snap["error_code"] == ""
    assert lab.downloads == [] and content(lab) == before
    again = start(lab, kind, 1, 2, 3)  # e o próximo funciona
    assert lab.manager.wait(again.id, WAIT)
    assert lab.manager.snapshot(again.id)["status"] == "done" and len(lab.files()) == 3


@pytest.mark.parametrize("where", ["compare", "remove_from_playlist"])
def test_an_error_while_removing_songs_ends_the_job(lab, monkeypatch, where):
    lab.run([1, 2])
    before = content(lab)
    with monkeypatch.context() as patch:
        patch.setattr(library, where, broken)
        snap = ended(lab, start(lab, "link", 1, 3, remove_missing=True))
    assert snap["error"] == "Não consegui terminar: Strange" and content(lab) == before
    assert library.playlist_lock_users(lab.folder) == 0  # a trava da playlist foi solta


RealPool = jobs.cf.ThreadPoolExecutor


class Failing(RealPool):
    """Um grupo que só aceita um download: no segundo, não há mais threads.
    O erro só vem depois de o primeiro download começar (`first_started`): senão, numa máquina lenta, o
    descarte dos que não começaram (`cancel_futures`) levaria também o primeiro."""

    accepted = 0
    first_started: threading.Event | None = None
    failed = threading.Event()  # o segundo download foi recusado
    shutting_down = threading.Event()  # o job já espera os downloads em andamento terminarem

    def submit(self, *args, **kw):
        self.accepted += 1
        if self.accepted > 1:
            if self.first_started is not None:
                assert self.first_started.wait(WAIT), "o primeiro download não começou"
            self.failed.set()
            raise Strange(SECRET)
        return super().submit(*args, **kw)

    def shutdown(self, *args, **kw):
        self.shutting_down.set()
        return super().shutdown(*args, **kw)


@pytest.fixture
def failing(monkeypatch):
    """O grupo `Failing` no lugar do de verdade, com os sinais zerados e o início do primeiro download."""
    started = threading.Event()
    monkeypatch.setattr(Failing, "first_started", started)
    monkeypatch.setattr(Failing, "failed", threading.Event())
    monkeypatch.setattr(Failing, "shutting_down", threading.Event())
    monkeypatch.setattr(jobs.cf, "ThreadPoolExecutor", Failing)
    return started


@pytest.mark.parametrize("kind", ["link", "list"])
def test_an_error_in_the_middle_keeps_what_was_downloaded(lab, monkeypatch, failing, kind):
    started, gate = failing, lab.gate()

    def hold(t, cancel):
        started.set()
        gate.wait(WAIT)

    lab.hold = hold
    job = start(lab, kind, 1, 2, 3)
    assert started.wait(WAIT)
    gate.set()
    snap = ended(lab, job)
    monkeypatch.setattr(jobs.cf, "ThreadPoolExecutor", RealPool)  # o próximo job usa o grupo de verdade
    assert [t["status"] for t in snap["tracks"]] == ["done", "failed", "failed"]
    assert lab.files() == [name_of(1)] == lab.all_songs() and snap["summary"]["size"] > 0
    lab.hold = None
    again = start(lab, kind, 1, 2, 3)
    assert lab.manager.wait(again.id, WAIT)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] and lab.downloads.count(sid(1)) == 1


@pytest.mark.parametrize("end", ["resume", "cancel"])
def test_pause_and_cancel_still_work_while_the_job_ends_with_an_error(lab, failing, end):
    started, free = failing, threading.Event()

    def hold(t, cancel):
        started.set()
        until(lambda: cancel() or free.is_set())

    lab.hold = hold
    job = start(lab, "list", 1, 2)
    assert started.wait(WAIT)
    assert lab.manager.pause(job.id)
    assert until(lambda: lab.manager.snapshot(job.id)["tracks"][0]["status"] == "queued")
    # o erro já veio e o job espera o download pausado: só termina quando a pessoa continuar ou cancelar
    assert Failing.failed.wait(WAIT) and Failing.shutting_down.wait(WAIT)
    assert lab.manager.snapshot(job.id)["status"] == "paused"  # ainda espera a pessoa
    free.set()
    if end == "resume":
        assert lab.manager.resume(job.id)
        snap = ended(lab, job)
        assert [t["status"] for t in snap["tracks"]] == ["done", "failed"]
    else:
        assert lab.manager.cancel(job.id)
        snap = ended(lab, job, "cancelled")
        assert [t["status"] for t in snap["tracks"]] == ["cancelled", "cancelled"]
        assert snap["error"] == "" and snap["missing"] == []


def test_the_covers_stop_when_the_job_ends_with_an_error(lab, monkeypatch):
    asked, gate = [], lab.gate()

    def cover(spotify_id):
        asked.append(spotify_id)
        gate.wait(WAIT)
        return ""

    lab.manager._cover = cover
    with monkeypatch.context() as patch:
        patch.setattr(review, "choices", broken)
        job = start(lab, "link", *range(1, 41))
        assert until(lambda: lab.manager.snapshot(job.id)["status"] == "failed")
        gate.set()
        ended(lab, job)
    assert len(asked) <= jobs._COVER_WORKERS


@pytest.mark.parametrize("kind", ["link", "list"])
def test_one_track_with_an_unexpected_error_fails_alone(lab, monkeypatch, kind):
    real = origin.audio_summary

    def summary(path):
        if path.stem == name_of(2):
            raise Strange(SECRET)
        return real(path)

    with monkeypatch.context() as patch:
        patch.setattr(origin, "audio_summary", summary)
        job = start(lab, kind, 1, 2, 3)
        assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "done"
    assert [t["status"] for t in snap["tracks"]] == ["done", "failed", "done"]
    assert snap["tracks"][1]["error"] == "Strange" and "interno" not in json.dumps(snap)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] == lab.meta()["files"]  # o arquivo chegou


# ───────────── a leitura da lista colada ─────────────


def test_an_error_after_reading_the_list_ends_the_job(lab, monkeypatch):
    lab.fake.script[sid(2)] = [http_error(404)]
    with monkeypatch.context() as patch:
        patch.setattr(spotify_list, "track_url", broken)
        snap = ended(lab, start(lab, "list", 1, 2))
    assert snap["error"] == "Não consegui terminar: Strange" and not lab.folder.exists()


def test_an_error_in_the_reader_ends_the_job(lab, monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(lab.reader, "read", broken)
        snap = ended(lab, start(lab, "list", 1, 2))
    assert snap["error"] == "Não consegui ler a lista: Strange" and not lab.folder.exists()


def test_a_list_paused_while_reading_and_then_broken_ends_after_resuming(lab, monkeypatch):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    with monkeypatch.context() as patch:
        patch.setattr(review, "choices", broken)
        job = start(lab, "list", 1, 2, 3, 4)
        assert until(lambda: lab.fake.calls) and lab.manager.pause(job.id)
        gate.set()
        time.sleep(0.1)
        assert lab.manager.snapshot(job.id)["status"] == "paused"
        assert lab.manager.resume(job.id)
        ended(lab, job)


@pytest.mark.parametrize("kind", ["link", "list"])
def test_a_job_that_cannot_even_start_is_finished(lab, monkeypatch, kind):
    real = threading.Thread.start

    def no_threads(thread):
        if thread.name.startswith("job-"):
            raise RuntimeError("can't start new thread")
        real(thread)

    with monkeypatch.context() as patch:
        patch.setattr(threading.Thread, "start", no_threads)
        job = start(lab, kind, 1)
    snap = ended(lab, job)
    assert snap["error"] == "Não consegui terminar: RuntimeError" and not Path(lab.folder).exists()
