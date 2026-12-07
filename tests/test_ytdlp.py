"""Opções do yt-dlp e runtime JavaScript."""

from __future__ import annotations

import shutil

import pytest

from trackport import ytdlp
from trackport.web import app as webapp


@pytest.fixture(autouse=True)
def _reset_quickjs():
    ytdlp.use_quickjs(None)
    yield
    ytdlp.use_quickjs(None)


def test_options_without_quickjs_unchanged():
    assert ytdlp.options()["js_runtimes"] == {rt: {} for rt in ("deno", "node", "bun")}


def test_options_include_quickjs_path():
    ytdlp.use_quickjs("/x/qjs")
    runtimes = ytdlp.options()["js_runtimes"]
    assert runtimes["quickjs"] == {"path": "/x/qjs"}
    assert all(rt in runtimes for rt in ("deno", "node", "bun"))


def test_use_quickjs_none_restores_default():
    ytdlp.use_quickjs("/x/qjs")
    ytdlp.use_quickjs(None)
    assert "quickjs" not in ytdlp.options()["js_runtimes"]


def test_dependencies_reports_quickjs(monkeypatch, tmp_path):
    qjs = tmp_path / "qjs"
    qjs.write_text("")
    monkeypatch.setattr(shutil, "which", lambda name: None)
    ytdlp.use_quickjs(str(qjs))
    assert webapp.dependencies()["js_runtime"] == "quickjs"


def test_dependencies_ignores_missing_quickjs_file(monkeypatch, tmp_path):
    monkeypatch.setattr(shutil, "which", lambda name: None)
    ytdlp.use_quickjs(str(tmp_path / "nao-existe"))
    assert webapp.dependencies()["js_runtime"] is None
