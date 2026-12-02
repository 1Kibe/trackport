"""Música esperando a escolha do áudio que saiu da lista colada: aparece em `missing` e sai só desta
playlist, sem nunca brigar com uma escolha que termina ao mesmo tempo."""

from __future__ import annotations

import contextlib
import json
import threading
import time

import pytest

from spotify_fakes import http_error, sid, track_of
from test_list_jobs import WAIT, name_of, until
from test_list_review import ReviewLab
from trackport import library, review, swap
from trackport.errors import CodedError
from trackport.models import Track
from trackport.web import app as web


@pytest.fixture
def lab(tmp_path):
    lab = ReviewLab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def pid_of(n: int) -> str:
    return review.track_key(track_of(sid(n)))


def leaving(lab, first=(1, 2, 3), then=(1, 3), name: str = "Lista"):
    """A música 2 espera a escolha e sai da lista na atualização. Devolve o job da atualização."""
    lab.unsure = {sid(2)}
    lab.run(first, name=name)
    job = lab.start(then, name=name, update=True)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    return job


def missing(lab, job) -> list[str]:
    return lab.manager.snapshot(job.id)["missing"]


def playlists_of(lab, n: int) -> list[str] | None:
    entry = review.get(lab.root, pid_of(n))
    return entry and entry["playlists"]


def refused(lab, job) -> None:
    before = (sorted(p.name for p in lab.folder.iterdir()), review.entries(lab.root), lab.meta())
    with pytest.raises(CodedError) as e:
        lab.manager.remove_missing(job.id)
    assert e.value.code == "list_changed"
    assert (sorted(p.name for p in lab.folder.iterdir()), review.entries(lab.root), lab.meta()) == before


# ───────────── aparece em `missing` ─────────────


def test_a_waiting_song_that_left_the_list_is_in_missing(lab):
    job = leaving(lab)
    assert missing(lab, job) == [name_of(2)]
    assert lab.files() == [name_of(1), name_of(3)] and playlists_of(lab, 2) == ["Lista"]
    assert name_of(2) in lab.meta()["order"]  # até a pessoa confirmar, o lugar dela continua


