"""Rotas das músicas que esperam a escolha da pessoa."""

from __future__ import annotations

import asyncio
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from trackport import downloader, library, matcher, review
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
VID = "aaaaaaaaaaa"
OTHER = "bbbbbbbbbbb"


def wait(pred, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.01)
    return False


class Setup:
    def __init__(self, tmp_path, local=True):
        self.gate: threading.Event | None = None
        self.fail = False
        self.calls: list[str] = []
        self.root = tmp_path / "musicas"
        self.manager = JobManager(
            self.root, resolver=lambda link: Collection("Lista", []), download=self.download
        )
        app = web.create_app(self.manager, allowed_hosts=["testserver"], local=local, static_dir=None)
        self.client = TestClient(app)
        self.track = Track("Faixa", ["Art"], album="Álbum", duration=100, cover_url="https://i.scdn.co/capa")
        (self.root / "Lista").mkdir(parents=True)
        opts = [matcher.Candidate(VID, "Opção", "Canal", 99, False, "review", -1, ["channel"])]
        self.pid = review.add(self.root, self.track, "Lista", "Art - Faixa", opts)

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        self.calls.append(t.audio_id)
        on_progress(downloader.DOWNLOADING, 0.5, 1.0)
        while self.gate is not None and not self.gate.is_set():
            if should_cancel():
                raise downloader.Cancelled
            time.sleep(0.01)
        if self.fail:
            return downloader.FAILED, name or "Art - Faixa"
        (outdir / f"{name or 'Art - Faixa'}.mp3").write_bytes(b"x")
        return downloader.OK, name or "Art - Faixa"

    def post(self, path, **body):
        return self.client.post(path, json=body, headers=SAME_ORIGIN)


@pytest.fixture
def s(tmp_path):
    setup = Setup(tmp_path)
    yield setup
    setup.manager.close()


def test_list_has_the_documented_shape(s):
    r = s.client.get("/api/review")
    assert r.status_code == 200
    [item] = r.json()["items"]
    assert item == {
        "type": "review",
        "id": s.pid,
        "title": "Faixa",
        "artist": "Art",
        "album": "Álbum",
        "duration": 100,
        "cover_url": "https://i.scdn.co/capa",
        "origin": None,
        "playlists": ["Lista"],
        "options": [
            {
                "service": "youtube_music",
                "video_id": VID,
                "title": "Opção",
                "channel": "Canal",
                "duration": 99,
                "diff": -1,
                "official": False,
                "verdict": "review",
                "reasons": ["channel"],
            }
        ],
        "state": "pending",
        "progress": 0.0,
        "error": "",
    }


def test_choose_is_202_downloads_once_and_clears_the_pending(s):
    r = s.post(f"/api/review/{s.pid}/choose", video_id=VID)
    assert r.status_code == 202 and r.json()["id"] == s.pid and r.json()["state"] in ("queued", "downloading")
    assert s.manager.review.wait_idle(5)
    assert s.calls == [VID]
    assert (s.root / "Lista" / "Art - Faixa.mp3").is_file()
    assert s.client.get("/api/review").json() == {"items": []}


def test_same_choice_in_progress_is_not_downloaded_twice_and_another_is_409(s):
    s.gate = threading.Event()
    assert s.post(f"/api/review/{s.pid}/choose", video_id=VID).status_code == 202
    assert wait(lambda: s.calls)
    again = s.post(f"/api/review/{s.pid}/choose", video_id=VID)
    assert again.status_code == 202 and again.json()["state"] == "downloading"
    conflict = s.post(f"/api/review/{s.pid}/choose", video_id=OTHER)
    assert conflict.status_code == 409 and conflict.json()["code"] == "conflict"

    # o progresso chega depois de o download começar: espera a condição, não só a chamada
    def progress():
        return [(i["state"], i["progress"]) for i in s.client.get("/api/review").json()["items"]]

    assert wait(lambda: progress() == [("downloading", 0.5)])
    s.gate.set()
    assert s.manager.review.wait_idle(5)
    assert s.calls == [VID]


@pytest.mark.parametrize(
    "bad", ["", "curto", "../../etc/passwd", "aaaaaaaaaa!", "aaaaaaaaaaaa", "aaaaaaaaaa\n"]
)
def test_choose_refuses_invalid_video_ids(s, bad):
    r = s.post(f"/api/review/{s.pid}/choose", video_id=bad)
    assert r.status_code in (400, 422) and s.calls == []


