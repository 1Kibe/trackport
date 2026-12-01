"""Lista colada junto com a escolha e a troca de áudio: a mesma playlist, a mesma trava e a mesma ordem."""

from __future__ import annotations

import json
import threading
from pathlib import Path

import pytest

from spotify_fakes import http_error, sid, track_of
from test_library import symlink_or_skip
from test_list_jobs import LINK, WAIT, Lab, name_of, until
from trackport import downloader, library, listjob, review, swap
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


def test_the_origin_is_the_same_on_the_first_read_and_from_the_cache(lab):
    """A origem chega ao download, à pendência e à escolha, também quando a música vem do cache."""
    seen = []
    lab.hold = lambda t, cancel: seen.append((t.source, t.source_id))
    lab.unsure = {sid(1)}
    lab.run([1])
    lab.fake.calls.clear()
    lab.run([1], update=True)
    assert lab.fake.calls == []  # a segunda vez veio do cache
    assert seen == [("spotify", sid(1))] * 2
    [item] = lab.manager.review.items()
    assert item["origin"]["service"] == "spotify" and item["origin"]["id"] == sid(1)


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
    real_files, real_add = library.playlist_files, library.add_to_playlist

    def files(folder):
        found = real_files(folder)
        if not asked.is_set():
            asked.set()
            lab.ask(n)
            added.wait(0.5)
        return found

    def add(*args, **kw):
        real_add(*args, **kw)
        added.set()

    monkeypatch.setattr(library, "playlist_files", files)
    monkeypatch.setattr(library, "add_to_playlist", add)
    return asked


def test_a_choice_and_the_end_of_a_list_together_lose_nothing(lab, monkeypatch):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    asked = choose_in_the_middle(lab, monkeypatch, 2)
    lab.run([1, 2, 3, 4], update=True)
    assert asked.is_set() and lab.manager.review.wait_idle(WAIT)
    everyone = [name_of(n) for n in (1, 2, 3, 4)]
    assert lab.m3u() == everyone == lab.meta()["files"]  # e cada uma no seu lugar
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


# ───────────── o lugar de quem ainda não tem arquivo ─────────────


def test_a_song_chosen_later_goes_to_its_place_in_the_pasted_list(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3)]  # a que espera a escolha também
    lab.choose(2)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] == lab.meta()["files"]


def test_a_song_not_read_this_time_keeps_its_place_even_without_a_file(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    lab.fake.script[sid(2)] = [http_error(404)]
    lab.forget(2)
    snap = lab.run([1, 2, 3, 4], update=True)
    assert [u["id"] for u in snap["unread"]] == [sid(2)]
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3, 4)]
    lab.choose(2)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3, 4)] == lab.meta()["files"]


def test_the_order_of_a_link_playlist_is_kept_by_the_pasted_list(lab):
    lab.unsure = {sid(2)}
    lab.link_tracks = [track_of(sid(n)) for n in (1, 2, 3)]
    link = lab.manager.create(LINK)
    assert lab.manager.wait(link.id, WAIT)
    snap = lab.run([1, 3, 4], update=True)  # a 2 saiu da lista, mas ainda espera a escolha
    assert snap["missing"] == [] and lab.pending() == [sid(2)]
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3, 4)]


def test_a_cancelled_list_keeps_the_order_of_what_it_did_not_see(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    started = threading.Event()

    def hold(t, cancel):
        started.set()
        until(lambda: cancel())
        raise downloader.Cancelled

    lab.hold = hold
    job = lab.start([3, 4], update=True)
    assert started.wait(WAIT) and lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3, 4)]
    assert lab.m3u() == [name_of(1), name_of(3)]


def test_removing_takes_only_the_confirmed_songs_from_the_order(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3, 4])
    job = lab.start([1, 2, 4], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3, 4)]  # a 3 só sai se a pessoa confirmar
    assert lab.manager.remove_missing(job.id) == 1
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 4)]
    lab.choose(2)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 4)] == lab.meta()["files"]


def test_removing_from_an_old_playlist_without_order_does_not_invent_one(lab):
    lab.run([1, 2])
    meta = lab.meta()
    del meta["order"]
    (lab.folder / library.META).write_text(json.dumps(meta), encoding="utf-8")
    listjob.remove_names(lab.folder, lab.root, [name_of(2)])
    assert "order" not in lab.meta() and lab.meta()["files"] == [name_of(1)]


