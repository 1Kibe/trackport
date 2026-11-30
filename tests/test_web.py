from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport.jobs import JobManager
from trackport.web import app as web
from trackport.web.server import allowed_hosts_for, is_loopback, pick_port

SAME_ORIGIN = {"origin": "http://testserver"}


def make_client(tmp_path: Path, *, resolver=None, local: bool = True):
    resolver = resolver or (lambda link: collection())
    m = JobManager(tmp_path, resolver=resolver, download=fake_download, workers=2)
    app = web.create_app(m, allowed_hosts=["testserver"], local=local, static_dir=None, resolver=resolver)
    return TestClient(app), m


def test_health_and_security_headers(tmp_path):
    client, _ = make_client(tmp_path)
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert (
        body["status"] == "ok"
        and body["local"] is True
        and set(body["dependencies"]) == {"ffmpeg", "js_runtime"}
    )
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in r.headers["content-security-policy"]


def test_placeholder_page_without_build(tmp_path):
    client, _ = make_client(tmp_path)
    r = client.get("/")
    assert r.status_code == 200 and "TrackPort está rodando" in r.text


def test_rejects_unknown_host(tmp_path):
    client, _ = make_client(tmp_path)
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400


@pytest.mark.parametrize(
    "headers", [{"origin": "http://evil.example"}, {"origin": "null"}, {"sec-fetch-site": "cross-site"}]
)
def test_rejects_cross_origin_writes(tmp_path, headers):
    client, m = make_client(tmp_path)
    r = client.post("/api/jobs", json={"link": "x"}, headers=headers)
    assert r.status_code == 403 and m.list_jobs() == []


def test_resolve_preview(tmp_path):
    client, _ = make_client(tmp_path)
    r = client.post("/api/resolve", json={"link": "https://open.spotify.com/playlist/x"}, headers=SAME_ORIGIN)
    assert r.status_code == 200
    assert r.json()["name"] == "Minha Lista" and len(r.json()["tracks"]) == 3


def test_resolve_errors(tmp_path):
    def bad_link(link):
        raise ValueError("Link não reconhecido: x")

    client, _ = make_client(tmp_path, resolver=bad_link)
    r = client.post("/api/resolve", json={"link": "x"})
    assert r.status_code == 400 and "não reconhecido" in r.json()["detail"]

    def offline(link):
        raise ConnectionError("sem rede")

    client, _ = make_client(tmp_path, resolver=offline)
    assert client.post("/api/resolve", json={"link": "x"}).status_code == 502
    assert client.post("/api/resolve", json={"link": ""}).status_code == 422


LIKED_MESSAGE = "As Músicas Curtidas são privadas. Cole a lista das suas músicas para baixar."


def test_liked_link_answers_400_with_the_message(tmp_path):
    from trackport.sources import resolve

    client, _ = make_client(tmp_path, resolver=resolve)
    for route in ("/api/resolve", "/api/playlists/check"):
        r = client.post(route, json={"link": "liked"}, headers=SAME_ORIGIN)
        assert r.status_code == 400 and r.json()["detail"] == LIKED_MESSAGE


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/spotify"),
        ("put", "/api/spotify/credentials"),
        ("delete", "/api/spotify/credentials"),
        ("post", "/api/spotify/login"),
        ("delete", "/api/spotify/login"),
    ],
)
def test_spotify_routes_are_gone(tmp_path, method, path):
    client, _ = make_client(tmp_path)
    r = getattr(client, method)(path, headers=SAME_ORIGIN)
    assert r.status_code in (404, 405)


@pytest.mark.parametrize("route", ["/api/resolve", "/api/playlists/check"])
def test_unexpected_error_keeps_its_text_private(tmp_path, route):
    def broken(link):
        raise RuntimeError("detalhe interno")

    client, _ = make_client(tmp_path, resolver=broken)
    r = client.post(route, json={"link": "https://open.spotify.com/playlist/x"})
    assert r.status_code == 502 and r.json()["detail"] == "não consegui ler o link: RuntimeError"


def test_job_lifecycle(tmp_path):
    client, m = make_client(tmp_path)
    r = client.post("/api/jobs", json={"link": "https://open.spotify.com/playlist/x"}, headers=SAME_ORIGIN)
    assert r.status_code == 201
    job_id = r.json()["id"]
    assert m.wait(job_id, 5)
    job = client.get(f"/api/jobs/{job_id}").json()
    assert job["status"] == "done" and [t["status"] for t in job["tracks"]] == ["done", "done", "not_found"]
    assert client.get("/api/jobs").json()[0]["id"] == job_id
    assert client.post(f"/api/jobs/{job_id}/pause").status_code == 409
    assert client.post(f"/api/jobs/{job_id}/cancel").status_code == 409
    assert client.delete(f"/api/jobs/{job_id}").status_code == 204
    assert client.get(f"/api/jobs/{job_id}").status_code == 404
    assert client.post("/api/jobs/nao-existe/resume").status_code == 404


