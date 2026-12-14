"""Músicas postas à mão nas playlists, onde guardar uma música avulsa e as músicas ignoradas. Sem rede:
os downloads são falsos."""

from __future__ import annotations

import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from trackport import downloader, library, listjob, matcher, review, songlock
from trackport.jobs import CANCELLED, DONE, FAILED, IGNORED, NOT_FOUND, REVIEW, Dest, JobManager
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
VID = "aaaaaaaaaaa"
LINK = "https://open.spotify.com/playlist/abc"
SONG_LINK = "https://open.spotify.com/track/abc"


def song(title: str) -> Track:
    return Track(title, ["Art"], duration=100)


class Lab:
    """Um servidor de mentira. `links`: o que cada link devolve; `unsure`: títulos sem resultado certo;
    `missing`: títulos que não existem. `copies=False` imita o Android: sem link físico, só o .m3u8."""

    def __init__(self, tmp_path, monkeypatch, copies=True):
        self.root = tmp_path / "TrackPort"
        self.lib = library.all_songs_dir(self.root)
        self.lib.mkdir(parents=True)
        self.links: dict[str, Collection] = {}
        self.unsure: set[str] = set()
        self.missing: set[str] = set()
        self.calls: list[str] = []
        if not copies:
            monkeypatch.setattr(library.os, "link", self.no_links)
        self.manager = JobManager(
            self.root,
            resolver=lambda link: self.links[link],
            download=self.download,
            playlist_copies=copies,
            cover=lambda sid: "",
        )
        app = web.create_app(
            self.manager,
            allowed_hosts=["testserver"],
            static_dir=None,
            resolver=lambda link: self.links[link],
        )
        self.client = TestClient(app)

    @staticmethod
    def no_links(src, dst):
        raise PermissionError("sem links físicos")

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        name = name or downloader.file_name(t)
        if (outdir / f"{name}.mp3").exists():
            return downloader.SKIPPED, name
        self.calls.append(t.title)
        if t.title in self.missing:
            return downloader.NOT_FOUND, name
        if t.title in self.unsure and not t.audio_id:
            raise downloader.NeedsChoice(
                [matcher.Candidate(VID, "Opção", "Canal", 99, False, "review", -1, [])]
            )
        (outdir / f"{name}.mp3").write_bytes(name.encode())
        return downloader.OK, name

    def run(self, link: str, *titles: str, dest: Dest | None = None, single=False, name="Lista"):
        self.links[link] = Collection(name, [song(t) for t in titles], single=single)
        job = self.manager.create_unless_busy(link, None, dest=dest)
        assert self.manager.wait(job.id, 10)
        return job

    def add(self, title: str) -> str:
        """Uma música solta na biblioteca; devolve o id dela."""
        (self.lib / f"Art - {title}.mp3").write_bytes(title.encode())
        return self.id_of(title)

    def get(self) -> dict:
        return self.client.get("/api/library").json()

    def id_of(self, title: str) -> str:
        return next(s["id"] for s in self.get()["songs"] if s["file"] == f"Art - {title}.mp3")

    def post(self, path, **body):
        return self.client.post(path, json=body, headers=SAME_ORIGIN)

    def songs(self, playlist="Lista") -> list[str]:
        """Os títulos da playlist, na ordem em que a pessoa os vê."""
        return [p.stem.removeprefix("Art - ") for p in library.members(self.root / playlist, self.root)]

    def playlist(self, name="Lista") -> dict | None:
        return next((p for p in self.get()["playlists"] if p["name"] == name), None)

    def meta(self, name="Lista") -> dict:
        return library.read_meta(self.root / name)


@pytest.fixture(params=[True, False], ids=["com-links", "sem-links"])
def lab(request, tmp_path, monkeypatch):
    made = Lab(tmp_path, monkeypatch, copies=request.param)
    yield made
    made.manager.close()


@pytest.fixture
def pc(tmp_path, monkeypatch):
    made = Lab(tmp_path, monkeypatch)
    yield made
    made.manager.close()


# ───────────── adicionar a uma playlist ─────────────


def test_added_song_stays_where_it_was_after_an_update(lab):
    lab.run(LINK, "A", "B")
    sid = lab.add("Minha")
    r = lab.post("/api/playlists/add", song_id=sid, playlist="Lista")
    assert r.json() == {"playlist": "Lista", "added": True, "created": False}
    assert lab.songs() == ["A", "B", "Minha"]
    lab.run(LINK, "A", "B", "C")  # a origem ganhou uma
    assert lab.songs() == ["A", "B", "Minha", "C"]
    assert lab.meta()["mine"] == ["Art - Minha"]
    assert lab.playlist()["mine"] == [sid]


