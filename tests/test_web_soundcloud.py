"""Rotas com o SoundCloud: escolher e trocar por uma faixa dele, link colado, a origem nos detalhes e
"Escolher o áudio" das músicas não encontradas (no download e no aviso da playlist). Sem rede."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from mutagen.id3 import ID3

import test_web_review as rv
import test_web_swap as sw
from test_library import client, mp3
from trackport import downloader, library, matcher, origin, review, soundcloud, swap
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"
LINK = f"https://soundcloud.com/{PATH}?si=segredo&utm_source=clipboard"


def sc_entry(path=PATH, title="Faixa", uploader="Art", duration=100.4):
    return {"id": path, "title": title, "uploader": uploader, "duration": duration, "preview": False}


# ───────────── escolher uma faixa do SoundCloud numa pendência ─────────────


@pytest.fixture
def s(tmp_path):
    setup = rv.Setup(tmp_path)
    yield setup
    setup.manager.close()


def test_choose_a_soundcloud_track_with_its_service(s):
    r = s.post(f"/api/review/{s.pid}/choose", video_id=PATH, service="soundcloud")
    assert r.status_code == 202
    assert s.manager.review.wait_idle(5)
    assert s.calls == [PATH]
    assert review.choice(s.root, s.track) == PATH


@pytest.mark.parametrize(
    ("video", "service"),
    [
        (PATH, None),  # sem serviço vale o YouTube Music
        (PATH, "youtube_music"),
        (rv.VID, "soundcloud"),
        ("tv-fm/sets", "soundcloud"),
        (f"https://soundcloud.com/{PATH}", "soundcloud"),
        (rv.VID, "tidal"),
    ],
)
def test_choose_refuses_an_id_that_is_not_of_the_service(s, video, service):
    body = {"video_id": video} if service is None else {"video_id": video, "service": service}
    r = s.post(f"/api/review/{s.pid}/choose", **body)
    assert r.status_code == 400 and r.json()["code"] == "invalid_video_id" and s.calls == []


def test_soundcloud_link_gives_a_candidate_read_only_by_its_path(s, monkeypatch):
    seen = []

    def track(path):
        seen.append(path)
        return sc_entry(path)

    monkeypatch.setattr(soundcloud, "track", track)
    r = s.post(f"/api/review/{s.pid}/link", link=LINK)
    assert r.status_code == 200 and seen == [PATH]
    c = r.json()["candidate"]
    assert c["video_id"] == PATH and c["service"] == "soundcloud" and c["verdict"] == "sure"
    assert "segredo" not in r.text


@pytest.mark.parametrize(
    "link",
    [
        "https://on.soundcloud.com/AbCd",
        "https://soundcloud.com/tv-fm/sets/lista",
        "https://soundcloud.com/tv-fm",
        "https://user:senha@soundcloud.com/tv-fm/x",
        "https://soundcloud.com:8443/tv-fm/x",
    ],
)
def test_refused_soundcloud_links_say_what_is_accepted(s, monkeypatch, link):
    monkeypatch.setattr(soundcloud, "track", lambda path: pytest.fail("não devia consultar"))
    r = s.post(f"/api/review/{s.pid}/link", link=link)
    assert r.status_code == 400 and r.json()["code"] == "invalid_link"
    assert "SoundCloud" in r.json()["detail"]


def test_soundcloud_not_answering_says_so(s, monkeypatch):
    def down(path):
        raise RuntimeError("rede")

    monkeypatch.setattr(soundcloud, "track", down)
    r = s.post(f"/api/review/{s.pid}/link", link=LINK)
    assert r.status_code == 502 and r.json()["code"] == "search_failed"
    assert "SoundCloud" in r.json()["detail"] and "rede" not in r.text


def test_manual_search_brings_soundcloud_options(s, monkeypatch):
    monkeypatch.setattr(soundcloud, "search", lambda q, limit=10: [sc_entry()])
    monkeypatch.setattr(matcher, "_search", lambda q, flt: [])
    r = s.post(f"/api/review/{s.pid}/search", query="Art Faixa")
    assert r.status_code == 200
    [c] = r.json()["candidates"]
    assert c["service"] == "soundcloud" and c["video_id"] == PATH


# ───────────── "Escolher o áudio" das não encontradas ─────────────

LOST = Track("TEKU-ISING", ["TV-FM"], duration=173, spotify_id="4uLU6hMCjMI75M1A2tKUQC")
FOUND = Track("Outra", ["TV-FM"], duration=100, spotify_id="1uLU6hMCjMI75M1A2tKUQC")


class Lab:
    """Um download em que a primeira faixa não é encontrada; o áudio escolhido depois é baixado."""

    def __init__(self, tmp_path):
        self.root = tmp_path / "musicas"
        self.calls: list[str] = []
        self.manager = JobManager(
            self.root, resolver=lambda link: Collection("Lista", [LOST, FOUND]), download=self.download
        )
        self.client = TestClient(web.create_app(self.manager, allowed_hosts=["testserver"], static_dir=None))

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        name = name or downloader.file_name(t)
        if t.title == LOST.title and not t.audio_id:
            return downloader.NOT_FOUND, name
        self.calls.append(t.audio_id)
        (outdir / f"{name}.mp3").write_bytes(b"x")
        return downloader.OK, name

    def run(self):
        job = self.client.post("/api/jobs", json={"link": "x"}, headers=SAME_ORIGIN).json()
        assert self.manager.wait(job["id"], 5)
        return job["id"]

    def post(self, path, **body):
        return self.client.post(path, json=body, headers=SAME_ORIGIN)


@pytest.fixture
def lab(tmp_path):
    e = Lab(tmp_path)
    yield e
    e.manager.close()


def test_choose_audio_of_a_not_found_track_in_downloads(lab):
    job_id = lab.run()
    snap = lab.client.get(f"/api/jobs/{job_id}").json()
    assert [t["status"] for t in snap["tracks"]] == ["not_found", "done"]
    assert lab.post(f"/api/jobs/{job_id}/tracks/1/choose").json()["code"] == "not_not_found"

    r = lab.post(f"/api/jobs/{job_id}/tracks/0/choose")
    assert r.status_code == 200
    pid = r.json()["id"]
    assert pid == review.track_key(LOST)
    snap = lab.client.get(f"/api/jobs/{job_id}").json()
    assert snap["tracks"][0]["status"] == "review" and snap["tracks"][0]["review_id"] == pid
    [item] = lab.client.get("/api/review").json()["items"]
    assert item["id"] == pid and item["options"] == [] and item["playlists"] == ["Lista"]

    # a pessoa cola o link do SoundCloud e escolhe: baixa, entra na playlist e a escolha fica guardada
    assert lab.post(f"/api/review/{pid}/choose", video_id=PATH, service="soundcloud").status_code == 202
    assert lab.manager.review.wait_idle(5)
    assert lab.calls[-1] == PATH
    name = downloader.file_name(LOST)
    assert (lab.root / "Lista" / f"{name}.mp3").is_file()
    assert review.choice(lab.root, LOST) == PATH  # a próxima atualização baixa este, sem "não encontrada"
    assert library.read_meta(lab.root / "Lista")["failed"] == []
    assert lab.client.get("/api/review").json()["items"] == []


def test_choose_audio_route_refuses_what_it_cannot_do(lab):
    job_id = lab.run()
    assert lab.post("/api/jobs/naoexiste/tracks/0/choose").status_code == 404
    assert lab.post(f"/api/jobs/{job_id}/tracks/9/choose").json()["code"] == "not_not_found"
    assert lab.post(f"/api/jobs/{job_id}/tracks/-1/choose").json()["code"] == "not_not_found"
    for headers in ({"origin": "http://evil.example"}, {"sec-fetch-site": "cross-site"}):
        assert lab.client.post(f"/api/jobs/{job_id}/tracks/0/choose", headers=headers).status_code == 403
        r = lab.client.post(
            "/api/library/failed/choose", json={"playlist": "Lista", "file": "x"}, headers=headers
        )
        assert r.status_code == 403
    assert lab.client.get("/api/review").json()["items"] == []


def test_choose_audio_from_the_playlist_notice(lab):
    lab.run()
    [playlist] = [p for p in lab.client.get("/api/library").json()["playlists"] if p["name"] == "Lista"]
    [failed] = playlist["failed"]
    assert failed["status"] == "not_found" and failed["file"] == downloader.file_name(LOST)
    r = lab.post("/api/library/failed/choose", playlist="Lista", file=failed["file"])
    assert r.status_code == 200 and r.json()["id"] == review.track_key(LOST)  # a mesma faixa da origem
    [item] = lab.client.get("/api/review").json()["items"]
    assert item["playlists"] == ["Lista"] and item["duration"] == 173


def test_playlist_notice_route_refuses_what_it_cannot_do(lab):
    lab.run()
    name = downloader.file_name(LOST)
    post = lab.post
    assert post("/api/library/failed/choose", playlist="Lista", file="Outra coisa").status_code == 404
    assert post("/api/library/failed/choose", playlist="Nenhuma", file=name).status_code == 404
    assert post("/api/library/failed/choose", playlist="Lista", file="../x").status_code == 404
    (lab.root / "Lista" / f"{name}.mp3").write_bytes(b"x")
    assert post("/api/library/failed/choose", playlist="Lista", file=name).json()["code"] == "already_there"
    (lab.root / "Lista" / f"{name}.mp3").unlink()
    path = lab.root / "Lista" / library.META
    data = json.loads(path.read_text(encoding="utf-8"))
    data["failed"][0]["status"] = "failed"
    path.write_text(json.dumps(data), encoding="utf-8")
    assert post("/api/library/failed/choose", playlist="Lista", file=name).json()["code"] == "not_not_found"
    # um nome guardado à mão com caminho também é recusado: o nome usado é o da playlist, não o do pedido
    data["failed"][0].update(status="not_found", file="../fora")
    path.write_text(json.dumps(data), encoding="utf-8")
    assert post("/api/library/failed/choose", playlist="Lista", file="../fora").status_code == 404
    assert lab.client.get("/api/review").json()["items"] == []


def test_old_notice_without_the_saved_track_uses_title_and_artist(tmp_path):
    c, m = client(tmp_path)
    folder = m.out_root / "Minha Lista"
    mp3(folder / "Bach - Air.mp3", "Air", "Bach")
    failed = [{"file": "TV-FM - TEKU-ISING", "title": "TEKU-ISING", "artist": "TV-FM", "status": "not_found"}]
    library.write_meta(
        folder,
        source="lista:spotify",
        name="Minha Lista",
        files=["Bach - Air"],
        truncated=False,
        failed=failed,
    )
    r = c.post(
        "/api/library/failed/choose",
        json={"playlist": "Minha Lista", "file": "TV-FM - TEKU-ISING"},
        headers=SAME_ORIGIN,
    )
    assert r.status_code == 200
    [item] = c.get("/api/review").json()["items"]
    assert (
        item["title"] == "TEKU-ISING" and item["artist"] == "TV-FM" and item["playlists"] == ["Minha Lista"]
    )


# ───────────── a origem SoundCloud nos detalhes da música ─────────────


def test_song_details_say_soundcloud(tmp_path):
    c, m = client(tmp_path)
    song = mp3(library.all_songs_dir(m.out_root) / "TV-FM - TEKU-ISING.mp3", "TEKU-ISING", "TV-FM")
    tags = ID3(song)
    origin.write_audio(tags, origin.AudioInfo(PATH, "TEKU-ISING", "TV-FM", 174, True, False))
    tags.save(song)
    [listed] = c.get("/api/library").json()["songs"]
    audio = c.get(f"/api/library/song/{listed['id']}").json()["audio"]
    assert audio["service"] == "soundcloud" and audio["video_id"] == PATH
    assert audio["url"] == f"https://soundcloud.com/{PATH}" and audio["channel"] == "TV-FM"


# ───────────── trocar o áudio por uma faixa do SoundCloud ─────────────


@pytest.fixture
def ws(tmp_path, monkeypatch):
    setup = sw.Setup(tmp_path, monkeypatch)
    yield setup
    setup.manager.close()


def test_swap_accepts_a_soundcloud_link_and_choice(ws, monkeypatch):
    monkeypatch.setattr(soundcloud, "track", lambda path: sc_entry(path, title="Song", uploader="Art"))
    r = ws.post(ws.url("/link"), link=LINK)
    assert r.status_code == 200 and r.json()["candidate"]["service"] == "soundcloud"
    assert ws.post(ws.url("/choose"), video_id=PATH).json()["code"] == "invalid_video_id"  # sem serviço
    r = ws.post(ws.url("/choose"), video_id=PATH, service="soundcloud")
    assert r.status_code == 202
    assert ws.manager.review.wait_idle(5)
    assert ws.fetched == [PATH]
    assert review.choice(ws.root, swap.track_from_file(ws.lib / sw.NAME)) == PATH
    audio = ws.client.get(f"/api/library/song/{ws.sid}").json()["audio"]
    assert audio["service"] == "soundcloud" and audio["chosen"] is True


def test_swap_search_also_looks_in_soundcloud(ws, monkeypatch):
    monkeypatch.setattr(soundcloud, "search", lambda q, limit=10: [sc_entry(title="Song", uploader="Art")])
    monkeypatch.setattr(matcher, "_search", lambda q, flt: [])
    r = ws.post(ws.url("/search"), query="Art Song")
    assert r.status_code == 200 and [c["service"] for c in r.json()["candidates"]] == ["soundcloud"]
