"""O aviso de que a playlist não foi salva no fim: as músicas ficam, e o job termina sem virar erro."""

from __future__ import annotations

import json
import shutil
import threading
from pathlib import Path

import pytest

from spotify_fakes import sid
from test_job_errors import SECRET, start
from test_list_jobs import WAIT, name_of, until
from test_list_review import ReviewLab, unreadable
from test_playlist_safety import DAMAGED, as_link, copies, finished_with_missing, meta_path, run_cli
from trackport import downloader, library, naming, swap
from trackport.errors import MESSAGES, PLAYLIST_NOT_SAVED
from trackport.web import app as web

TEXT = MESSAGES[PLAYLIST_NOT_SAVED]


@pytest.fixture
def lab(tmp_path):
    lab = ReviewLab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def finish(lab, job, warned: bool = True, status: str = "done") -> dict:
    """O job terminou; o aviso (e só ele) aparece no job, na lista de jobs e no último evento."""
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    snap = lab.manager.snapshot(job.id)
    [listed] = [j for j in lab.manager.list_jobs() if j["id"] == job.id]
    last = [d for e, d in lab.events if e == "job" and d["id"] == job.id][-1]
    expected = ("playlist_not_saved", TEXT) if warned else ("", "")
    for seen in (snap, listed, last):
        assert seen["status"] == status and seen["error"] == seen["error_code"] == ""
        assert (seen["warning_code"], seen["warning"]) == expected
    assert "interno" not in json.dumps([d for _, d in lab.events])
    return snap


def broken(error):
    def write(*args, **kw):
        raise error

    return write


ERRORS = {
    "disco": OSError(28, SECRET),
    "nome que não dá para gravar": UnicodeEncodeError("utf-8", chr(0xDCE9), 0, 1, SECRET),
    "inesperado": RuntimeError(SECRET),
}


def test_the_code_and_the_text_are_public_and_have_no_details():
    assert PLAYLIST_NOT_SAVED == "playlist_not_saved"
    assert "continuam na pasta" in TEXT and "link" in TEXT and "/" not in TEXT and "\\" not in TEXT


@pytest.mark.parametrize("kind", ["link", "list"])
def test_nothing_is_warned_when_everything_is_saved(lab, kind):
    lab.not_found = {sid(2)}
    finish(lab, start(lab, kind, 1, 2), warned=False)
    finish(lab, start(lab, kind, 1, 3), warned=False)
    lab.not_found = {sid(8)}
    other = lab.start([8], name="Sem músicas")  # não há ordem para salvar, e isso não é uma falha
    finish(lab, other, warned=False)
    assert library.read_meta(lab.root / "Sem músicas")["failed"]


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("error", ERRORS.values(), ids=ERRORS)
@pytest.mark.parametrize("fails", ["order", "data", "both"])
def test_each_write_is_tried_and_any_failure_is_warned(lab, monkeypatch, kind, error, fails):
    with monkeypatch.context() as patch:
        if fails != "data":
            patch.setattr(library, "write_playlist", broken(error))
        if fails != "order":
            patch.setattr(library, "write_meta", broken(error))
        finish(lab, start(lab, kind, 1, 2))
    assert lab.files() == [name_of(1), name_of(2)]  # as músicas ficam
    assert (lab.folder / "Lista.m3u8").exists() == (fails == "data")
    assert meta_path(lab).exists() == (fails == "order")
    finish(lab, start(lab, kind, 1, 2), warned=False)  # atualizar de novo resolve
    assert lab.m3u() == [name_of(1), name_of(2)] == lab.meta()["files"]


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_what_could_not_be_read_is_warned(lab, monkeypatch, kind, name):
    finish(lab, start(lab, kind, 1), warned=False)
    before = (lab.folder / name).read_bytes()
    with monkeypatch.context() as patch:
        unreadable(patch, lab.folder / name)
        finish(lab, start(lab, kind, 1, 2))
    assert (lab.folder / name).read_bytes() == before and lab.files() == [name_of(1), name_of(2)]


@pytest.mark.parametrize("kind", ["link", "list"])
def test_damaged_data_without_its_copy_is_warned(lab, monkeypatch, kind):
    finish(lab, start(lab, kind, 1), warned=False)
    meta_path(lab).write_bytes(DAMAGED["cortado"])
    with monkeypatch.context() as patch:
        patch.setattr(swap, "_sync_fd", broken(OSError(28, SECRET)))
        finish(lab, start(lab, kind, 1, 2))
    assert meta_path(lab).read_bytes() == DAMAGED["cortado"] and copies(lab.folder) == []
    finish(lab, start(lab, kind, 1, 2), warned=False)  # com a cópia, salva sem aviso


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("real", [True, False])
@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_a_link_kept_on_purpose_is_never_shown_as_saved(lab, monkeypatch, tmp_path, kind, real, name):
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    finish(lab, start(lab, kind, 1), warned=False)
    as_link(monkeypatch, lab.folder / name, target, real)
    finish(lab, start(lab, kind, 1, 2))
    assert target.read_bytes() == b"de fora"


@pytest.mark.parametrize("kind", ["link", "list"])
def test_an_unexpected_error_while_preparing_what_to_save_is_warned(lab, monkeypatch, kind):
    ready = threading.Event()
    real = naming.plan_names

    def plan(tracks, *args):
        if ready.is_set() and threading.current_thread().name.startswith("job-"):
            raise RuntimeError(SECRET)
        return real(tracks, *args)

    lab.hold = lambda t, cancel: ready.set()
    with monkeypatch.context() as patch:
        patch.setattr(naming, "plan_names", plan)
        finish(lab, start(lab, kind, 1, 2))
    assert lab.files() == [name_of(1), name_of(2)]


