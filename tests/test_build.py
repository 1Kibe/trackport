"""Recompilação automática da interface: identificação, troca das telas e aberturas simultâneas."""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

from trackport.web import build, filelock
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


# --- compilar ao abrir ---

LOCK = {
    "lockfileVersion": 3,
    "packages": {
        "": {"name": "trackport-web"},
        "node_modules/react": {"version": "19.0.0", "integrity": "sha512-a"},
        # binário de outro sistema: o npm não instala, e isso não é instalação incompleta
        "node_modules/de-outro-sistema": {"version": "1.0.0", "integrity": "sha512-b", "optional": True},
    },
}
OLD = "render('um')\n"
NEW = "render('dois')\n"
ANCIENT = "telas antigas\n"


class Done:
    def __init__(self, code: int = 0):
        self.returncode = code


class FakeNpm:
    """Imita no disco o `npm ci` e o `npm run build`, com falhas a pedido. A "tela" compilada é
    uma cópia do src/main.tsx, o que mostra de qual versão do código ela saiu."""

    def __init__(self, web: Path):
        self.web = web
        self.calls: list[str] = []
        self.fail: str | None = None  # "ci" ou "build": para no meio e devolve erro
        self.interrupt: str | None = None  # para no meio como num Ctrl+C
        self.interrupt_after_install = False  # fechado nos scripts finais, com tudo já no disco
        self.during_build = None
        self.outdirs: list[str] = []

    def __call__(self, args, cwd):
        assert isinstance(args, list)  # lista de argumentos, nunca um texto para o shell
        assert Path(cwd) == self.web
        step = "build" if args[1] == "run" else args[1]
        self.calls.append(step)
        return self._build(args) if step == "build" else self._install(step)

    def _stops(self, step: str) -> bool:
        if self.interrupt == step:
            raise KeyboardInterrupt
        return self.fail == step

    def _install(self, step: str) -> Done:
        lock_file = self.web / "package-lock.json"
        if not lock_file.is_file():
            write(lock_file, json.dumps(LOCK))
        modules = self.web / "node_modules"
        shutil.rmtree(modules, ignore_errors=True)
        packages = json.loads(lock_file.read_text(encoding="utf-8"))["packages"]
        installed = {k: v for k, v in packages.items() if k and not v.get("optional")}
        for name in installed:
            write(self.web / name / "package.json", "{}")
        if self._stops(step):
            return Done(1)
        write(modules / ".package-lock.json", json.dumps({"packages": installed}))
        if self.interrupt_after_install:
            raise KeyboardInterrupt
        return Done()

    def _build(self, args) -> Done:
        assert args[1:4] == ["run", "build", "--"]
        self.outdirs.append(args[args.index("--outDir") + 1])
        out = Path(os.path.normpath(self.web / self.outdirs[-1]))
        write(out / "assets" / "app.js", "parcial")
        if self.during_build:
            self.during_build()
        if self._stops("build"):
            return Done(1)
        write(out / "index.html", (self.web / "src" / "main.tsx").read_bytes())
        return Done()


class Project:
    def __init__(self, base: Path):
        self.web = make_web(base, {**WEB_FILES, "package-lock.json": json.dumps(LOCK)})
        self.root = self.web.parent
        self.static = self.root / "src" / "trackport" / "web" / "static"
        self.static.parent.mkdir(parents=True, exist_ok=True)
        self.work = self.static.parent / ".static-build"
        self.npm = FakeNpm(self.web)

    def open(self) -> bool:
        return build.ensure_built(static_dir=self.static, web_dir=self.web, run=self.npm)

    def screens(self) -> str | None:
        index = self.static / "index.html"
        return index.read_text(encoding="utf-8") if index.is_file() else None

    def screens_id(self) -> str:
        return (self.static / build.ID_FILE).read_text(encoding="utf-8")

    def edit(self, content: str) -> None:
        write(self.web / "src" / "main.tsx", content)

    def old_screens(self) -> None:
        """Instalação de antes: telas compiladas sem identificação."""
        write(self.static / "index.html", ANCIENT)

    def calls(self) -> list[str]:
        """O que o npm rodou desde a última pergunta."""
        done, self.npm.calls = self.npm.calls, []
        return done

    def leftovers(self) -> list[str]:
        return sorted(p.name for p in self.work.glob("*") if build.OURS.fullmatch(p.name))


def close_trackport() -> None:
    """Faz o que fechar o programa faria: solta o registro de "telas em uso" deste processo."""
    while build._in_use:
        filelock.release(build._in_use.popitem()[1][1])


