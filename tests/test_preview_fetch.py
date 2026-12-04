"""O lado do servidor do processo que baixa: prazo, tamanho e cancelamento valem em qualquer momento, e o
processo sai junto com tudo que abriu. O processo de verdade é trocado por um falso (sem rede)."""

from __future__ import annotations

import json
import os
import sys
import textwrap
import threading
from pathlib import Path

import pytest

from trackport.preview import errors, fetch, worker
from trackport.preview.errors import PreviewError
from trackport.preview.fetch import Control
from trackport.preview.folder import Slot

FAKE = textwrap.dedent(
    """
    import json, os, subprocess, sys, threading, time
    req = json.loads(sys.stdin.readline())
    video, name = req["video"], req["name"]
    kind = "code" if video.startswith("code") else video.split("/")[0].rstrip("0")
    block = [sys.executable, "-c", "import threading; threading.Event().wait()"]
    if kind == "ok":
        open(name, "wb").write(b"\\0" * 1000)
    elif kind == "code":
        sys.exit(int(video[4:7]))
    elif kind == "env":
        keys = ("TMP", "TEMP", "TMPDIR", "DENO_DIR", "YTDLP_NO_PLUGINS")
        keys += ("PYTHONINSPECT", "PYTHONDONTWRITEBYTECODE")
        data = {k: os.environ.get(k) for k in keys}
        data["cwd"] = os.getcwd()
        data["req"] = req
        open(name, "w", encoding="utf-8").write(json.dumps(data))
    elif kind == "hang":
        open(name, "wb").write(b"\\0" * 10)
        threading.Event().wait()
    elif kind == "grow":
        with open(name, "wb") as f:
            for _ in range(200):
                f.write(b"\\0" * 1000)
                f.flush()
                time.sleep(0.005)
        threading.Event().wait()
    elif kind in ("spawn", "guard"):
        if kind == "guard":
            from trackport.preview import worker
            worker._start_guards(sys.stdin.buffer, 60)
        p = subprocess.Popen(block)
        open("neto.pid", "w").write(str(p.pid))
        open(name, "wb").write(b"\\0")
        threading.Event().wait()
    elif kind == "nostdin":
        threading.Event().wait()
    """
)


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def slot(tmp_path):
    folder = tmp_path / "Prévias çã" / "dono-x"
    folder.mkdir(parents=True)
    return Slot(folder, "0123456789abcdef0123456789abcdef")


@pytest.fixture
def fake(tmp_path):
    script = tmp_path / "falso.py"
    script.write_text(FAKE, encoding="utf-8")
    return [fetch._python()[0], str(script)]  # sem iniciador no meio (ver o teste abaixo)


def until(pred, timeout: float = 10.0) -> bool:
    gate = threading.Event()
    for _ in range(int(timeout / 0.01)):
        if pred():
            return True
        gate.wait(0.01)
    return pred()


def gone(pid: int, timeout: float = 10.0) -> bool:
    """O processo terminou (nos dois sistemas, sem depender de ser filho deste)."""
    if os.name == "nt":
        import ctypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.OpenProcess.restype = ctypes.c_void_p
        h = k32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not h:
            return True
        try:
            return k32.WaitForSingleObject(ctypes.c_void_p(h), int(timeout * 1000)) == 0
        finally:
            k32.CloseHandle(ctypes.c_void_p(h))

    def dead() -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        return False

    return until(dead, timeout)


def run(slot, sandbox, control, command, video, max_bytes=40_000):
    return fetch.download(
        video, slot, sandbox, control, max_seconds=1200, max_bytes=max_bytes, command=command, poll=0.01
    )


def _released(path: Path) -> bool:
    if not path.exists():
        return True
    other = path.with_name(path.name + ".x")
    try:
        os.replace(path, other)
    except OSError:
        return False
    os.replace(other, path)
    return True


def released(path: Path) -> bool:
    """Ninguém mais segura o arquivo (no Windows, um arquivo aberto não pode ser renomeado). O antivírus
    do Windows pode ler um arquivo recém-gravado por alguns milissegundos: por isso, espera um pouco."""
    return until(lambda: _released(path), 5)


# ───────────── comando e ambiente ─────────────