def test_unknown_or_malformed_id_is_404(s):
    assert s.post("/api/review/0123456789abcdef/choose", video_id=VID).status_code == 404
    assert s.post("/api/review/xyz/choose", video_id=VID).status_code == 404
    assert s.client.delete("/api/review/0123456789abcdef", headers=SAME_ORIGIN).status_code == 404
    r = s.post("/api/review/0123456789abcdef/search", query="x")
    assert r.status_code == 404 and r.json()["code"] == "not_found"


def test_failed_download_shows_error_without_internals_and_can_be_retried(s, monkeypatch):
    def boom(*a, **kw):
        raise RuntimeError(f"falhou em {s.root}")

    monkeypatch.setattr(s.manager.review, "_download", boom)
    s.post(f"/api/review/{s.pid}/choose", video_id=VID)
    assert s.manager.review.wait_idle(5)
    [item] = s.client.get("/api/review").json()["items"]
    assert item["state"] == "error" and item["error"] and str(s.root) not in item["error"]
    monkeypatch.setattr(s.manager.review, "_download", s.download)
    assert s.post(f"/api/review/{s.pid}/choose", video_id=VID).status_code == 202
    assert s.manager.review.wait_idle(5)
    assert s.client.get("/api/review").json() == {"items": []}


def test_delete_removes_the_pending_without_downloading(s):
    r = s.client.delete(f"/api/review/{s.pid}", headers=SAME_ORIGIN)
    assert r.status_code == 204 and s.calls == []
    assert s.client.get("/api/review").json() == {"items": []}
    assert not list((s.root / "Lista").glob("*.mp3"))


def test_delete_while_downloading_is_409(s):
    s.gate = threading.Event()
    s.post(f"/api/review/{s.pid}/choose", video_id=VID)
    assert wait(lambda: s.calls)
    assert s.client.delete(f"/api/review/{s.pid}", headers=SAME_ORIGIN).status_code == 409
    s.gate.set()
    assert s.manager.review.wait_idle(5)


def cand(vid=VID, verdict="review"):
    return matcher.Candidate(vid, "Outra", "Canal", 101, True, verdict, 1, ["channel"])


def test_search_returns_candidates_including_rejected(s, monkeypatch):
    seen = {}

    def fake_search(query, track):
        seen.update(query=query, track=track)
        return [cand(), cand(OTHER, "rejected")]

    monkeypatch.setattr(matcher, "search", fake_search)
    r = s.post(f"/api/review/{s.pid}/search", query="  minha busca ")
    assert r.status_code == 200
    out = r.json()["candidates"]
    assert [c["verdict"] for c in out] == ["review", "rejected"]
    assert set(out[0]) == {
        "service",
        "video_id",
        "title",
        "channel",
        "duration",
        "diff",
        "official",
        "verdict",
        "reasons",
    }
    assert seen["query"] == "minha busca" and seen["track"].title == "Faixa"


def test_search_validates_the_query_and_reports_failures_with_a_code(s, monkeypatch):
    monkeypatch.setattr(matcher, "search", lambda q, t: pytest.fail("não devia buscar"))
    assert s.post(f"/api/review/{s.pid}/search", query="").status_code in (400, 422)
    assert s.post(f"/api/review/{s.pid}/search", query="   ").status_code in (400, 422)
    assert s.post(f"/api/review/{s.pid}/search", query="x" * 201).status_code in (400, 422)

    def broken(q, t):
        raise matcher.SearchError("detalhe interno")

    monkeypatch.setattr(matcher, "search", broken)
    r = s.post(f"/api/review/{s.pid}/search", query="ok")
    assert r.status_code == 502 and r.json()["code"] == "search_failed" and "interno" not in r.text


def test_link_gives_one_candidate_and_maps_errors_to_codes(s, monkeypatch):
    monkeypatch.setattr(matcher, "from_link", lambda link, track: cand())
    r = s.post(f"/api/review/{s.pid}/link", link="https://youtu.be/aaaaaaaaaaa")
    assert r.status_code == 200 and r.json()["candidate"]["video_id"] == VID

    def invalid(link, track):
        raise matcher.InvalidLink("link inválido")

    monkeypatch.setattr(matcher, "from_link", invalid)
    r = s.post(f"/api/review/{s.pid}/link", link="https://evil.example/x")
    assert r.status_code == 400 and r.json()["code"] == "invalid_link"

    def missing(link, track):
        raise matcher.NotFound("sem vídeo")

    monkeypatch.setattr(matcher, "from_link", missing)
    r = s.post(f"/api/review/{s.pid}/link", link="https://youtu.be/aaaaaaaaaaa")
    assert r.status_code == 404 and r.json()["code"] == "not_found"

    def down(link, track):
        raise matcher.SearchError("rede")

    monkeypatch.setattr(matcher, "from_link", down)
    r = s.post(f"/api/review/{s.pid}/link", link="https://youtu.be/aaaaaaaaaaa")
    assert r.status_code == 502 and r.json()["code"] == "search_failed"
    assert s.post(f"/api/review/{s.pid}/link", link="x" * 501).status_code in (400, 422)