def test_added_song_never_counts_as_removed_at_the_origin(lab):
    lab.run(LINK, "A", "B")
    lab.post("/api/playlists/add", song_id=lab.add("Minha"), playlist="Lista")
    lab.links[LINK] = Collection("Lista", [song("A")])
    check = lab.post("/api/playlists/check", link=LINK).json()
    assert check["removed"] == ["Art - B"]
    job = lab.manager.create(LINK, remove_missing=True)
    assert lab.manager.wait(job.id, 10)
    assert lab.songs() == ["A", "Minha"]


def test_added_song_survives_an_update_that_fails_completely(lab):
    lab.run(LINK, "A")
    lab.post("/api/playlists/add", song_id=lab.add("Minha"), playlist="Lista")
    lab.missing = {"C"}
    lab.run(LINK, "C")
    assert "Minha" in lab.songs()


def test_added_song_survives_unreadable_data(pc, monkeypatch):
    """Sem ler os dados não se sabe quais são as da pessoa: nenhuma sai da lista."""
    pc.run(LINK, "A")
    pc.post("/api/playlists/add", song_id=pc.add("Minha"), playlist="Lista")
    names = listjob.with_mine(pc.root / "Lista", ["Art - A"], None)
    assert names == ["Art - A", "Art - Minha"]


def test_adding_twice_changes_nothing(lab):
    lab.run(LINK, "A")
    before = (lab.root / "Lista" / "Lista.m3u8").read_bytes()
    r = lab.post("/api/playlists/add", song_id=lab.id_of("A"), playlist="Lista")
    assert r.json()["added"] is False
    assert (lab.root / "Lista" / "Lista.m3u8").read_bytes() == before
    assert "mine" not in lab.meta()


def test_new_playlist_and_undo(lab):
    sid = lab.add("Minha")
    r = lab.post("/api/playlists/add", song_id=sid, new_playlist="Para dirigir")
    assert r.json() == {"playlist": "Para dirigir", "added": True, "created": True}
    assert lab.songs("Para dirigir") == ["Minha"]
    assert lab.playlist("Para dirigir")["source"] == ""
    again = lab.post("/api/playlists/add", song_id=sid, new_playlist="para dirigir")
    assert (again.status_code, again.json()["code"]) == (409, "playlist_exists")
    r = lab.post("/api/playlists/remove", song_id=sid, playlist="Para dirigir")
    assert r.json() == {"ok": True, "gone": True}
    assert not (lab.root / "Para dirigir").exists()  # sem nada dentro, deixa de existir
    assert (lab.lib / "Art - Minha.mp3").exists()


def test_undo_keeps_a_folder_with_files_of_the_person(pc):
    sid = pc.add("Minha")
    pc.post("/api/playlists/add", song_id=sid, new_playlist="Nova")
    (pc.root / "Nova" / "capa.jpg").write_bytes(b"x")
    pc.post("/api/playlists/remove", song_id=sid, playlist="Nova")
    assert (pc.root / "Nova" / "capa.jpg").exists()


def test_only_added_songs_can_be_removed(lab):
    lab.run(LINK, "A", "B")
    r = lab.post("/api/playlists/remove", song_id=lab.id_of("A"), playlist="Lista")
    assert (r.status_code, r.json()["code"]) == (409, "not_mine")
    assert lab.songs() == ["A", "B"]
    assert lab.playlist()["mine"] == []


def test_added_song_that_the_origin_has_later_is_no_longer_removable(lab):
    """Tirada à mão, ela voltaria na próxima atualização."""
    lab.run(LINK, "A")
    sid = lab.add("Minha")
    lab.post("/api/playlists/add", song_id=sid, playlist="Lista")
    lab.run(LINK, "A", "Minha")
    assert lab.songs() == ["A", "Minha"]
    assert lab.post("/api/playlists/remove", song_id=sid, playlist="Lista").status_code == 409
    lab.run(LINK, "A")  # saiu da origem: continua, porque a pessoa a pôs
    assert lab.songs() == ["A", "Minha"]


def test_folder_without_data_gets_the_mark(pc):
    folder = pc.root / "Antiga"
    folder.mkdir()
    (folder / "Art - Velha.mp3").write_bytes(b"velha")
    pc.post("/api/playlists/add", song_id=pc.add("Minha"), playlist="Antiga")
    assert pc.meta("Antiga")["mine"] == ["Art - Minha"]
    assert sorted(pc.songs("Antiga")) == ["Minha", "Velha"]