def test_command_runs_the_worker_module_without_writing_bytecode(monkeypatch):
    monkeypatch.delattr(sys, "frozen", raising=False)
    command = fetch.default_command()
    assert command[1:3] == ["-B", "-I"]  # sem a pasta atual no sys.path nem PYTHON* do ambiente


@pytest.mark.skipif(
    os.name != "nt" or sys.prefix == sys.base_prefix, reason="só numa venv do Windows há iniciador"
)
def test_no_launcher_process_between_the_server_and_the_worker(tmp_path, monkeypatch):
    # o python.exe de uma venv do Windows abre outro processo logo ao iniciar, antes de o servidor
    # prendê-lo no Job: o que esse outro processo abrisse escaparia do Job
    monkeypatch.delattr(sys, "frozen", raising=False)
    command = fetch.default_command()
    script = "import os, yt_dlp, trackport.preview.worker\nopen('pid.txt', 'w').write(str(os.getpid()))"
    proc = fetch._spawn([command[0], "-B", "-c", script], tmp_path, fetch.child_env(tmp_path / "s"))
    try:
        assert proc.wait(60) == 0  # o Python aberto enxerga os pacotes da venv
    finally:
        proc.stdin.close()
    assert int((tmp_path / "pid.txt").read_text()) == proc.pid  # nenhum processo no meio


def test_worker_never_imports_modules_planted_in_its_folder(tmp_path, monkeypatch):
    # a pasta atual do processo é a das prévias: nada que ele ponha lá pode ser importado
    monkeypatch.delattr(sys, "frozen", raising=False)
    (tmp_path / "json.py").write_text("open('plantado.txt', 'w').write('x')\nraise SystemExit(7)\n")
    proc = fetch._spawn(fetch.default_command(), tmp_path, fetch.child_env(tmp_path / "s"))
    proc.stdin.close()
    proc.wait(60)
    assert not (tmp_path / "plantado.txt").exists()


def test_child_env_passes_only_what_the_worker_needs(tmp_path, monkeypatch):
    for key in ("SPOTIFY_CLIENT_SECRET", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "OPENAI_API_KEY"):
        monkeypatch.setenv(key, "segredo")
    keep = {
        "PATH": "/bin",
        "SYSTEMROOT": "C:/Windows",
        "USERPROFILE": "C:/Users/x",
        "HOME": "/home/x",
        "APPDATA": "a",
        "LOCALAPPDATA": "l",
        "HTTPS_PROXY": "http://proxy:1",
        "NO_PROXY": "localhost",
        "SSL_CERT_FILE": "c.pem",
    }
    for key, value in keep.items():
        monkeypatch.setenv(key, value)
    env = fetch.child_env(tmp_path / "s")
    upper = {k.upper(): v for k, v in env.items()}
    for key in ("SPOTIFY_CLIENT_SECRET", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "OPENAI_API_KEY"):
        assert key not in upper
    assert "segredo" not in env.values()
    for key, value in keep.items():
        assert upper[key] == value
    for key in ("TMP", "TEMP", "TMPDIR", "DENO_DIR"):
        assert upper[key].startswith(str(tmp_path / "s"))


@pytest.mark.skipif(os.name == "nt", reason="só no POSIX há grupo de processos")
def test_kill_reaches_grandchildren_after_the_child_was_reaped(slot, tmp_path):
    script = tmp_path / "pai.py"
    script.write_text(
        "import subprocess, sys\n"
        "p = subprocess.Popen([sys.executable, '-c', 'import threading; threading.Event().wait()'])\n"
        "open('neto.pid', 'w').write(str(p.pid))\n"
    )
    proc = fetch._spawn([sys.executable, str(script)], slot.folder, fetch.child_env(tmp_path / "s"))
    tree = fetch._Tree(proc)
    assert proc.wait(30) == 0  # o pai já saiu e foi recolhido; o neto continua
    grandchild = int((slot.folder / "neto.pid").read_text())
    assert not gone(grandchild, 0.2)
    tree.kill()
    assert gone(grandchild)


def test_packaged_app_runs_itself_with_the_worker_flag(monkeypatch):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    assert fetch.default_command() == [sys.executable, worker.FLAG]


def test_without_a_python_there_is_no_preview(monkeypatch, slot, tmp_path):
    monkeypatch.setattr(sys, "executable", "")
    assert fetch.default_command() is None
    with pytest.raises(PreviewError) as e:
        fetch.download("ok000000000", slot, tmp_path / "s", Control(60), max_seconds=1, max_bytes=1)
    assert e.value.code == errors.FAILED


