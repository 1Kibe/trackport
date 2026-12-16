"""Instaladores de uma linha do site (site/instalar.ps1 e site/instalar.sh) e os workflows deles."""

import calendar
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PS1 = ROOT / "site/instalar.ps1"
SH = ROOT / "site/instalar.sh"
WORKFLOWS = ROOT / ".github/workflows"
RELEASES = "https://github.com/1Kibe/trackport/releases"


def test_powershell_script_is_ascii_and_never_exits():
    data = PS1.read_bytes()
    # o site não manda charset, e o irm do PowerShell 5.1 leria os acentos errado
    assert data.isascii()
    code = re.sub(r"#.*", "", data.decode())
    # roda dentro da janela de quem colou a linha: um exit a fecharia
    assert not re.search(r"(?<![$\w-])exit\b", code, re.IGNORECASE)
    # tudo num bloco, sem deixar variáveis na janela
    assert code.strip().startswith("& {") and code.strip().endswith("}")
    assert "$ErrorActionPreference = 'Continue'" in code


def test_shell_script_runs_only_from_main():
    text = SH.read_text(encoding="utf-8")
    assert text.startswith("#!/bin/sh\n")
    # se a conexão cair no meio, o sh não roda um script pela metade
    assert text.rstrip().endswith('main "$@"')
    assert "set -eu" in text and "--proto-redir '=https'" in text


@pytest.mark.parametrize("path", [PS1, SH], ids=["ps1", "sh"])
def test_scripts_install_the_checked_release_wheel(path):
    text = path.read_text(encoding="utf-8")
    assert b"\r\n" not in path.read_bytes()
    assert RELEASES in text and "TRACKPORT_RELEASES" in text
    assert "/latest/download/SHA256SUMS.txt" in text and "/download/v$" in text
    assert "trackport-" in text and "-py3-none-any" in text and "{64}" in text
    assert "uv tool install --force" in text and "--with 'yt-dlp[deno]'" in text
    assert "https://astral.sh/uv/install." in text
    assert "tool update-shell" in text


@pytest.mark.skipif(not (shutil.which("pwsh") or shutil.which("powershell")), reason="sem PowerShell")
def test_powershell_script_parses():
    exe = shutil.which("pwsh") or shutil.which("powershell")
    cmd = (
        "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile("
        f"'{PS1}', [ref]$null, [ref]$e); $e.Count"
    )
    args = [exe, "-NoProfile", "-NonInteractive", "-Command", cmd]
    out = subprocess.run(args, capture_output=True, text=True)
    assert out.returncode == 0 and out.stdout.strip() == "0", out.stdout + out.stderr


@pytest.mark.skipif(not (shutil.which("dash") or shutil.which("sh")), reason="sem sh")
def test_shell_script_parses():
    sh = shutil.which("dash") or shutil.which("sh")
    out = subprocess.run([sh, "-n", SH.as_posix()], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr


@pytest.mark.parametrize("name", ["pacote.yml", "instalador.yml", "windows.yml", "pypi.yml"])
def test_workflow_actions_pinned_by_sha(name):
    text = (WORKFLOWS / name).read_text(encoding="utf-8")
    for ref, comment in re.findall(r"uses:\s*(\S+)(.*)", text):
        if ref == "./.github/workflows/pacote.yml":
            continue
        assert re.fullmatch(r"[\w.-]+/[\w.-]+@[0-9a-f]{40}", ref), ref
        assert re.match(r"\s*# v\d", comment), ref


def test_package_workflow_ships_the_interface():
    text = (WORKFLOWS / "pacote.yml").read_text(encoding="utf-8")
    assert "workflow_call:" in text and "contents: read" in text
    assert "npm run build" in text and "uv build --wheel" in text
    assert "trackport/web/static/index.html" in text
    assert "name: TrackPort-python" in text


def test_installer_workflow_pastes_both_lines_everywhere():
    text = (WORKFLOWS / "instalador.yml").read_text(encoding="utf-8")
    for line in (
        "os: ubuntu-latest",
        "os: macos-latest",
        "os: windows-latest",
        "kind: sh",
        "kind: pwsh",
        "kind: powershell",
        "persist-credentials: false",
        "contents: read",
        "shellcheck site/instalar.sh",
        'bash tests/instalador/rodar.sh "$KIND" wheel',
    ):
        assert line in text, line
    for bad in ("pull_request_target", "secrets.", "write-all"):
        assert bad not in text, bad


def test_pypi_publishes_the_release_wheel_checked_by_its_hash():
    text = (WORKFLOWS / "pypi.yml").read_text(encoding="utf-8")
    # só à mão ou chamado pela release: nunca num push ou pull request
    on = text.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
    assert "workflow_dispatch:" in on and "push" not in on and "pull_request" not in on
    # o nome do arquivo e o ambiente são os que o PyPI confia (trusted publishing)
    assert "name: pypi\n" in text and "url: https://pypi.org/project/trackport/" in text
    assert text.count("id-token: write") == 1 and "\n  contents: read\n" in text
    # a tag vem por variável de ambiente e é conferida antes de qualquer uso
    assert "TAG: ${{ inputs.tag }}" in text and "^v[0-9]+\\.[0-9]+\\.[0-9]+$" in text
    assert text.count("${{ inputs.tag }}") == 2  # o grupo de concorrência e a variável
    assert 'gh release download "$TAG"' in text and "sha256sum --check --strict" in text
    assert "password" not in text and "secrets." not in text
    assert "pypa/gh-action-pypi-publish@" in text


def test_release_calls_pypi_with_its_tag():
    text = (WORKFLOWS / "windows.yml").read_text(encoding="utf-8")
    assert 'gh workflow run pypi.yml --repo "$GITHUB_REPOSITORY" --ref "$TAG" -f tag="$TAG"' in text


def test_pinned_ffmpeg_is_the_last_build_of_a_month():
    # o BtbN guarda por dois anos só o último build de cada mês; os diários somem em 14 dias, e aí o
    # instalador do Windows não monta justo na hora de publicar uma versão
    text = (WORKFLOWS / "windows.yml").read_text(encoding="utf-8")
    year, month, day = map(int, re.search(r"FFMPEG_TAG: autobuild-(\d+)-(\d+)-(\d+)-", text).groups())
    assert day == calendar.monthrange(year, month)[1]
