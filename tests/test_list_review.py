"""Lista colada junto com a escolha e a troca de áudio: a mesma playlist, a mesma trava e a mesma ordem."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest

from spotify_fakes import sid, track_of
from test_list_jobs import WAIT, Lab, name_of, until
from trackport import downloader, library, review, swap
from trackport.errors import CodedError

VIDEO = "aaaaaaaaaaa"


class ReviewLab(Lab):
    def choose(self, n: int) -> None:
        """A pessoa escolhe o áudio da música, e a fila termina de baixar e pôr nas playlists."""
        self.ask(n)
        assert self.manager.review.wait_idle(WAIT)

    def ask(self, n: int) -> None:
        self.manager.review.choose(review.track_key(track_of(sid(n))), VIDEO)

    def pending(self) -> list[str]:
        return [e["track"]["spotify_id"] for e in review.entries(self.root)]


@pytest.fixture
def lab(tmp_path):
    lab = ReviewLab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


# ───────────── quem espera a escolha não baixou nem falhou ─────────────


def test_a_song_waiting_for_a_choice_is_not_a_file_a_failure_or_missing(lab):
    lab.unsure = {sid(2)}
    snap = lab.run([1, 2, 3])
    assert [t["status"] for t in snap["tracks"]] == ["done", "review", "done"]
    assert snap["status"] == "done" and snap["missing"] == [] and snap["summary"]["review"] == 1
    assert lab.files() == [name_of(1), name_of(3)] == lab.m3u()
    meta = lab.meta()
    assert meta["files"] == [name_of(1), name_of(3)] and meta["failed"] == []
    [pending] = review.entries(lab.root)
    assert pending["playlists"] == ["Lista"] and pending["slots"] == {"Lista": name_of(2)}


def test_a_failure_that_becomes_a_choice_leaves_the_failures(lab):
    lab.not_found = {sid(2)}
    lab.run([1, 2])
    assert [f["file"] for f in lab.meta()["failed"]] == [name_of(2)]
    lab.not_found, lab.unsure = set(), {sid(2)}
    snap = lab.run([1, 2], update=True)
    assert snap["tracks"][1]["status"] == "review" and lab.meta()["failed"] == []


def test_the_pending_stays_after_an_update_and_after_a_cancelled_job(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    snap = lab.run([1, 2, 3, 4], update=True)
    assert snap["missing"] == [] and lab.pending() == [sid(2)]  # a mesma, sem repetir
    started = threading.Event()

    def hold(t, cancel):
        if t.spotify_id == sid(5):
            started.set()
            until(lambda: cancel())
            raise downloader.Cancelled

    lab.hold = hold
    job = lab.start([1, 2, 5, 3, 4], update=True)
    assert started.wait(WAIT)
    assert lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "cancelled" and snap["missing"] == []
    assert lab.pending() == [sid(2)] and lab.meta()["failed"] == []
    assert lab.m3u() == [name_of(n) for n in (1, 3, 4)]


def test_a_choice_already_made_is_used_by_the_pasted_list(lab):
    seen = []
    lab.hold = lambda t, cancel: seen.append((t.spotify_id, t.audio_id))
    lab.unsure = {sid(2)}
    review.set_choice(lab.root, track_of(sid(2)), "bbbbbbbbbbb")
    snap = lab.run([1, 2])
    assert [t["status"] for t in snap["tracks"]] == ["done", "done"] and lab.pending() == []
    assert (sid(2), "bbbbbbbbbbb") in seen


def test_the_choice_finishes_the_track_of_the_list_job(lab):
    lab.unsure = {sid(2)}
    job = lab.start([1, 2, 3])
    assert lab.manager.wait(job.id, WAIT)
    lab.choose(2)
    track = lab.manager.snapshot(job.id)["tracks"][1]
    assert track["status"] == "done" and Path(track["file"]) == lab.folder / f"{name_of(2)}.mp3"
    assert lab.pending() == []


# ───────────── depois da foto, a remoção confere de novo ─────────────


def test_a_choice_after_the_end_of_the_job_makes_the_removal_answer_list_changed(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]
    lab.choose(2)
    with pytest.raises(CodedError) as e:
        lab.manager.remove_missing(job.id)
    assert e.value.code == "list_changed" and e.value.status == 409
    assert lab.files() == sorted(name_of(n) for n in (1, 2, 3))  # nada saiu
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]


# ───────────── uma trava só por playlist ─────────────


def choose_in_the_middle(lab, monkeypatch, n: int) -> threading.Event:
    """A escolha entra bem depois de a lista ler a ordem e antes de gravá-la. Com uma trava só, ela espera
    a gravação terminar; com duas, gravaria no meio e seria perdida."""
    asked, added = threading.Event(), threading.Event()
    real_order, real_add = library.playlist_order, library.add_to_playlist

    def order(*args, **kw):
        found = real_order(*args, **kw)
        if not asked.is_set():
            asked.set()
            lab.ask(n)
            added.wait(0.5)
        return found

    def add(*args, **kw):
        real_add(*args, **kw)
        added.set()

    monkeypatch.setattr(library, "playlist_order", order)
    monkeypatch.setattr(library, "add_to_playlist", add)
    return asked


def test_a_choice_and_the_end_of_a_list_together_lose_nothing(lab, monkeypatch):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    asked = choose_in_the_middle(lab, monkeypatch, 2)
    lab.run([1, 2, 3, 4], update=True)
    assert asked.is_set() and lab.manager.review.wait_idle(WAIT)
    everyone = [name_of(n) for n in (1, 2, 3, 4)]
    assert sorted(lab.m3u()) == everyone == sorted(lab.meta()["files"])
    assert lab.files() == everyone and lab.pending() == []


def test_a_choice_in_the_middle_of_the_removal_is_not_lost(lab, monkeypatch):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    asked = choose_in_the_middle(lab, monkeypatch, 2)
    assert lab.manager.remove_missing(job.id) == 1
    assert asked.is_set() and lab.manager.review.wait_idle(WAIT)
    assert lab.m3u() == [name_of(1), name_of(2)] == lab.meta()["files"]
    assert lab.files() == [name_of(1), name_of(2)]


def jobs_lock_is_free(lab) -> bool:
    free = lab.manager._lock.acquire(timeout=2)
    if free:
        lab.manager._lock.release()
    return free


def test_waiting_for_a_playlist_never_holds_the_lock_of_the_jobs(lab):
    """Ordem das travas: música, playlist, arquivo de pendências. A dos jobs nunca espera a da playlist."""
    lab.run([1, 2])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    remover = threading.Thread(target=lab.manager.remove_missing, args=(job.id,), daemon=True)
    with library.playlist_lock(lab.folder):
        remover.start()
        assert until(lambda: library.playlist_lock_users(lab.folder) == 2)  # a remoção espera a trava
        assert jobs_lock_is_free(lab)
    remover.join(WAIT)
    assert not remover.is_alive() and lab.files() == [name_of(1)]
    with library.playlist_lock(lab.folder):
        job = lab.start([1, 3], update=True)
        assert until(lambda: library.playlist_lock_users(lab.folder) == 2)  # a escrita final espera
        assert jobs_lock_is_free(lab)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.m3u() == [name_of(1), name_of(3)]


def test_a_pasted_list_waits_for_the_swap_recovery_before_its_first_download(lab, monkeypatch):
    order = []
    monkeypatch.setattr(swap, "ensure_recovered", lambda root: order.append(("recover", Path(root))))
    lab.hold = lambda t, cancel: order.append(("download", t.title))
    lab.run([1, 2])
    assert order[0] == ("recover", lab.root) and [k for k, _ in order].count("recover") == 1
    assert [k for k, _ in order[1:]] == ["download", "download"]


def test_the_cleanup_of_the_tests_stops_the_queue_of_choices(tmp_path):
    lab = ReviewLab(tmp_path)
    lab.unsure = {sid(1)}
    lab.run([1])
    lab.choose(1)
    worker = lab.manager.review._worker
    assert worker is not None and worker.is_alive()
    lab.close()
    assert not worker.is_alive()
