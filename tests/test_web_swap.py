"""Rotas da troca de áudio e da confirmação das músicas já baixadas."""

from __future__ import annotations

import threading
import time

import pytest
from fastapi.testclient import TestClient
from mutagen.id3 import ID3

from test_swap import NAME, NEW_AUDIO, NEW_SECONDS, OLD_AUDIO, VID, write_song
from trackport import downloader, library, matcher, origin, review, swap
from trackport.jobs import JobManager
from trackport.models import Collection
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
OTHER = "bbbbbbbbbbb"


def wait(pred, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.01)
    return False


class Setup:
    def __init__(self, tmp_path, monkeypatch, local=True, workers=4):
        self.root = tmp_path / "musicas"
        self.lib = library.all_songs_dir(self.root)
        self.gate: threading.Event | None = None
        self.fetched: list[str] = []
        self.manager = JobManager(
            self.root,
            resolver=lambda link: Collection("L", []),
            download=lambda *a, **k: (downloader.FAILED, "x"),
            fetch_audio=self.fetch_audio,
            workers=workers,
        )
        app = web.create_app(self.manager, allowed_hosts=["testserver"], local=local, static_dir=None)
        self.client = TestClient(app)
        write_song(self.lib / NAME)
        (self.root / "Lista").mkdir()
        (self.root / "Lista" / NAME).hardlink_to(self.lib / NAME)
        self.original = (self.lib / NAME).read_bytes()
        monkeypatch.setattr("trackport.loudness.measure", lambda path: None)
        self.sid = self.song_id()

    def song_id(self, name=NAME):
        return {s["file"]: s["id"] for s in self.client.get("/api/library").json()["songs"]}[name]

    def fetch_audio(self, track, vid, work, bitrate, notify, cancelled):
        self.fetched.append(vid)
        notify(downloader.DOWNLOADING, 0.5, None)
        while self.gate is not None and not self.gate.is_set():
            if cancelled():
                raise downloader.Cancelled
            time.sleep(0.01)
        out = work / "audio.mp3"
        out.write_bytes(NEW_AUDIO)
        return out, {"title": "Novo", "channel": "Art", "duration": NEW_SECONDS}

    def post(self, path, **body):
        return self.client.post(path, json=body, headers=SAME_ORIGIN)

    def url(self, suffix="", sid=None):
        return f"/api/library/song/{sid or self.sid}/audio{suffix}"

    def swap_items(self):
        return [i for i in self.client.get("/api/review").json()["items"] if i["type"] == "swap"]


@pytest.fixture
def s(tmp_path, monkeypatch):
    setup = Setup(tmp_path, monkeypatch)
    yield setup
    setup.manager.close()


def cand(vid=VID, verdict="review", **kw):
    base = dict(
        video_id=vid,
        title="Opção",
        channel="Canal",
        duration=100,
        official=False,
        verdict=verdict,
        diff=None,
        reasons=["duration"],
    )
    return matcher.Candidate(**{**base, **kw})


# ───────────── opções, busca e link ─────────────


def test_options_use_the_track_from_the_tags_and_the_source_duration_from_the_server(s, monkeypatch):
    seen = []

    def find(track, **kw):
        seen.append(track)
        return matcher.Result(None, [cand(VID), cand(OTHER)])

    monkeypatch.setattr(matcher, "find", find)
    r = s.client.get(s.url())
    assert r.status_code == 200
    body = r.json()
    assert seen[0].title == "Song" and seen[0].artists == ["Art"] and seen[0].duration == 200
    assert seen[0].audio_id == "" and seen[0].video_id == ""  # a busca é de verdade, sem vídeo escolhido
    assert body["song"]["id"] == s.sid and body["song"]["source_duration"] == 200
    assert body["current"]["video_id"] == "aaaaaaaaaaa"
    assert [o["video_id"] for o in body["options"]] == [VID, OTHER]
    assert body["options"][0]["current"] is False
    assert str(s.root) not in r.text


