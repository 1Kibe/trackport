"""Atualização da janela no Linux e no Mac: o wheel da release, conferido, instalado pelo uv."""

import hashlib
import subprocess
import sys
import threading
from pathlib import Path

import pytest

from trackport import update

WHEEL = b"PK\x03\x04 um wheel de mentira"
WHEEL_SIZE = len(WHEEL)


def release(version="0.8.0", wheel_size=WHEEL_SIZE):
    return {
        "tag_name": f"v{version}",
        "draft": False,
        "prerelease": False,
        "assets": [
            {"name": f"TrackPort-{version}-windows-x64.exe", "size": 5000},
            {"name": f"trackport-{version}-py3-none-any.whl", "size": wheel_size},
            {"name": "SHA256SUMS.txt", "size": 300},
        ],
    }


def test_linux_and_mac_offer_the_wheel():
    offered = update.select(release(), "0.7.2", update.wheel_name)
    assert offered.installer == "trackport-0.8.0-py3-none-any.whl"
    assert offered.installer_url == f"{update.RELEASES}/download/v0.8.0/trackport-0.8.0-py3-none-any.whl"
    assert offered.installer_size == len(WHEEL)
    assert offered.checksums_url == f"{update.RELEASES}/download/v0.8.0/SHA256SUMS.txt"


def test_windows_still_offers_the_installer():
    assert update.select(release(), "0.7.2").installer == "TrackPort-0.8.0-windows-x64.exe"


def test_release_without_the_wheel_offers_nothing():
    data = release()
    data["assets"] = [a for a in data["assets"] if not a["name"].endswith(".whl")]
    assert update.select(data, "0.7.2", update.wheel_name) is None


def test_requirements_match_the_one_line_install():
    """As duas listas andam juntas: a da atualização e a do site/instalar.sh."""
    assert update.tool_requirements("linux") == ["yt-dlp[deno]", "pywebview[qt]>=5.3"]
    assert update.tool_requirements("darwin") == ["yt-dlp[deno]", "pywebview>=5.3"]
    script = (Path(__file__).parents[1] / "site" / "instalar.sh").read_text(encoding="utf-8")
    for requirement in {*update.tool_requirements("linux"), *update.tool_requirements("darwin")}:
        assert f"'{requirement}'" in script


def test_uv_tool_env_has_the_receipt(tmp_path):
    assert not update.uv_tool_env(str(tmp_path))
    (tmp_path / "uv-receipt.toml").write_text("[tool]\n")
    assert update.uv_tool_env(str(tmp_path))


def test_find_uv_outside_the_path(tmp_path):
    folder = tmp_path / ".local" / "bin"
    folder.mkdir(parents=True)
    uv = folder / "uv"
    uv.write_text("#!/bin/sh\n")
    uv.chmod(0o755)
    assert update.find_uv({"PATH": ""}, home=tmp_path) == str(uv)
    assert update.find_uv({"PATH": ""}, home=tmp_path / "outra") is None


def test_windows_never_installs_by_uv(tmp_path):
    (tmp_path / "uv-receipt.toml").write_text("[tool]\n")
    assert not update.tool_installable("win32", str(tmp_path))


def test_linux_from_the_code_does_not_install(tmp_path, monkeypatch):
    monkeypatch.setattr(update, "find_uv", lambda: "/usr/bin/uv")
    assert not update.tool_installable("linux", str(tmp_path))  # sem o recibo do uv tool
    (tmp_path / "uv-receipt.toml").write_text("[tool]\n")
    assert update.tool_installable("linux", str(tmp_path))


def wheel(tmp_path):
    path = tmp_path / "trackport-0.8.0-py3-none-any.whl"
    path.write_bytes(WHEEL)
    return update.Installer(path, len(WHEEL), hashlib.sha256(WHEEL).hexdigest())


class Uv:
    """O uv de mentira: anota as chamadas e responde com os códigos pedidos para o install."""

    def __init__(self, tmp_path, install_codes=(0,)):
        self.calls, self.codes = [], list(install_codes)
        self.bin = tmp_path / "bin"
        self.bin.mkdir()
        (self.bin / "trackport").write_text("#!/bin/sh\n")

    def __call__(self, args, **kw):
        self.calls.append(args)
        assert kw["stdin"] is subprocess.DEVNULL and kw["timeout"] > 0
        if args[1:3] == ["tool", "dir"]:
            return subprocess.CompletedProcess(args, 0, f"{self.bin}\n".encode(), b"")
        return subprocess.CompletedProcess(args, self.codes.pop(0), b"", b"erro do uv")


