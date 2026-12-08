"""Atualização do app do Windows: qual release serve, o hash que confere, o download com limites e o
botão da janela. Nada vai à internet: `requests.get` e o instalador são trocados por gravadores."""

from __future__ import annotations

import hashlib
import json
import os
import sys
import threading

import pytest
import requests

from trackport import net, update

INSTALLER = b"MZ instalador de mentira" * 100
SHA = hashlib.sha256(INSTALLER).hexdigest()
NAME = "TrackPort-0.2.0-windows-x64.exe"
TAG = "v0.2.0"


def release(**over) -> dict:
    data = {
        "tag_name": TAG,
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": NAME, "size": len(INSTALLER)},
            {"name": "SHA256SUMS.txt", "size": 100},
            {"name": "TrackPort-0.2.0-android.apk", "size": 5000},
        ],
    }
    data.update(over)
    return data


# --- qual release serve ---


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("1.2.3", (1, 2, 3)),
        ("v0.10.0", (0, 10, 0)),
        ("v1.2.3-beta", None),
        ("01.2.3", None),
        ("1.2", None),
        (None, None),
    ],
)
def test_parse_version(text, expected):
    assert update.parse_version(text) == expected


def test_a_newer_release_is_offered_with_addresses_built_here():
    found = update.select(release(), "0.1.0")
    assert found == update.Update(
        version="0.2.0",
        installer=NAME,
        installer_url=f"https://github.com/1Kibe/trackport/releases/download/{TAG}/{NAME}",
        installer_size=len(INSTALLER),
        checksums_url=f"https://github.com/1Kibe/trackport/releases/download/{TAG}/SHA256SUMS.txt",
        page_url=f"https://github.com/1Kibe/trackport/releases/tag/{TAG}",
    )


@pytest.mark.parametrize(
    "data",
    [
        release(tag_name="v0.1.0"),  # a mesma
        release(tag_name="v0.0.9"),  # mais velha
        release(draft=True),
        release(prerelease=True),
        release(prerelease=None),  # resposta estranha
        release(tag_name="v0.2.0-rc1"),
        release(tag_name="../../evil"),
        release(assets=[{"name": NAME, "size": len(INSTALLER)}]),  # sem a lista de hashes
        release(assets=[{"name": "SHA256SUMS.txt", "size": 100}]),  # sem o instalador
        release(assets=[{"name": NAME, "size": 0}, {"name": "SHA256SUMS.txt", "size": 100}]),
        release(
            assets=[
                {"name": NAME, "size": update.MAX_INSTALLER_BYTES + 1},
                {"name": "SHA256SUMS.txt", "size": 100},
            ]
        ),
        release(
            assets=[
                {"name": NAME, "size": 10},
                {"name": NAME, "size": 10},
                {"name": "SHA256SUMS.txt", "size": 9},
            ]
        ),
        release(assets=[{"name": NAME, "size": True}, {"name": "SHA256SUMS.txt", "size": 100}]),
        release(assets="nada"),
        [],
    ],
)
def test_nothing_to_install(data):
    assert update.select(data, "0.1.0") is None


def test_an_unknown_installed_version_is_never_updated():
    assert update.select(release(), "dev") is None


def test_checksums_list():
    text = f"{'a' * 64}  outro.exe\n{SHA.upper()} *{NAME}\n\n"
    assert update.parse_checksums(text, NAME) == SHA
    assert update.parse_checksums(f"{'a' * 64}  outro.exe\n", NAME) is None
    assert update.parse_checksums(f"{SHA}  {NAME}\n{SHA}  {NAME}\n", NAME) is None  # duas vezes
    assert update.parse_checksums(f"{SHA}  {NAME}\nlixo\n", NAME) is None
    assert update.parse_checksums(f"{SHA[:-1]}  {NAME}\n", NAME) is None


# --- internet de mentira ---