def test_options_without_the_origin_duration_use_zero(s, monkeypatch):
    path = s.lib / NAME
    tags = ID3(path)
    tags.delall("TXXX:TRACKPORT_DURATION")
    tags.save(path)
    s.song_id()
    seen = []
    monkeypatch.setattr(matcher, "find", lambda t, **kw: (seen.append(t), matcher.Result())[1])
    assert s.client.get(s.url()).json()["song"]["source_duration"] == 0
    assert seen[0].duration == 0


def test_search_errors_and_ids(s, monkeypatch):
    def broken(track, **kw):
        raise matcher.SearchError("x")

    monkeypatch.setattr(matcher, "find", broken)
    r = s.client.get(s.url())
    assert r.status_code == 502 and r.json()["code"] == "search_failed"
    for bad in ("0123456789abcdef", "zz", "..%2Fx"):
        assert s.client.get(f"/api/library/song/{bad}/audio").status_code == 404
        assert s.post(f"/api/library/song/{bad}/audio/choose", video_id=VID).status_code == 404


def test_manual_search_and_link(s, monkeypatch):
    monkeypatch.setattr(matcher, "search", lambda q, t, **kw: [cand(VID, "rejected")])
    r = s.post(s.url("/search"), query="  outra versão ")
    assert r.status_code == 200 and r.json()["candidates"][0]["video_id"] == VID
    assert s.post(s.url("/search"), query="   ").json()["code"] == "invalid_query"
    monkeypatch.setattr(matcher, "from_link", lambda link, t: cand(VID))
    assert s.post(s.url("/link"), link="https://youtu.be/" + VID).json()["candidate"]["video_id"] == VID

    def invalid(link, t):
        raise matcher.InvalidLink("x")

    monkeypatch.setattr(matcher, "from_link", invalid)
    r = s.post(s.url("/link"), link="http://exemplo.com/x")
    assert r.status_code == 400 and r.json()["code"] == "invalid_link"

    def missing(link, t):
        raise matcher.NotFound("x")

    monkeypatch.setattr(matcher, "from_link", missing)
    assert s.post(s.url("/link"), link="https://youtu.be/" + VID).json()["code"] == "not_found"


def test_manual_searches_are_limited_to_two_at_a_time(s, monkeypatch):
    gate, started = threading.Event(), threading.Event()
    count = [0]

    def slow(q, t, **kw):
        count[0] += 1
        if count[0] == 2:
            started.set()
        gate.wait(5)
        return []

    monkeypatch.setattr(matcher, "search", slow)
    threads = [threading.Thread(target=lambda: s.post(s.url("/search"), query="x")) for _ in range(2)]
    for t in threads:
        t.start()
    assert wait(lambda: count[0] == 2)
    r = s.post(s.url("/search"), query="x")
    assert r.status_code == 429 and r.json()["code"] == "busy"
    gate.set()
    for t in threads:
        t.join(5)


# ───────────── trocar ─────────────


def test_choose_swaps_the_audio_and_reports_through_the_review_list(s):
    r = s.post(s.url("/choose"), video_id=VID)
    assert r.status_code == 202 and r.json()["id"] == s.sid and r.json()["state"] in ("queued", "downloading")
    assert s.manager.review.wait_idle(5)
    [item] = s.swap_items()
    assert item["state"] == "done" and item["id"] == s.sid and item["type"] == "swap"
    assert item["title"] == "Song" and item["kept"] == [] and item["playlists"] == ["Lista"]
    assert item["backup_kept"] is False and item["message"] == ""  # o antigo foi conferido e apagado
    assert "options" in item and item["progress"] == 1.0 and item["error"] == ""
    for p in (s.lib / NAME, s.root / "Lista" / NAME):
        assert p.read_bytes()[ID3(p).size :] == NEW_AUDIO
    assert s.fetched == [VID]
    assert review.choice(s.root, swap.track_from_file(s.lib / NAME)) == VID  # a escolha fica guardada
    assert str(s.root) not in str(item)
    assert s.client.get(f"/api/library/song/{s.sid}").json()["audio"]["video_id"] == VID  # detalhes novos