@pytest.mark.parametrize("name", ["", "   ", ".oculta", "x" * 300])
def test_bad_names_are_refused(pc, name):
    r = pc.post("/api/playlists/add", song_id=pc.add("Minha"), new_playlist=name)
    assert r.status_code == 422
    assert not [p for p in library.playlist_dirs(pc.root)]


@pytest.mark.parametrize("name", ["../fora", "a/../../fora", "C:\\fora", "Todas as músicas"])
def test_new_playlist_stays_in_the_library(pc, name):
    before = set(pc.root.parent.iterdir())
    r = pc.post("/api/playlists/add", song_id=pc.add("Minha"), new_playlist=name)
    if r.status_code == 200:
        assert (pc.root / r.json()["playlist"]).is_dir()
    else:
        assert r.status_code == 422
    assert set(pc.root.parent.iterdir()) == before


def test_new_playlist_path_is_checked_again(pc, monkeypatch):
    monkeypatch.setattr(library, "playlist_dir", lambda root, name: SimpleNamespace(name=f"../{name}"))
    r = pc.post("/api/playlists/add", song_id=pc.add("Minha"), new_playlist="fora")
    assert r.status_code == 422
    assert not (pc.root.parent / "fora").exists()


def test_new_playlist_in_a_relative_library(pc, monkeypatch):
    sid = pc.add("Minha")
    monkeypatch.chdir(pc.root)
    pc.manager.out_root = Path()
    assert pc.post("/api/playlists/add", song_id=sid, new_playlist="Nova").json()["added"]
    assert pc.songs("Nova") == ["Minha"]


@pytest.mark.parametrize("name", ["../fora", "Todas as músicas", "Não existe", ".."])
def test_only_listed_playlists_receive_songs(pc, name):
    assert pc.post("/api/playlists/add", song_id=pc.add("Minha"), playlist=name).status_code == 404


def test_one_destination_and_a_known_song(pc):
    sid = pc.add("Minha")
    assert pc.post("/api/playlists/add", song_id=sid).status_code == 422
    assert pc.post("/api/playlists/add", song_id=sid, playlist="A", new_playlist="B").status_code == 422
    assert pc.post("/api/playlists/add", song_id="0" * 16, new_playlist="B").status_code == 404


def test_song_in_use_is_refused_and_leaves_nothing(pc):
    sid = pc.add("Minha")
    with songlock.hold(library.name_lock_key(pc.lib, "Art - Minha")):
        r = pc.post("/api/playlists/add", song_id=sid, new_playlist="Nova")
    assert (r.status_code, r.json()["code"]) == (409, "in_use")
    assert not (pc.root / "Nova").exists()


def test_failed_save_leaves_no_file_behind(pc, monkeypatch):
    pc.run(LINK, "A")
    sid = pc.add("Minha")

    def broken(*a, **kw):
        raise OSError("disco cheio")

    monkeypatch.setattr(library, "add_to_playlist", broken)
    r = pc.post("/api/playlists/add", song_id=sid, playlist="Lista")
    assert (r.status_code, r.json()["code"]) == (500, "save_failed")
    assert not (pc.root / "Lista" / "Art - Minha.mp3").exists()
    assert (pc.lib / "Art - Minha.mp3").exists()


def test_playlist_being_deleted_is_refused(pc, monkeypatch):
    pc.run(LINK, "A")
    sid = pc.add("Minha")
    monkeypatch.setattr(pc.manager.deleting, "blocks", lambda folder: True)
    r = pc.post("/api/playlists/add", song_id=sid, playlist="Lista")
    assert (r.status_code, r.json()["code"]) == (409, "playlist_deleting")


# ───────────── onde guardar uma música avulsa ─────────────


def test_loose_song_creates_no_playlist(lab):
    job = lab.run(SONG_LINK, "Solta", dest=Dest(), single=True, name="Solta")
    assert (job.status, job.tracks[0].status, job.warning) == (DONE, DONE, "")
    assert library.playlist_dirs(lab.root) == []
    assert not (lab.lib / f"{library.ALL_SONGS}.m3u8").exists()
    assert not (lab.lib / library.META).exists()
    assert job.to_dict()["dest"] == ""
    assert os.path.samefile(job.tracks[0].file, lab.lib / "Art - Solta.mp3")


