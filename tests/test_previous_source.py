"""O link de antes (`previous_source`): guardado quando a lista colada toma o lugar de um link, mantido em
toda gravação seguinte dos metadados e mostrado pela biblioteca. Nada é baixado nem lido dele."""

from __future__ import annotations

import json
import time

import pytest

from spotify_fakes import sid, track_of
from test_library import client, mp3
from test_list_jobs import LINK, WAIT, Lab, name_of, until
from test_refresh import Setup, tracks
from trackport import downloader, library
from trackport.models import Collection
from trackport.sources import LIST_SOURCE

OTHER = "https://www.deezer.com/br/playlist/123"


def write(folder, source: str, **kw) -> None:
    library.write_meta(
        folder,
        source=source,
        name=folder.name,
        files=kw.pop("files", []),
        failed=kw.pop("failed", []),
        truncated=False,
        **kw,
    )


def saved(folder) -> dict:
    return json.loads((folder / library.META).read_text("utf-8"))


# ───────────── gravar ─────────────


def test_a_pasted_list_in_place_of_a_link_keeps_the_link(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    write(folder, LIST_SOURCE)
    meta = saved(folder)
    assert meta["source"] == LIST_SOURCE and meta["previous_source"] == LINK


def test_the_link_is_kept_without_the_spaces_around_it(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, f"  {LINK}\n")
    write(folder, LIST_SOURCE)
    assert saved(folder)["previous_source"] == LINK


@pytest.mark.parametrize(
    "before", ["", "   ", LIST_SOURCE, None], ids=["vazio", "espacos", "lista", "sem-dados"]
)
def test_nothing_is_kept_when_there_was_no_real_link(tmp_path, before):
    folder = tmp_path / "Lista"
    folder.mkdir()
    if before is not None:
        write(folder, before)
    write(folder, LIST_SOURCE)
    meta = saved(folder)
    assert meta["source"] == LIST_SOURCE and "previous_source" not in meta


def test_the_same_link_again_keeps_nothing(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    write(folder, LINK)
    assert "previous_source" not in saved(folder)


def test_a_newer_link_replaces_the_one_kept(tmp_path):
    """Link, lista, outro link e lista de novo: o que fica é o último link antes da lista."""
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    write(folder, LIST_SOURCE)
    write(folder, OTHER)
    assert saved(folder)["previous_source"] == LINK  # de lista para link: o de antes continua
    write(folder, LIST_SOURCE)
    assert saved(folder)["previous_source"] == OTHER


def test_the_given_reading_is_the_one_compared(tmp_path):
    """Com `current`, quem grava decide pela leitura que fez com a trava, não por uma nova."""
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    read = library.load_meta(folder)
    write(folder, LIST_SOURCE, current=read)
    assert saved(folder)["previous_source"] == LINK


# ───────────── manter ─────────────


@pytest.mark.parametrize("then", [LIST_SOURCE, OTHER, ""], ids=["lista", "link", "vazio"])
def test_every_later_write_keeps_the_field(tmp_path, then):
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    write(folder, LIST_SOURCE)
    write(folder, LIST_SOURCE, files=["A"], order=["A"])
    assert saved(folder)["previous_source"] == LINK
    write(folder, then)
    assert saved(folder)["previous_source"] == LINK


def test_adding_a_chosen_song_keeps_the_field(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    write(folder, LINK)
    write(folder, LIST_SOURCE, order=["A", "B"])
    (folder / "B.mp3").write_bytes(b"x")
    library.add_to_playlist(folder, "B")
    meta = saved(folder)
    assert meta["files"] == ["B"] and meta["previous_source"] == LINK


def test_a_value_that_is_not_text_is_never_shown_nor_kept(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    (folder / library.META).write_text(
        json.dumps({"source": LIST_SOURCE, "name": "Lista", "previous_source": ["x"]}), "utf-8"
    )
    assert "previous_source" not in library.read_meta(folder)
    write(folder, LIST_SOURCE)
    assert "previous_source" not in saved(folder)


# ───────────── de ponta a ponta: jobs de link, de lista e o que saiu da lista ─────────────


@pytest.fixture
def lab(tmp_path):
    lab = Lab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def from_link_then_list(lab: Lab) -> None:
    lab.link_tracks = [track_of(sid(1)), track_of(sid(2)), track_of(sid(3))]
    job = lab.manager.create(LINK)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.meta()["source"] == LINK and "previous_source" not in lab.meta()
    snap = lab.run([1, 2, 3], update=True)
    assert snap["status"] == "done"


def test_list_job_over_a_link_playlist_keeps_the_link(lab):
    from_link_then_list(lab)
    meta = lab.meta()
    assert meta["source"] == LIST_SOURCE and meta["previous_source"] == LINK


def test_new_list_job_keeps_nothing(lab):
    lab.run([1, 2])
    assert "previous_source" not in lab.meta()
    lab.run([1, 2, 3], update=True)
    assert "previous_source" not in lab.meta()


def test_another_list_job_keeps_the_field(lab):
    from_link_then_list(lab)
    lab.run([1, 2, 3, 4], update=True)
    assert lab.meta()["previous_source"] == LINK


def test_removing_the_songs_that_left_the_list_keeps_the_field(lab):
    from_link_then_list(lab)
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.remove_missing(job.id) == 2
    meta = lab.meta()
    assert meta["files"] == [name_of(1)] and meta["previous_source"] == LINK


def test_link_job_after_the_list_keeps_the_field(lab):
    from_link_then_list(lab)
    other = "https://open.spotify.com/playlist/outra"
    job = lab.manager.create(other)
    assert lab.manager.wait(job.id, WAIT)
    meta = lab.meta()
    assert meta["source"] == other and meta["previous_source"] == LINK


def test_cancelled_list_job_over_a_link_keeps_the_link_as_source(lab):
    """Só uma atualização que terminou muda a origem: cancelada, nada vira registro."""
    lab.link_tracks = [track_of(sid(1))]
    job = lab.manager.create(LINK)
    assert lab.manager.wait(job.id, WAIT)
    gate = lab.gate()

    def hold(t, cancel):
        while not gate.is_set():
            if cancel and cancel():
                raise downloader.Cancelled
            time.sleep(0.005)

    lab.hold = hold
    job = lab.start([1, 8], update=True)
    assert until(lambda: lab.manager.snapshot(job.id)["summary"]["active"] >= 1)
    lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT)
    meta = lab.meta()
    assert meta["source"] == LINK and "previous_source" not in meta


# ───────────── atualizar tudo ─────────────


def test_refresh_all_keeps_the_field(tmp_path):
    s = Setup(tmp_path)
    try:
        old = s.make("Lista A", "velho", "T1")
        folder = s.root / "Lista A"
        write(folder, LIST_SOURCE, files=library.read_meta(folder)["files"])  # a lista colada toma o lugar
        new = s.make("Lista A", "novo", "T1")  # e um link volta a ser a origem
        assert library.read_meta(folder)["previous_source"] == old
        s.sources[new] = Collection("Lista A", tracks("T1", "Novo"))
        s.run()
        res = s.post("/api/refresh/download", names=["Lista A"]).json()
        assert [r["name"] for r in res["results"]] == ["Lista A"]
        s.wait_jobs()
        meta = library.read_meta(folder)
        assert meta["source"] == new and meta["previous_source"] == old
        assert len(meta["files"]) == 2  # a nova música entrou
    finally:
        s.close()


# ───────────── ler ─────────────


def test_library_reads_the_previous_link(tmp_path):
    root = tmp_path / "musicas"
    for name, sources in (("Antes link", [LINK, LIST_SOURCE]), ("Sempre lista", [LIST_SOURCE])):
        folder = root / name
        mp3(folder / "Art - A.mp3", "A", "Art")
        for source in sources:
            write(folder, source, files=["Art - A"])
    playlists = {p["name"]: p for p in library.LibraryIndex().scan(root)["playlists"]}
    assert playlists["Antes link"]["source"] == LIST_SOURCE
    assert playlists["Antes link"]["previous_source"] == LINK
    assert playlists["Sempre lista"]["previous_source"] == ""


def test_library_api_sends_the_previous_link(tmp_path):
    c, m = client(tmp_path)
    folder = m.out_root / "Lista"
    mp3(folder / "Art - A.mp3", "A", "Art")
    write(folder, LINK, files=["Art - A"])
    write(folder, LIST_SOURCE, files=["Art - A"])
    (playlist,) = c.get("/api/library").json()["playlists"]
    assert playlist["source"] == LIST_SOURCE and playlist["previous_source"] == LINK
