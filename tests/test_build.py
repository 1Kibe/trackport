"""Recompilação automática da interface: identificação, troca das telas e aberturas simultâneas."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

from trackport.web import filelock
from trackport.web import fingerprint as fp

SRC = Path(__file__).resolve().parents[1] / "src"

# caminho com espaços e acentos: é onde o Windows e o npm costumam tropeçar
PROJECT_NAME = "meu projeto de música (ção)"

WEB_FILES = {
    "index.html": "<!doctype html>\n<title>TrackPort</title>\n",
    "package.json": '{"name": "trackport-web"}\n',
    "package-lock.json": '{"lockfileVersion": 3, "packages": {"": {}}}\n',
    "tsconfig.json": "{}\n",
    "vite.config.ts": "export default {}\n",
    "public/icon.svg": "<svg/>\n",
    "src/main.tsx": "render('um')\n",
    "src/views/Home.tsx": "export const Home = 1\n",
}


def write(path: Path, content: str | bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content.encode("utf-8") if isinstance(content, str) else content)


def make_web(root: Path, files: dict[str, str] = WEB_FILES) -> Path:
    web = root / PROJECT_NAME / "web"
    for name, content in files.items():
        write(web / name, content)
    return web


def link_dir(target: Path, link: Path) -> None:
    """Link para uma pasta. No Windows usa junção, que não pede administrador."""
    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link, target_is_directory=True)


def start_python(code: str, *args: object) -> subprocess.Popen:
    """Outro processo de verdade, para o que só se prova entre processos."""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(SRC), str(Path(__file__).parent)])}
    env["PYTHONIOENCODING"] = "utf-8"
    return subprocess.Popen(
        [sys.executable, "-c", textwrap.dedent(code), *map(str, args)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )


def wait_until(condition, seconds: float = 10.0) -> bool:
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.02)
    return True


# --- identificação do que entra na compilação ---


def test_fingerprint_ignores_dates_and_creation_order(tmp_path):
    first = make_web(tmp_path / "a")
    second = make_web(tmp_path / "b", dict(reversed(list(WEB_FILES.items()))))
    for path in second.rglob("*"):
        os.utime(path, (1, 1))
    assert fp.fingerprint(first) == fp.fingerprint(second)


@pytest.mark.parametrize("name", sorted(WEB_FILES))
def test_fingerprint_changes_with_the_content_of_each_input(tmp_path, name):
    web = make_web(tmp_path)
    before = fp.fingerprint(web)
    write(web / name, WEB_FILES[name] + "// outra\n")
    assert fp.fingerprint(web) != before


def test_fingerprint_changes_when_a_file_is_added_removed_or_renamed(tmp_path):
    web = make_web(tmp_path)
    original = fp.fingerprint(web)

    write(web / "postcss.config.js", "export default {}\n")
    added = fp.fingerprint(web)
    (web / "postcss.config.js").unlink()
    assert fp.fingerprint(web) == original

    (web / "src/views/Home.tsx").rename(web / "src/views/Inicio.tsx")
    renamed = fp.fingerprint(web)
    (web / "src/views/Inicio.tsx").unlink()
    removed = fp.fingerprint(web)
    assert len({original, added, renamed, removed}) == 4


@pytest.mark.parametrize(
    "name",
    [
        "node_modules/react/index.js",
        "node_modules/.package-lock.json",
        "dist/index.html",
        "dev-dist/sw.js",
        "coverage/lcov.info",
        ".vite/deps/react.js",
        ".env",
        ".env.local",
        ".DS_Store",
        "src/.main.tsx.swp",
        "src/main.tsx~",
        "src/#main.tsx#",
        "src/main.tsx.tmp",
        "src/main.tsx.orig",
        "vite.config.ts.timestamp-1700000000-abc.mjs",
        "tsconfig.tsbuildinfo",
        "ajustes.local",
        "npm-debug.log",
        "public/Thumbs.db",
        "public/desktop.ini",
    ],
)
def test_fingerprint_leaves_out_dependencies_outputs_and_temporary_files(tmp_path, name):
    web = make_web(tmp_path)
    before = fp.fingerprint(web)
    write(web / name, "lixo\n")
    assert fp.fingerprint(web) == before


def test_fingerprint_ignores_line_endings_of_text_files(tmp_path):
    web = make_web(tmp_path)
    before = fp.fingerprint(web)
    for name, content in WEB_FILES.items():
        write(web / name, content.replace("\n", "\r\n"))
    assert fp.fingerprint(web) == before


def test_fingerprint_keeps_binary_files_byte_by_byte(tmp_path):
    web = make_web(tmp_path)
    write(web / "public/icon.png", b"\x89PNG\r\n\x1a\n\x00\x00")
    before = fp.fingerprint(web)
    write(web / "public/icon.png", b"\x89PNG\n\x1a\n\x00\x00")
    assert fp.fingerprint(web) != before


def test_fingerprint_does_not_follow_links_out_of_web(tmp_path):
    web = make_web(tmp_path)
    outside = tmp_path / "fora"
    write(outside / "segredo.txt", "um\n")
    before = fp.fingerprint(web)
    link_dir(outside, web / "src" / "atalho")
    linked = fp.fingerprint(web)
    write(outside / "segredo.txt", "dois\n")
    write(outside / "novo.txt", "três\n")
    assert fp.fingerprint(web) == linked
    assert linked != before  # o link em si conta: criar ou apagar muda a interface


def test_fingerprint_survives_a_link_loop(tmp_path):
    web = make_web(tmp_path)
    link_dir(web, web / "src" / "volta")
    assert fp.fingerprint(web) == fp.fingerprint(web)


# --- trava entre processos ---


def test_lock_is_exclusive_until_released(tmp_path):
    path = tmp_path / "trava"
    first, second = filelock.open_lock(path), filelock.open_lock(path)
    assert filelock.try_lock(first)
    assert not filelock.try_lock(second)
    filelock.release(first)
    assert filelock.try_lock(second)
    filelock.release(second)


def test_lock_of_a_killed_process_does_not_stay_stuck(tmp_path):
    path = tmp_path / "trava"
    child = start_python(
        """
        import os, sys, time
        from trackport.web import filelock
        assert filelock.try_lock(filelock.open_lock(sys.argv[1]))
        print(os.getpid(), flush=True)
        time.sleep(60)
        """,
        path,
    )
    try:
        # o PID vem de dentro: no Windows, o python do venv é um lançador de outro processo
        pid = int(child.stdout.readline())
        fd = filelock.open_lock(path)
        assert not filelock.try_lock(fd)
        os.kill(pid, signal.SIGTERM)  # morre sem soltar nada, como num fechamento à força
        assert wait_until(lambda: filelock.try_lock(fd))
        filelock.release(fd)
    finally:
        child.kill()
        child.communicate()