def test_at_most_two_manual_queries_at_once(s, monkeypatch):
    gate = threading.Event()
    started = []

    def slow(query, track):
        started.append(query)
        gate.wait(5)
        return []

    monkeypatch.setattr(matcher, "search", slow)
    results = []

    def go(q):
        results.append(s.post(f"/api/review/{s.pid}/search", query=q).status_code)

    threads = [threading.Thread(target=go, args=(f"q{i}",)) for i in range(2)]
    for t in threads:
        t.start()
    assert wait(lambda: len(started) == 2)
    third = s.post(f"/api/review/{s.pid}/search", query="q3")
    assert third.status_code == 429 and third.json()["code"] == "busy"
    gate.set()
    for t in threads:
        t.join(5)
    assert results == [200, 200]
    assert s.post(f"/api/review/{s.pid}/search", query="de novo").status_code == 200  # liberou


def test_writes_keep_the_same_origin_guard(s):
    for headers in ({"origin": "http://evil.example"}, {"sec-fetch-site": "cross-site"}):
        r = s.client.post(f"/api/review/{s.pid}/choose", json={"video_id": VID}, headers=headers)
        assert r.status_code == 403
        assert s.client.delete(f"/api/review/{s.pid}", headers=headers).status_code == 403
    assert s.calls == [] and len(review.entries(s.root)) == 1
    r = s.client.get("/api/review", headers={"host": "evil.example"})
    assert r.status_code == 400


def test_outside_view_has_no_server_paths(tmp_path):
    out = Setup(tmp_path, local=False)
    try:
        out.manager.review._download = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError(str(out.root)))
        out.post(f"/api/review/{out.pid}/choose", video_id=VID)
        assert out.manager.review.wait_idle(5)
        text = out.client.get("/api/review").text
        assert str(out.root) not in text and str(tmp_path) not in text
    finally:
        out.manager.close()


def test_events_carry_the_review_list(s):
    events = []
    s.manager.subscribe(lambda e, d: events.append((e, d)))
    s.post(f"/api/review/{s.pid}/choose", video_id=VID)
    assert s.manager.review.wait_idle(5)
    s.manager.close()
    kinds = [e for e, _ in events]
    assert "review" in kinds and set(kinds) <= {"review", "review_progress"}
    zero = {"queued": 0, "downloading": 0, "done": 0, "cancelled": 0, "error": 0}
    assert [d for e, d in events if e == "review"][-1] == {"items": [], "totals": zero, "trimmed": 0}
    assert len(events) < 10


def test_pending_from_a_job_shows_up_in_the_list(tmp_path):
    """Do download até a lista: uma faixa sem resultado certo aparece para a pessoa conferir."""

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        opt = matcher.Candidate(VID, "Outra", "Canal", 99, False, "review", -1, ["channel"])
        raise downloader.NeedsChoice([opt])

    root = tmp_path / "musicas"
    col = Collection("Lista", [Track("Faixa", ["Art"], duration=100)])
    m = JobManager(root, resolver=lambda link: col, download=download)
    client = TestClient(web.create_app(m, allowed_hosts=["testserver"], static_dir=None))
    job = client.post("/api/jobs", json={"link": "x"}, headers=SAME_ORIGIN).json()
    assert m.wait(job["id"], 5)
    snap = client.get(f"/api/jobs/{job['id']}").json()
    assert snap["summary"]["review"] == 1 and snap["tracks"][0]["status"] == "review"
    [item] = client.get("/api/review").json()["items"]
    assert item["title"] == "Faixa" and item["playlists"] == ["Lista"]
    assert not list(root.rglob("*.mp3")) and library.read_meta(root / "Lista")["failed"] == []
    m.close()


