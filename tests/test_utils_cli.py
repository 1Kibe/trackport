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


def test_cli_version(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["--version"])
    assert e.value.code == 0 and capsys.readouterr().out.startswith("trackport ")


def test_cli_list(monkeypatch, capsys, tmp_path):
    from trackport.models import Collection, Track

    monkeypatch.chdir(tmp_path)  # não lê um .env de verdade da pasta do projeto
    monkeypatch.setattr(
        cli, "resolve", lambda link, api: Collection("Lista", [Track("Som", ["Ana"], duration=61)])
    )
    assert cli.main(["--no-spotify-api", "--list", "https://open.spotify.com/playlist/x"]) == 0
    out = capsys.readouterr().out
    assert "Lista — 1 faixas" in out and "Ana - Som (61s)" in out


def test_cli_bad_link_returns_error(capsys, monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    assert cli.main(["--no-spotify-api", "--list", "https://example.com/nada"]) == 1
    assert "Link não reconhecido" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("CON", "_CON"), ("nul", "_nul"), ("Com1.mix", "_Com1.mix"), ("Console", "Console"), ("LPT10", "LPT10")],
)
def test_safe_name_avoids_windows_reserved_names(raw, expected):
    assert safe_name(raw) == expected


def test_safe_name_never_ends_with_dot_after_cut():
    assert not safe_name("a" * 119 + ". b").endswith((".", " "))
