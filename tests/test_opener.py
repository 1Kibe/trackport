import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from trackport.web import opener

URL = "http://127.0.0.1:39959/"


def fake_xdg_open(tmp_path: Path) -> Path:
    """Um xdg-open de mentira que, como o Chrome, escreve no terminal e anota o que recebeu."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    marker = tmp_path / "aberto.txt"
    script = bin_dir / "xdg-open"
    script.write_text(
        "#!/bin/sh\n"
        'echo "Abrindo em uma sessão de navegador existente."\n'
        'echo "ERROR:content/zygote/zygote_linux.cc:662] write: Pipe quebrado (32)" >&2\n'
        f'printf "%s" "$1" > "{marker}"\n',
        encoding="utf-8",
    )
    script.chmod(0o755)
    return marker


def wait_for(path: Path) -> str:
    for _ in range(100):
        if path.exists() and path.read_text(encoding="utf-8"):
            return path.read_text(encoding="utf-8")
        time.sleep(0.05)
    raise AssertionError(f"{path} não apareceu")


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="xdg-open de verdade: só no Linux")
def test_linux_page_opens_without_writing_in_the_terminal(tmp_path, monkeypatch, capfd):
    marker = fake_xdg_open(tmp_path)
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("DISPLAY", ":0")
    monkeypatch.delenv("BROWSER", raising=False)
    opener.open_page(URL)
    assert wait_for(marker) == URL
    time.sleep(0.2)  # o que o programa escreve depois de abrir também não pode chegar
    out, err = capfd.readouterr()
    assert out == "" and err == ""


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="xdg-open de verdade: só no Linux")
def test_linux_folder_opens_without_writing_in_the_terminal(tmp_path, monkeypatch, capfd):
    marker = fake_xdg_open(tmp_path)
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    opener.open_folder(tmp_path)
    assert wait_for(marker) == str(tmp_path)
    time.sleep(0.2)
    out, err = capfd.readouterr()
    assert out == "" and err == ""


class Calls:
    def __init__(self, monkeypatch, system: str, which: str | None = "/usr/bin/xdg-open"):
        self.popen: list[tuple[list[str], dict]] = []
        self.browser: list[str] = []
        monkeypatch.setattr(opener.platform, "system", lambda: system)
        monkeypatch.setattr(opener.shutil, "which", lambda name: which if name == "xdg-open" else None)
        monkeypatch.setattr(opener.subprocess, "Popen", lambda cmd, **kw: self.popen.append((cmd, kw)))
        monkeypatch.setattr(opener.webbrowser, "open", self.browser.append)


QUIET = {
    "stdin": subprocess.DEVNULL,
    "stdout": subprocess.DEVNULL,
    "stderr": subprocess.DEVNULL,
    "start_new_session": True,
}


def test_linux_with_a_screen_opens_through_xdg_open_quietly(monkeypatch):
    calls = Calls(monkeypatch, "Linux")
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.setenv("WAYLAND_DISPLAY", "wayland-0")
    monkeypatch.delenv("BROWSER", raising=False)
    opener.open_page(URL)
    assert calls.popen == [(["/usr/bin/xdg-open", URL], QUIET)]
    assert calls.browser == []


@pytest.mark.parametrize(
    ("env", "which"),
    [
        ({}, "/usr/bin/xdg-open"),  # servidor sem tela: o webbrowser pode escolher um navegador de texto
        ({"DISPLAY": ":0", "BROWSER": "firefox"}, "/usr/bin/xdg-open"),  # navegador escolhido em $BROWSER
        ({"DISPLAY": ":0"}, None),  # sem xdg-open
    ],
)
def test_linux_falls_back_to_webbrowser(monkeypatch, env, which):
    calls = Calls(monkeypatch, "Linux", which)
    for name in ("DISPLAY", "WAYLAND_DISPLAY", "BROWSER"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    opener.open_page(URL)
    assert calls.browser == [URL]
    assert calls.popen == []


@pytest.mark.parametrize("system", ["Windows", "Darwin"])
def test_windows_and_mac_keep_webbrowser_for_the_page(monkeypatch, system):
    calls = Calls(monkeypatch, system)
    monkeypatch.setenv("DISPLAY", ":0")
    opener.open_page(URL)
    assert calls.browser == [URL]
    assert calls.popen == []


def test_mac_and_linux_folders_open_quietly(monkeypatch, tmp_path):
    calls = Calls(monkeypatch, "Darwin")
    opener.open_folder(tmp_path)
    calls_linux = Calls(monkeypatch, "Linux")
    opener.open_folder(tmp_path)
    assert calls.popen == [(["open", str(tmp_path)], QUIET)]
    assert calls_linux.popen == [(["xdg-open", str(tmp_path)], QUIET)]
