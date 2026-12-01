"""Compila a interface ao abrir pelo código-fonte, quando o que está em `web/` mudou.

As telas ficam em `static/`, junto com a identificação do código de onde saíram. Quando ela não
bate com o `web/` atual (git pull, troca de branch), as novas são compiladas com o npm (Node.js)
numa pasta à parte, no mesmo disco, e só tomam o lugar das atuais se tudo der certo. Se algo
falhar, ficam as que já estavam. Sem telas nem npm, o servidor mostra uma página explicando.

Uma abertura compila por vez, e telas usadas por outro TrackPort aberto não são trocadas.

Pacotes publicados, o app do Windows e o Docker trazem `static/` pronto e não levam `web/`: ali
nada disto roda, e o Node não é necessário.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path

from trackport.web import filelock
from trackport.web.fingerprint import fingerprint

STATIC_DIR = Path(__file__).parent / "static"
WEB_DIR = Path(__file__).resolve().parents[3] / "web"  # src/trackport/web/build.py → <repo>/web
ID_FILE = ".trackport-build"  # dentro de static/: a identificação do código que gerou as telas
OURS = re.compile(r"(nova|velha)-\d+-\d+")  # as únicas pastas que este módulo apaga
INSTALLING = "npm-em-andamento"  # na pasta de trabalho enquanto o npm instala
RENAME_TRIES = 15
RENAME_WAIT = 0.2  # segundos entre as tentativas
LOCK_WAIT = 600.0  # segundos esperando a compilação de outra abertura
LOCK_POLL = 0.2

# pasta de trabalho -> (arquivo, descritor) que diz "este TrackPort está usando as telas". Fica
# travado até o programa fechar; se ele cair, o sistema solta
_in_use: dict[Path, tuple[Path, int]] = {}

Run = Callable[..., subprocess.CompletedProcess]


def ensure_built(static_dir: Path = STATIC_DIR, web_dir: Path = WEB_DIR, run: Run = subprocess.run) -> bool:
    """Deixa a interface compilada e em dia. Quando não dá para atualizar, ficam as telas que já
    estavam. Devolve False só se não houver tela nenhuma (o servidor segue sem ela)."""
    if (web_dir / "package.json").is_file():
        try:
            _update_one_at_a_time(static_dir, web_dir, run)
        except Exception as e:  # noqa: BLE001 — falhar ao atualizar nunca impede o TrackPort de abrir
            _warn(f"não consegui atualizar a interface ({e}).", static_dir)
    return _has_screens(static_dir)


def _has_screens(static_dir: Path) -> bool:
    return (static_dir / "index.html").is_file()


def _saved_id(static_dir: Path) -> str:
    try:
        return (static_dir / ID_FILE).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        return ""


def _warn(problem: str, static_dir: Path) -> None:
    print(f"  Aviso: {problem}", file=sys.stderr)
    if _has_screens(static_dir):
        print(
            "  O TrackPort abre com as telas anteriores e tenta atualizar de novo na próxima abertura.",
            file=sys.stderr,
        )


def _is_link(path: Path) -> bool:
    """Link simbólico ou junção do Windows."""
    expected = os.path.join(os.path.realpath(path.parent), path.name)
    return os.path.normcase(os.path.realpath(path)) != os.path.normcase(expected)


def _work_dir(static_dir: Path) -> Path:
    """Pasta de trabalho ao lado de static/: no mesmo disco, trocar as telas é só renomear. O
    .gitignore com "*" faz o git ignorá-la em qualquer branch."""
    work = static_dir.with_name(f".{static_dir.name}-build")
    work.mkdir(parents=True, exist_ok=True)
    if _is_link(work):
        raise OSError(f"{work} é um link; apague-o")
    ignore = work / ".gitignore"
    if not ignore.is_file():
        ignore.write_text("*\n", encoding="utf-8")
    return work


def _new_name(work: Path, kind: str) -> Path:
    return work / f"{kind}-{time.time_ns():020d}-{os.getpid()}"


def _remove(path: Path) -> None:
    """Apaga uma pasta criada aqui. Um link com o mesmo nome fica onde está, sem ser seguido."""
    if OURS.fullmatch(path.name) and path.is_dir() and not _is_link(path):
        shutil.rmtree(path, ignore_errors=True)


def _clean(work: Path, kind: str) -> None:
    for path in work.glob(f"{kind}-*"):
        _remove(path)


def _rename(src: Path, dst: Path) -> bool:
    """Renomeia, insistindo um pouco: no Windows, o antivírus segura por instantes o que acabou
    de ser gravado, e um arquivo aberto por outro programa impede mover a pasta."""
    for attempt in range(RENAME_TRIES):
        if attempt:
            time.sleep(RENAME_WAIT)
        try:
            os.rename(src, dst)
            return True
        except OSError:
            continue
    return False


def _recover(static_dir: Path, work: Path) -> None:
    """Se o programa fechou no meio de uma troca, as telas anteriores voltam para o lugar."""
    if _has_screens(static_dir):
        return
    for old in sorted(work.glob("velha-*"), reverse=True):  # a mais recente primeiro
        if OURS.fullmatch(old.name) and _has_screens(old):
            _rename(old, static_dir)
            return


def _swap(static_dir: Path, new: Path, work: Path) -> bool:
    """Põe as telas novas no lugar das atuais. Se não der, as atuais voltam."""
    old = _new_name(work, "velha")
    had_old = static_dir.exists()
    if had_old and not _rename(static_dir, old):
        return False
    if _rename(new, static_dir):
        return True
    if had_old:
        _rename(old, static_dir)  # se nem isto der, o _recover traz de volta na próxima abertura
    return False


def _update(static_dir: Path, web_dir: Path, work: Path, run: Run) -> None:
    _recover(static_dir, work)
    _clean(work, "nova")  # sobras de uma compilação interrompida
    if _has_screens(static_dir):
        _clean(work, "velha")
        if _saved_id(static_dir) == fingerprint(web_dir):
            return
    if not _must_keep(static_dir, work):
        _rebuild(static_dir, web_dir, work, run)


@contextlib.contextmanager
def _build_turn(work: Path) -> Iterator[bool]:
    """A vez de preparar as telas, uma abertura de cada vez. Entrega False se outra demorar mais
    que LOCK_WAIT."""
    fd = filelock.open_lock(work / "trava")
    try:
        mine = filelock.try_lock(fd)
        if not mine:
            print("  Outro TrackPort está preparando a interface; aguardando terminar...", flush=True)
            deadline = time.monotonic() + LOCK_WAIT
            while not mine and time.monotonic() < deadline:
                time.sleep(LOCK_POLL)
                mine = filelock.try_lock(fd)
        yield mine
    finally:
        filelock.release(fd)


def _mark_in_use(work: Path) -> None:
    if work in _in_use:
        return
    with contextlib.suppress(OSError):
        folder = work / "em-uso"
        folder.mkdir(exist_ok=True)
        path = folder / f"{os.getpid()}-{time.time_ns()}"
        fd = filelock.open_lock(path)
        filelock.try_lock(fd)
        _in_use[work] = (path, fd)


def _used_by_another(work: Path) -> bool:
    """True se outro TrackPort aberto estiver servindo estas telas. Apaga os registros dos que
    já fecharam."""
    mine = _in_use.get(work, (None, None))[0]
    found = False
    for path in (work / "em-uso").glob("*"):
        if path == mine:
            continue
        try:
            fd = filelock.open_lock(path)
        except OSError:
            continue
        closed = filelock.try_lock(fd)
        filelock.release(fd)
        if closed:
            with contextlib.suppress(OSError):
                path.unlink()
        else:
            found = True
    return found


def _must_keep(static_dir: Path, work: Path) -> bool:
    """Trocar telas em uso quebraria o outro TrackPort: ele segue com o código antigo do servidor."""
    if not _has_screens(static_dir) or not _used_by_another(work):
        return False
    _warn(
        "a interface mudou, mas há outro TrackPort aberto usando as telas. Feche-o e abra de novo.",
        static_dir,
    )
    return True


def _update_one_at_a_time(static_dir: Path, web_dir: Path, run: Run) -> None:
    try:
        work = _work_dir(static_dir)
    except OSError:
        # sem poder escrever aqui (código-fonte em pasta só de leitura), só há o que avisar se as
        # telas estiverem desatualizadas
        if _has_screens(static_dir) and _saved_id(static_dir) == fingerprint(web_dir):
            return
        raise
    with _build_turn(work) as mine:
        try:
            if mine:
                _update(static_dir, web_dir, work, run)
            else:
                _warn("outro TrackPort ainda prepara a interface e a espera passou do limite.", static_dir)
        finally:
            if _has_screens(static_dir):
                _mark_in_use(work)


def _npm(run: Run, web_dir: Path, args: list[str], label: str, static_dir: Path) -> bool:
    try:
        code = run(args, cwd=web_dir).returncode
    except OSError as e:
        _warn(f"não consegui rodar o {label} ({e}).", static_dir)
        return False
    if code:
        _warn(f"o {label} falhou (veja as mensagens acima; sem internet, o npm pode falhar).", static_dir)
    return not code


def _packages(lock_file: Path) -> dict:
    return json.loads(lock_file.read_text(encoding="utf-8"))["packages"]


def _deps_ready(web_dir: Path, work: Path) -> bool:
    """True se o node_modules estiver completo e igual ao package-lock.json. O npm anota o que
    instalou em node_modules/.package-lock.json; pacotes opcionais de outros sistemas ficam de
    fora."""
    if (work / INSTALLING).exists():  # a última instalação não chegou ao fim
        return False
    try:
        wanted = _packages(web_dir / "package-lock.json")
        installed = _packages(web_dir / "node_modules" / ".package-lock.json")
        for name, package in wanted.items():
            if not name:  # o próprio projeto
                continue
            found = installed.get(name)
            if found is None:
                if package.get("optional") or package.get("devOptional"):
                    continue
                return False
            same = all(found.get(key) == package.get(key) for key in ("version", "integrity"))
            if not same or not (web_dir / name / "package.json").is_file():
                return False
        return installed.keys() <= wanted.keys()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):  # faltando ou ilegível
        return False


def _install(run: Run, web_dir: Path, work: Path, npm: str, static_dir: Path) -> bool:
    """`npm ci`, só se o lock mudou ou se o node_modules estiver incompleto."""
    if _deps_ready(web_dir, work):
        return True
    command = "ci" if (web_dir / "package-lock.json").is_file() else "install"
    marker = work / INSTALLING
    marker.touch()
    if not _npm(run, web_dir, [npm, command, "--no-fund", "--no-audit"], f"npm {command}", static_dir):
        return False
    marker.unlink(missing_ok=True)
    return True


def _relative(path: Path, start: Path) -> str:
    """No Windows o npm passa pelo cmd.exe: um caminho relativo evita que espaços, acentos ou
    símbolos da pasta do projeto cheguem à linha de comando."""
    try:
        return Path(os.path.relpath(os.path.realpath(path), os.path.realpath(start))).as_posix()
    except ValueError:  # outro disco
        return str(path)


def _rebuild(static_dir: Path, web_dir: Path, work: Path, run: Run) -> None:
    npm = shutil.which("npm")
    if not npm:
        if _has_screens(static_dir):
            _warn(
                "o código da interface mudou, mas o npm não foi encontrado (instale o Node.js 20+).",
                static_dir,
            )
        return
    print("  Compilando a interface (leva cerca de um minuto)...", flush=True)
    if not _install(run, web_dir, work, npm, static_dir):
        return
    # calculada depois do npm install (que cria o package-lock.json) e antes de compilar: se o
    # código mudar durante a compilação, a próxima abertura compila de novo
    built_from = fingerprint(web_dir)
    new = _new_name(work, "nova")
    try:
        args = [npm, "run", "build", "--", "--outDir", _relative(new, web_dir), "--emptyOutDir"]
        if not _npm(run, web_dir, args, "npm run build", static_dir):
            print(
                "  Se o erro for das dependências, apague a pasta web/node_modules e abra de novo.",
                file=sys.stderr,
            )
            return
        if not _has_screens(new):
            _warn("a compilação terminou sem gerar a página da interface.", static_dir)
        elif _must_keep(static_dir, work):  # alguém abriu enquanto compilava
            return
        elif _swap(static_dir, new, work):
            (static_dir / ID_FILE).write_text(built_from, encoding="utf-8")
            _clean(work, "velha")
        else:
            _warn("não consegui trocar as telas: algum arquivo delas está em uso.", static_dir)
    finally:
        _remove(new)
