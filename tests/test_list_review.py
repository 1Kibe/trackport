"""Lista colada junto com a escolha e a troca de áudio: a mesma playlist, a mesma trava e a mesma ordem."""

from __future__ import annotations

import json
import os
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
    assert snap["missing"] == [name_of(2)] and lab.pending() == [sid(2)]  # sai só se a pessoa confirmar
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
        real, readlink = Path.is_symlink, os.readlink
        monkeypatch.setattr(Path, "is_symlink", lambda p: p == m3u or real(p))
        monkeypatch.setattr(os, "readlink", lambda p: "fora.txt" if Path(p) == m3u else readlink(p))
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
    assert listjob.remove_names(lab.folder, lab.root, [name_of(1)]).count == 1
    assert lab.files() == [] and m3u.is_symlink() and m3u.exists()
    assert outside.read_text("utf-8") == "de fora\n"


# ───────────── um .m3u8 fora de UTF-8 (editor antigo) e um erro no fim do job ─────────────


def rewrite_m3u(lab, numbers, encoding: str = "cp1252") -> bytes:
    text = "#EXTM3U\n" + "".join(f"{name_of(n)}.mp3\n" for n in numbers)
    data = text.encode(encoding)
    (lab.folder / "Lista.m3u8").write_bytes(data)
    return data


def test_a_m3u_outside_utf8_does_not_stop_the_end_of_the_list(lab):
    lab.run([1, 2, 3])
    rewrite_m3u(lab, [3, 1, 2])
    lab.events.clear()
    job = lab.start([1, 4], update=True)
    assert lab.manager.wait(job.id, WAIT)
    last = [d for e, d in lab.events if e == "job"][-1]
    assert last["status"] == "done" and last["missing"] == [name_of(2), name_of(3)]
    assert lab.m3u() == [name_of(n) for n in (3, 1, 2, 4)] == lab.meta()["files"]  # a ordem da pessoa fica
    assert lab.manager.remove_missing(job.id) == 2
    assert lab.m3u() == [name_of(1), name_of(4)]


def test_names_that_cannot_be_decoded_never_lose_the_songs(lab):
    lab.run([1, 2, 3])
    data = rewrite_m3u(lab, [3, 2, 1], "utf-8")
    broken = data.replace(f"{name_of(2)}.mp3".encode(), b"Artista 2 \x81\xff\xfe.mp3")
    (lab.folder / "Lista.m3u8").write_bytes(broken)
    snap = lab.run([1, 2, 3, 4], update=True)
    assert snap["status"] == "done" and snap["missing"] == []
    assert lab.files() == [name_of(n) for n in (1, 2, 3, 4)] == lab.m3u() == lab.meta()["files"]


def test_a_choice_keeps_every_song_of_a_m3u_outside_utf8(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    rewrite_m3u(lab, [3, 1])
    lab.choose(2)
    assert lab.m3u() == [name_of(n) for n in (3, 1, 2)]


def test_the_library_shows_a_playlist_with_a_m3u_outside_utf8(lab):
    lab.run([1, 2, 3])
    rewrite_m3u(lab, [3, 1, 2])
    data = library.LibraryIndex().scan(lab.root)
    titles = {s["id"]: s["title"] for s in data["songs"]}
    assert [titles[i] for i in data["playlists"][0]["songs"]] == ["Música 3", "Música 1", "Música 2"]


def unreadable(monkeypatch, path: Path) -> None:
    """O arquivo existe, mas outro programa não deixa lê-lo agora."""
    real_bytes, real_text = Path.read_bytes, Path.read_text

    def refuse(real):
        def read(p, *args, **kw):
            if p == path:
                raise PermissionError(13, "em uso")
            return real(p, *args, **kw)

        return read

    monkeypatch.setattr(Path, "read_bytes", refuse(real_bytes))
    monkeypatch.setattr(Path, "read_text", refuse(real_text))


@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_the_list_never_writes_over_what_it_could_not_read(lab, monkeypatch, name):
    lab.run([1, 2, 3])
    before = {n: (lab.folder / n).read_bytes() for n in ("Lista.m3u8", library.META)}
    lab.events.clear()
    with monkeypatch.context() as m:
        unreadable(m, lab.folder / name)
        job = lab.start([1, 4], update=True)
        assert lab.manager.wait(job.id, WAIT)
        snap = lab.manager.snapshot(job.id)
        assert snap["status"] == "done" and snap["missing"] == []
        assert lab.manager.remove_missing(job.id) is None  # sem a foto, não há o que tirar
    assert [d["status"] for e, d in lab.events if e == "job"][-1] == "done"
    assert {n: (lab.folder / n).read_bytes() for n in before} == before
    assert lab.files() == [name_of(n) for n in (1, 2, 3, 4)]
    again = lab.run([1, 4], update=True)  # da próxima vez, tudo entra
    assert again["missing"] == [name_of(2), name_of(3)]
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3, 4)] == lab.meta()["order"]