def finished_job(root, fetch_audio, done=downloader.SKIPPED):
    """Um job terminado que tem a música da biblioteca na playlist "Lista"."""
    tracks = [swap.track_from_file(library.all_songs_dir(root) / NAME)]
    manager = JobManager(
        root,
        resolver=lambda link: Collection("Lista", tracks),
        download=lambda *a, **k: (done, NAME[: -len(".mp3")]),
        cover=lambda sid: "",
        fetch_audio=fetch_audio,
    )
    job = manager.create("x")
    assert manager.wait(job.id, 5)
    return manager, job


def test_the_size_in_the_job_follows_the_swap_only_in_the_same_library(s, tmp_path):
    other_root = tmp_path / "outra"
    write_song(library.all_songs_dir(other_root) / NAME)
    manager, job = finished_job(s.root, s.fetch_audio)
    try:
        manager.out_root = other_root  # um job da mesma música em outra biblioteca
        other = manager.create("x")
        assert manager.wait(other.id, 5)
        manager.out_root = s.root
        sizes = {j.id: manager.snapshot(j.id)["summary"]["size"] for j in (job, other)}
        assert sizes[job.id] == (s.lib / NAME).stat().st_size and sizes[other.id] > 0
        events = []
        manager.subscribe(lambda e, d: events.append((e, d)))
        song = swap.track_from_file(s.lib / NAME)
        manager.review.choose_swap(s.sid, NAME, song, VID)
        assert manager.review.wait_idle(5)
        [item] = [i for i in manager.review.items() if i["type"] == "swap"]
        assert item["state"] == "done"
        size = (s.lib / NAME).stat().st_size
        assert size != sizes[job.id] and manager.snapshot(job.id)["summary"]["size"] == size
        assert [d["summary"]["size"] for e, d in events if e == "job"] == [size]  # só o job que mudou
        assert manager.snapshot(other.id)["summary"]["size"] == sizes[other.id]
    finally:
        manager.close()


def test_a_problem_after_the_swap_does_not_turn_it_into_an_error(s, monkeypatch):
    manager, _job = finished_job(s.root, s.fetch_audio)
    try:

        def broken(*args):
            raise RuntimeError("detalhe interno")

        monkeypatch.setattr(manager.review, "_on_swapped", broken)
        manager.review.choose_swap(s.sid, NAME, swap.track_from_file(s.lib / NAME), VID)
        assert manager.review.wait_idle(5)
        [item] = [i for i in manager.review.items() if i["type"] == "swap"]
        assert item["state"] == "done" and item["error"] == ""
    finally:
        manager.close()


def test_pending_items_say_they_are_reviews(s):
    review.add(s.root, swap.track_from_file(s.lib / NAME), "Lista", "x", [])
    items = s.client.get("/api/review").json()["items"]
    assert [i["type"] for i in items] == ["review"]


def test_choose_validation_and_conflicts(s):
    assert s.post(s.url("/choose"), video_id="curto").json()["code"] == "invalid_video_id"
    assert s.post(s.url("/choose"), video_id="aaaaaaaaaaa").json()["code"] == "same_audio"  # já é esse
    s.gate = threading.Event()
    assert s.post(s.url("/choose"), video_id=VID).status_code == 202
    assert wait(lambda: s.fetched)
    again = s.post(s.url("/choose"), video_id=VID)
    assert again.status_code == 202 and again.json()["state"] == "downloading" and s.fetched == [VID]
    other = s.post(s.url("/choose"), video_id=OTHER)
    assert other.status_code == 409 and other.json()["code"] == "conflict"
    assert s.client.delete(f"/api/review/{s.sid}", headers=SAME_ORIGIN).status_code == 409  # baixando agora
    s.gate.set()
    assert s.manager.review.wait_idle(5)