def test_song_into_an_existing_playlist(lab):
    lab.run(LINK, "A", "B")
    before = lab.meta()
    job = lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Lista"), single=True, name="Solta")
    assert job.tracks[0].status == DONE
    assert lab.songs() == ["A", "B", "Solta"]
    after = lab.meta()
    assert (after["source"], after["order"], after["mine"]) == (LINK, before["order"], ["Art - Solta"])
    assert job.to_dict()["dest"] == "Lista"


def test_song_already_in_the_library_just_enters_the_playlist(lab):
    lab.run(LINK, "A")
    lab.add("Solta")
    job = lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Lista"), single=True)
    assert job.tracks[0].status == "skipped"
    assert lab.songs() == ["A", "Solta"]


def test_song_into_a_new_playlist(lab):
    job = lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Nova", new=True), single=True)
    assert job.tracks[0].status == DONE
    assert lab.songs("Nova") == ["Solta"]
    assert lab.playlist("Nova")["source"] == ""


def test_new_playlist_is_not_left_empty(lab):
    lab.missing = {"Solta"}
    job = lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Nova", new=True), single=True)
    assert job.tracks[0].status == NOT_FOUND
    assert not (lab.root / "Nova").exists()
    # a pessoa escolhe o áudio dela: a playlist nasce para recebê-la
    pid = lab.manager.choose_not_found(job.id, 0)
    lab.manager.review.choose(pid, VID)
    assert lab.manager.review.wait_idle(5)
    lab.missing = set()
    lab.manager.review.choose(pid, VID)
    assert lab.manager.review.wait_idle(5)
    assert lab.songs("Nova") == ["Solta"]
    assert lab.meta("Nova")["mine"] == ["Art - Solta"]


def test_loose_song_that_waits_for_the_choice(lab):
    lab.unsure = {"Solta"}
    job = lab.run(SONG_LINK, "Solta", dest=Dest(), single=True)
    assert job.tracks[0].status == REVIEW
    [item] = lab.manager.review.items()
    assert item["playlists"] == []
    lab.manager.review.choose(item["id"], VID)
    assert lab.manager.review.wait_idle(5)
    assert job.tracks[0].status == DONE
    assert (lab.lib / "Art - Solta.mp3").exists()
    assert library.playlist_dirs(lab.root) == []


def test_chosen_song_enters_the_playlist_as_mine(lab):
    lab.run(LINK, "A")
    lab.unsure = {"Solta"}
    lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Lista"), single=True)
    [item] = lab.manager.review.items()
    lab.manager.review.choose(item["id"], VID)
    assert lab.manager.review.wait_idle(5)
    assert lab.meta()["mine"] == ["Art - Solta"]
    lab.run(LINK, "A", "B")
    assert sorted(lab.songs()) == ["A", "B", "Solta"]


def test_destination_only_for_one_song(lab):
    job = lab.run(LINK, "A", "B", dest=Dest())
    assert job.status == FAILED
    assert lab.calls == []


def test_playlist_deleted_meanwhile_is_not_recreated(lab):
    job = lab.run(SONG_LINK, "Solta", dest=Dest(lab.root / "Sumiu"), single=True)
    assert job.status == FAILED
    assert not (lab.root / "Sumiu").exists()


def test_jobs_route_takes_one_destination(pc):
    pc.run(LINK, "A")
    pc.links[SONG_LINK] = Collection("Solta", [song("Solta")], single=True)
    check = pc.post("/api/playlists/check", link=SONG_LINK).json()
    assert (check["single"], check["artist"], check["duration"]) == (True, "Art", 100)
    assert pc.post("/api/jobs", link=SONG_LINK, loose=True, playlist="Lista").status_code == 422
    assert pc.post("/api/jobs", link=SONG_LINK, playlist="Não existe").status_code == 404
    assert pc.post("/api/jobs", link=SONG_LINK, new_playlist="Lista").status_code == 409
    r = pc.post("/api/jobs", link=SONG_LINK, playlist="Lista")
    assert (r.status_code, r.json()["dest"]) == (201, "Lista")
    assert pc.manager.wait(r.json()["id"], 10)
    assert pc.songs() == ["A", "Solta"]


def test_without_a_destination_nothing_changes(pc):
    job = pc.run(SONG_LINK, "Solta", single=True, name="Solta")
    assert job.to_dict()["dest"] is None
    assert pc.songs("Solta") == ["Solta"]
    assert pc.meta("Solta")["source"] == SONG_LINK


# ───────────── ignorar ─────────────