@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_removing_never_changes_a_playlist_it_could_not_read(lab, monkeypatch, name):
    lab.run([1, 2])
    before = {n: (lab.folder / n).read_bytes() for n in ("Lista.m3u8", library.META)}
    with monkeypatch.context() as m:
        unreadable(m, lab.folder / name)
        with pytest.raises(OSError):
            listjob.remove_names(lab.folder, lab.root, [name_of(2)])
    assert lab.files() == [name_of(1), name_of(2)]
    assert {n: (lab.folder / n).read_bytes() for n in before} == before


@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_a_choice_never_writes_over_what_it_could_not_read(lab, monkeypatch, name):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    before = {n: (lab.folder / n).read_bytes() for n in ("Lista.m3u8", library.META)}
    with monkeypatch.context() as m:
        unreadable(m, lab.folder / name)
        lab.choose(2)
        [item] = lab.manager.review.items()
        assert item["state"] == "error"  # a pessoa pode tentar de novo
    assert {n: (lab.folder / n).read_bytes() for n in before} == before
    lab.choose(2)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] and lab.pending() == []


@pytest.mark.parametrize("kind", ["list", "link"])
def test_an_error_at_the_end_of_the_job_still_sends_the_final_state(lab, monkeypatch, kind):
    def broken(*args, **kw):
        raise RuntimeError("detalhe interno")

    monkeypatch.setattr(library, "write_playlist", broken)
    if kind == "list":
        job = lab.start([1, 2])
    else:
        lab.link_tracks = [track_of(sid(1)), track_of(sid(2))]
        job = lab.manager.create(LINK)
    assert lab.manager.wait(job.id, WAIT)
    last = [d for e, d in lab.events if e == "job"][-1]
    assert last["status"] == "done" and last["finished_at"] and last["summary"]["done"] == 2
    assert "interno" not in json.dumps(last) and lab.files() == [name_of(1), name_of(2)]


# ───────────── dois cliques quase juntos em remover ─────────────


def test_two_clicks_almost_together_remove_once_and_none_is_refused(lab, monkeypatch):
    lab.run([1, 2, 3])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    # os dois cliques leem os dados do job antes de qualquer um pegar a trava da playlist
    both = threading.Barrier(2)
    arrived: set[int] = set()
    real_lock = library.playlist_lock

    def lock(folder):
        me = threading.get_ident()
        if me not in arrived:  # só na primeira vez: a trava é reentrante
            arrived.add(me)
            both.wait(WAIT)
        return real_lock(folder)

    results: list = []

    def click():
        try:
            results.append(lab.manager.remove_missing(job.id))
        except CodedError as e:
            results.append(e.code)

    clicks = [threading.Thread(target=click, daemon=True) for _ in range(2)]
    with monkeypatch.context() as m:
        m.setattr(library, "playlist_lock", lock)
        for t in clicks:
            t.start()
        for t in clicks:
            t.join(WAIT)
    assert not any(t.is_alive() for t in clicks)
    assert sorted(results, key=str) == [0, 2]  # o segundo vê que não há mais nada a tirar
    snap = lab.manager.snapshot(job.id)
    assert snap["removed"] == 2 and snap["missing"] == []
    assert lab.files() == [name_of(1)] == lab.m3u()
    assert lab.manager.remove_missing(job.id) == 0  # e um clique depois também