class Streamed:
    def __init__(self, status=200, body=b"", headers=None):
        self.status_code = status
        self.headers = headers or {}
        self.encoding = "utf-8"
        self._body = body
        self.closed = False

    @property
    def is_redirect(self) -> bool:
        return self.status_code in (301, 302) and "location" in self.headers

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code), response=self)

    def iter_content(self, chunk_size=1):
        for i in range(0, len(self._body), 1000):
            yield self._body[i : i + 1000]

    def close(self) -> None:
        self.closed = True


@pytest.fixture
def web(monkeypatch):
    routes: dict[str, Streamed] = {}
    asked: list[str] = []

    def get(url, **kw):
        assert kw.get("allow_redirects") is False and kw.get("stream") is True
        asked.append(url)
        return routes[url]

    monkeypatch.setattr(requests, "get", get)
    return routes, asked


def test_check_reads_the_latest_release(web):
    routes, asked = web
    routes[update.LATEST_RELEASE_URL] = Streamed(body=json.dumps(release()).encode())
    assert update.check("0.1.0").version == "0.2.0"
    assert asked == ["https://api.github.com/repos/1Kibe/trackport/releases/latest"]


def test_no_release_published_is_nothing_new(web):
    routes, _ = web
    routes[update.LATEST_RELEASE_URL] = Streamed(404)
    assert update.check("0.1.0") is None
    routes[update.LATEST_RELEASE_URL] = Streamed(500)
    with pytest.raises(requests.HTTPError):
        update.check("0.1.0")


def test_api_redirect_to_another_host_is_refused(web):
    routes, asked = web
    routes[update.LATEST_RELEASE_URL] = Streamed(302, headers={"location": "https://evil.test/latest"})
    with pytest.raises(net.RedirectRefused):
        update.check("0.1.0")
    assert asked == [update.LATEST_RELEASE_URL]


def serve_release(routes, body=INSTALLER, sums=None):
    found = update.select(release(), "0.1.0")
    assets = "https://release-assets.githubusercontent.com/x"
    routes[found.checksums_url] = Streamed(body=(sums if sums is not None else f"{SHA}  {NAME}\n").encode())
    routes[found.installer_url] = Streamed(302, headers={"location": assets})
    routes[assets] = Streamed(body=body)
    return found


def test_fetch_checks_the_hash_and_names_the_file_only_then(web, tmp_path):
    routes, _ = web
    found = serve_release(routes)
    (tmp_path / "velho.exe").write_bytes(b"antigo")
    seen: list[int] = []
    got = update.fetch_installer(found, tmp_path, seen.append)
    assert got == update.Installer(tmp_path / NAME, len(INSTALLER), SHA)
    assert got.path.read_bytes() == INSTALLER
    assert sorted(p.name for p in tmp_path.iterdir()) == [NAME]  # o de antes foi embora
    assert seen[-1] == len(INSTALLER)


