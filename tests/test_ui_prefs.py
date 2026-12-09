"""Preferências da interface guardadas no servidor: voltam mesmo quando a porta (e o localStorage) muda."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport import uiprefs
from trackport.jobs import JobManager
from trackport.uiprefs import UiPrefs
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}


def client(tmp_path, *, local=True, prefs=True, token=None):
    m = JobManager(tmp_path / "out", resolver=lambda link: collection(), download=fake_download, workers=1)
    store = UiPrefs(tmp_path / "dados") if prefs else None
    app = web.create_app(
        m, allowed_hosts=["testserver"], local=local, static_dir=None, ui_prefs=store, token=token
    )
    return TestClient(app), store


def put(c, changes, headers=SAME_ORIGIN):
    return c.put("/api/ui-prefs", json={"changes": changes}, headers=headers)


def test_saved_prefs_come_back_in_a_new_server(tmp_path):
    c, _ = client(tmp_path)
    assert c.get("/api/ui-prefs").json() == {"prefs": {}}
    r = put(c, {"trackport-theme": "light", "trackport:volume": "0.4"})
    assert r.status_code == 204
    # outra abertura do app (no Android, outra porta): o mesmo arquivo na pasta de dados
    c2, _ = client(tmp_path)
    assert c2.get("/api/ui-prefs").json()["prefs"] == {"trackport-theme": "light", "trackport:volume": "0.4"}


def test_none_removes_a_key_and_the_rest_stays(tmp_path):
    c, store = client(tmp_path)
    put(c, {"trackport-theme": "light", "trackport.menu": "rail"})
    assert put(c, {"trackport-theme": None, "trackport:side-card": "0"}).status_code == 204
    assert store.load() == {"trackport.menu": "rail", "trackport:side-card": "0"}


@pytest.mark.parametrize(
    "changes",
    [
        {"tema": "light"},  # sem o prefixo da interface
        {"trackport-": "x"},
        {"trackport-../../x": "x"},
        {"trackport-theme": "x" * (uiprefs.MAX_VALUE + 1)},
        {"trackport-theme": 3},
    ],
)
def test_bad_changes_are_refused_and_nothing_is_written(tmp_path, changes):
    c, store = client(tmp_path)
    put(c, {"trackport-theme": "dark"})
    assert put(c, {"trackport:volume": "0.5", **changes}).status_code == 422
    assert store.load() == {"trackport-theme": "dark"}


def test_total_size_has_a_limit(tmp_path):
    c, store = client(tmp_path)
    big = "x" * (uiprefs.MAX_VALUE - 100)  # sobra espaço para as chaves: cabem MAX_TOTAL // MAX_VALUE
    keys = [f"trackport-bg-custom-{i}" for i in range(uiprefs.MAX_TOTAL // uiprefs.MAX_VALUE + 1)]
    for key in keys[:-1]:
        assert put(c, {key: big}).status_code == 204
    assert put(c, {keys[-1]: big}).status_code == 422
    assert keys[-1] not in store.load()


def test_too_many_keys_in_one_request(tmp_path):
    c, _ = client(tmp_path)
    many = {f"trackport-k{i}": "1" for i in range(uiprefs.MAX_KEYS + 1)}
    assert put(c, many).status_code == 422


def test_body_size_is_refused_before_reading_it_all(tmp_path):
    c, store = client(tmp_path)
    huge = json.dumps({"changes": {"trackport-theme": "x" * web.UI_PREFS_BODY_MAX}})
    r = c.put("/api/ui-prefs", content=huge, headers={**SAME_ORIGIN, "content-type": "application/json"})
    assert r.status_code == 413
    assert store.load() == {}


@pytest.mark.parametrize("raw", [b"{quebrado", b"[]", b'{"changes": []}', b'{"outra": {}}', b"\xff"])
def test_malformed_body(tmp_path, raw):
    c, store = client(tmp_path)
    r = c.put("/api/ui-prefs", content=raw, headers=SAME_ORIGIN)
    assert r.status_code == 422
    assert store.load() == {}


def test_only_from_this_computer(tmp_path):
    c, _ = client(tmp_path, local=False)
    assert c.get("/api/ui-prefs").status_code == 403
    assert put(c, {"trackport-theme": "light"}).status_code == 403
    c, store = client(tmp_path)
    forwarded = {**SAME_ORIGIN, "x-forwarded-for": "10.0.0.9"}
    assert c.get("/api/ui-prefs", headers=forwarded).status_code == 403
    assert put(c, {"trackport-theme": "light"}, headers=forwarded).status_code == 403
    assert store.load() == {}


def test_other_site_cannot_write(tmp_path):
    c, store = client(tmp_path)
    assert put(c, {"trackport-theme": "light"}, headers={"origin": "https://example.com"}).status_code == 403
    assert put(c, {"trackport-theme": "light"}, headers={"sec-fetch-site": "cross-site"}).status_code == 403
    assert store.load() == {}


def test_token_is_required_in_the_app(tmp_path):
    c, _ = client(tmp_path, token="segredo")
    assert c.get("/api/ui-prefs").status_code == 403
    assert put(c, {"trackport-theme": "light"}).status_code == 403
    ok = {**SAME_ORIGIN, "x-trackport-token": "segredo"}
    assert put(c, {"trackport-theme": "light"}, headers=ok).status_code == 204
    assert c.get("/api/ui-prefs", headers=ok).json()["prefs"] == {"trackport-theme": "light"}


def test_without_a_store_the_route_says_so(tmp_path):
    c, _ = client(tmp_path, prefs=False)
    assert c.get("/api/ui-prefs").status_code == 404
    assert put(c, {"trackport-theme": "light"}).status_code == 404


def test_hand_edited_file_keeps_only_valid_entries(tmp_path):
    store = UiPrefs(tmp_path)
    store.file.write_text(
        json.dumps({"trackport-theme": "light", "outra": "x", "trackport:volume": 1}), encoding="utf-8"
    )
    assert store.load() == {"trackport-theme": "light"}
    store.file.write_text("{quebrado", encoding="utf-8")
    assert store.load() == {}
    store.file.write_text("[]", encoding="utf-8")
    assert store.load() == {}


def test_write_replaces_the_file_whole(tmp_path):
    store = UiPrefs(tmp_path)
    store.update({"trackport-theme": "light"})
    store.update({"trackport:volume": "0.3"})
    assert json.loads(store.file.read_text(encoding="utf-8")) == {
        "trackport-theme": "light",
        "trackport:volume": "0.3",
    }
    assert not store.file.with_name(uiprefs.FILE_NAME + ".tmp").exists()