@pytest.fixture
def uv_found(monkeypatch):
    monkeypatch.setattr(update, "find_uv", lambda: "/home/ana/.local/bin/uv")


def test_install_wheel_runs_uv_and_reopens(tmp_path, uv_found):
    installer, uv, opened = wheel(tmp_path), Uv(tmp_path), []
    update.install_wheel(
        installer, 4321, run=uv, popen=lambda a, **kw: opened.append((a, kw)), platform="linux", home=tmp_path
    )
    assert uv.calls[0] == [
        "/home/ana/.local/bin/uv", "tool", "install", "--force",
        "--with", "yt-dlp[deno]", "--with", "pywebview[qt]>=5.3", str(installer.path),
    ]  # fmt: skip
    args, kw = opened[0]
    assert args[:2] == ["/bin/sh", "-c"] and args[4:6] == ["4321", str(uv.bin / "trackport")]
    assert '"$2" --install-shortcut' in args[2] and 'exec "$2" --app' in args[2]
    assert kw["start_new_session"] is True


def test_install_wheel_without_deno_for_this_system(tmp_path, uv_found):
    installer, uv = wheel(tmp_path), Uv(tmp_path, install_codes=(1, 0))
    update.install_wheel(installer, 1, run=uv, popen=lambda a, **kw: None, platform="linux", home=tmp_path)
    assert uv.calls[1][4:6] == ["--with", "pywebview[qt]>=5.3"] and "yt-dlp[deno]" not in uv.calls[1]


def test_install_wheel_that_fails_does_not_reopen(tmp_path, uv_found):
    installer, uv, opened = wheel(tmp_path), Uv(tmp_path, install_codes=(1, 1)), []
    with pytest.raises(update.UpdateError):
        update.install_wheel(installer, 1, run=uv, popen=lambda a, **kw: opened.append(a), platform="linux")
    assert opened == []


def test_changed_wheel_is_never_installed(tmp_path, uv_found):
    installer, uv = wheel(tmp_path), Uv(tmp_path)
    installer.path.write_bytes(WHEEL + b"!")
    with pytest.raises(update.UpdateError):
        update.install_wheel(installer, 1, run=uv, popen=lambda a, **kw: None, platform="linux")
    assert uv.calls == []


def test_install_wheel_without_uv(tmp_path, monkeypatch):
    monkeypatch.setattr(update, "find_uv", lambda: None)
    with pytest.raises(update.UpdateError):
        update.install_wheel(wheel(tmp_path), 1, run=pytest.fail, popen=pytest.fail, platform="linux")


def test_mac_reopens_through_the_app(tmp_path, uv_found):
    (tmp_path / "Applications" / "TrackPort.app").mkdir(parents=True)
    installer, uv, opened = wheel(tmp_path), Uv(tmp_path), []
    update.install_wheel(
        installer, 7, run=uv, popen=lambda a, **kw: opened.append(a), platform="darwin", home=tmp_path
    )
    assert "pywebview>=5.3" in uv.calls[0]
    assert 'exec open "$3"' in opened[0][2] and opened[0][6] == str(
        tmp_path / "Applications" / "TrackPort.app"
    )


@pytest.mark.skipif(sys.platform == "win32", reason="o /bin/sh de verdade: Linux e Mac")
def test_relaunch_script_waits_and_reopens(tmp_path):
    """O script de verdade: espera o processo sair, refaz o ícone e abre a janela."""
    log = tmp_path / "log"
    fake = tmp_path / "trackport"
    fake.write_text(f'#!/bin/sh\necho "$@" >> {log}\n')
    fake.chmod(0o755)
    sleeper = subprocess.Popen(["sleep", "0.5"])
    # quem abriu o processo recolhe ele quando sai (senão ele fica zumbi e o kill -0 continua achando)
    threading.Thread(target=sleeper.wait, daemon=True).start()
    done = subprocess.run(update.relaunch_args(sleeper.pid, str(fake), None), timeout=10, check=False)
    assert done.returncode == 0
    assert log.read_text().split("\n")[:2] == ["--install-shortcut", "--app"]