@pytest.fixture
def project(tmp_path, monkeypatch):
    monkeypatch.setattr(build.shutil, "which", lambda name: "npm")
    monkeypatch.setattr(build, "RENAME_WAIT", 0)
    yield Project(tmp_path)
    close_trackport()


@pytest.fixture
def built(project):
    """Projeto já aberto uma vez, com as telas em dia."""
    assert project.open()
    project.calls()
    return project


def no_npm(monkeypatch):
    monkeypatch.setattr(build.shutil, "which", lambda name: None)


def test_first_run_compiles_and_records_what_was_compiled(project):
    assert project.open()
    assert project.calls() == ["ci", "build"]
    assert project.screens() == OLD
    assert project.screens_id() == fp.fingerprint(project.web)
    assert project.leftovers() == []


def test_opening_again_without_changes_needs_no_node(built, monkeypatch, capsys):
    no_npm(monkeypatch)
    os.utime(built.web / "src" / "main.tsx", (1, 1))  # a troca de branch muda datas
    capsys.readouterr()
    assert built.open()
    assert built.calls() == []
    assert capsys.readouterr() == ("", "")


def test_changed_code_is_compiled_again(built):
    built.edit(NEW)
    assert built.open()
    assert built.screens() == NEW


def test_switching_branches_back_and_forth_follows_the_code(built):
    for content in (NEW, OLD):
        built.edit(content)
        assert built.open()
        assert "build" in built.calls()
        assert built.screens() == content


def test_old_screens_without_identification_are_compiled_again(project):
    project.old_screens()
    assert project.open()
    assert "build" in project.calls()
    assert project.screens() == OLD


def test_compiles_aside_and_leaves_the_current_screens_alone_until_the_end(built):
    seen = []
    built.npm.during_build = lambda: seen.append((built.screens(), built.screens_id()))
    old_id = built.screens_id()
    built.edit(NEW)
    assert built.open()
    assert seen == [(OLD, old_id)]
    # caminho relativo: o npm.cmd do Windows não precisa lidar com os espaços e acentos
    outdir = built.npm.outdirs[-1]
    assert not Path(outdir).is_absolute() and PROJECT_NAME not in outdir
    assert Path(os.path.normpath(built.web / outdir)).parent == built.work


def test_work_folder_hides_itself_from_git(built):
    assert (built.work / ".gitignore").read_text(encoding="utf-8") == "*\n"


@pytest.mark.parametrize("step", ["ci", "build"])
def test_failure_keeps_the_old_screens_warns_and_tries_again_next_time(project, capsys, step):
    project.old_screens()
    project.npm.fail = step
    assert project.open()
    assert project.screens() == ANCIENT
    assert not (project.static / build.ID_FILE).exists()
    assert project.leftovers() == []
    assert "telas anteriores" in capsys.readouterr().err

    project.npm.fail = None
    assert project.open()
    assert project.screens() == OLD


def test_failure_without_old_screens_returns_false(project):
    project.npm.fail = "build"
    assert not project.open()
    assert project.screens() is None


def test_build_that_produces_no_page_is_a_failure(built):
    built.edit(NEW)
    assert build.ensure_built(static_dir=built.static, web_dir=built.web, run=lambda args, cwd: Done())
    assert built.screens() == OLD


def test_npm_that_cannot_even_start_is_a_failure(built, capsys):
    built.edit(NEW)

    def broken(args, cwd):
        raise OSError("npm não abriu")

    assert build.ensure_built(static_dir=built.static, web_dir=built.web, run=broken)
    assert built.screens() == OLD
    assert "telas anteriores" in capsys.readouterr().err


def test_unexpected_error_never_prevents_opening(built, capsys):
    built.edit(NEW)

    def broken(args, cwd):
        raise RuntimeError("inesperado")

    assert build.ensure_built(static_dir=built.static, web_dir=built.web, run=broken)
    assert built.screens() == OLD
    err = capsys.readouterr().err
    assert "inesperado" in err and "telas anteriores" in err


def test_without_npm_keeps_the_old_screens_and_says_why(built, monkeypatch, capsys):
    built.edit(NEW)
    no_npm(monkeypatch)
    assert built.open()
    assert built.screens() == OLD
    err = capsys.readouterr().err
    assert "Node.js" in err and "telas anteriores" in err


def test_without_npm_and_without_screens_returns_false(project, monkeypatch):
    no_npm(monkeypatch)
    assert not project.open()
    assert project.calls() == []