def unsure_playlist(lab):
    lab.unsure = {"B"}
    job = lab.run(LINK, "A", "B", "C")
    [item] = lab.manager.review.items()
    return job, item["id"]


def test_ignored_song_is_not_asked_again(lab):
    job, pid = unsure_playlist(lab)
    assert lab.post(f"/api/review/{pid}/ignore").json() == {"id": pid}
    assert lab.client.get("/api/review").json()["items"] == []
    assert job.tracks[1].status == IGNORED
    assert job.summary()["ignored"] == 1
    check = lab.post("/api/playlists/check", link=LINK).json()
    assert (check["added"], check["retry"], check["review"]) == ([], [], [])
    assert [i["title"] for i in check["ignored"]] == ["B"]
    lab.calls.clear()
    again = lab.run(LINK, "A", "B", "C")
    assert [t.status for t in again.tracks] == ["skipped", IGNORED, "skipped"]
    assert lab.calls == []  # nem foi procurada
    assert lab.manager.review.items() == []
    assert lab.playlist()["ignored"] == [{"id": pid, "title": "B", "artist": "Art"}]
    assert lab.playlist()["failed"] == []


def test_restored_song_goes_back_to_its_place(lab):
    job, pid = unsure_playlist(lab)
    lab.post(f"/api/review/{pid}/ignore")
    lab.run(LINK, "A", "B", "C")
    assert lab.post(f"/api/review/{pid}/restore").json() == {"id": pid}
    assert job.tracks[1].status == REVIEW
    [item] = lab.manager.review.items()
    assert (item["id"], [o["video_id"] for o in item["options"]]) == (pid, [VID])  # com as opções de antes
    assert lab.playlist()["ignored"] == []
    lab.manager.review.choose(pid, VID)
    assert lab.manager.review.wait_idle(5)
    assert lab.songs() == ["A", "B", "C"]
    assert "mine" not in lab.meta()


def test_ignored_in_every_playlist(lab):
    _, pid = unsure_playlist(lab)
    lab.post(f"/api/review/{pid}/ignore")
    other = lab.run("https://open.spotify.com/playlist/outra", "B", "D", name="Outra")
    assert [t.status for t in other.tracks] == [IGNORED, DONE]
    assert [i["id"] for i in lab.playlist("Outra")["ignored"]] == [pid]
    # voltando atrás e escolhendo, ela entra nas duas
    lab.post(f"/api/review/{pid}/restore")
    lab.manager.review.choose(pid, VID)
    assert lab.manager.review.wait_idle(5)
    assert (lab.songs(), lab.songs("Outra")) == (["A", "B", "C"], ["B", "D"])


def test_link_of_the_ignored_song_asks_again(lab):
    _, pid = unsure_playlist(lab)
    lab.post(f"/api/review/{pid}/ignore")
    job = lab.run(SONG_LINK, "B", dest=Dest(), single=True)
    assert job.tracks[0].status == REVIEW
    assert [i["id"] for i in lab.manager.review.items()] == [pid]


def test_ignored_song_that_is_in_the_library_enters_the_playlist(lab):
    _, pid = unsure_playlist(lab)
    lab.post(f"/api/review/{pid}/ignore")
    lab.add("B")
    job = lab.run(LINK, "A", "B", "C")
    assert job.tracks[1].status == "skipped"
    assert lab.songs() == ["A", "B", "C"]


def test_ignored_song_that_left_the_origin_is_not_listed(lab):
    _, pid = unsure_playlist(lab)
    lab.post(f"/api/review/{pid}/ignore")
    lab.run(LINK, "A", "C")
    assert lab.playlist()["ignored"] == []


def test_ignore_unknown_and_twice(pc):
    _, pid = unsure_playlist(pc)
    assert pc.post("/api/review/../ignore").status_code in (404, 405)
    assert pc.post(f"/api/review/{'0' * 16}/ignore").status_code == 404
    assert pc.post(f"/api/review/{pid}/ignore").status_code == 200
    assert pc.post(f"/api/review/{pid}/ignore").status_code == 404
    assert pc.post(f"/api/review/{pid}/restore").status_code == 200
    assert pc.post(f"/api/review/{pid}/restore").status_code == 200  # dois toques: o segundo não é erro
    assert pc.post(f"/api/review/{'0' * 16}/restore").status_code == 404