def test_open_folder(tmp_path, monkeypatch):
    opened = []
    monkeypatch.setattr(web, "_open_folder", opened.append)
    client, m = make_client(tmp_path)
    job_id = client.post("/api/jobs", json={"link": "x"}).json()["id"]
    assert m.wait(job_id, 5)
    assert client.post(f"/api/jobs/{job_id}/open-folder").status_code == 200
    assert opened == [(tmp_path / "Minha Lista").resolve()]

    remote, m2 = make_client(tmp_path, local=False)
    job_id = remote.post("/api/jobs", json={"link": "x"}).json()["id"]
    assert m2.wait(job_id, 5)
    assert remote.post(f"/api/jobs/{job_id}/open-folder").status_code == 403


def test_settings(tmp_path):
    client, _ = make_client(tmp_path)
    s = client.get("/api/settings").json()
    assert s["output_dir"] == str(tmp_path.resolve()) and s["workers"] == 2
    assert "spotify" not in s


def test_sse_format():
    msg = web.sse("track", {"título": "Clair de lune"})
    assert msg.startswith("event: track\ndata: ") and msg.endswith("\n\n")
    assert json.loads(msg.split("data: ", 1)[1]) == {"título": "Clair de lune"}


def test_server_helpers():
    assert is_loopback("127.0.0.1") and is_loopback("localhost") and is_loopback("[::1]")
    assert not is_loopback("0.0.0.0") and not is_loopback("192.168.0.10")
    assert "localhost" in allowed_hosts_for("127.0.0.1", [])
    assert allowed_hosts_for("192.168.0.10", [])[0] == "192.168.0.10"
    hosts = allowed_hosts_for("0.0.0.0", ["casa.local"])
    assert "casa.local" in hosts and "*" not in hosts
    port = pick_port("127.0.0.1", 0)
    assert 0 < port < 65536


@pytest.mark.parametrize("host", ["0.0.0.0", "::"])
def test_network_mode_requires_allow_host(host):
    """Sem --allow-host, aceitar qualquer Host abriria a API para DNS rebinding."""
    with pytest.raises(ValueError, match="--allow-host"):
        allowed_hosts_for(host, [])


def test_serve_refuses_network_mode_without_allow_host(tmp_path, capsys):
    from trackport.web.server import serve

    assert serve(out=tmp_path, host="0.0.0.0", open_browser=False) == 2
    assert "--allow-host" in capsys.readouterr().err


class Done:
    def __init__(self, code: int = 0):
        self.returncode = code


def test_ensure_built_skips_when_already_built(tmp_path):
    from trackport.web.build import ensure_built

    (tmp_path / "index.html").write_text("ok")
    assert ensure_built(
        static_dir=tmp_path, web_dir=tmp_path / "web", run=lambda *a, **k: pytest.fail("rodou")
    )


def test_ensure_built_runs_npm_when_missing(tmp_path, monkeypatch):
    from trackport.web import build

    static, web_dir = tmp_path / "static", tmp_path / "web"
    web_dir.mkdir()
    (web_dir / "package.json").write_text("{}")
    (web_dir / "package-lock.json").write_text("{}")
    monkeypatch.setattr(build.shutil, "which", lambda name: "/usr/bin/npm")
    calls = []

    def fake_run(args, cwd):
        calls.append(args[1:3])
        if args[1:3] == ["run", "build"]:
            # as telas saem numa pasta à parte, indicada ao Vite, e só depois vão para static/
            out = cwd / args[args.index("--outDir") + 1]
            out.mkdir(parents=True)
            (out / "index.html").write_text("ok")
        return Done()

    assert build.ensure_built(static_dir=static, web_dir=web_dir, run=fake_run)
    assert calls == [["ci", "--no-fund"], ["run", "build"]]


def test_ensure_built_without_npm_or_on_failure(tmp_path, monkeypatch):
    from trackport.web import build

    web_dir = tmp_path / "web"
    web_dir.mkdir()
    (web_dir / "package.json").write_text("{}")
    monkeypatch.setattr(build.shutil, "which", lambda name: None)
    assert not build.ensure_built(static_dir=tmp_path / "s", web_dir=web_dir, run=lambda *a, **k: Done())
    monkeypatch.setattr(build.shutil, "which", lambda name: "npm")
    assert not build.ensure_built(static_dir=tmp_path / "s", web_dir=web_dir, run=lambda *a, **k: Done(1))


def test_library_sync_waits_for_an_interrupted_swap_to_be_undone(tmp_path, monkeypatch):
    import threading
    import time

    from trackport import library, swap
    from trackport.web import build, server

    order: list[str] = []
    done = threading.Event()

    def recovered(root):
        time.sleep(0.05)
        order.append("recuperação")

    def sync(root):
        order.append("biblioteca")
        done.set()

    monkeypatch.setattr(build, "ensure_built", lambda: True)
    monkeypatch.setattr(server, "pick_port", lambda host, port: port)
    monkeypatch.setattr(swap, "ensure_recovered", recovered)
    monkeypatch.setattr(library, "sync", sync)
    prepared = server.prepare(out=tmp_path)
    try:
        assert done.wait(5) and order == ["recuperação", "biblioteca"]
    finally:
        prepared.manager.close()
