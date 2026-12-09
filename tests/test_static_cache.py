"""Cache da interface compilada: depois de atualizar, a janela não pode reaproveitar o index.html antigo."""

from __future__ import annotations

from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport import desktop
from trackport.jobs import JobManager
from trackport.web import app as web


def make_client(tmp_path):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text('<script src="/assets/index-AbC123.js"></script>', encoding="utf-8")
    (static / "assets" / "index-AbC123.js").write_text("console.log(1)", encoding="utf-8")
    (static / "manifest.webmanifest").write_text("{}", encoding="utf-8")
    resolver = lambda link: collection()  # noqa: E731
    m = JobManager(tmp_path / "out", resolver=resolver, download=fake_download, workers=1)
    app = web.create_app(m, allowed_hosts=["testserver"], static_dir=static, resolver=resolver)
    return TestClient(app)


def test_index_is_always_revalidated(tmp_path):
    client = make_client(tmp_path)
    for path in ("/", "/?desktop=1&v=9.9.9", "/index.html", "/manifest.webmanifest"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers["cache-control"] == "no-cache", path


def test_index_revalidation_answers_304_with_the_same_rule(tmp_path):
    client = make_client(tmp_path)
    etag = client.get("/").headers["etag"]
    r = client.get("/", headers={"if-none-match": etag})
    assert r.status_code == 304
    assert r.headers["cache-control"] == "no-cache"


def test_hashed_assets_are_immutable(tmp_path):
    client = make_client(tmp_path)
    r = client.get("/assets/index-AbC123.js")
    assert r.status_code == 200
    assert r.headers["cache-control"] == web.IMMUTABLE


def test_window_url_changes_with_the_version():
    base = "http://127.0.0.1:8765"
    assert desktop.page_url(base, "0.3.3") == f"{base}/?desktop=1&v=0.3.3"
    assert desktop.page_url(base, "0.3.3") != desktop.page_url(base, "0.3.4")