@pytest.mark.parametrize(
    ("body", "sums"),
    [
        (INSTALLER[:-1] + b"X", None),  # outro conteúdo, mesmo tamanho
        (INSTALLER, f"{'0' * 64}  {NAME}\n"),  # a lista não bate
        (INSTALLER, f"{SHA}  outro.exe\n"),  # a lista não traz o instalador
    ],
)
def test_fetch_refuses_what_does_not_match(web, tmp_path, body, sums):
    routes, _ = web
    found = serve_release(routes, body=body, sums=sums)
    with pytest.raises(update.UpdateError):
        update.fetch_installer(found, tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_fetch_stops_past_the_size_of_the_release(web, tmp_path):
    routes, _ = web
    found = serve_release(routes, body=INSTALLER + b"a mais")
    with pytest.raises(net.ResponseTooLarge):
        update.fetch_installer(found, tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_download_redirect_outside_github_is_refused(web, tmp_path):
    routes, asked = web
    found = update.select(release(), "0.1.0")
    routes[found.checksums_url] = Streamed(body=f"{SHA}  {NAME}\n".encode())
    routes[found.installer_url] = Streamed(302, headers={"location": "https://evil.test/TrackPort.exe"})
    with pytest.raises(net.RedirectRefused):
        update.fetch_installer(found, tmp_path)
    assert "https://evil.test/TrackPort.exe" not in asked
    assert list(tmp_path.iterdir()) == []


# --- o que roda o instalador ---


def test_only_the_installed_windows_app_updates(tmp_path):
    exe = tmp_path / "TrackPort.exe"
    exe.write_bytes(b"")
    assert not update.installable(str(exe), frozen=True, platform="win32")
    (tmp_path / "unins000.exe").write_bytes(b"")
    assert update.installable(str(exe), frozen=True, platform="win32")
    assert not update.installable(str(exe), frozen=False, platform="win32")  # pelo código
    assert not update.installable(str(exe), frozen=True, platform="linux")


def saved(tmp_path, body=INSTALLER) -> update.Installer:
    path = tmp_path / NAME
    path.write_bytes(body)
    return update.Installer(path, len(INSTALLER), SHA)


def test_installer_runs_silent_waits_for_this_process_and_reopens(tmp_path):
    calls = []
    update.launch_installer(saved(tmp_path), 4321, popen=lambda args, **kw: calls.append((args, kw)))
    args, kw = calls[0]
    assert args == [
        str(tmp_path / NAME),
        "/SILENT",
        "/SUPPRESSMSGBOXES",
        "/NORESTART",
        "/CLOSEAPPLICATIONS",
        "/WAITPID=4321",
        "/UPDATE=1",
    ]
    assert kw["env"]["PYINSTALLER_RESET_ENVIRONMENT"] == "1"
    assert kw["close_fds"] is True


@pytest.mark.parametrize("body", [INSTALLER[:-1] + b"X", INSTALLER + b"a mais", INSTALLER[:-5]])
def test_installer_changed_after_the_check_is_never_opened(tmp_path, body):
    """Entre conferir e abrir podem passar minutos (downloads de música): confere de novo."""
    installer = saved(tmp_path, body)
    with pytest.raises(update.UpdateError):
        update.launch_installer(installer, 4321, popen=lambda *a, **kw: pytest.fail("abriu sem conferir"))


@pytest.mark.skipif(sys.platform != "win32", reason="a trava de escrita é do Windows")
def test_while_held_nobody_writes_renames_or_deletes_the_installer(tmp_path):
    installer = saved(tmp_path)
    with update.held(installer.path) as f:
        assert f.read(2) == b"MZ"
        with pytest.raises(PermissionError):
            installer.path.write_bytes(b"outro")
        with pytest.raises(PermissionError):
            os.replace(tmp_path / NAME, tmp_path / "x.exe")
        with pytest.raises(PermissionError):
            installer.path.unlink()
    installer.path.unlink()  # solto, volta ao normal


def test_installer_env_drops_this_process_marks():
    env = update.installer_env({"PATH": "x", "_PYI_ARCHIVE_FILE": "a", "_MEIPASS2": "b", "_pyi_x": "c"})
    assert env == {"PATH": "x", "PYINSTALLER_RESET_ENVIRONMENT": "1"}


# --- o botão da janela ---


class Recorder:
    def __init__(self, found=None, busy=(), fail=None, can_install=True):
        self.found = found if found is not None else update.select(release(), "0.1.0")
        self.busy = list(busy)
        self.fail = fail
        self.can = can_install
        self.launched: list[tuple[update.Installer, int]] = []
        self.closed = threading.Event()
        self.waits = 0

    def updater(self, tmp_path):
        def fetch(found, folder, progress):
            if self.fail:
                raise self.fail
            progress(found.installer_size)
            return update.Installer(folder / found.installer, found.installer_size, SHA)

        def sleep(_s):
            self.waits += 1

        return update.Updater(
            "0.1.0",
            tmp_path,
            busy=lambda: self.busy.pop(0) if self.busy else False,
            close=self.closed.set,
            can_install=lambda: self.can,
            find=lambda installed: self.found,
            fetch=fetch,
            launch=lambda path, pid: self.launched.append((path, pid)),
            sleep=sleep,
        )


def wait_state(up, states):
    for _ in range(200):
        if up.status()["state"] in states:
            return up.status()
        threading.Event().wait(0.01)
    raise AssertionError(up.status())


def test_searching_again_during_a_download_keeps_its_version(tmp_path):
    rec = Recorder()
    release_downloads = threading.Event()
    found = [rec.found]
    up = update.Updater(
        "0.1.0",
        tmp_path,
        busy=lambda: not release_downloads.is_set(),
        close=rec.closed.set,
        can_install=lambda: True,
        find=lambda installed: found[0],
        fetch=lambda f, folder, progress: update.Installer(folder / f.installer, f.installer_size, SHA),
        launch=lambda installer, pid: rec.launched.append((installer, pid)),
        sleep=lambda s: release_downloads.wait(0.01),
    )
    up.check()
    assert up.start()
    wait_state(up, {update.WAITING})
    found[0] = None  # a busca nova não acha nada
    assert json.loads(up.check()) == {"latest": None}
    assert up.status()["version"] == "0.2.0"
    release_downloads.set()
    assert rec.closed.wait(2)


def test_check_answers_like_the_apk(tmp_path):
    rec = Recorder()
    assert json.loads(rec.updater(tmp_path).check()) == {
        "latest": "0.2.0",
        "url": "https://github.com/1Kibe/trackport/releases/tag/v0.2.0",
        "install": True,
    }
    up = update.Updater("0.1.0", tmp_path, busy=lambda: False, close=lambda: None, find=lambda v: None)
    assert json.loads(up.check()) == {"latest": None}


def test_check_without_internet_is_empty(tmp_path):
    def offline(_v):
        raise requests.ConnectionError("sem rede")

    up = update.Updater("0.1.0", tmp_path, busy=lambda: False, close=lambda: None, find=offline)
    assert up.check() == ""


def test_install_waits_for_music_downloads_then_launches_and_closes(tmp_path):
    rec = Recorder(busy=[True, True])
    up = rec.updater(tmp_path)
    assert not up.start()  # nada oferecido ainda
    up.check()
    assert up.start()
    assert not up.start()  # já começou
    assert rec.closed.wait(2)
    assert rec.waits == 2
    assert rec.launched and rec.launched[0][0].path == tmp_path / NAME
    assert up.status()["state"] == update.INSTALLING


def test_a_failed_download_can_be_tried_again(tmp_path):
    rec = Recorder(fail=update.UpdateError("não confere"))
    up = rec.updater(tmp_path)
    up.check()
    assert up.start()
    assert wait_state(up, {update.FAILED})["state"] == update.FAILED
    assert not rec.launched and not rec.closed.is_set()
    rec.fail = None
    assert up.start()
    assert rec.closed.wait(2)


def test_from_source_it_only_tells_there_is_a_new_version(tmp_path):
    rec = Recorder(can_install=False)
    up = rec.updater(tmp_path)
    assert json.loads(up.check())["install"] is False
    assert not up.start()


# --- a ponte da janela ---


def test_window_bridge_without_updater_answers_nothing():
    from trackport import desktop

    bridge = desktop.Bridge()
    assert bridge.check_update() == "" and bridge.install_update() is False
    assert bridge.update_status() == {"state": update.IDLE}


def test_window_bridge_exposes_only_the_calls_not_the_updater(tmp_path):
    """O pywebview entrega à página todo atributo público da ponte (e os de dentro dele)."""
    from trackport import desktop

    rec = Recorder()
    bridge = desktop.Bridge(rec.updater(tmp_path))
    public = {name for name in dir(bridge) if not name.startswith("_")}
    assert public == {"attach", "mini", "theme", "check_update", "install_update", "update_status"}
    assert json.loads(bridge.check_update())["latest"] == "0.2.0"
    assert bridge.install_update() is True
    assert rec.closed.wait(2)