def test_song_outside_all_songs_cannot_be_swapped(s):
    only = s.root / "Lista" / "Outra - Só na playlist.mp3"
    write_song(only, title="Só na playlist")
    r = s.post(f"/api/library/song/{s.song_id('Outra - Só na playlist.mp3')}/audio/choose", video_id=VID)
    assert r.status_code == 409 and r.json()["code"] == "not_in_library"
    assert only.read_bytes() and not s.fetched


def test_in_use_error_is_shown_on_the_item_and_nothing_changes(s, monkeypatch):
    def in_use(src, dst):
        raise PermissionError(13, "em uso")

    monkeypatch.setattr(swap, "_replace", in_use)
    s.post(s.url("/choose"), video_id=VID)
    assert s.manager.review.wait_idle(5)
    [item] = s.swap_items()
    assert item["state"] == "error" and item["code"] == "in_use"
    assert item["error"] == "A música está em uso. Pare a música e tente de novo."
    assert (s.lib / NAME).read_bytes() == s.original
    assert review.choice(s.root, swap.track_from_file(s.lib / NAME)) is None  # nada guardado
    again = s.post(s.url("/choose"), video_id=VID)  # tentar de novo é permitido
    assert again.status_code == 202


def test_finished_swap_can_be_dismissed_and_queued_one_removed(s):
    s.post(s.url("/choose"), video_id=VID)
    assert s.manager.review.wait_idle(5)
    assert s.client.delete(f"/api/review/{s.sid}", headers=SAME_ORIGIN).status_code == 204
    assert s.swap_items() == []
    assert s.client.delete(f"/api/review/{s.sid}", headers=SAME_ORIGIN).status_code == 404


def test_swap_progress_event_is_light_and_typed(s):
    events = []
    s.manager.subscribe(lambda e, d: events.append((e, d)))
    s.gate = threading.Event()
    s.post(s.url("/choose"), video_id=VID)
    assert wait(lambda: s.fetched)
    assert wait(lambda: any(e == "review_progress" for e, _ in events))
    s.gate.set()
    assert s.manager.review.wait_idle(5)
    light = [d for e, d in events if e == "review_progress"]
    assert light and light[0] == {
        "type": "swap",
        "id": s.sid,
        "state": "downloading",
        "progress": pytest.approx(0.5),
        "error": "",
    }
    assert any(e == "review" and any(i["type"] == "swap" for i in d["items"]) for e, d in events)


def test_swap_routes_are_protected_like_the_other_writes(s):
    other_site = {"origin": "http://evil.example"}
    for suffix in ("/choose", "/search", "/link", "/confirm"):
        r = s.client.post(
            s.url(suffix), json={"video_id": VID, "query": "x", "link": "x"}, headers=other_site
        )
        assert r.status_code == 403, suffix
    assert s.client.delete(f"/api/review/{s.sid}", headers=other_site).status_code == 403
    assert not s.fetched


def test_with_one_download_slot_a_swap_waits_for_the_other(tmp_path, monkeypatch):
    s = Setup(tmp_path, monkeypatch, workers=1)
    try:
        _one_swap_at_a_time(s)
    finally:
        s.manager.close()


def _one_swap_at_a_time(s):
    s.gate = threading.Event()
    other = s.lib / "Art - Outra.mp3"
    write_song(other, audio=OLD_AUDIO, title="Outra")
    other_id = s.song_id("Art - Outra.mp3")
    s.post(s.url("/choose"), video_id=VID)
    assert wait(lambda: s.fetched)
    s.post(s.url("/choose", other_id), video_id=OTHER)
    states = {i["id"]: i["state"] for i in s.swap_items()}
    assert states == {s.sid: "downloading", other_id: "queued"}  # com uma vaga, uma troca por vez
    s.gate.set()
    assert s.manager.review.wait_idle(10)
    assert {i["state"] for i in s.swap_items()} == {"done"}
    assert s.fetched == [VID, OTHER]


def test_origin_tags_after_a_swap_still_have_the_music_origin(s):
    s.post(s.url("/choose"), video_id=VID)
    assert s.manager.review.wait_idle(5)
    body = s.client.get(f"/api/library/song/{s.sid}").json()
    assert body["origin"]["service"] == "spotify" and body["audio"]["chosen"] is True
    assert origin.read_audio(ID3(s.lib / NAME))["video_id"] == VID


