"""Rotas de excluir playlist: só neste computador, sem caminhos na resposta, com a Lixeira de mentira (nunca a
de verdade) e recusando quando algo está rodando."""

from __future__ import annotations

import os
import shutil
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from test_jobs import blocking_download, collection, fake_download, wait_until
from test_library import SAME_ORIGIN, mp3
from test_trash import Crash, FakeBin, FakeSystem
from trackport import deletion, folders, library, trash
from trackport.jobs import JobManager
from trackport.web import app as web_app

FORWARDED = {**SAME_ORIGIN, "x-forwarded-for": "203.0.113.9"}


class Site:
    def __init__(self, tmp_path: Path, *, local: bool = True, download=fake_download, system=None) -> None:
        self.root = tmp_path / "musicas"
        self.lib = library.all_songs_dir(self.root)
        self.bin = FakeBin(tmp_path / "lixeira-falsa")
        self.manager = JobManager(self.root, resolver=lambda link: collection(), download=download)
        self.app = web_app.create_app(
            self.manager,
            allowed_hosts=["testserver"],
            local=local,
            static_dir=None,
            folders=folders.FolderSettings(tmp_path / "cfg"),
            trash_bin=lambda root: trash.Trash(root, send=self.bin.move, system=system or FakeSystem()),
        )
        self.client = TestClient(self.app)

    def playlist(self, name: str, *songs: str) -> Path:
        folder = self.root / name
        for s in songs:
            mp3(self.lib / f"{s}.mp3", s, "Art")
            folder.mkdir(parents=True, exist_ok=True)
            os.link(self.lib / f"{s}.mp3", folder / f"{s}.mp3")
        (folder / f"{name}.m3u8").write_text("\n".join(f"{s}.mp3" for s in songs), encoding="utf-8")
        return folder

    def preview(self, name, headers=SAME_ORIGIN):
        return self.client.post("/api/playlists/delete/preview", json={"playlist": name}, headers=headers)

    def delete(self, name, mode, stamp, headers=SAME_ORIGIN):
        body = {"playlist": name, "mode": mode, "stamp": stamp}
        return self.client.post("/api/playlists/delete", json=body, headers=headers)


def test_preview_shows_the_plan_without_paths(tmp_path):
    site = Site(tmp_path)
    site.playlist("Minha", "Art - Um", "Art - Dois")
    r = site.preview("Minha")
    assert r.status_code == 200
    body = r.json()
    assert body["name"] == "Minha" and body["songs"] == 2 and body["stamp"]
    assert body["trash"] == {"ok": True, "code": "", "message": ""}
    assert str(tmp_path) not in r.text and "musicas" not in r.text


def test_preview_says_when_the_trash_cannot_be_used(tmp_path):
    site = Site(tmp_path, system=FakeSystem("unsupported"))
    site.playlist("Minha", "Art - Um")
    trash_info = site.preview("Minha").json()["trash"]
    assert not trash_info["ok"] and trash_info["code"] == trash.UNSUPPORTED and trash_info["message"]


def test_delete_sends_the_folder_to_the_trash_and_keeps_the_songs(tmp_path):
    site = Site(tmp_path)
    folder = site.playlist("Minha", "Art - Um", "Art - Dois")
    stamp = site.preview("Minha").json()["stamp"]
    r = site.delete("Minha", deletion.PLAYLIST, stamp)
    assert r.status_code == 200, r.text
    assert not folder.exists() and len(site.bin.calls) == 1
    assert (site.lib / "Art - Um.mp3").exists() and (site.lib / "Art - Dois.mp3").exists()
    assert r.json()["trashed"] == [] and str(tmp_path) not in r.text
    assert "Minha" not in [p["name"] for p in site.client.get("/api/library").json()["playlists"]]


def test_option_two_sends_the_songs_that_are_only_there(tmp_path):
    site = Site(tmp_path)
    site.playlist("Minha", "Art - Um", "Art - Dois")
    site.playlist("Outra", "Art - Dois")
    stamp = site.preview("Minha").json()["stamp"]
    r = site.delete("Minha", deletion.SONGS, stamp)
    assert r.status_code == 200, r.text
    assert r.json()["trashed"] == ["Art - Um"]
    assert not (site.lib / "Art - Um.mp3").exists() and (site.lib / "Art - Dois.mp3").exists()


@pytest.mark.parametrize("headers", ["outside", "forwarded"])
def test_routes_only_work_on_this_computer(tmp_path, headers):
    site = Site(tmp_path, local=headers != "outside")
    folder = site.playlist("Minha", "Art - Um")
    sent = FORWARDED if headers == "forwarded" else SAME_ORIGIN
    assert site.preview("Minha", sent).status_code == 403
    assert site.delete("Minha", deletion.PLAYLIST, "x", sent).status_code == 403
    assert folder.exists() and site.bin.calls == []


def test_another_site_cannot_ask_for_a_deletion(tmp_path):
    site = Site(tmp_path)
    folder = site.playlist("Minha", "Art - Um")
    stamp = site.preview("Minha").json()["stamp"]
    r = site.delete("Minha", deletion.PLAYLIST, stamp, {"origin": "http://evil.example"})
    assert r.status_code == 403 and folder.exists()


