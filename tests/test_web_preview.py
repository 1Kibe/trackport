"""Rotas das prévias do Ouvir: só opções que o servidor mostrou, só neste computador, áudio com Range.
O download é falso (sem rede e sem processo)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from starlette.requests import ClientDisconnect

from test_preview import AUDIO, FakeFetch, Watcher
from test_swap import NAME, write_song
from trackport import downloader, library, matcher, preview, review
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
FOREIGN = {"origin": "http://outro.test"}
A, B, C, D = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"
NOT_SHOWN = "zzzzzzzzzzz"
PID_FREE = "0123456789abcdef"


def cand(vid):
    return matcher.Candidate(vid, "Opção", "Canal", 100, False, "review", None, ["duration"])


class Setup:
    def __init__(self, tmp_path, monkeypatch, local=True):
        self.root = tmp_path / "musicas"
        self.lib = library.all_songs_dir(self.root)
        self.manager = JobManager(
            self.root,
            resolver=lambda link: Collection("L", []),
            download=lambda *a, **k: (downloader.FAILED, "x"),
        )
        self.fetch, self.watcher = FakeFetch(), Watcher()
        self.previews = preview.Previews(
            tmp_path / "previas",
            avoid=lambda: [self.root],
            fetch=self.fetch,
            on_change=self.watcher,
            free_space=lambda path: 10**12,
        )
        self.app = web.create_app(
            self.manager, allowed_hosts=["testserver"], local=local, static_dir=None, previews=self.previews
        )
        self.client = TestClient(self.app)
        monkeypatch.setattr("trackport.loudness.measure", lambda path: None)
        monkeypatch.setattr(matcher, "find", lambda track, **kw: matcher.Result(None, [cand(A), cand(B)]))
        monkeypatch.setattr(matcher, "search", lambda q, t, **kw: [cand(C)])
        monkeypatch.setattr(matcher, "from_link", lambda link, t: cand(D))
        write_song(self.lib / NAME)
        self.sid = {s["file"]: s["id"] for s in self.client.get("/api/library").json()["songs"]}[NAME]
        (self.root / "Lista").mkdir()
        self.track = Track("Faixa", ["Art"], album="Álbum", duration=100)
        self.pid = review.add(self.root, self.track, "Lista", "Art - Faixa", [cand("eeeeeeeeeee")])
        self.previews.open()

    def post(self, path, **body):
        return self.client.post(path, json=body, headers=SAME_ORIGIN)

    def start(self, kind, id_, video):
        return self.post("/api/preview", kind=kind, id=id_, video_id=video)

    def ready(self, kind, id_, video):
        r = self.start(kind, id_, video)
        assert r.status_code == 200, r.text
        return self.watcher.wait(self.previews, r.json()["id"], "ready")

    def show_options(self):
        assert self.client.get(f"/api/library/song/{self.sid}/audio").status_code == 200


@pytest.fixture
def s(tmp_path, monkeypatch):
    setup = Setup(tmp_path, monkeypatch)
    yield setup
    setup.previews.close()
    setup.manager.close()


# ───────────── só neste computador ─────────────


ROUTES = [
    ("post", "/api/preview", {"kind": "swap", "id": PID_FREE, "video_id": A}),
    ("get", "/api/preview", None),
    ("get", "/api/preview/abc", None),
    ("delete", "/api/preview/abc", None),
    ("get", "/api/preview/audio/abc", None),
]


@pytest.mark.parametrize(("method", "url", "body"), ROUTES)
@pytest.mark.parametrize("mode", ["not_local", "forwarded"])
def test_new_routes_are_refused_outside_this_computer(tmp_path, monkeypatch, method, url, body, mode):
    setup = Setup(tmp_path, monkeypatch, local=mode != "not_local")
    try:
        headers = dict(SAME_ORIGIN)
        if mode == "forwarded":
            headers["x-forwarded-for"] = "203.0.113.9"
        r = setup.client.request(method, url, json=body, headers=headers)
        assert r.status_code == 403
    finally:
        setup.previews.close()
        setup.manager.close()


def test_a_post_from_another_site_is_refused(s):
    s.show_options()
    r = s.client.post("/api/preview", json={"kind": "swap", "id": s.sid, "video_id": A}, headers=FOREIGN)
    assert r.status_code == 403 and s.fetch.calls == []


# ───────────── só opções que o servidor mostrou ─────────────


def test_a_video_never_shown_for_that_song_is_refused(s):
    r = s.start("swap", s.sid, A)  # ainda não mostrou nada
    assert r.status_code == 403 and r.json()["code"] == preview.errors.NOT_ALLOWED
    s.show_options()
    r = s.start("swap", s.sid, NOT_SHOWN)
    assert r.status_code == 403 and r.json()["code"] == preview.errors.NOT_ALLOWED
    assert s.fetch.calls == []


def test_options_shown_by_the_server_can_be_previewed(s):
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    assert snap["video"] == A and snap["audio"]["token"]
    assert s.client.get("/api/preview").json()["id"] == snap["id"]
    assert s.client.get(f"/api/preview/{snap['id']}").json()["state"] == "ready"


def test_search_and_link_results_become_options(s):
    assert s.start("swap", s.sid, C).status_code == 403
    r = s.post(f"/api/library/song/{s.sid}/audio/search", query="algo")
    assert r.status_code == 200
    assert s.start("swap", s.sid, C).status_code == 200
    assert s.start("swap", s.sid, D).status_code == 403
    r = s.post(f"/api/library/song/{s.sid}/audio/link", link="https://youtu.be/ddddddddddd")
    assert r.status_code == 200
    assert s.start("swap", s.sid, D).status_code == 200


def test_pending_item_only_allows_its_own_saved_options(s):
    r = s.start("review", s.pid, "eeeeeeeeeee")  # guardada no arquivo de pendências
    assert r.status_code == 200
    s.watcher.wait(s.previews, r.json()["id"], "ready")
    assert s.start("review", s.pid, A).status_code == 403  # opção de outra música
    assert s.start("review", s.pid, NOT_SHOWN).status_code == 403
    # busca e link da pendência mostram mais opções
    assert s.post(f"/api/review/{s.pid}/search", query="algo").status_code == 200
    assert s.start("review", s.pid, C).status_code == 200
    assert s.post(f"/api/review/{s.pid}/link", link="https://youtu.be/ddddddddddd").status_code == 200
    assert s.start("review", s.pid, D).status_code == 200


def test_the_swap_list_is_not_valid_for_a_pending_item(s):
    s.show_options()
    assert s.start("review", s.pid, A).status_code == 403


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "outro", "id": PID_FREE, "video_id": A},
        {"kind": "swap", "id": "curto", "video_id": A},
        {"kind": "swap", "id": "../" + PID_FREE, "video_id": A},
        {"kind": "swap", "id": PID_FREE.upper(), "video_id": A},
        {"kind": "swap", "id": PID_FREE, "video_id": "curto"},
        {"kind": "swap", "id": PID_FREE, "video_id": "https://www.youtube.com/watch?v=aaaaaaaaaaa"},
        {"kind": "swap", "id": PID_FREE},
    ],
)
def test_invalid_bodies_are_refused(s, body):
    r = s.client.post("/api/preview", json=body, headers=SAME_ORIGIN)
    assert r.status_code in (400, 422) and s.fetch.calls == []


def test_unknown_preview_is_404_and_cancel_works(s):
    assert s.client.get("/api/preview").json() is None
    assert s.client.get("/api/preview/naoexiste").status_code == 404
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    r = s.client.delete(f"/api/preview/{snap['id']}", headers=SAME_ORIGIN)
    assert r.status_code == 200 and r.json() == {"cancelled": True}
    assert s.client.get(f"/api/preview/{snap['id']}").json()["state"] == "cancelled"
    r = s.client.delete(f"/api/preview/{snap['id']}", headers=SAME_ORIGIN)
    assert r.json() == {"cancelled": False}


# ───────────── o áudio ─────────────


def test_token_goes_in_the_path_never_in_the_query(s):
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    token = snap["audio"]["token"]
    assert s.client.get(f"/api/preview/audio/{token}").status_code == 200
    r = s.client.get("/api/preview/audio/", params={"token": token})
    assert r.status_code in (404, 405)
    r = s.client.get("/api/preview/audio/invalido", params={"token": token})
    assert r.status_code == 404 and r.json()["code"] == preview.errors.NOT_FOUND


def test_audio_without_range_has_the_right_headers_and_closes_the_file(s):
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    url = f"/api/preview/audio/{snap['audio']['token']}"
    r = s.client.get(url)
    assert r.status_code == 200 and r.content == AUDIO
    assert r.headers["content-type"] == "audio/mp4"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["accept-ranges"] == "bytes"
    assert s.previews.readers(snap["id"]) == 0


def test_valid_range_is_206_with_the_right_piece(s):
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    url = f"/api/preview/audio/{snap['audio']['token']}"
    r = s.client.get(url, headers={"Range": "bytes=10-19"})
    assert r.status_code == 206 and r.content == AUDIO[10:20]
    assert r.headers["content-range"] == f"bytes 10-19/{len(AUDIO)}"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert s.previews.readers(snap["id"]) == 0


def test_impossible_range_is_416_and_closes_the_file(s):
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    url = f"/api/preview/audio/{snap['audio']['token']}"
    r = s.client.get(url, headers={"Range": f"bytes={len(AUDIO)}-"})
    assert r.status_code == 416
    assert r.headers["content-range"] == f"bytes */{len(AUDIO)}"
    assert s.previews.readers(snap["id"]) == 0


def test_the_file_is_closed_after_every_response(s, monkeypatch):
    opened = []
    real = s.previews.open_audio

    def spy(token):
        f = real(token)
        opened.append(f)
        return f

    monkeypatch.setattr(s.previews, "open_audio", spy)
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    url = f"/api/preview/audio/{snap['audio']['token']}"
    assert s.client.get(url).status_code == 200
    assert s.client.get(url, headers={"Range": "bytes=0-4"}).status_code == 206
    assert s.client.get(url, headers={"Range": f"bytes={len(AUDIO) + 5}-"}).status_code == 416
    assert len(opened) == 3 and all(f.closed for f in opened)


# ───────────── evento, pasta das músicas e ciclo de vida ─────────────


def read_events(setup, headers, publish_preview=True):
    route = next(r for r in setup.client.app.routes if getattr(r, "path", "") == "/api/events")

    async def go():
        async def never_disconnected():
            return False

        request = SimpleNamespace(headers=headers, is_disconnected=never_disconnected)
        response = await route.endpoint(request)
        seen = ""
        try:
            while "event: review" not in seen:  # a conexão terminou de abrir
                seen += await asyncio.wait_for(response.body_iterator.__anext__(), 5)
            if publish_preview:
                setup.manager.publish("preview", {"id": "x", "state": "ready"})
            setup.manager.publish("fim", {"ok": True})
            while "event: fim" not in seen:
                seen += await asyncio.wait_for(response.body_iterator.__anext__(), 5)
        finally:
            await response.body_iterator.aclose()
        return seen

    return asyncio.run(go())


def test_preview_event_reaches_this_computer(s):
    assert "event: preview" in read_events(s, {})


@pytest.mark.parametrize("mode", ["not_local", "forwarded"])
def test_preview_event_never_reaches_who_is_outside(tmp_path, monkeypatch, mode):
    setup = Setup(tmp_path, monkeypatch, local=mode != "not_local")
    try:
        headers = {"x-forwarded-for": "203.0.113.9"} if mode == "forwarded" else {}
        text = read_events(setup, headers)
        assert "event: fim" in text and "event: preview" not in text
    finally:
        setup.previews.close()
        setup.manager.close()


def test_changing_the_music_folder_forgets_the_previews(s, tmp_path):
    folders = SimpleNamespace(save=lambda path: None)
    app = web.create_app(
        s.manager,
        allowed_hosts=["testserver"],
        static_dir=None,
        folders=folders,
        previews=s.previews,
    )
    client = TestClient(app)
    s.show_options()
    assert s.start("swap", s.sid, A).status_code == 200
    novo = tmp_path / "outras"
    novo.mkdir()
    r = client.put("/api/settings/output-dir", json={"path": str(novo)}, headers=SAME_ORIGIN)
    assert r.status_code == 200, r.text
    s.manager.out_root = s.root  # a rota trocou a pasta; a opção continua só valendo se mostrada de novo
    assert s.start("swap", s.sid, A).status_code == 403


def test_lifespan_opens_and_closes_the_previews(tmp_path, monkeypatch):
    setup = Setup(tmp_path, monkeypatch)
    calls = []
    real_open, real_close = setup.previews.open, setup.previews.close
    monkeypatch.setattr(setup.previews, "open", lambda: (calls.append("open"), real_open())[1])
    monkeypatch.setattr(setup.previews, "close", lambda: (calls.append("close"), real_close())[1])
    try:
        with TestClient(setup.app) as client:
            assert calls == ["open"]
            assert client.get("/api/preview").json() is None
        assert calls == ["open", "close"]
    finally:
        setup.manager.close()


def test_startup_survives_a_previews_folder_inside_the_library(tmp_path, monkeypatch, caplog):
    setup = Setup(tmp_path, monkeypatch)
    setup.previews.close()
    dentro = preview.Previews(
        setup.root / "previas",  # dentro da biblioteca: open() recusa
        avoid=lambda: [setup.root],
        fetch=setup.fetch,
        on_change=setup.watcher,
        free_space=lambda path: 10**12,
    )
    app = web.create_app(setup.manager, allowed_hosts=["testserver"], static_dir=None, previews=dentro)
    try:
        with caplog.at_level("WARNING"), TestClient(app) as client:
            assert client.get("/api/health", headers=SAME_ORIGIN).status_code == 200
            assert client.get("/api/preview").json() is None
            r = client.post(
                "/api/preview",
                json={"kind": "review", "id": setup.pid, "video_id": "eeeeeeeeeee"},
                headers=SAME_ORIGIN,
            )
            assert r.status_code == 409
        assert any("prévias" in rec.getMessage() for rec in caplog.records)
    finally:
        dentro.close()
        setup.manager.close()


def test_the_file_is_closed_when_the_client_drops_mid_stream(s, monkeypatch):
    """O cliente some no meio do áudio: o envio falha e o Starlette não roda o `background`. O arquivo
    precisa fechar mesmo assim, sem esperar a coleta de lixo (o teste segura o iterador de propósito)."""
    opened, streams = [], []
    real = s.previews.open_audio

    def spy(token):
        f = real(token)
        stream = f.stream

        def keep(*args, **kwargs):
            it = stream(*args, **kwargs)
            streams.append(it)  # o iterador continua vivo: nada fecha por coleta de lixo
            return it

        f.stream = keep
        opened.append(f)
        return f

    monkeypatch.setattr(s.previews, "open_audio", spy)
    s.show_options()
    snap = s.ready("swap", s.sid, A)
    path = f"/api/preview/audio/{snap['audio']['token']}"

    async def go():
        async def receive():
            await asyncio.Event().wait()  # o cliente não manda mais nada

        async def send(message):
            if message["type"] == "http.response.body":
                raise OSError("cliente desconectou")  # o primeiro pedaço não chega

        scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.4"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [(b"host", b"testserver"), (b"range", b"bytes=0-9")],
            "client": ("127.0.0.1", 50000),
            "server": ("testserver", 80),
        }
        # a resposta é chamada direto: o middleware do app embrulharia o `send`
        route = next(r for r in s.app.routes if getattr(r, "path", "") == "/api/preview/audio/{token}")
        response = route.endpoint(Request(scope), token=snap["audio"]["token"])
        with pytest.raises(ClientDisconnect):
            await asyncio.wait_for(response(scope, receive, send), 5)

    asyncio.run(go())
    assert len(opened) == 1 and streams
    assert opened[0].closed
    assert s.previews.readers(snap["id"]) == 0


@pytest.mark.parametrize("mode", ["not_local", "forwarded"])
@pytest.mark.parametrize(
    ("path", "body", "video"),
    [
        ("search", {"query": "algo"}, C),
        ("link", {"link": "https://youtu.be/ddddddddddd"}, D),
    ],
)
def test_review_search_and_link_from_outside_do_not_fill_the_previews_registry(
    tmp_path, monkeypatch, mode, path, body, video
):
    setup = Setup(tmp_path, monkeypatch, local=mode != "not_local")
    try:
        headers = dict(SAME_ORIGIN)
        if mode == "forwarded":
            headers["x-forwarded-for"] = "203.0.113.9"
        r = setup.client.post(f"/api/review/{setup.pid}/{path}", json=body, headers=headers)
        assert r.status_code == 200  # a busca e o link funcionam como antes
        with pytest.raises(preview.PreviewError) as e:
            setup.previews.start(f"review:{setup.pid}", video)  # nada foi registrado para ouvir
        assert e.value.code == preview.errors.NOT_ALLOWED
    finally:
        setup.previews.close()
        setup.manager.close()


# ───────────── SoundCloud ─────────────

SC_PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"


def test_soundcloud_options_can_be_previewed_with_their_service(s, monkeypatch):
    sound = matcher.Candidate(SC_PATH, "Opção", "TV-FM", 100, False, "review", 0, ["artist"], "soundcloud")
    monkeypatch.setattr(matcher, "from_link", lambda link, t: sound)
    assert s.post(f"/api/review/{s.pid}/link", link=f"https://soundcloud.com/{SC_PATH}").status_code == 200
    # sem o serviço vale o YouTube Music, e o caminho não é dele
    r = s.post("/api/preview", kind="review", id=s.pid, video_id=SC_PATH)
    assert r.status_code == 400 and s.fetch.calls == []
    r = s.post("/api/preview", kind="review", id=s.pid, video_id=SC_PATH, service="soundcloud")
    assert r.status_code == 200, r.text
    snap = s.watcher.wait(s.previews, r.json()["id"], "ready")
    assert snap["video"] == SC_PATH and snap["link"] == f"https://soundcloud.com/{SC_PATH}"
    assert s.fetch.calls == [SC_PATH]


def test_soundcloud_preview_errors_name_soundcloud(s, monkeypatch):
    sound = matcher.Candidate(SC_PATH, "Opção", "TV-FM", 100, False, "review", 0, ["artist"], "soundcloud")
    monkeypatch.setattr(matcher, "from_link", lambda link, t: sound)
    s.post(f"/api/review/{s.pid}/link", link=f"https://soundcloud.com/{SC_PATH}")
    s.fetch.error[SC_PATH] = preview.errors.TOO_LONG
    r = s.post("/api/preview", kind="review", id=s.pid, video_id=SC_PATH, service="soundcloud")
    snap = s.watcher.wait(s.previews, r.json()["id"], "error")
    assert "SoundCloud" in snap["message"] and "YouTube" not in snap["message"]
