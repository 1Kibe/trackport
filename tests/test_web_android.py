"""Modo Android do servidor: todo pedido precisa do token da abertura, e as rotas que só fazem
sentido no computador (abrir pasta, seletor de pastas, sessão do YouTube pelo navegador) somem."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from test_jobs import collection, fake_download
from test_library import mp3
from trackport import folders, library, swap, trash
from trackport.folders import FolderSettings
from trackport.jobs import JobManager
from trackport.web import app as web
from trackport.web import server
from trackport.youtube_settings import YouTubeSettings

TOKEN = "0f" * 32  # 32 bytes em hexadecimal, como o que a casca gera a cada abertura
WITH_COOKIE = {"cookie": f"trackport_token={TOKEN}"}
WITH_HEADER = {"x-trackport-token": TOKEN}
SAME_ORIGIN = {"origin": "http://testserver"}
AUTH = {**WITH_COOKIE, **SAME_ORIGIN}
REFUSED = {"detail": "token ausente ou inválido"}


def resolver(link, **kw):
    return collection()


def make_client(tmp_path: Path, *, token: str | None = TOKEN, android: bool = True, static_dir=None):
    m = JobManager(tmp_path / "musicas", resolver=resolver, download=fake_download, workers=2)
    app = web.create_app(
        m,
        allowed_hosts=["testserver"],
        static_dir=static_dir,
        resolver=resolver,
        folders=FolderSettings(tmp_path / "cfg"),
        youtube=YouTubeSettings(tmp_path / "cfg"),
        token=token,
        android=android,
    )
    return TestClient(app), m


def built_ui(tmp_path: Path) -> Path:
    """Interface compilada de mentira: index.html e um arquivo estático."""
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>TrackPort</title>", encoding="utf-8")
    (static / "assets" / "app.js").write_text("console.log('ok')", encoding="utf-8")
    return static


def song_id(c: TestClient, title: str) -> str:
    songs = c.get("/api/library", headers=WITH_COOKIE).json()["songs"]
    return next(s["id"] for s in songs if s["title"] == title)


def test_token_required_everywhere(tmp_path):
    c, m = make_client(tmp_path, static_dir=built_ui(tmp_path))
    mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach")
    sid = song_id(c, "Air")
    for path in ("/api/health", "/", "/index.html", "/assets/app.js", "/api/events", "/api/library"):
        r = c.get(path)
        assert (r.status_code, r.json()) == (403, REFUSED), path
    for path in ("/api/library/audio/x", f"/api/library/audio/{sid}", f"/api/library/cover/{sid}"):
        r = c.get(path, headers={"range": "bytes=0-1"})
        assert (r.status_code, r.json()) == (403, REFUSED), path

    r = c.post("/api/jobs", json={"link": "x"}, headers=SAME_ORIGIN)
    assert (r.status_code, r.json()) == (403, REFUSED) and m.list_jobs() == []
    # o token vem antes de tudo: antes da conferência de origem, do Host e das rotas
    r = c.post("/api/jobs", json={"link": "x"}, headers={"origin": "http://evil.example"})
    assert (r.status_code, r.json()) == (403, REFUSED)
    assert c.get("/api/health", headers={"host": "evil.example"}).json() == REFUSED
    assert c.options("/api/jobs").status_code == 403


def test_token_wrong_or_in_query_rejected(tmp_path):
    c, _ = make_client(tmp_path, static_dir=built_ui(tmp_path))
    wrong = TOKEN[:-1] + "0"
    refused = [
        {"cookie": f"trackport_token={wrong}"},
        {"x-trackport-token": wrong},
        {"cookie": "trackport_token="},
        {"x-trackport-token": ""},
        {"cookie": f"outro_nome={TOKEN}"},
        {"authorization": f"Bearer {TOKEN}"},
        {"cookie": f"trackport_token={TOKEN[:32]}"},
        # bytes fora do ASCII: recusa sem estourar (compare_digest não aceita str não ASCII)
        {"cookie": b"trackport_token=\xe9" + TOKEN.encode()},
        {"x-trackport-token": b"\xe9" + TOKEN.encode()},
    ]
    for headers in refused:
        r = c.get("/api/health", headers=headers)
        assert (r.status_code, r.json()) == (403, REFUSED), headers
    # na query string nunca vale: ela vaza para históricos e registros
    for path in (f"/api/health?trackport_token={TOKEN}", f"/?trackport_token={TOKEN}"):
        assert c.get(path).status_code == 403, path


def test_token_cookie_and_header_accepted(tmp_path):
    c, m = make_client(tmp_path, static_dir=built_ui(tmp_path))
    for headers in (WITH_COOKIE, WITH_HEADER, {"cookie": f"tema=escuro; trackport_token={TOKEN}"}):
        r = c.get("/api/health", headers=headers)
        assert r.status_code == 200 and r.json()["status"] == "ok", headers
        assert r.headers["x-frame-options"] == "DENY"  # cabeçalhos de segurança de sempre
    assert "<title>TrackPort</title>" in c.get("/", headers=WITH_COOKIE).text
    assert c.get("/assets/app.js", headers=WITH_HEADER).status_code == 200

    song = mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach")
    song.write_bytes(song.read_bytes() + b"\xff" * 64)  # "áudio" depois das tags
    part = c.get(f"/api/library/audio/{song_id(c, 'Air')}", headers={**WITH_COOKIE, "range": "bytes=0-1"})
    assert part.status_code == 206 and part.content == song.read_bytes()[:2]

    r = c.post("/api/jobs", json={"link": "x"}, headers=AUTH)
    assert r.status_code == 201 and m.wait(r.json()["id"], 5)
    # com o token, a conferência de origem continua valendo
    r = c.post("/api/jobs", json={"link": "x"}, headers={**WITH_COOKIE, "origin": "http://evil.example"})
    assert r.status_code == 403 and r.json()["detail"] == "origem não permitida"


def test_websocket_without_token_closed(tmp_path):
    c, _ = make_client(tmp_path)
    with pytest.raises(WebSocketDisconnect) as closed, c.websocket_connect("/api/events"):
        pass
    assert closed.value.code == 1008


def desktop_only_calls(c: TestClient, job_id: str) -> list[int]:
    return [
        c.post("/api/settings/pick-folder", headers=AUTH).status_code,
        c.post(f"/api/jobs/{job_id}/open-folder", headers=AUTH).status_code,
        c.post("/api/library/open", json={}, headers=AUTH).status_code,
        c.put("/api/settings/youtube", json={"browser": "firefox"}, headers=AUTH).status_code,
    ]


def test_android_health_flag_and_hidden_routes(tmp_path, monkeypatch):
    opened, picked = [], []
    monkeypatch.setattr(web, "_open_folder", opened.append)
    monkeypatch.setattr(folders, "_picker", lambda start: picked.append(start) or str(start))

    c, m = make_client(tmp_path / "android")
    assert c.get("/api/health", headers=WITH_COOKIE).json()["android"] is True
    job = c.post("/api/jobs", json={"link": "x"}, headers=AUTH).json()
    assert m.wait(job["id"], 5)
    assert desktop_only_calls(c, job["id"]) == [404, 404, 404, 404]
    assert c.post("/api/library/open", headers=AUTH).status_code == 404  # sem corpo: 404, não 422
    assert opened == [] and picked == []
    assert YouTubeSettings(tmp_path / "android" / "cfg").browser() is None

    # as mesmas chamadas, fora do modo Android, funcionam (o 404 acima não é por acaso)
    c, m = make_client(tmp_path / "desktop", android=False)
    assert "android" not in c.get("/api/health", headers=WITH_COOKIE).json()
    job = c.post("/api/jobs", json={"link": "x"}, headers=AUTH).json()
    assert m.wait(job["id"], 5)
    assert desktop_only_calls(c, job["id"]) == [200, 200, 200, 200]
    assert len(opened) == 2 and len(picked) == 1


def test_android_hides_trash_safety_and_old_audios(tmp_path, monkeypatch):
    """As pastas existem e mesmo assim, no celular, não há explorador para abri-las."""
    opened = []
    monkeypatch.setattr(web, "_open_folder", opened.append)
    for android in (True, False):
        c, m = make_client(tmp_path / str(android), android=android)
        root = Path(m.out_root)
        (root / trash.SAFETY_DIR).mkdir(parents=True)
        swap.old_audios_dir(root).mkdir(parents=True)
        codes = [
            c.post(p, headers=AUTH).status_code
            for p in ("/api/library/open-trash-safety", "/api/library/open-old-audios")
        ]
        assert codes == ([404, 404] if android else [200, 200])
    assert len(opened) == 2  # só fora do modo Android


def test_refresh_download_limits(tmp_path):
    """Sem Field(max_length) em lista (o pydantic 1 do Android recusa): o validador faz os dois limites."""
    c, _ = make_client(tmp_path)
    assert c.post("/api/refresh/download", json={"names": ["x"] * 1001}, headers=AUTH).status_code == 422
    assert c.post("/api/refresh/download", json={"names": ["x" * 256]}, headers=AUTH).status_code == 422


def test_desktop_unchanged_without_token(tmp_path):
    c, _ = make_client(tmp_path, token=None, android=False, static_dir=built_ui(tmp_path))
    r = c.get("/api/health")
    assert r.status_code == 200 and "android" not in r.json()
    assert c.get("/").status_code == 200


def test_android_and_empty_token_refused_at_startup(tmp_path):
    with pytest.raises(ValueError, match="token"):
        make_client(tmp_path, token=None)  # modo Android sem token
    with pytest.raises(ValueError, match="token"):
        make_client(tmp_path, token="", android=False)  # token vazio bateria com cookie vazio


def test_prepare_android_mode(tmp_path, monkeypatch):
    monkeypatch.setattr("trackport.web.build.ensure_built", lambda: True)
    out, data = tmp_path / "musicas", tmp_path / "dados"
    out.mkdir()
    data.mkdir()

    p = server.prepare(out=out, port=0, android=True, token=TOKEN, data_dir=data)
    assert p.manager.playlist_copies is False  # sem link físico no Android: playlists pelo .m3u8
    c = TestClient(p.app, base_url="http://127.0.0.1")
    assert c.get("/api/health").status_code == 403
    assert c.get("/api/health", headers=WITH_COOKIE).json()["android"] is True
    assert c.get("/api/spotify", headers=WITH_COOKIE).status_code == 404  # a API do Spotify saiu
    new = tmp_path / "outra pasta"
    r = c.put(
        "/api/settings/output-dir",
        json={"path": str(new)},
        headers={**WITH_COOKIE, "origin": "http://127.0.0.1"},
    )
    assert r.status_code == 404 and FolderSettings(data).saved() is None  # no celular a pasta é fixa

    # sem android nem token (desktop), com data_dir: as configurações também ficam lá
    p = server.prepare(out=out, port=0, data_dir=data)
    assert p.manager.playlist_copies is True
    c = TestClient(p.app, base_url="http://127.0.0.1")
    r = c.put("/api/settings/youtube", json={"browser": "firefox"}, headers={"origin": "http://127.0.0.1"})
    assert r.status_code == 200 and YouTubeSettings(data).browser() == "firefox"
    r = c.put("/api/settings/output-dir", json={"path": str(new)}, headers={"origin": "http://127.0.0.1"})
    assert r.status_code == 200 and FolderSettings(data).saved() == new.resolve()


def test_android_music_folder_is_fixed(tmp_path):
    """A casca escolhe a pasta a cada abertura: mudar pelos Ajustes não valeria e "Voltar para o
    padrão" levaria as músicas para a pasta interna do app, que nenhum outro app enxerga."""
    c_android = None
    for android in (True, False):
        c, m = make_client(tmp_path / str(android), android=android)
        c_android = c_android or c
        s = c.get("/api/settings", headers=WITH_COOKIE).json()
        assert s["output_dir"] == str(Path(m.out_root).resolve())
        assert s["output_editable"] is not android
        assert (s["default_output_dir"] == "") is android
        assert s["can_pick_folder"] is False or not android
        r = c.put("/api/settings/output-dir", json={"path": str(tmp_path / "outra")}, headers=AUTH)
        assert (r.status_code == 404) is android
    # "Voltar para o padrão" (sem caminho) também some; no desktop ele usaria a pasta real de Músicas
    r = c_android.put("/api/settings/output-dir", json={"path": None}, headers=AUTH)
    assert r.status_code == 404
