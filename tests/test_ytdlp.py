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
    monkeypatch.setattr(shutil, "which", lambda name, path=None: None)
    ytdlp.use_quickjs(str(qjs))
    assert webapp.dependencies()["js_runtime"] == "quickjs"


def test_dependencies_ignores_missing_quickjs_file(monkeypatch, tmp_path):
    monkeypatch.setattr(shutil, "which", lambda name, path=None: None)
    ytdlp.use_quickjs(str(tmp_path / "nao-existe"))
    assert webapp.dependencies()["js_runtime"] is None


def _fake_exe(folder, name):
    folder.mkdir(parents=True, exist_ok=True)
    for f in (folder / name, folder / f"{name}.exe"):
        f.write_text("")
        f.chmod(0o755)


def test_js_runtime_found_next_to_python(monkeypatch, tmp_path):
    # o Deno do PyPI fica na pasta de scripts do ambiente do TrackPort, fora do PATH
    scripts = tmp_path / "scripts"
    _fake_exe(scripts, "deno")
    monkeypatch.setenv("PATH", str(tmp_path / "vazio"))
    monkeypatch.setattr(ytdlp.sysconfig, "get_path", lambda name: str(scripts))
    assert ytdlp.find_js_runtime() == "deno"
    assert webapp.dependencies()["js_runtime"] == "deno"


def test_js_runtime_follows_order_across_path(monkeypatch, tmp_path):
    _fake_exe(tmp_path / "bin", "node")
    _fake_exe(tmp_path / "scripts", "bun")
    monkeypatch.setenv("PATH", str(tmp_path / "bin"))
    monkeypatch.setattr(ytdlp.sysconfig, "get_path", lambda name: str(tmp_path / "scripts"))
    assert ytdlp.find_js_runtime() == "node"


def test_js_runtime_none(monkeypatch, tmp_path):
    monkeypatch.setenv("PATH", str(tmp_path / "vazio"))
    monkeypatch.setattr(ytdlp.sysconfig, "get_path", lambda name: str(tmp_path / "vazio"))
    assert ytdlp.find_js_runtime() is None


def test_no_js_keeps_the_other_options():
    opts = ytdlp.options(
        format="bestaudio/best", extractor_args={"youtube": {"lang": ["pt"]}, "x": {"y": ["z"]}}
    )
    fast = ytdlp.no_js(opts)
    assert fast["format"] == ytdlp.NO_JS_FORMAT
    assert fast["extractor_args"]["youtube"] == {"lang": ["pt"], "player_client": list(ytdlp.NO_JS_CLIENTS)}
    assert fast["extractor_args"]["x"] == {"y": ["z"]} and fast["js_runtimes"] == opts["js_runtimes"]
    # as opções de antes ficam como estavam: a reserva usa elas
    assert opts["format"] == "bestaudio/best" and "player_client" not in opts["extractor_args"]["youtube"]