@pytest.mark.parametrize("name", ["Nada", library.ALL_SONGS, "../musicas", "", None, ".trackport-lixeira"])
def test_unknown_playlist_all_songs_or_a_path_is_not_found(tmp_path, name):
    site = Site(tmp_path)
    site.playlist("Minha", "Art - Um")
    (site.root / ".trackport-lixeira").mkdir()
    assert site.preview(name).status_code in (404, 422)
    assert site.delete(name, deletion.PLAYLIST, "x").status_code in (404, 422)
    assert site.bin.calls == [] and site.lib.exists()


def test_invalid_mode_is_refused(tmp_path):
    site = Site(tmp_path)
    folder = site.playlist("Minha", "Art - Um")
    stamp = site.preview("Minha").json()["stamp"]
    assert site.delete("Minha", "tudo", stamp).status_code == 422
    assert folder.exists()


def test_changed_playlist_answers_with_the_new_plan(tmp_path):
    site = Site(tmp_path)
    folder = site.playlist("Minha", "Art - Um")
    stamp = site.preview("Minha").json()["stamp"]
    mp3(folder / "Art - Nova.mp3", "Nova", "Art")
    r = site.delete("Minha", deletion.PLAYLIST, stamp)
    assert r.status_code == 409
    assert r.json()["code"] == deletion.PLAN_CHANGED and r.json()["plan"]["songs"] == 2
    assert folder.exists() and site.bin.calls == []


def test_running_download_of_the_playlist_refuses(tmp_path):
    gate = threading.Event()
    site = Site(tmp_path, download=blocking_download(gate))
    folder = site.playlist("Minha Lista", "Art - Um")
    stamp = site.preview("Minha Lista").json()["stamp"]
    job = site.manager.create("https://open.spotify.com/playlist/x")
    try:
        assert wait_until(lambda: site.manager.snapshot(job.id)["status"] == "running")
        r = site.delete("Minha Lista", deletion.PLAYLIST, stamp)
        assert r.status_code == 409 and r.json()["code"] == "busy_downloads"
        assert folder.exists() and site.bin.calls == []
    finally:
        gate.set()
        site.manager.wait(job.id, 5)
        site.manager.close()


def test_loudness_does_not_start_while_songs_leave_the_library(tmp_path, monkeypatch):
    site = Site(tmp_path)
    monkeypatch.setattr(web_app.shutil, "which", lambda name: "ffmpeg")
    with site.manager.deleting.hold(site.root / "Minha", wide=True):
        r = site.client.post("/api/library/loudness", headers=SAME_ORIGIN)
    assert r.status_code == 409 and r.json()["code"] == deletion.BUSY_DELETING


def test_health_says_if_the_trash_can_be_used(tmp_path):
    assert Site(tmp_path / "a").client.get("/api/health").json()["trash"] is True
    assert Site(tmp_path / "b", local=False).client.get("/api/health").json()["trash"] is False
    unsupported = Site(tmp_path / "c", system=FakeSystem("unsupported"))
    assert unsupported.client.get("/api/health").json()["trash"] is False


def crash(path: str) -> None:
    raise Crash


def test_leftovers_are_resolved_at_startup_and_shown_until_dismissed(tmp_path):
    site = Site(tmp_path)
    folder = site.playlist("Minha", "Art - Um")
    mp3(folder / "Art - Só aqui.mp3", "Só aqui", "Art")
    with pytest.raises(Crash):  # fechou no meio do envio: ficaram os links de segurança
        trash.Trash(site.root, send=crash, system=FakeSystem()).send(folder)
    shutil.rmtree(folder)  # e o sistema apagou a pasta de vez
    with TestClient(site.app) as c:
        notice = c.get("/api/library").json()["trash_notice"]
        # voltam a música que só estava ali e a lista; a outra continua em Todas as músicas
        assert notice == {"restored": 2, "kept": 0}
        assert (folder / "Art - Só aqui.mp3").exists()
        outside = c.get("/api/library", headers={"x-forwarded-for": "203.0.113.9"}).json()
        assert "trash_notice" not in outside
        assert c.delete("/api/library/trash-notice", headers=SAME_ORIGIN).status_code == 200
        assert c.get("/api/library").json()["trash_notice"] is None


def test_quiet_startup_has_no_notice(tmp_path):
    site = Site(tmp_path)
    site.playlist("Minha", "Art - Um")
    with TestClient(site.app) as c:
        assert c.get("/api/library").json()["trash_notice"] is None


def test_safety_folder_opens_only_here_and_only_if_it_exists(tmp_path, monkeypatch):
    opened: list[Path] = []
    monkeypatch.setattr(web_app, "_open_folder", opened.append)
    site = Site(tmp_path)
    site.root.mkdir(parents=True)
    assert site.client.post("/api/library/open-trash-safety", headers=SAME_ORIGIN).status_code == 404
    (site.root / trash.SAFETY_DIR).mkdir()
    assert site.client.post("/api/library/open-trash-safety", headers=FORWARDED).status_code == 403
    assert site.client.post("/api/library/open-trash-safety", headers=SAME_ORIGIN).status_code == 200
    assert opened == [(site.root / trash.SAFETY_DIR).resolve()]