@pytest.mark.parametrize("compiled", [True, False])
def test_without_the_web_folder_nothing_needs_node(tmp_path, monkeypatch, compiled):
    """Pacote instalado, app do Windows, Docker e Android não levam a pasta web/."""
    monkeypatch.setattr(build.shutil, "which", lambda name: pytest.fail("procurou o Node"))
    static = tmp_path / "pacote" / "static"
    static.mkdir(parents=True)
    if compiled:
        write(static / "index.html", "ok")
    assert build.ensure_built(static_dir=static, web_dir=tmp_path / "web") is compiled
    assert [p.name for p in static.parent.iterdir()] == ["static"]


def test_ctrl_c_during_the_build_keeps_the_old_screens(built):
    built.edit(NEW)
    built.npm.interrupt = "build"
    with pytest.raises(KeyboardInterrupt):
        built.open()
    assert built.screens() == OLD
    built.npm.interrupt = None
    assert built.open()
    assert built.screens() == NEW
    assert built.leftovers() == []


def failing_rename(monkeypatch, fails):
    """Faz o os.rename falhar quando fails(origem, destino), como com um arquivo em uso."""
    real = os.rename

    def rename(src, dst):
        if fails(Path(src), Path(dst)):
            raise PermissionError(13, "em uso", str(src))
        real(src, dst)

    monkeypatch.setattr(build.os, "rename", rename)


@pytest.mark.parametrize("moment", ["saída das antigas", "entrada das novas"])
def test_swap_that_fails_keeps_the_old_screens(built, monkeypatch, capsys, moment):
    built.edit(NEW)
    old_id = built.screens_id()
    if moment == "saída das antigas":
        failing_rename(monkeypatch, lambda src, dst: src == built.static)
    else:
        failing_rename(monkeypatch, lambda src, dst: dst == built.static and src.name.startswith("nova-"))
    assert built.open()
    assert built.screens() == OLD
    assert built.screens_id() == old_id
    assert "em uso" in capsys.readouterr().err


def test_swap_waits_out_a_brief_lock(built, monkeypatch):
    """No Windows, o antivírus costuma segurar por um instante o que acabou de ser gravado."""
    built.edit(NEW)
    busy = [True, True]
    failing_rename(monkeypatch, lambda src, dst: bool(busy and busy.pop()))
    assert built.open()
    assert built.screens() == NEW


@pytest.mark.skipif(sys.platform != "win32", reason="só o Windows impede mover arquivo aberto")
def test_a_really_open_file_does_not_break_the_screens(built):
    built.edit(NEW)
    with open(built.static / "index.html", "rb"):
        assert built.open()
        assert built.screens() == OLD
    assert built.open()
    assert built.screens() == NEW


def test_old_screens_come_back_after_closing_in_the_middle_of_the_swap(built, monkeypatch):
    close_trackport()
    built.edit(NEW)
    child = start_python(
        """
        import os, sys
        from pathlib import Path
        import test_build
        from trackport.web import build

        static, web = Path(sys.argv[1]), Path(sys.argv[2])
        build.shutil.which = lambda name: "npm"
        real = os.rename

        def rename(src, dst):
            if Path(dst) == static:
                os._exit(9)  # o programa fecha entre a saída das antigas e a entrada das novas
            real(src, dst)

        build.os.rename = rename
        build.ensure_built(static_dir=static, web_dir=web, run=test_build.FakeNpm(web))
        """,
        built.static,
        built.web,
    )
    _, err = child.communicate(timeout=60)
    assert child.returncode == 9, err
    assert built.screens() is None

    no_npm(monkeypatch)  # mesmo sem como compilar, as antigas voltam
    assert built.open()
    assert built.screens() == OLD


def test_cleanup_only_removes_folders_it_created(built, tmp_path):
    mine = [built.work / "anotacoes" / "a.txt", built.static.parent / "nova-do-usuario" / "b.txt"]
    outside = tmp_path / "fora" / "c.txt"
    for path in [*mine, outside]:
        write(path, "fica")
    # mesmo com o nome de uma pasta daqui, um link não é seguido
    link_dir(outside.parent, built.work / "nova-1-1")
    built.edit(NEW)
    assert built.open()
    assert all(path.is_file() for path in [*mine, outside])


def test_work_folder_that_cannot_be_created_keeps_the_screens(project, capsys):
    project.old_screens()
    write(project.work, "no lugar da pasta")
    assert project.open()
    assert project.calls() == []
    assert project.screens() == ANCIENT
    assert "Aviso" in capsys.readouterr().err


