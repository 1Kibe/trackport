"""Aviso de versão nova para quem roda pelo terminal: só consulta, nada é baixado nem rodado."""

from __future__ import annotations

import pytest
import requests
from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport import notice
from trackport.jobs import JobManager
from trackport.uiprefs import UiPrefs
from trackport.web import app as web
from trackport.web import server

SAME_ORIGIN = {"origin": "http://testserver"}


def release(tag="v0.4.0", *, wheel=True, sums=True, **extra):
    version = tag.lstrip("v")
    assets = []
    if wheel:
        assets.append({"name": notice.wheel_name(version), "size": 1000})
    if sums:
        assets.append({"name": "SHA256SUMS.txt", "size": 200})
    assets.append({"name": f"TrackPort-{version}-windows-x64.exe", "size": 5000})
    return {"tag_name": tag, "draft": False, "prerelease": False, "assets": assets, **extra}


# ───────────── qual release vale ─────────────


def test_newer_release_with_the_package_is_offered():
    found = notice.select(release("v0.4.0"), "0.3.3")
    assert found == notice.Release("0.4.0", "https://github.com/1Kibe/trackport/releases/tag/v0.4.0")


@pytest.mark.parametrize(
    "data",
    [
        release("v0.3.3"),  # a mesma
        release("v0.3.2"),  # mais velha
        release("v0.4.0", draft=True),
        release("v0.4.0", prerelease=True),
        release("v0.4.0-beta"),
        release("v0.4.0", wheel=False),  # o instalador de uma linha ainda não acharia o pacote
        release("v0.4.0", sums=False),
        {**release("v0.4.0"), "assets": release("v0.4.0")["assets"] * 2},  # pacote repetido
        {**release("v0.4.0"), "assets": "x"},
        {**release("v0.4.0"), "tag_name": None},
        [],
        None,
    ],
)
def test_nothing_to_offer(data):
    assert notice.select(data, "0.3.3") is None


def test_unknown_installed_version_offers_nothing():
    assert notice.select(release("v0.4.0"), "0.0.0.dev1") is None


# ───────────── a linha que atualiza ─────────────


def test_install_line_only_for_the_one_line_install(tmp_path):
    assert notice.install_line(str(tmp_path), "win32") is None
    (tmp_path / "uv-receipt.toml").write_text("[tool]\n", encoding="utf-8")
    windows = "irm https://1kibe.github.io/trackport/instalar.ps1 | iex"
    posix = "curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh"
    assert notice.install_line(str(tmp_path), "win32") == windows
    assert notice.install_line(str(tmp_path), "linux") == posix
    assert notice.install_line(str(tmp_path), "darwin") == notice.INSTALL_LINES["posix"]


def test_install_lines_match_the_readme_and_the_interface():
    from pathlib import Path

    root = Path(__file__).parents[1]
    readme = (root / "README.md").read_text(encoding="utf-8")
    # a interface só mostra para copiar as linhas que conhece (INSTALL_COMMANDS em update.ts)
    ui = (root / "web" / "src" / "update.ts").read_text(encoding="utf-8")
    for line in notice.INSTALL_LINES.values():
        assert line in readme
        assert f'"{line}"' in ui


# ───────────── busca guardada ─────────────


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def test_checker_keeps_the_answer_for_a_while():
    calls = []
    clock = Clock()

    def fetch():
        calls.append(1)
        return release("v0.4.0")

    c = notice.Checker("0.3.3", fetch=fetch, clock=clock)
    assert c.latest().version == "0.4.0"
    clock.now += notice.CACHE_SECONDS - 1
    c.latest()
    assert len(calls) == 1
    clock.now += 1
    c.latest()
    assert len(calls) == 2


def test_checker_keeps_an_error_only_for_a_minute():
    answers = [requests.ConnectionError("sem rede"), release("v0.4.0")]
    calls = []

    def fetch():
        calls.append(1)
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a

    clock = Clock()
    c = notice.Checker("0.3.3", fetch=fetch, clock=clock)
    with pytest.raises(requests.ConnectionError):
        c.latest()
    # logo depois: a mesma falha, sem consultar de novo (nem esperar os 8 s da consulta)
    clock.now += notice.ERROR_SECONDS - 1
    with pytest.raises(requests.ConnectionError):
        c.latest()
    assert len(calls) == 1
    clock.now += 1
    assert c.latest().version == "0.4.0"
    assert len(calls) == 2