def test_child_gets_a_sandbox_for_caches_and_no_plugins(slot, fake, tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONINSPECT", "1")
    sandbox = tmp_path / "trava" / "nada"
    run(slot, sandbox, Control(60), fake, "env00000000")
    data = json.loads(slot.audio.read_text(encoding="utf-8"))
    for key in ("TMP", "TEMP", "TMPDIR", "DENO_DIR"):
        assert Path(data[key]).parent == sandbox
    assert data["YTDLP_NO_PLUGINS"] == "1"
    assert data["PYTHONINSPECT"] is None
    assert data["PYTHONDONTWRITEBYTECODE"] == "1"
    assert Path(data["cwd"]) == slot.folder  # acentos no caminho
    assert data["req"] == {
        "service": "youtube_music",
        "video": "env00000000",
        "name": slot.audio.name,
        "seconds": 1200,
        "bytes": 40_000,
        "deadline": 60,
    }


def test_soundcloud_request_names_its_service(slot, fake, tmp_path):
    run(slot, tmp_path / "s", Control(60), fake, "env/faixa-do-soundcloud")
    req = json.loads(slot.audio.read_text(encoding="utf-8"))["req"]
    assert req["service"] == "soundcloud" and req["video"] == "env/faixa-do-soundcloud"


@pytest.mark.parametrize("bad", ["env/sets", "https://soundcloud.com/env/x", "env/x/y", "../x"])
def test_ids_of_no_service_never_start_the_worker(slot, fake, tmp_path, bad):
    with pytest.raises(PreviewError) as e:
        run(slot, tmp_path / "s", Control(60), fake, bad)
    assert e.value.code == errors.NOT_ALLOWED and not slot.audio.exists()


# ───────────── resultado ─────────────


def test_success_leaves_only_the_audio_and_nothing_open(slot, fake, tmp_path):
    run(slot, tmp_path / "s", Control(60), fake, "ok000000000")
    assert slot.audio.stat().st_size == 1000
    assert released(slot.audio)


@pytest.mark.parametrize(
    ("status", "code"),
    [
        (71, errors.TOO_LONG),
        (72, errors.TOO_LARGE),
        (73, errors.UNSUPPORTED),
        (74, errors.NETWORK),
        (75, errors.NO_SPACE),
        (70, errors.FAILED),
        (1, errors.FAILED),
    ],
)
def test_exit_code_becomes_the_error(slot, fake, tmp_path, status, code):
    with pytest.raises(PreviewError) as e:
        run(slot, tmp_path / "s", Control(60), fake, f"code{status:03d}0000")
    assert e.value.code == code


# o processo de verdade, aberto como o servidor abre (`_BOOT`), com a vigia da entrada padrão e o prazo
# ligados; só o yt-dlp é trocado: grava 1000 bytes e devolve o código pedido no id do vídeo
REAL = (
    "import sys; sys.path.insert(0, sys.argv[1]); from trackport.preview import worker; "
    "worker.run = lambda req: (open(req['name'], 'wb').write(bytes(1000)), int(req['video'][4:7]))[1]; "
)


@pytest.mark.parametrize(("status", "code"), [(0, None), (74, errors.NETWORK)])
def test_the_real_worker_result_reaches_the_server(slot, tmp_path, monkeypatch, status, code):
    monkeypatch.delattr(sys, "frozen", raising=False)
    command = [*fetch.default_command()[:3], "-c", REAL + fetch._BOOT, str(fetch._ROOT)]
    video = f"code{status:03d}0000"
    if code is None:
        run(slot, tmp_path / "s", Control(60), command, video)
        assert slot.audio.stat().st_size == 1000
        assert released(slot.audio)
    else:
        with pytest.raises(PreviewError) as e:
            run(slot, tmp_path / "s", Control(60), command, video)
        assert e.value.code == code


# ───────────── cancelar, prazo e tamanho, em qualquer momento ─────────────


def test_cancel_before_starting_starts_nothing(slot, fake, tmp_path):
    control = Control(60)
    control.cancel()
    with pytest.raises(PreviewError) as e:
        run(slot, tmp_path / "s", control, fake, "ok000000000")
    assert e.value.code == errors.CANCELLED
    assert not slot.audio.exists()


@pytest.mark.parametrize("video", ["nostdin0000", "hang0000000"])  # antes de ler o pedido / no meio
def test_cancel_kills_the_process_at_any_moment(slot, fake, tmp_path, video):
    control = Control(60)
    seen = {}

    def go():
        try:
            run(slot, tmp_path / "s", control, fake, video)
        except PreviewError as e:
            seen["code"] = e.code

    t = threading.Thread(target=go)
    t.start()
    if video == "hang0000000":
        assert until(slot.audio.exists)
    control.cancel()
    t.join(10)
    assert not t.is_alive()
    assert seen["code"] == errors.CANCELLED
    assert released(slot.audio)


def test_deadline_kills_it_even_if_it_never_answers(slot, fake, tmp_path):
    clock = Clock()
    control = Control(60, clock=clock)
    seen = {}

    def go():
        try:
            run(slot, tmp_path / "s", control, fake, "hang0000000")
        except PreviewError as e:
            seen["code"] = e.code

    t = threading.Thread(target=go)
    t.start()
    assert until(slot.audio.exists)
    clock.now = 60
    t.join(10)
    assert seen["code"] == errors.TIMEOUT


def test_file_growing_past_the_limit_is_stopped_by_the_server(slot, fake, tmp_path):
    with pytest.raises(PreviewError) as e:
        run(slot, tmp_path / "s", Control(60), fake, "grow0000000", max_bytes=20_000)
    assert e.value.code == errors.TOO_LARGE
    assert slot.audio.stat().st_size < 200_000
    assert released(slot.audio)


def test_everything_the_process_opened_dies_with_it(slot, fake, tmp_path):
    control = Control(60)
    seen = {}

    def go():
        try:
            run(slot, tmp_path / "s", control, fake, "spawn000000")
        except PreviewError as e:
            seen["code"] = e.code

    t = threading.Thread(target=go)
    t.start()
    pid_file = slot.folder / "neto.pid"
    assert until(lambda: pid_file.exists() and pid_file.read_text())
    grandchild = int(pid_file.read_text())
    control.cancel()
    t.join(10)
    assert seen["code"] == errors.CANCELLED
    assert gone(grandchild)


def test_if_the_server_dies_the_process_and_its_children_die_too(slot, fake, tmp_path):
    proc = fetch._spawn(fake, slot.folder, fetch.child_env(tmp_path / "s"))
    tree = fetch._Tree(proc)
    tree.attach()
    try:
        fetch._send(proc, {"video": "guard000000", "name": slot.audio.name})
        pid_file = slot.folder / "neto.pid"
        assert until(lambda: pid_file.exists() and pid_file.read_text())
        grandchild = int(pid_file.read_text())
        # o servidor caiu: o sistema fecha a entrada padrão e (no Windows) o Job
        proc.stdin.close()
        tree.close()
        assert proc.wait(timeout=10) is not None
        assert gone(grandchild)
    finally:
        tree.kill()
        if proc.poll() is None:
            proc.kill()
            proc.wait(10)


def test_failing_to_attach_the_kill_group_never_leaves_it_running(slot, fake, tmp_path, monkeypatch):
    started = []
    real = fetch._spawn

    def spawn(*a, **k):
        p = real(*a, **k)
        started.append(p)
        return p

    def broken(self):
        raise OSError("sem Job")

    monkeypatch.setattr(fetch, "_spawn", spawn)
    monkeypatch.setattr(fetch._Tree, "attach", broken)
    with pytest.raises(PreviewError) as e:
        run(slot, tmp_path / "s", Control(60), fake, "hang0000000")
    assert e.value.code == errors.FAILED
    assert started[0].poll() is not None
    assert not slot.audio.exists()


def test_control_reports_cancel_reason_and_timeout():
    clock = Clock()
    c = Control(10, clock=clock)
    c.check()
    assert c.remaining() == 10
    clock.now = 10
    with pytest.raises(PreviewError) as e:
        c.check()
    assert e.value.code == errors.TIMEOUT
    c2 = Control(10, clock=clock)
    c2.cancel(errors.NOT_ALLOWED)
    with pytest.raises(PreviewError) as e:
        c2.check()
    assert e.value.code == errors.NOT_ALLOWED
    assert c2.wait(5) is True