def test_only_when_everything_was_read_and_the_job_was_not_cancelled(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    lab.forget(3)
    lab.fake.script[sid(3)] = [http_error(404)]
    job = lab.start([1, 3], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == []  # a 3 não foi lida
    started = threading.Event()

    def hold(t, cancel):
        started.set()
        until(lambda: cancel())

    lab.hold = hold
    job = lab.start([1, 4], update=True)
    assert started.wait(WAIT) and lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == []  # cancelado


def test_a_waiting_song_still_in_the_list_is_not_missing_even_from_another_service(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2])
    same = Track("Música 2", ["Artista 2"], duration=100, isrc="BRX1")  # sem o id do Spotify
    review.add(lab.root, same, "Lista", name_of(2), [])
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == []


# ───────────── a pessoa confirma ─────────────


def test_confirming_takes_the_waiting_song_out_of_this_playlist(lab):
    job = leaving(lab)
    [first] = [j["id"] for j in lab.manager.list_jobs() if j["id"] != job.id]
    assert [t["status"] for t in lab.manager.snapshot(first)["tracks"]] == ["done", "review", "done"]
    songs = lab.all_songs()
    lab.events.clear()
    assert lab.manager.remove_missing(job.id) == 1
    snap = lab.manager.snapshot(job.id)
    assert snap["missing"] == [] and snap["removed"] == 1
    assert review.get(lab.root, pid_of(2)) is None  # nenhuma outra playlist precisava dela
    assert name_of(2) not in lab.meta()["order"] and lab.m3u() == [name_of(1), name_of(3)]
    assert lab.all_songs() == songs  # nada sai de "Todas as músicas"
    assert until(lambda: any(e == "review" and d["items"] == [] for e, d in lab.events))
    # o job de antes não mostra mais a música esperando a escolha
    assert [t["status"] for t in lab.manager.snapshot(first)["tracks"]] == ["done", "cancelled", "done"]


def test_the_waiting_song_stays_in_the_other_playlists(lab):
    lab.unsure = {sid(2)}
    lab.run([2, 5], name="Outra")
    job = leaving(lab)
    assert sorted(playlists_of(lab, 2)) == ["Lista", "Outra"]
    assert lab.manager.remove_missing(job.id) == 1
    assert playlists_of(lab, 2) == ["Outra"]
    entry = review.get(lab.root, pid_of(2))
    assert list(entry["slots"]) == ["Outra"]
    lab.choose(2)
    assert (lab.root / "Outra" / f"{name_of(2)}.mp3").is_file()
    assert not (lab.folder / f"{name_of(2)}.mp3").exists() and name_of(2) not in lab.m3u()


def test_a_waiting_song_and_a_file_with_the_same_name_both_leave(lab):
    job = leaving(lab)
    (lab.folder / f"{name_of(2)}.mp3").write_bytes(b"MP3")  # um arquivo com o mesmo nome, posto à mão
    library.write_playlist(lab.folder, [*lab.m3u(), name_of(2)])
    job = lab.start([1, 3], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == [name_of(2), name_of(2)]  # duas músicas com o mesmo nome
    assert lab.manager.remove_missing(job.id) == 2
    assert lab.files() == [name_of(1), name_of(3)] and review.get(lab.root, pid_of(2)) is None


def test_another_recording_with_the_same_name_keeps_its_place(lab):
    lab.fake.tracks[sid(2)] = Track("Canção", ["Banda"], duration=100, spotify_id=sid(2))
    lab.fake.tracks[sid(4)] = Track("Canção", ["Banda"], duration=300, spotify_id=sid(4))
    lab.unsure = {sid(2), sid(4)}
    lab.run([1, 2, 3])
    job = lab.start([1, 4, 3], update=True)  # a 4 tem o mesmo nome da 2, mas é outra gravação
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == ["Banda - Canção"]
    assert lab.manager.remove_missing(job.id) == 1
    assert review.get(lab.root, pid_of(2)) is None and playlists_of(lab, 4) == ["Lista"]
    assert lab.meta()["order"] == [name_of(1), "Banda - Canção", name_of(3)]
    lab.unsure = set()
    lab.choose(4)
    assert lab.m3u() == [name_of(1), "Banda - Canção", name_of(3)]


# ───────────── uma escolha ao mesmo tempo ─────────────


def test_a_song_being_downloaded_stays_in_missing(lab):
    job = leaving(lab)
    lab.run([5], update=True, name="Outra")
    gate = lab.gate()
    lab.hold = lambda t, cancel: gate.wait(WAIT) if t.audio_id else None
    lab.ask(2)
    assert until(lambda: lab.manager.review.items()[0]["state"] == "downloading")
    assert lab.manager.remove_missing(job.id) == 0
    assert missing(lab, job) == [name_of(2)] and playlists_of(lab, 2) == ["Lista"]
    gate.set()
    assert lab.manager.review.wait_idle(WAIT)
    assert lab.m3u() == [name_of(1), name_of(2), name_of(3)]  # a escolha terminou e a pôs no lugar
    refused(lab, job)  # a playlist mudou: é preciso colar a lista de novo
    again = lab.start([1, 3], update=True)
    assert lab.manager.wait(again.id, WAIT) and missing(lab, again) == [name_of(2)]
    assert lab.manager.remove_missing(again.id) == 1 and lab.files() == [name_of(1), name_of(3)]


@pytest.mark.parametrize("others", [False, True], ids=["só nesta", "também em outra"])
def test_a_choice_that_starts_in_the_middle_of_the_removal_never_puts_it_back(lab, monkeypatch, others):
    """A escolha entra na fila depois de a remoção conferir a fila e antes de ela gravar: quem baixa só lê a
    pendência depois da gravação, e nunca a põe nesta playlist."""
    if others:
        lab.unsure = {sid(2)}
        lab.run([2], name="Outra")
    job = leaving(lab)
    checked, started = threading.Event(), threading.Event()
    real_get, real_save, real_recovered = review.get, review._save, swap.ensure_recovered
    chooser: list[threading.Thread] = []

    def get(root, pid):
        found = real_get(root, pid)
        if chooser and threading.current_thread() is chooser[0]:
            assert checked.wait(WAIT)  # leu a pendência antes; entra na fila depois da conferência
        return found

    def save(root, data):
        if not checked.is_set() and threading.current_thread() is not chooser[0]:
            checked.set()
            started.wait(2)  # a escolha já começou e espera a gravação
        real_save(root, data)

    def recovered(root):
        started.set()
        real_recovered(root)

    with monkeypatch.context() as patch:
        patch.setattr(review, "get", get)
        patch.setattr(review, "_save", save)
        patch.setattr(swap, "ensure_recovered", recovered)
        chooser.append(threading.Thread(target=lambda: lab.ask(2), daemon=True))
        chooser[0].start()
        assert lab.manager.remove_missing(job.id) == 1
        chooser[0].join(WAIT)
        assert lab.manager.review.wait_idle(WAIT)
    assert started.is_set() and not (lab.folder / f"{name_of(2)}.mp3").exists()
    assert name_of(2) not in lab.m3u() and name_of(2) not in lab.meta()["order"]
    assert missing(lab, job) == []
    if others:
        assert (lab.root / "Outra" / f"{name_of(2)}.mp3").is_file()
        assert review.get(lab.root, pid_of(2)) is None
    else:
        assert lab.downloads.count(sid(2)) == 0 and review.get(lab.root, pid_of(2)) is None


def test_changes_to_the_waiting_songs_after_the_end_of_the_job_are_noticed(lab):
    job = leaving(lab)
    review.add(lab.root, track_of(sid(2)), "Lista", name_of(2), [])  # outro job a pôs de novo aqui
    refused(lab, job)
    job = lab.start([1, 3], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert missing(lab, job) == [name_of(2)]
    assert lab.manager.review.discard(pid_of(2))  # a pessoa desistiu dela
    refused(lab, job)
    lab.unsure = {sid(2), sid(6)}
    lab.run([1, 2, 3], update=True)
    job = lab.start([1, 3], update=True)
    assert lab.manager.wait(job.id, WAIT) and missing(lab, job) == [name_of(2)]
    review.add(lab.root, track_of(sid(6)), "Lista", name_of(6), [])  # outra pendência entrou aqui
    refused(lab, job)


def test_a_waiting_list_that_cannot_be_read_is_never_unchanged(lab, monkeypatch):
    job = leaving(lab)

    def broken(root):
        raise review.StoreError("em uso")

    with monkeypatch.context() as patch:
        patch.setattr(review, "_read", broken)
        refused(lab, job)
        other = lab.start([1, 3], update=True)
        assert lab.manager.wait(other.id, WAIT)
        assert missing(lab, other) == [] and lab.manager.remove_missing(other.id) is None
    again = lab.start([1, 3], update=True)
    assert lab.manager.wait(again.id, WAIT)
    assert lab.manager.remove_missing(again.id) == 1


def test_a_waiting_list_that_cannot_be_saved_keeps_the_song_in_missing(lab, monkeypatch):
    job = leaving(lab, first=(1, 2, 3, 4), then=(1, 3))
    assert missing(lab, job) == [name_of(2), name_of(4)]

    def full(root, data):
        raise review.StoreError("sem espaço")

    with monkeypatch.context() as patch:
        patch.setattr(review, "_save", full)
        assert lab.manager.remove_missing(job.id) == 1  # só o arquivo saiu
    assert missing(lab, job) == [name_of(2)] and playlists_of(lab, 2) == ["Lista"]
    assert name_of(2) in lab.meta()["order"] and name_of(4) not in lab.meta()["order"]
    assert lab.manager.remove_missing(job.id) == 1 and review.get(lab.root, pid_of(2)) is None


def test_nothing_internal_reaches_other_devices(lab):
    job = leaving(lab)
    snap = lab.manager.snapshot(job.id)
    for view in (snap, web.outside_job(snap, lab.root)):
        assert view["missing"] == [name_of(2)]
        assert pid_of(2) not in json.dumps(view)


def test_a_choice_that_gets_in_just_before_the_removal_saves_is_safe(lab, monkeypatch):
    """A escolha entra na fila e quem baixa lê a pendência logo antes de a remoção gravar. Só há dois
    resultados certos: a música sai desta playlist e nada é baixado para ela, ou ela fica em `missing` e a
    escolha a põe no lugar. Nunca sai da lista e volta para a pasta."""
    job = leaving(lab)
    reading = threading.Event()
    real_update, real_recovered = review._update, swap.ensure_recovered
    remover = threading.current_thread()
    seen = {"before": False}

    def update(root, change):
        if threading.current_thread() is remover and not seen["before"]:
            seen["before"] = True
            with contextlib.suppress(review.Unknown):
                lab.ask(2)  # entra na fila agora
            reading.wait(2)  # e quem baixa já vai ler a pendência
            time.sleep(0.2)
        return real_update(root, change)

    def recovered(root):
        reading.set()
        real_recovered(root)

    with monkeypatch.context() as patch:
        patch.setattr(review, "_update", update)
        patch.setattr(swap, "ensure_recovered", recovered)
        count = lab.manager.remove_missing(job.id)
        assert lab.manager.review.wait_idle(WAIT)
    assert seen["before"] and reading.is_set()
    arrived = (lab.folder / f"{name_of(2)}.mp3").exists()
    if count == 1:  # saiu: nada foi para a pasta, nem para a ordem
        assert not arrived and name_of(2) not in lab.m3u() and review.get(lab.root, pid_of(2)) is None
        assert missing(lab, job) == [] and name_of(2) not in lab.meta()["order"]
    else:  # ficou: a escolha a pôs no lugar dela, e a playlist mudou desde a foto
        assert count == 0 and missing(lab, job) == [name_of(2)]
        assert arrived and lab.m3u() == [name_of(1), name_of(2), name_of(3)]
        refused(lab, job)
