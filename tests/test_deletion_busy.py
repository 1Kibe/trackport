"""Enquanto uma playlist é excluída, o resto do programa não mexe nela: downloads e escolhas recusam ou
esperam, e nada recria a pasta que foi para a Lixeira. Sem rede e sem Lixeira de verdade."""

from __future__ import annotations

import shutil
import threading
import time

import pytest

from test_jobs import blocking_download, fake_download, manager, wait_until
from test_review_queue import Lab
from trackport import deletion, errors, review
from trackport.errors import CodedError

LINK = "https://open.spotify.com/playlist/x"


# ───────────── downloads de playlist ─────────────


def test_download_of_a_playlist_being_deleted_fails_without_creating_its_folder(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    folder = tmp_path / "Minha Lista"
    with m.deleting.hold(folder):
        job = m.create(LINK)
        assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "failed" and snap["error_code"] == errors.PLAYLIST_DELETING
    assert not folder.exists()


def test_same_name_with_other_case_counts_as_the_same_playlist(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    with m.deleting.hold(tmp_path / "MINHA LISTA"):
        job = m.create(LINK)
        assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["error_code"] == errors.PLAYLIST_DELETING


def test_download_of_another_playlist_goes_on_during_a_narrow_deletion(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    with m.deleting.hold(tmp_path / "Outra"):
        job = m.create(LINK)
        assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["status"] == "done"


def test_new_download_waits_while_songs_leave_the_library(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    lib = tmp_path / "Todas as músicas"
    with m.deleting.hold(tmp_path / "Outra", wide=True):
        job = m.create(LINK)
        time.sleep(0.4)
        assert m.snapshot(job.id)["status"] not in ("done", "failed", "cancelled")
        assert not (tmp_path / "Minha Lista").exists()
        assert not lib.exists() or not any(lib.iterdir())
    assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["status"] == "done"


def test_a_waiting_download_can_be_cancelled(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    with m.deleting.hold(tmp_path / "Outra", wide=True):
        job = m.create(LINK)
        time.sleep(0.2)
        assert m.cancel(job.id)
        assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["status"] == "cancelled"
    assert not (tmp_path / "Minha Lista").exists()


def test_deletion_busy_sees_unfinished_downloads(tmp_path):
    gate = threading.Event()
    m, _ = manager(tmp_path, blocking_download(gate))
    job = m.create(LINK)
    try:
        assert wait_until(lambda: m.snapshot(job.id)["status"] == "running")
        assert m.deletion_busy(tmp_path / "Minha Lista", wide=False)
        assert m.deletion_busy(tmp_path / "minha lista", wide=False)
        assert not m.deletion_busy(tmp_path / "Outra", wide=False)
        assert m.deletion_busy(tmp_path / "Outra", wide=True)  # a opção 2 pede tudo parado
    finally:
        gate.set()
    assert m.wait(job.id, 5)
    assert not m.deletion_busy(tmp_path / "Minha Lista", wide=False)
    assert not m.deletion_busy(tmp_path / "Outra", wide=True)


def test_update_all_sees_a_playlist_being_deleted_as_busy(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    folder = tmp_path / "Minha Lista"
    folder.mkdir()
    with m.deleting.hold(folder):
        assert m.playlist_busy(folder)
        assert m.create_unless_busy(LINK, folder) is None
    assert not m.playlist_busy(folder)


def test_pasted_list_for_a_playlist_being_deleted_is_refused(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    with m.deleting.hold(tmp_path / "Minha"), pytest.raises(CodedError) as caught:
        m.create_list("Minha", ["4uLU6hMCjMI75M1A2tKUQC"])
    assert caught.value.code == errors.PLAYLIST_DELETING and caught.value.status == 409
    assert not (tmp_path / "Minha").exists()


# ───────────── escolhas e trocas ─────────────


@pytest.fixture
def lab(tmp_path, monkeypatch):
    made: list[Lab] = []
    marks = deletion.Marks()

    def make() -> tuple[Lab, review.ReviewQueue]:
        lab = Lab(tmp_path / f"l{len(made)}", monkeypatch)
        made.append(lab)
        queue = review.ReviewQueue(
            lambda: lab.root, lambda: "0", lab.download, lambda e, d: None, slots=lab.slots, marks=marks
        )
        made.append(queue)
        return lab, queue

    make.marks = marks
    yield make
    for item in made:
        if isinstance(item, Lab):
            for gate in item.gates.values():
                gate.set()
            item.queue.close()
        else:
            item.close()


def test_choice_waits_while_songs_leave_the_library(lab):
    one, queue = lab()
    pid = one.pend("Uma")
    with lab.marks.hold(one.root / "Outra", wide=True):
        queue.choose(pid, "aaaaaaaaaaa")
        time.sleep(0.4)
        assert one.order == []  # nada começou a baixar
    assert queue.wait_idle(5)
    assert one.order == ["Uma"]
    assert (one.root / "Lista" / "Art - Uma.mp3").exists()


def test_choice_does_not_recreate_a_playlist_deleted_while_it_downloaded(lab, monkeypatch):
    one, queue = lab()
    pid = one.pend("Uma")
    folder = one.root / "Lista"
    calls = {"n": 0}
    original = review.ReviewQueue._folders

    def folders(root, entry):
        found = original(root, entry)
        calls["n"] += 1
        if calls["n"] == 2 and folder.exists():  # a pasta sai entre a leitura e a entrada da música
            shutil.move(str(folder), str(one.root.parent / "lixeira-falsa"))
        return found

    monkeypatch.setattr(review.ReviewQueue, "_folders", staticmethod(folders))
    queue.choose(pid, "aaaaaaaaaaa")
    assert queue.wait_idle(5)
    assert not folder.exists()
    assert (one.lib / "Art - Uma.mp3").exists()  # a música escolhida fica em Todas as músicas
    assert review.get(one.root, pid) is None


def test_queue_busy_only_matters_when_songs_leave_the_library(lab):
    one, queue = lab()
    pid = one.pend("Uma")
    one.gates["Uma"] = threading.Event()
    queue.choose(pid, "aaaaaaaaaaa")
    assert queue.deletion_busy(one.root, wide=True)
    assert not queue.deletion_busy(one.root, wide=False)
    assert not queue.deletion_busy(one.root.parent / "outra-biblioteca", wide=True)
    one.gates["Uma"].set()
    assert queue.wait_idle(5)
    assert not queue.deletion_busy(one.root, wide=True)