def test_work_folder_that_cannot_be_created_is_quiet_when_the_screens_are_current(project, capsys):
    """Código-fonte em pasta só de leitura, com as telas em dia: nada a avisar."""
    project.old_screens()
    write(project.static / build.ID_FILE, fp.fingerprint(project.web))
    write(project.work, "no lugar da pasta")
    assert project.open()
    assert project.calls() == []
    assert capsys.readouterr() == ("", "")


def test_without_a_lock_file_npm_install_runs_once(project):
    (project.web / "package-lock.json").unlink()
    assert project.open()
    assert project.calls() == ["install", "build"]
    assert project.open()
    assert project.calls() == []


# --- quando rodar o npm ci ---

HIDDEN_LOCK = "node_modules/.package-lock.json"  # a lista do que o npm instalou


def change_lock(project: Project, edit) -> None:
    lock = json.loads(json.dumps(LOCK))
    edit(lock["packages"])
    write(project.web / "package-lock.json", json.dumps(lock))


def newer_react(packages: dict) -> None:
    packages["node_modules/react"].update(version="19.1.0", integrity="sha512-c")


def test_changed_code_does_not_reinstall(built):
    built.edit(NEW)
    assert built.open()
    assert built.calls() == ["build"]


@pytest.mark.parametrize(
    "edit",
    [newer_react, lambda packages: packages.pop("node_modules/react")],
    ids=["outra versão", "dependência removida"],
)
def test_changed_lock_reinstalls(built, edit):
    change_lock(built, edit)
    assert built.open()
    assert built.calls() == ["ci", "build"]


def listed_but_gone(web: Path) -> None:
    """Binário opcional deste sistema: o npm diz que instalou, mas a pasta sumiu."""
    hidden = json.loads((web / HIDDEN_LOCK).read_text(encoding="utf-8"))
    hidden["packages"]["node_modules/de-outro-sistema"] = LOCK["packages"]["node_modules/de-outro-sistema"]
    write(web / HIDDEN_LOCK, json.dumps(hidden))


@pytest.mark.parametrize(
    "damage",
    [
        lambda web: shutil.rmtree(web / "node_modules"),
        lambda web: shutil.rmtree(web / "node_modules" / "react"),
        lambda web: (web / HIDDEN_LOCK).unlink(),
        lambda web: write(web / HIDDEN_LOCK, '{"packages": {'),
        listed_but_gone,
    ],
    ids=["sem node_modules", "pacote apagado", "sem a lista do npm", "lista cortada", "opcional sumiu"],
)
def test_missing_or_incomplete_node_modules_is_reinstalled(built, damage):
    damage(built.web)
    built.edit(NEW)
    assert built.open()
    assert built.calls() == ["ci", "build"]


def test_dependencies_installed_by_hand_are_reused(project):
    project.old_screens()
    project.npm._install("ci")  # um `npm ci` rodado antes, fora do TrackPort
    assert project.open()
    assert project.calls() == ["build"]


def test_failed_build_does_not_reinstall_next_time(built, capsys):
    built.edit(NEW)
    built.npm.fail = "build"
    assert built.open()
    err = capsys.readouterr().err
    assert "dependências" in err and "web/node_modules" in err  # a saída se o erro for delas
    built.calls()
    built.npm.fail = None
    assert built.open()
    assert built.calls() == ["build"]


@pytest.mark.parametrize("moment", ["no meio", "no fim, com os arquivos já no lugar"])
def test_interrupted_install_is_never_taken_as_ready(built, moment):
    change_lock(built, newer_react)
    if moment == "no meio":
        built.npm.interrupt = "ci"
    else:
        built.npm.interrupt_after_install = True
    with pytest.raises(KeyboardInterrupt):
        built.open()
    assert built.screens() == OLD
    built.npm.interrupt, built.npm.interrupt_after_install = None, False
    built.calls()
    assert built.open()
    assert built.calls() == ["ci", "build"]


# --- duas aberturas ---

# outro TrackPort de verdade: compila (ou não), diz o resultado e continua aberto, como um servidor.
# Com "segura", a compilação dele só termina quando o teste mandar: nada depende de tempo
OTHER_TRACKPORT = """
import os, sys, time
from pathlib import Path
import test_build
from trackport.web import build

static, web, log = (Path(arg) for arg in sys.argv[1:4])
holds, stays = sys.argv[4] == "True", float(sys.argv[5])
build.shutil.which = lambda name: "npm"
npm = test_build.FakeNpm(web)

def slow_build():
    with log.open("a") as file:
        print(os.getpid(), file=file)
    if holds:
        test_build.wait_until(log.with_suffix(".solta").exists, 60)

npm.during_build = slow_build
print("pronto", build.ensure_built(static_dir=static, web_dir=web, run=npm), os.getpid(), flush=True)
time.sleep(stays)
"""