def test_startup_rolls_back_a_swap_that_stopped_halfway(s, monkeypatch):
    class Crash(BaseException):
        pass

    real = swap._replace

    def dying(src, dst):
        real(src, dst)
        raise Crash

    monkeypatch.setattr(swap, "_replace", dying)
    with pytest.raises(Crash):
        swap.run(s.root, NAME, VID, s.fetch_audio, "0")
    monkeypatch.setattr(swap, "_replace", real)
    playlist = s.root / "Lista" / NAME
    assert playlist.read_bytes() != s.original  # a playlist já tinha o áudio novo
    with TestClient(web.create_app(s.manager, allowed_hosts=["testserver"], static_dir=None)):
        pass  # abrir o servidor roda a recuperação
    assert playlist.read_bytes() == s.original and (s.lib / NAME).read_bytes() == s.original
    assert not (s.root / swap.BACKUP_DIR).exists()


def test_open_old_audios_folder_is_local_only_and_coded_when_missing(s, monkeypatch):
    opened = []
    monkeypatch.setattr(web, "_open_folder", lambda p: opened.append(p))
    r = s.post("/api/library/open-old-audios")
    assert r.status_code == 404 and r.json()["code"] == "not_found" and opened == []
    (s.root / swap.BACKUP_DIR).mkdir()
    assert s.post("/api/library/open-old-audios", folder="/etc").json() == {"ok": True}  # corpo ignorado
    assert opened == [(s.root / swap.BACKUP_DIR).resolve()]
    r = s.client.post("/api/library/open-old-audios", headers={**SAME_ORIGIN, "x-forwarded-for": "10.0.0.9"})
    assert r.status_code == 403 and len(opened) == 1
    assert (
        s.client.post("/api/library/open-old-audios", headers={"origin": "http://evil.example"}).status_code
        == 403
    )
    (s.root / swap.BACKUP_DIR).rmdir()
    link = s.root / swap.BACKUP_DIR
    try:
        link.symlink_to(s.root / "Lista", target_is_directory=True)
    except (OSError, NotImplementedError):
        return
    assert s.post("/api/library/open-old-audios").status_code == 404 and len(opened) == 1


# ───────────── trocar apaga o áudio antigo: só neste computador ─────────────


@pytest.mark.parametrize("exposed", [True, False])
def test_swapping_audio_only_works_on_this_computer(tmp_path, monkeypatch, exposed):
    """Exposto na rede (sem senha) ou atrás de um proxy, ninguém de fora vê as opções nem troca o áudio."""
    searched: list = []
    monkeypatch.setattr(matcher, "find", lambda *a, **k: searched.append(a))
    monkeypatch.setattr(matcher, "search", lambda *a, **k: searched.append(a))
    monkeypatch.setattr(matcher, "from_link", lambda *a, **k: searched.append(a))
    out = Setup(tmp_path, monkeypatch, local=not exposed)
    headers = SAME_ORIGIN if exposed else {**SAME_ORIGIN, "x-forwarded-for": "10.0.0.9"}
    try:
        replies = [
            out.client.get(out.url(), headers=headers),
            out.client.post(out.url("/search"), json={"query": "x"}, headers=headers),
            out.client.post(out.url("/link"), json={"link": f"https://youtu.be/{VID}"}, headers=headers),
            out.client.post(out.url("/choose"), json={"video_id": VID}, headers=headers),
        ]
        assert [r.status_code for r in replies] == [403] * 4
        assert out.manager.review.wait_idle(5) and out.swap_items() == []
        assert out.fetched == [] and searched == []
        assert (out.lib / NAME).read_bytes() == out.original
        # dizer que o áudio está certo não muda nenhuma música: continua valendo de fora
        assert out.client.post(out.url("/confirm"), headers=headers).status_code == 200
    finally:
        out.manager.close()