def test_a_file_that_just_arrived_and_is_not_in_the_m3u_yet_goes_to_its_place(lab):
    """A escolha põe o MP3 na pasta um instante antes de pô-lo no .m3u8, e a lista pode gravar nesse meio."""
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3, 4])
    (lab.folder / f"{name_of(2)}.mp3").write_bytes(b"MP3")
    listjob.remove_names(lab.folder, lab.root, [name_of(4)])
    library.add_to_playlist(lab.folder, name_of(2), name_of(2))
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] == lab.meta()["files"]


@pytest.mark.parametrize("order", [None, "texto", [1, None, {}], {"a": 1}])
def test_a_strange_order_in_the_metadata_never_stops_the_list(lab, order):
    lab.run([1, 2])
    meta = {**lab.meta(), "order": order}
    (lab.folder / library.META).write_text(json.dumps(meta), encoding="utf-8")
    snap = lab.run([1, 2, 3], update=True)
    assert snap["status"] == "done"
    assert lab.meta()["order"] == [name_of(n) for n in (1, 2, 3)] == lab.m3u()


@pytest.mark.parametrize(
    ("known", "folder", "planned", "expected"),
    [
        (["a", "p", "b"], ["a", "b"], ["b", "a"], ["b", "a", "p"]),  # quem não tem arquivo segue a vizinha
        (["p", "a"], ["a"], ["a", "c"], ["p", "a", "c"]),
        ([], ["b", "a"], ["a"], ["b", "a"]),
        (["a", "p", "b"], ["b", "a"], [], ["b", "a", "p"]),  # vale a ordem que a pessoa vê
        (["a", "x", "b"], ["a", "b"], ["a", "x", "b", "x"], ["a", "x", "b", "x"]),  # repetidas
    ],
)
def test_planned_order_keeps_everything_it_does_not_cover(known, folder, planned, expected):
    assert listjob.planned_order(known, folder, planned) == expected


# ───────────── um .m3u8 que é link simbólico ─────────────


def m3u_as_link(lab, monkeypatch, outside: Path | None = None) -> Path:
    """A lista da playlist vira um link simbólico. Sem `outside`, um arquivo comum se passa por link
    (no Windows, criar um link pede permissão)."""
    m3u = lab.folder / "Lista.m3u8"
    if outside is not None:
        m3u.unlink()
        symlink_or_skip(m3u, outside)
    else:
        real = Path.is_symlink
        monkeypatch.setattr(Path, "is_symlink", lambda p: p == m3u or real(p))
    return m3u


@pytest.mark.parametrize("real_link", [True, False])
def test_a_m3u_that_is_a_link_is_never_read_nor_replaced_by_the_list(lab, monkeypatch, tmp_path, real_link):
    lab.run([1, 2, 3])
    strange = "#EXTM3U\n" + "".join(f"{name_of(n)}.mp3\n" for n in (3, 2, 1))  # ordem de um arquivo de fora
    outside = tmp_path / "fora.txt"
    outside.write_text(strange, encoding="utf-8")
    if not real_link:
        (lab.folder / "Lista.m3u8").write_text(strange, encoding="utf-8")
    m3u = m3u_as_link(lab, monkeypatch, outside if real_link else None)
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]
    assert lab.meta()["files"] == [name_of(n) for n in (1, 2, 3)]  # a ordem de fora não foi lida
    assert m3u.is_symlink() and m3u.read_text("utf-8") == strange == outside.read_text("utf-8")
    assert lab.manager.remove_missing(job.id) == 1
    assert lab.files() == [name_of(1), name_of(2)] == lab.meta()["files"]
    assert m3u.is_symlink() and m3u.read_text("utf-8") == strange == outside.read_text("utf-8")


@pytest.mark.parametrize("real_link", [True, False])
def test_emptying_a_playlist_leaves_a_link_as_it_is(lab, monkeypatch, tmp_path, real_link):
    lab.run([1])
    outside = tmp_path / "fora.txt"
    outside.write_text("de fora\n", encoding="utf-8")
    m3u = m3u_as_link(lab, monkeypatch, outside if real_link else None)
    assert listjob.remove_names(lab.folder, lab.root, [name_of(1)]) == 1
    assert lab.files() == [] and m3u.is_symlink() and m3u.exists()
    assert outside.read_text("utf-8") == "de fora\n"