def test_ignored_survives_other_writes_and_a_restart(pc):
    _, pid = unsure_playlist(pc)
    pc.post(f"/api/review/{pid}/ignore")
    review.add(pc.root, song("Z"), "Lista", "Art - Z", None)
    review.set_choice(pc.root, song("Y"), VID)
    saved = json.loads((pc.root / review.FILE).read_text(encoding="utf-8"))
    assert list(saved["ignored"]) == [pid]
    assert list(review.ignored(pc.root)) == [pid]


def test_old_file_without_ignored_is_read(pc):
    old = {"version": 1, "items": {}, "choices": {}}
    (pc.root / review.FILE).write_text(json.dumps(old), encoding="utf-8")
    assert review.ignored(pc.root) == {}
    assert review.add(pc.root, song("Z"), "Lista", "Art - Z", None)


def test_broken_ignored_entries_are_dropped_with_a_copy(pc):
    data = {"version": 1, "items": {}, "choices": {}, "ignored": {"x": {"id": "outra"}, "y": 3}}
    (pc.root / review.FILE).write_text(json.dumps(data), encoding="utf-8")
    assert review.ignored(pc.root) == {}
    review.add(pc.root, song("Z"), "Lista", "Art - Z", None)
    assert list(pc.root.glob(".trackport-review.backup-*.json"))


def test_ignored_limit(pc, monkeypatch):
    monkeypatch.setattr(review, "MAX_IGNORED", 2)
    pids = [review.add(pc.root, song(t), "Lista", f"Art - {t}", None) for t in "XYZ"]
    for pid in pids:
        review.ignore(pc.root, pid)
    assert list(review.ignored(pc.root)) == pids[1:]


def test_cancelled_job_keeps_the_added_song(lab):
    lab.run(LINK, "A", "B")
    lab.post("/api/playlists/add", song_id=lab.add("Minha"), playlist="Lista")
    lab.links[LINK] = Collection("Lista", [song("A"), song("B")])
    job = lab.manager.create(LINK)
    lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, 10)
    assert job.status in (DONE, CANCELLED)
    assert lab.songs() == ["A", "B", "Minha"]


def test_command_line_respects_ignored_and_added(tmp_path, monkeypatch, capsys):
    from trackport import cli

    root = tmp_path / "TrackPort"
    col = Collection("Lista", [song("A"), song("B")])
    monkeypatch.setattr(cli, "resolve", lambda link: col)
    monkeypatch.setattr(cli.shutil, "which", lambda name: name)

    def download(t, outdir, bitrate, **kw):
        if t.title == "B":
            raise downloader.NeedsChoice([])
        (outdir / f"Art - {t.title}.mp3").write_bytes(b"x")
        return downloader.OK, f"Art - {t.title}"

    monkeypatch.setattr(cli, "download", download)
    assert cli.main([LINK, "-o", str(root)]) == 0
    [entry] = review.entries(root)
    review.ignore(root, entry["id"])
    (root / library.ALL_SONGS / "Art - Minha.mp3").write_bytes(b"minha")
    library.add_song(root, root / "Lista", root / library.ALL_SONGS / "Art - Minha.mp3")
    cli.main([LINK, "-o", str(root)])
    assert "ignorada" in capsys.readouterr().out
    assert review.entries(root) == []
    assert "Art - Minha.mp3" in (root / "Lista" / "Lista.m3u8").read_text(encoding="utf-8")


def test_single_is_only_for_song_links(fake_get):
    from conftest import FakeResponse
    from trackport.sources import deezer

    track = {"id": 1, "title": "T", "artist": {"name": "A"}, "duration": 10}
    album = {"title": "Al", "tracks": {"data": [track]}}  # um álbum de uma música continua sendo um álbum
    fake_get(
        {
            "https://api.deezer.com/track/1": FakeResponse(track),
            "https://api.deezer.com/album/1": FakeResponse(album),
        }
    )
    assert deezer.fetch("track", "1").single is True
    assert deezer.fetch("album", "1").single is False


@pytest.mark.parametrize(("kind", "single"), [("track", True), ("album", False)])
def test_single_on_spotify(kind, single):
    from conftest import next_data_html
    from trackport.sources import spotify

    entity = {
        "type": kind,
        "name": "T",
        "title": "T",
        "uri": f"spotify:{kind}:abc",
        "artists": [{"name": "A"}],
    }
    if kind == "album":
        entity["trackList"] = [{"uri": "spotify:track:x", "title": "T", "subtitle": "A", "duration": 1000}]
    html = next_data_html({"props": {"pageProps": {"state": {"data": {"entity": entity}}}}})
    col = spotify.parse_embed(html, kind)
    assert (len(col.tracks), col.single) == (1, single)