# ───────────── o Spotify bloqueia a leitura no meio ─────────────


def test_a_blocked_reading_never_becomes_a_removal_and_can_be_tried_again(lab):
    lab.run([1, 2, 3])
    new = range(10, 40)
    for n in new:
        lab.fake.script[sid(n)] = [http_error(403)]
    lab.forget(2)
    lab.fake.script[sid(2)] = [http_error(403)]
    lab.fake.calls.clear()
    job = lab.start([1, *new, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert 10 <= len(lab.fake.calls) <= 11
    assert snap["status"] == "done" and snap["missing"] == [] and len(snap["unread"]) == 31
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)] and lab.files() == lab.m3u()
    for n in (*new, 2):
        lab.fake.script[sid(n)] = ["ok"]
    again = lab.manager.retry(job.id)
    assert lab.manager.wait(again.id, WAIT)
    snap = lab.manager.snapshot(again.id)
    assert snap["unread"] == [] and snap["missing"] == [name_of(3)] and len(lab.files()) == 33


# ───────────── cancelar uma atualização não troca a origem da playlist ─────────────


def cancelled(lab, numbers, held: int, name: str = "Lista") -> dict:
    """Começa a lista e cancela quando ela vai baixar a música `held` (as de antes já chegaram)."""
    started = threading.Event()

    def hold(t, cancel):
        if t.spotify_id == sid(held):
            started.set()
            until(lambda: cancel())
            raise downloader.Cancelled

    lab.hold = hold
    job = lab.start(numbers, name=name, update=True)
    assert started.wait(WAIT)
    for n in numbers[: list(numbers).index(held)]:
        assert until(lambda n=n: name_of(n) in lab.all_songs())
    assert lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    lab.hold = None
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "cancelled" and snap["missing"] == []
    return snap


def from_link(lab, **changes) -> dict:
    """Uma playlist que veio de um link, com um nome e um corte que a lista colada não tem."""
    lab.link_tracks = [track_of(sid(1)), track_of(sid(2))]
    job = lab.manager.create(LINK)
    assert lab.manager.wait(job.id, WAIT)
    meta = {**lab.meta(), "name": "Nome no serviço", "truncated": True, **changes}
    (lab.folder / library.META).write_text(json.dumps(meta), encoding="utf-8")
    return meta


def origin_of(lab, folder=None) -> tuple:
    meta = library.read_meta(folder or lab.folder)
    return meta["source"], meta["name"], meta["truncated"]


@pytest.mark.parametrize("numbers", [(9, 1), (8, 1, 9)], ids=["nada baixado", "uma já baixada"])
def test_cancelling_an_update_keeps_where_the_playlist_came_from(lab, numbers):
    lab.not_found = {sid(2)}
    from_link(lab)
    cancelled(lab, numbers, 9)
    assert origin_of(lab) == (LINK, "Nome no serviço", True)
    arrived = [name_of(n) for n in numbers if n != 9]
    assert lab.m3u() == arrived == lab.meta()["files"] and lab.files() == sorted(arrived)
    assert lab.meta()["order"][:1] == [name_of(numbers[0])] and name_of(9) in lab.meta()["order"]
    assert [f["file"] for f in lab.meta()["failed"]] == [name_of(2)]  # as falhas de antes continuam
    lab.run([1, 9], update=True)  # terminando normalmente, passa a ser da lista colada
    assert origin_of(lab) == ("lista:spotify", "Lista", False)