class Other:
    def __init__(self, project: Project, log: Path, holds: bool = False, stays: float = 0):
        self.log = log
        self.process = start_python(OTHER_TRACKPORT, project.static, project.web, log, holds, stays)

    def builds(self) -> list[int]:
        """PIDs de quem compilou, na ordem."""
        return [int(line) for line in self.log.read_text().split()] if self.log.exists() else []

    def release(self) -> None:
        self.log.with_suffix(".solta").touch()

    def line_with(self, text: str) -> str:
        """Lê a saída dele até a linha esperada."""
        for line in self.process.stdout:
            if text in line:
                return line
        raise AssertionError(self.process.stderr.read())

    def ready(self) -> int:
        """Espera o ensure_built() dele terminar com sucesso e devolve o PID."""
        _, result, pid = self.line_with("pronto").split()
        assert result == "True"
        return int(pid)

    def close(self) -> None:
        self.process.kill()
        self.process.communicate()


def hold_lock(path: Path) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = filelock.open_lock(path)
    assert filelock.try_lock(fd)
    return fd


def test_two_openings_at_once_compile_only_once(project, tmp_path):
    project.old_screens()
    log = tmp_path / "compilacoes.txt"
    others = [Other(project, log, holds=True)]
    try:
        assert wait_until(others[0].builds, 30)
        others.append(Other(project, log, holds=True))
        others[1].line_with("aguardando")  # a segunda está parada enquanto a primeira compila
        others[0].release()
        for other in others:
            other.ready()
    finally:
        for other in others:
            other.close()
    assert len(others[0].builds()) == 1
    assert project.screens() == OLD


def test_closing_by_force_while_compiling_does_not_block_the_next_opening(project, tmp_path, monkeypatch):
    monkeypatch.setattr(build, "LOCK_WAIT", 20)
    project.old_screens()
    other = Other(project, tmp_path / "compilacoes.txt", holds=True)
    try:
        assert wait_until(other.builds, 30)
        os.kill(other.builds()[0], signal.SIGTERM)
        assert project.open()
    finally:
        other.close()
    assert "build" in project.calls()
    assert project.screens() == OLD
    assert project.leftovers() == []


def test_screens_used_by_another_open_trackport_are_not_replaced(built, tmp_path, capsys):
    other = Other(built, tmp_path / "compilacoes.txt", stays=60)
    try:
        pid = other.ready()
        built.edit(NEW)
        assert built.open()
        assert built.calls() == []
        assert built.screens() == OLD
        assert "outro TrackPort" in capsys.readouterr().err
        os.kill(pid, signal.SIGTERM)  # mesmo fechado à força, ele deixa de contar
    finally:
        other.close()
    assert wait_until(lambda: built.open() and built.screens() == NEW)
    assert list((built.work / "em-uso").iterdir()) != []  # sobra só o registro desta abertura
    assert len(list((built.work / "em-uso").iterdir())) == 1


def test_screens_that_came_into_use_during_the_build_are_not_replaced(built, capsys):
    held = []
    built.npm.during_build = lambda: held.append(hold_lock(built.work / "em-uso" / "outro"))
    built.edit(NEW)
    try:
        assert built.open()
        assert built.screens() == OLD
        assert "outro TrackPort" in capsys.readouterr().err
        assert built.leftovers() == []
    finally:
        filelock.release(held[0])


def test_with_no_screens_to_protect_another_opening_does_not_stop_the_build(project):
    fd = hold_lock(project.work / "em-uso" / "outro")
    try:
        assert project.open()
    finally:
        filelock.release(fd)
    assert project.screens() == OLD


def test_waiting_for_another_build_has_a_limit(built, monkeypatch, capsys):
    monkeypatch.setattr(build, "LOCK_WAIT", 0.3)
    monkeypatch.setattr(build, "LOCK_POLL", 0.05)
    built.edit(NEW)
    fd = hold_lock(built.work / "trava")
    try:
        started = time.monotonic()
        assert built.open()
        assert time.monotonic() - started < 10
    finally:
        filelock.release(fd)
    assert built.calls() == []
    assert built.screens() == OLD
    captured = capsys.readouterr()
    assert "aguardando" in captured.out and "Aviso" in captured.err