# ───────────── terminal ─────────────


def test_announce_prints_version_and_line(monkeypatch):
    monkeypatch.setattr(notice, "install_line", lambda: notice.INSTALL_LINES["posix"])
    lines = []
    notice.announce(notice.Checker("0.3.3", fetch=lambda: release("v0.4.0")), "0.3.3", out=lines.append)
    text = "\n".join(lines)
    assert "0.4.0" in text and "0.3.3" in text
    assert notice.INSTALL_LINES["posix"] in text
    assert "releases/tag/v0.4.0" in text


def test_announce_without_the_line_shows_only_the_page(monkeypatch):
    monkeypatch.setattr(notice, "install_line", lambda: None)
    lines = []
    notice.announce(notice.Checker("0.3.3", fetch=lambda: release("v0.4.0")), "0.3.3", out=lines.append)
    assert not any("rode" in line for line in lines)
    assert any("releases/tag/v0.4.0" in line for line in lines)


@pytest.mark.parametrize("fetch", [lambda: release("v0.3.3"), lambda: None])
def test_announce_is_quiet_when_up_to_date(fetch):
    lines = []
    notice.announce(notice.Checker("0.3.3", fetch=fetch), "0.3.3", out=lines.append)
    assert lines == []


def test_announce_never_raises_even_if_printing_fails():
    def out(_line):
        raise UnicodeEncodeError("cp1252", "ã", 0, 1, "terminal sem UTF-8")

    notice.announce(notice.Checker("0.3.3", fetch=lambda: release("v0.4.0")), "0.3.3", out=out)


def test_announce_is_quiet_without_network():
    def fetch():
        raise requests.ConnectionError("sem rede")

    lines = []
    notice.announce(notice.Checker("0.3.3", fetch=fetch), "0.3.3", out=lines.append)
    assert lines == []


def test_terminal_respects_the_notice_switch(monkeypatch):
    started = []

    class FakeThread:
        def __init__(self, **kw):
            started.append(kw["name"])

        def start(self):
            pass

    monkeypatch.setattr(server.threading, "Thread", FakeThread)
    server.announce_update()
    assert started == ["update-notice"]
    UiPrefs().update({notice.NOTICE_PREF: "0"})  # a pasta de dados dos testes é temporária (conftest)
    started.clear()
    server.announce_update()
    assert started == []


# ───────────── rota ─────────────


def client(tmp_path, fetch, *, local=True, android=False, token=None):
    m = JobManager(tmp_path / "out", resolver=lambda link: collection(), download=fake_download, workers=1)
    app = web.create_app(
        m,
        allowed_hosts=["testserver"],
        local=local,
        static_dir=None,
        android=android,
        token=token,
        update_check=notice.Checker("0.3.3", fetch=fetch),
    )
    return TestClient(app)


def test_route_answers_in_the_bridge_format(tmp_path, monkeypatch):
    monkeypatch.setattr(notice, "install_line", lambda: notice.INSTALL_LINES["windows"])
    r = client(tmp_path, lambda: release("v0.4.0")).get("/api/update")
    assert r.status_code == 200
    assert r.json() == {
        "latest": "0.4.0",
        "url": "https://github.com/1Kibe/trackport/releases/tag/v0.4.0",
        "install": False,
        "command": notice.INSTALL_LINES["windows"],
    }


def test_route_up_to_date(tmp_path):
    r = client(tmp_path, lambda: release("v0.3.3")).get("/api/update")
    assert r.json() == {"latest": None, "url": None, "install": False, "command": None}


def test_route_without_github(tmp_path):
    def fetch():
        raise requests.Timeout("devagar")

    assert client(tmp_path, fetch).get("/api/update").status_code == 502


def test_route_only_from_this_computer(tmp_path):
    c = client(tmp_path, lambda: release("v0.4.0"), local=False)
    assert c.get("/api/update").status_code == 403
    c = client(tmp_path, lambda: release("v0.4.0"))
    assert c.get("/api/update", headers={"x-forwarded-for": "10.0.0.9"}).status_code == 403


def test_route_does_not_exist_on_android(tmp_path):
    c = client(tmp_path, lambda: release("v0.4.0"), android=True, token="t")
    assert c.get("/api/update", headers={"x-trackport-token": "t"}).status_code == 404