@pytest.mark.parametrize("kind", ["link", "list"])
def test_a_folder_that_went_away_is_warned(lab, kind):
    lab.hold = lambda t, cancel: shutil.rmtree(lab.folder) if t.spotify_id == sid(2) else None
    lab.not_found = {sid(2)}
    lab.manager.workers = 1
    finish(lab, start(lab, kind, 1, 2))
    assert lab.all_songs() == [name_of(1)]


@pytest.mark.parametrize("kind", ["link", "list"])
def test_a_cancelled_job_is_warned_too(lab, monkeypatch, kind):
    started = threading.Event()

    def hold(t, cancel):
        started.set()
        until(lambda: cancel())
        raise downloader.Cancelled

    lab.hold = hold
    with monkeypatch.context() as patch:
        patch.setattr(library, "write_meta", broken(OSError(28, SECRET)))
        job = start(lab, kind, 1)
        assert started.wait(WAIT) and lab.manager.cancel(job.id)
        finish(lab, job, status="cancelled")


def test_a_list_that_creates_nothing_has_nothing_to_warn(lab):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    job = lab.start([1, 2, 3], name="Nova")
    assert until(lambda: lab.fake.calls) and lab.manager.cancel(job.id)
    gate.set()
    finish(lab, job, warned=False, status="cancelled")
    assert not (lab.root / "Nova").exists()


def test_a_problem_only_after_saving_is_not_warned(lab, monkeypatch):
    """A playlist foi salva: só não dá para dizer o que saiu dela, e nada é oferecido para remover."""
    lab.run([1, 2])
    with monkeypatch.context() as patch:
        patch.setattr(library, "compare", broken(RuntimeError(SECRET)))
        job = lab.start([1], update=True)
        snap = finish(lab, job, warned=False)
        assert snap["missing"] == [] and lab.manager.remove_missing(job.id) is None
    assert lab.meta()["files"] == [name_of(1), name_of(2)]


@pytest.mark.parametrize("fails", ["write_playlist", "write_meta"])
def test_a_removal_that_cannot_save_the_playlist_is_warned(lab, monkeypatch, fails):
    job = finished_with_missing(lab)
    finish(lab, job, warned=False)
    with monkeypatch.context() as patch:
        patch.setattr(library, fails, broken(OSError(28, SECRET)))
        assert lab.manager.remove_missing(job.id) == 1
    snap = finish(lab, job)
    assert snap["missing"] == [] and snap["removed"] == 1 and lab.files() == [name_of(1), name_of(2)]


def test_removing_the_last_song_beside_a_link_is_warned(lab, monkeypatch, tmp_path):
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    lab.run([1])
    lab.unsure = {sid(9)}  # a música nova ainda não tem arquivo
    with monkeypatch.context() as patch:
        as_link(patch, lab.folder / "Lista.m3u8", target, False)
        job = lab.start([9], update=True)
        assert lab.manager.wait(job.id, WAIT)
        with lab.manager._lock:
            job.warning = job.warning_code = ""  # só o aviso da remoção interessa aqui
        assert lab.manager.remove_missing(job.id) == 1
        finish(lab, job)
        assert (lab.folder / "Lista.m3u8").read_bytes() == b"de fora"
    assert lab.files() == []


# ───────────── de fora deste computador e na linha de comando ─────────────


def test_outside_only_the_code_and_the_public_text_are_seen(lab, monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(library, "write_meta", broken(OSError(28, f"{SECRET} {lab.root}")))
        job = lab.start([1, 2])
        snap = finish(lab, job)
    home, inside = str(Path.home()), str(lab.root)
    views = [
        web.outside_job(snap, lab.root),
        web.outside_event("job", snap, lab.root),
        web.outside_event("snapshot", {"jobs": [snap]}, lab.root)["jobs"][0],
    ]
    for view in views:
        assert (view["warning_code"], view["warning"]) == ("playlist_not_saved", TEXT)
        text = json.dumps(view, ensure_ascii=False)
        assert "interno" not in text and inside not in text and home not in text
        assert json.dumps(inside)[1:-1] not in text
    for event, data in lab.events:
        if event == "track":
            assert "warning" not in web.outside_event(event, data, lab.root)


def test_the_command_line_warns_without_paths_and_goes_on(monkeypatch, tmp_path, capsys):
    out = tmp_path / "musicas"
    real = library.write_playlist

    def write(folder, names):
        if folder.name == "Primeira":
            raise OSError(28, SECRET)
        return real(folder, names)

    with monkeypatch.context() as patch:
        patch.setattr(library, "write_playlist", write)
        assert run_cli(patch, tmp_path, out, "Primeira", "Segunda") == 0
    lines = capsys.readouterr().out.splitlines()
    [warning] = [line for line in lines if TEXT in line]
    assert str(tmp_path) not in warning and "interno" not in "".join(lines)
    assert len(list((out / "Primeira").glob("*.mp3"))) == 2
    assert (out / "Segunda" / "Segunda.m3u8").is_file()


@pytest.mark.parametrize("real", [True, False])
def test_the_command_line_warns_about_a_link_it_kept(monkeypatch, tmp_path, capsys, real):
    out = tmp_path / "musicas"
    (out / "Lista").mkdir(parents=True)
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    with monkeypatch.context() as patch:
        as_link(patch, out / "Lista" / "Lista.m3u8", target, real)
        assert run_cli(patch, tmp_path, out, "Lista") == 0
    assert capsys.readouterr().out.count(TEXT) == 1 and target.read_bytes() == b"de fora"
    assert run_cli(monkeypatch, tmp_path, out, "Outra") == 0
    assert TEXT not in capsys.readouterr().out
