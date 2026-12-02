from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from unittest import mock

import pytest

from trackport import cli
from trackport.utils import find_key, load_dotenv, safe_name

SRC = Path(__file__).resolve().parent.parent / "src"


def test_safe_name():
    assert safe_name('AC/DC: "Back" <In> Black?.') == "AC_DC_ _Back_ _In_ Black_"
    assert safe_name("   ") == "sem_nome"
    assert len(safe_name("a" * 300)) == 120


def test_find_key():
    assert find_key({"a": [{"b": {"entity": 1}}]}, "entity") == 1
    assert find_key({"a": 1}, "x") is None


def test_load_dotenv_does_not_override(tmp_path):
    env = tmp_path / ".env"
    env.write_text("# comentário\nTP_A='1'\nTP_B=2\nlixo\n", encoding="utf-8")
    with mock.patch.dict(os.environ, {"TP_B": "keep"}):
        load_dotenv(env)
        assert os.environ["TP_A"] == "1" and os.environ["TP_B"] == "keep"


def test_redirected_output_does_not_crash_on_unicode():
    """No Windows a saída redirecionada usa cp1252 e quebrava no ▶."""
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONIOENCODING", "PYTHONUTF8")}
    env["PYTHONPATH"] = str(SRC)
    code = "from trackport.utils import utf8_console; utf8_console(); print('▶ ✔ — ok')"
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, env=env)
    assert r.returncode == 0, r.stderr
    assert "▶ ✔ — ok" in r.stdout.decode("utf-8")


def test_cli_removes_old_spotify_files_on_start(monkeypatch, tmp_path, capsys):
    from trackport.models import Collection, Track

    cache = tmp_path / "cache"
    cache.mkdir()
    for name in ("spotify_app.json", "spotify_token.json", "settings.json"):
        (cache / name).write_text("x")
    monkeypatch.setenv("TRACKPORT_CACHE", str(cache))
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(cli, "resolve", lambda link: Collection("L", [Track("S", ["A"], duration=1)]))
    assert cli.main(["--list", "https://open.spotify.com/playlist/x"]) == 0
    assert sorted(p.name for p in cache.iterdir()) == ["settings.json"]


@pytest.mark.parametrize("flag", ["--help", "--version"])
def test_cli_help_and_version_keep_old_spotify_files(monkeypatch, tmp_path, flag):
    cache = tmp_path / "cache"
    cache.mkdir()
    (cache / "spotify_token.json").write_text("x")
    monkeypatch.setenv("TRACKPORT_CACHE", str(cache))
    with pytest.raises(SystemExit):
        cli.main([flag])
    assert (cache / "spotify_token.json").exists()


def test_cli_has_no_spotify_options():
    help_text = cli.build_parser().format_help()
    assert "--spotify" not in help_text and "--no-browser" not in help_text


def test_cli_version(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["--version"])
    assert e.value.code == 0 and capsys.readouterr().out.startswith("trackport ")


def test_cli_list(monkeypatch, capsys, tmp_path):
    from trackport.models import Collection, Track

    monkeypatch.chdir(tmp_path)  # não lê um .env de verdade da pasta do projeto
    monkeypatch.setattr(
        cli, "resolve", lambda link: Collection("Lista", [Track("Som", ["Ana"], duration=61)])
    )
    assert cli.main(["--list", "https://open.spotify.com/playlist/x"]) == 0
    out = capsys.readouterr().out
    assert "Lista — 1 faixas" in out and "Ana - Som (61s)" in out


def test_cli_bad_link_returns_error(capsys, monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    assert cli.main(["--list", "https://example.com/nada"]) == 1
    assert "Link não reconhecido" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("CON", "_CON"), ("nul", "_nul"), ("Com1.mix", "_Com1.mix"), ("Console", "Console"), ("LPT10", "LPT10")],
)
def test_safe_name_avoids_windows_reserved_names(raw, expected):
    assert safe_name(raw) == expected


def test_safe_name_never_ends_with_dot_after_cut():
    assert not safe_name("a" * 119 + ". b").endswith((".", " "))