def test_cancelling_a_new_playlist_saves_it_as_a_pasted_list(lab):
    cancelled(lab, (1, 9), 9, name="Nova")
    assert origin_of(lab, lab.root / "Nova") == ("lista:spotify", "Nova", False)


def test_cancelling_an_update_of_a_folder_without_data_does_not_invent_an_origin(lab):
    lab.folder.mkdir()
    (lab.folder / "Minha.mp3").write_bytes(b"x")
    cancelled(lab, (1, 9), 9)
    assert origin_of(lab) == ("", "", False)
    assert sorted(lab.m3u()) == [name_of(1), "Minha"]


def test_cancelling_keeps_what_is_still_good_in_damaged_data(lab):
    from_link(lab, failed="texto")
    raw = (lab.folder / library.META).read_bytes()
    cancelled(lab, (1, 9), 9)
    assert origin_of(lab) == (LINK, "Nome no serviço", True)
    [copy] = lab.folder.glob(f"{library.DAMAGED}*.json")
    assert copy.read_bytes() == raw


# ───────────── uma remoção que só consegue tirar uma parte ─────────────


def in_use(monkeypatch, lab, *numbers: int) -> None:
    """Outro programa está com esses MP3 da playlist abertos: eles não podem sair."""
    busy = {lab.folder / f"{name_of(n)}.mp3" for n in numbers}
    real = Path.unlink

    def unlink(path, *args, **kw):
        if path in busy:
            raise PermissionError(13, "em uso")
        real(path, *args, **kw)

    monkeypatch.setattr(Path, "unlink", unlink)


def test_a_partial_removal_can_be_tried_again(lab, monkeypatch):
    lab.run([1, 2, 3, 4])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(n) for n in (2, 3, 4)]
    with monkeypatch.context() as patch:
        in_use(patch, lab, 3)
        assert lab.manager.remove_missing(job.id) == 2  # só as que saíram mesmo
        assert lab.manager.remove_missing(job.id) == 0  # ainda em uso: nada muda
    snap = lab.manager.snapshot(job.id)
    assert snap["missing"] == [name_of(3)] and snap["removed"] == 2
    assert lab.files() == [name_of(1), name_of(3)] == lab.m3u() == lab.meta()["files"] == lab.meta()["order"]
    assert [d for e, d in lab.events if e == "job"][-1]["missing"] == [name_of(3)]
    assert lab.manager.remove_missing(job.id) == 1  # já não está em uso, e a foto é a de agora
    snap = lab.manager.snapshot(job.id)
    assert snap["missing"] == [] and snap["removed"] == 3 and lab.files() == [name_of(1)]
    assert lab.all_songs() == [name_of(n) for n in (1, 2, 3, 4)]
    assert lab.manager.remove_missing(job.id) == 0


def test_a_change_after_a_partial_removal_is_noticed(lab, monkeypatch):
    lab.run([1, 2, 3])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    with monkeypatch.context() as patch:
        in_use(patch, lab, 3)
        assert lab.manager.remove_missing(job.id) == 1
    (lab.folder / "Outra.mp3").write_bytes(b"x")
    with pytest.raises(CodedError) as e:
        lab.manager.remove_missing(job.id)
    assert e.value.code == "list_changed" and lab.files() == [name_of(1), name_of(3), "Outra"]
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]


def test_a_different_audio_with_the_same_name_stays_and_is_not_counted(lab):
    lab.run([1, 2, 3])
    (lab.folder / f"{name_of(2)}.mp3").unlink()
    (lab.folder / f"{name_of(2)}.mp3").write_bytes(b"outro audio")  # só existe nesta playlist
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.remove_missing(job.id) == 1
    snap = lab.manager.snapshot(job.id)
    assert snap["missing"] == [name_of(2)] and snap["removed"] == 1
    assert (lab.folder / f"{name_of(2)}.mp3").read_bytes() == b"outro audio"
    assert lab.m3u() == [name_of(1), name_of(2)]