def test_check_lists_pending_apart_and_a_pending_only_update_has_nothing_new(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        opt = matcher.Candidate(VID, "Outra", "Canal", 99, False, "review", -1, ["channel"])
        raise downloader.NeedsChoice([opt])

    root = tmp_path / "musicas"
    cols = [Collection("Lista", [Track("Faixa", ["Art"], duration=100)])]
    m = JobManager(root, resolver=lambda link: cols[0], download=download)
    client = TestClient(
        web.create_app(
            m,
            allowed_hosts=["testserver"],
            static_dir=None,
            resolver=lambda link, **kw: cols[0],
        )
    )
    job = client.post("/api/jobs", json={"link": "x"}, headers=SAME_ORIGIN).json()
    assert m.wait(job["id"], 5)
    check = client.post("/api/playlists/check", json={"link": "x"}, headers=SAME_ORIGIN).json()
    assert check["added"] == [] and check["retry"] == [] and check["removed"] == []
    pid = client.get("/api/review").json()["items"][0]["id"]
    assert check["review"] == [{"id": pid, "title": "Faixa", "artist": "Art"}] and check["kept"] == 0
    cols[0] = Collection("Lista", [*cols[0].tracks, Track("Nova", ["Art"], duration=50)])
    check = client.post("/api/playlists/check", json={"link": "x"}, headers=SAME_ORIGIN).json()
    assert [t["title"] for t in check["added"]] == ["Nova"] and len(check["review"]) == 1
    job = client.post("/api/jobs", json={"link": "x"}, headers=SAME_ORIGIN).json()
    assert m.wait(job["id"], 5)
    assert len(client.get("/api/review").json()["items"]) == 2  # a antiga não duplicou
    m.close()


def test_review_event_is_sent_when_a_client_connects(s):
    route = next(r for r in s.client.app.routes if getattr(r, "path", "") == "/api/events")

    async def go():
        async def never_disconnected():
            return False

        request = SimpleNamespace(headers={}, is_disconnected=never_disconnected)
        response = await route.endpoint(request)
        seen = ""
        try:
            while "event: review" not in seen:
                seen += await asyncio.wait_for(response.body_iterator.__anext__(), 5)
        finally:
            await response.body_iterator.aclose()
        return seen

    text = asyncio.run(go())
    assert "event: snapshot" in text and "event: review\ndata:" in text and s.pid in text


# ───────────── fila: cancelar as da fila, limpar e tentar de novo ─────────────


def test_queue_routes_work_here_and_return_small_answers(s):
    s.gate = threading.Event()
    assert s.post(f"/api/review/{s.pid}/choose", video_id=VID).status_code == 202
    assert wait(lambda: s.calls)
    assert s.post("/api/review/cancel-queued").json() == {"cancelled": 0}  # a que começou não conta
    assert s.post("/api/review/clear").json() == {"cleared": 0}
    assert s.post(f"/api/review/{s.pid}/retry").status_code == 409  # sem erro, não volta para a fila
    s.gate.set()
    assert s.manager.review.wait_idle(5)


def test_retry_of_an_unknown_or_malformed_id_is_404_with_a_code(s):
    for pid in ("0123456789abcdef", "curto", "ABCDEF0123456789"):
        r = s.post(f"/api/review/{pid}/retry")
        assert r.status_code == 404 and r.json()["code"] == "not_found", pid


def test_retry_puts_a_failed_choice_back_with_the_same_video(s):
    s.fail = True
    assert s.post(f"/api/review/{s.pid}/choose", video_id=OTHER).status_code == 202
    assert s.manager.review.wait_idle(5)
    assert s.client.get("/api/review").json()["items"][0]["state"] == "error"
    s.fail = False
    r = s.post(f"/api/review/{s.pid}/retry")
    assert r.status_code == 202 and r.json()["state"] in ("queued", "downloading")
    assert s.manager.review.wait_idle(5)
    assert s.calls == [OTHER, OTHER] and s.client.get("/api/review").json() == {"items": []}


def test_queue_routes_are_refused_from_other_computers(tmp_path):
    out = Setup(tmp_path, local=False)
    try:
        for path in ("/api/review/cancel-queued", "/api/review/clear", f"/api/review/{out.pid}/retry"):
            assert out.post(path).status_code == 403, path
    finally:
        out.manager.close()


def test_review_event_carries_totals_and_trimmed(s):
    route = next(r for r in s.client.app.routes if getattr(r, "path", "") == "/api/events")

    async def go():
        async def never_disconnected():
            return False

        request = SimpleNamespace(headers={}, is_disconnected=never_disconnected)
        response = await route.endpoint(request)
        seen = ""
        try:
            while "event: review" not in seen:
                seen += await asyncio.wait_for(response.body_iterator.__anext__(), 5)
        finally:
            await response.body_iterator.aclose()
        return seen

    text = asyncio.run(go())
    assert '"totals"' in text and '"trimmed"' in text