def test_desktop_closing_question():
    from trackport.desktop import closing_question

    class Review:
        def __init__(self, active):
            self._active = active

        def active(self):
            return self._active

    class Manager:
        def __init__(self, statuses, review=0):
            self.statuses = statuses
            self.review = Review(review)

        def list_jobs(self):
            return [{"id": str(i), "status": s} for i, s in enumerate(self.statuses)]

    assert closing_question(Manager(["done", "cancelled", "failed"])) is None
    assert closing_question(Manager(["running", "done"])).startswith("1 download em andamento")
    assert closing_question(Manager(["paused", "resolving"])).startswith("2 downloads em andamento")
    # escolhas e trocas de áudio na fila ou baixando também contam
    assert closing_question(Manager([], review=1)).startswith("1 download em andamento")
    assert closing_question(Manager(["running"], review=3)).startswith("4 downloads em andamento")
    assert closing_question(Manager(["done"], review=2)).startswith("2 downloads em andamento")


def test_desktop_rejects_network_options(capsys):
    from trackport import desktop

    pytest.importorskip("webview")
    assert desktop.run(out=None, host="0.0.0.0", allow_hosts=["x"]) == 2
    assert "só neste computador" in capsys.readouterr().err


def test_bundled_tools_go_first_on_path(tmp_path, monkeypatch):
    from trackport import desktop

    (tmp_path / "bin").mkdir()
    monkeypatch.setattr(desktop.sys, "_MEIPASS", str(tmp_path), raising=False)
    monkeypatch.setenv("PATH", "C:/outro")
    desktop.use_bundled_tools()
    assert desktop.os.environ["PATH"].split(desktop.os.pathsep)[0] == str(tmp_path / "bin")


def test_cli_does_not_download_what_needs_a_choice_and_lists_it(monkeypatch, capsys, tmp_path):
    from trackport import downloader, matcher, review
    from trackport.models import Collection, Track

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(cli.shutil, "which", lambda name: "ffmpeg")
    tracks = [Track("Boa", ["Ana"], duration=61), Track("Duvida", ["Ana"], duration=70)]
    monkeypatch.setattr(cli, "resolve", lambda link, **kw: Collection("Lista", tracks))

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if t.title == "Duvida":
            opt = matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 69, False, "review", -1, ["channel"])
            raise downloader.NeedsChoice([opt])
        (outdir / f"{name or 'Ana - Boa'}.mp3").write_bytes(b"x")
        return downloader.OK, name or "Ana - Boa"

    monkeypatch.setattr(cli, "download", download)
    out = tmp_path / "musicas"
    assert cli.main(["-o", str(out), "https://open.spotify.com/playlist/x"]) == 0
    text = capsys.readouterr().out
    assert "1 música(s) para conferir" in text and "Ana - Duvida" in text and "interface" in text
    assert (out / "Lista" / "Ana - Boa.mp3").is_file()
    assert not list(out.rglob("*Duvida*"))
    [pending] = review.entries(out)
    assert pending["track"]["title"] == "Duvida" and pending["playlists"] == ["Lista"]


def test_cli_keeps_going_when_the_pending_cannot_be_stored(monkeypatch, capsys, tmp_path):
    from trackport import downloader, matcher, review
    from trackport.models import Collection, Track

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(cli.shutil, "which", lambda name: "ffmpeg")
    tracks = [Track("Duvida", ["Ana"], duration=70), Track("Boa", ["Ana"], duration=61)]
    monkeypatch.setattr(cli, "resolve", lambda link, **kw: Collection("Lista", tracks))

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if t.title == "Duvida":
            opt = matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 69, False, "review", -1, ["channel"])
            raise downloader.NeedsChoice([opt])
        (outdir / f"{name or 'Ana - Boa'}.mp3").write_bytes(b"x")
        return downloader.OK, name or "Ana - Boa"

    def broken(*a, **kw):
        raise OSError("disco cheio")

    monkeypatch.setattr(cli, "download", download)
    monkeypatch.setattr(review, "add", broken)
    out = tmp_path / "musicas"
    assert cli.main(["-o", str(out), "https://open.spotify.com/playlist/x"]) == 0
    text = capsys.readouterr().out
    assert "não consegui guardar para conferir" in text and "disco" not in text
    assert (out / "Lista" / "Ana - Boa.mp3").is_file()
