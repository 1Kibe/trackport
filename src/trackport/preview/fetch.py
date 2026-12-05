"""O processo que baixa uma prévia: o lado do servidor.

O yt-dlp roda num processo à parte (`worker.py`) porque o runtime JS que ele usa roda sem tempo limite e
uma leitura de rede lenta não tem como ser interrompida numa thread. Daqui, o servidor:

* abre o processo na pasta das prévias do dono, sem janela, com as pastas de cache e temporárias
  apontando para um caminho que não pode ser criado (nada é gravado fora da pasta das prévias) e sem
  plugins do yt-dlp;
* prende o processo e tudo que ele abrir: no Windows, num Job que encerra tudo quando é fechado (inclusive
  se o TrackPort cair); no macOS e no Linux, num grupo de processos próprio. Se não der para prender, o
  processo é encerrado antes de começar;
* a cada `poll` segundos, sem segurar nenhuma trava, confere o tamanho do arquivo no disco, o prazo e o
  cancelamento, e encerra tudo na hora se algum passou. O processo também se encerra sozinho se a entrada
  padrão fechar (o servidor caiu) ou se o prazo dele passar.

O resultado vem só do código de saída: nenhum texto do processo é lido.

No Android o Python roda dentro do app (Chaquopy): não há um executável Python para abrir. Lá (`in_process`)
o mesmo `worker.run` roda numa thread do servidor (`_InProcess`), com a mesma conferência de tamanho, prazo
e cancelamento feita daqui e o mesmo código de saída. O que só existe para um processo não vale na thread: o
ambiente enxuto, a pasta atual, o Job e o grupo de processos, o `-I` e a vigia da entrada padrão. O
cancelamento chega ao yt-dlp pelo gancho de progresso e uma leitura parada termina pelo tempo limite do
socket (`THREAD_SOCKET_TIMEOUT`), não na hora.
"""

from __future__ import annotations

import contextlib
import json
import math
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

from trackport import origin
from trackport.preview import errors, worker
from trackport.preview.errors import PreviewError
from trackport.preview.folder import Slot

POLL = 0.1  # segundos entre uma conferência e outra
THREAD_SOCKET_TIMEOUT = 5  # na thread não dá para matar a leitura: ela precisa terminar sozinha, logo
THREAD_JOIN = 1  # segundos que o servidor espera a thread depois de cancelar: ela não pode ser morta, e o
# prazo do servidor não pode atrasar por causa dela
_ROOT = Path(__file__).resolve().parents[2]  # a pasta que contém o pacote trackport
# Só isto do ambiente do servidor chega ao processo que baixa (ele não precisa de nenhum segredo): o que
# o Windows e o runtime JS do yt-dlp exigem para abrir, onde ficam o perfil e as pastas temporárias, o
# idioma e os proxies e certificados da rede. Os nomes são comparados sem diferenciar maiúsculas.
_KEEP = frozenset(
    [
        "PATH",
        "PATHEXT",
        "SYSTEMROOT",
        "SYSTEMDRIVE",
        "WINDIR",
        "COMSPEC",
        "OS",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "PROGRAMW6432",
        "COMMONPROGRAMFILES",
        "COMMONPROGRAMFILES(X86)",
        "COMMONPROGRAMW6432",
        "PROCESSOR_ARCHITECTURE",
        "NUMBER_OF_PROCESSORS",
        "USERNAME",
        "USERDOMAIN",
        "USERPROFILE",
        "HOME",
        "HOMEDRIVE",
        "HOMEPATH",
        "APPDATA",
        "LOCALAPPDATA",
        "PUBLIC",
        "TEMP",
        "TMP",
        "TMPDIR",
        "LANG",
        "LANGUAGE",
        "LC_ALL",
        "TZ",
        "TERM",
        "LD_LIBRARY_PATH",
        "DYLD_LIBRARY_PATH",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "NO_PROXY",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
        "REQUESTS_CA_BUNDLE",
        "CURL_CA_BUNDLE",
        "XDG_RUNTIME_DIR",
        "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME",
        "XDG_DATA_HOME",
        "__PYVENV_LAUNCHER__",
    ]
)
_BOOT = "import sys; sys.path.insert(0, sys.argv.pop(1)); from trackport.preview.worker import serve; serve()"
_SANDBOXED = ("TMP", "TEMP", "TMPDIR", "DENO_DIR")


class Control:
    """Prazo e cancelamento de uma prévia. O primeiro motivo de cancelamento é o que vale."""

    def __init__(self, seconds: float, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self.deadline = clock() + seconds
        self._stop = threading.Event()
        self._reason = errors.CANCELLED

    def cancel(self, reason: str = errors.CANCELLED) -> None:
        if not self._stop.is_set():
            self._reason = reason
            self._stop.set()

    @property
    def cancelled(self) -> bool:
        return self._stop.is_set()

    def remaining(self) -> float:
        return max(0.0, self.deadline - self._clock())

    def check(self) -> None:
        """Levanta PreviewError se a prévia foi cancelada (com o motivo) ou se o prazo passou."""
        if self._stop.is_set():
            raise PreviewError(self._reason)
        if self._clock() >= self.deadline:
            raise PreviewError(errors.TIMEOUT)

    def wait(self, seconds: float) -> bool:
        """Espera até `seconds` ou até o cancelamento. True se foi cancelada."""
        return self._stop.wait(min(seconds, max(self.remaining(), 0.001)))


def _python() -> tuple[str, dict[str, str]]:
    """O Python que roda o processo que baixa e as variáveis que ele precisa.

    No Windows, o python.exe de uma venv é um iniciador que abre o Python de verdade como outro processo
    logo ao começar, antes de o servidor conseguir prendê-lo no Job: o que esse outro processo abrisse
    escaparia. Por isso abre direto o Python base, apontando para a venv, como o multiprocessing faz."""
    exe = sys.executable
    base = getattr(sys, "_base_executable", "") or exe
    launcher = os.name == "nt" and sys.prefix != sys.base_prefix
    if launcher and os.path.normcase(base) != os.path.normcase(exe) and os.path.isfile(base):
        return base, {"__PYVENV_LAUNCHER__": exe}
    return exe, {}


def default_command() -> list[str] | None:
    """Como abrir o processo que baixa. None se não há como (sem um Python para rodar)."""
    if getattr(sys, "frozen", False):
        return [sys.executable, worker.FLAG]  # o app empacotado vira o processo que baixa
    if not sys.executable:
        return None
    # -I: nem a pasta atual (a das prévias) nem PYTHON* do ambiente entram no caminho de importação;
    # o caminho do pacote vai explícito
    return [_python()[0], "-B", "-I", "-c", _BOOT, str(_ROOT)]


def child_env(sandbox: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k.upper() in _KEEP or k.upper().startswith("LC_")}
    if not getattr(sys, "frozen", False) and sys.executable:
        env.update(_python()[1])
    env[worker.PLUGINS_OFF] = "1"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    for key in _SANDBOXED:
        env[key] = str(Path(sandbox) / key.lower())
    env["PYTHONPATH"] = str(_ROOT)
    return env


def _spawn(command: list[str], cwd: Path, env: dict[str, str]) -> subprocess.Popen:
    kw: dict = {
        "stdin": subprocess.PIPE,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "cwd": str(cwd),
        "env": env,
        "close_fds": True,
    }
    if os.name == "nt":
        kw["creationflags"] = subprocess.CREATE_NO_WINDOW
    else:
        kw["start_new_session"] = True  # grupo próprio: dá para encerrar com tudo que ele abrir
    return subprocess.Popen(command, **kw)


class _InProcess:
    """O que `download` usa de um `Popen` (`poll`, `wait`, `kill`, `returncode`, `stdin`), mas rodando
    `worker.run` numa thread daemon deste processo. Só para quando não dá para abrir outro (Android).

    Nunca mata nada à força: `kill` só avisa o gancho de progresso do yt-dlp, que levanta na próxima
    leitura; uma leitura de rede parada acaba pelo tempo limite do socket."""

    stdin = None  # o pedido vai direto na criação; não há entrada padrão para vigiar

    def __init__(self, request: dict, folder: Path, ydl_class=None) -> None:
        self.returncode: int | None = None
        self._cancel = threading.Event()
        self._done = threading.Event()
        self._request, self._folder, self._ydl_class = request, str(folder), ydl_class
        threading.Thread(target=self._run, name="preview-thread", daemon=True).start()

    def _run(self) -> None:
        code = errors.exit_code(errors.FAILED)
        try:
            worker.disable_plugins()
            code = worker.run(
                self._request,
                self._ydl_class,
                folder=self._folder,
                cancel=self._cancel,
                socket_timeout=THREAD_SOCKET_TIMEOUT,
            )
        except BaseException:  # noqa: BLE001 — SystemExit ou qualquer coisa: vira o código de falha
            pass
        finally:
            self.returncode = code
            self._done.set()

    def poll(self) -> int | None:
        return self.returncode if self._done.is_set() else None

    def wait(self, timeout: float | None = None) -> int:
        if not self._done.wait(timeout):
            raise subprocess.TimeoutExpired("preview-thread", timeout)
        return self.returncode

    def kill(self) -> None:
        self._cancel.set()


def _send(proc: subprocess.Popen, request: dict) -> None:
    """O pedido vai numa linha; a entrada fica aberta até o fim (fechada, o processo se encerra)."""
    with contextlib.suppress(OSError, ValueError):
        proc.stdin.write((json.dumps(request) + "\n").encode("utf-8"))
        proc.stdin.flush()


class _Job:
    """Job do Windows que encerra todos os processos dele quando é fechado ou terminado."""

    def __init__(self) -> None:
        import ctypes
        from ctypes import wintypes

        class Basic(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class Extended(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", Basic),
                ("IoInfo", ctypes.c_uint64 * 6),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.CreateJobObjectW.argtypes = (ctypes.c_void_p, wintypes.LPCWSTR)
        k32.SetInformationJobObject.argtypes = (
            wintypes.HANDLE,
            ctypes.c_int,
            ctypes.c_void_p,
            wintypes.DWORD,
        )
        k32.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
        k32.TerminateJobObject.argtypes = (wintypes.HANDLE, wintypes.UINT)
        k32.CloseHandle.argtypes = (wintypes.HANDLE,)
        self._k32, self._ctypes = k32, ctypes
        self._handle = k32.CreateJobObjectW(None, None)
        if not self._handle:
            raise ctypes.WinError(ctypes.get_last_error())
        info = Extended()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k32.SetInformationJobObject(self._handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
            error = ctypes.WinError(ctypes.get_last_error())
            self.close()
            raise error

    def add(self, proc: subprocess.Popen) -> None:
        if not self._k32.AssignProcessToJobObject(self._handle, int(proc._handle)):
            raise self._ctypes.WinError(self._ctypes.get_last_error())

    def terminate(self) -> None:
        if self._handle:
            self._k32.TerminateJobObject(self._handle, 1)

    def close(self) -> None:
        if self._handle:
            self._k32.CloseHandle(self._handle)
            self._handle = None


class _Tree:
    """O processo e tudo que ele abrir."""

    def __init__(self, proc: subprocess.Popen) -> None:
        self.proc = proc
        self._job: _Job | None = None
        # o grupo tem o número do processo (start_new_session); guardado agora, vale mesmo depois de o
        # processo ser recolhido: os netos (o runtime JS) continuam nele
        self._pgid = proc.pid if os.name != "nt" else None

    def attach(self) -> None:
        """Levanta OSError se não deu para prender (no Windows)."""
        if os.name == "nt":
            job = _Job()
            try:
                job.add(self.proc)
            except OSError:
                job.close()
                raise
            self._job = job

    def kill(self) -> None:
        if self._job is not None:
            with contextlib.suppress(OSError):
                self._job.terminate()
        elif self._pgid is not None:
            # o número do grupo só some quando o último processo dele sai: não é reaproveitado antes
            with contextlib.suppress(OSError):
                os.killpg(self._pgid, signal.SIGKILL)
        if self.proc.returncode is None:
            with contextlib.suppress(OSError):
                self.proc.kill()

    def close(self) -> None:
        if self._job is not None:
            self._job.close()
            self._job = None


def _size(path: Path) -> int:
    try:
        return os.lstat(path).st_size
    except OSError:
        return 0


def download(
    video_id: str,
    slot: Slot,
    sandbox: Path,
    control: Control,
    *,
    max_seconds: float,
    max_bytes: int,
    command: list[str] | None = None,
    poll: float = POLL,
    in_process: bool = False,
    ydl_class=None,
) -> None:
    """Baixa a opção `video_id` (vídeo do YouTube ou `artista/faixa` do SoundCloud) para `slot.audio`. Volta
    quando o arquivo está lá; levanta PreviewError em qualquer outro caso (o processo e o que ele abriu já
    foram encerrados).

    `in_process`: sem processo à parte, o download roda numa thread (só no Android; ver o topo do módulo)."""
    control.check()
    service = origin.audio_service(video_id)
    if service is None:
        raise PreviewError(errors.NOT_ALLOWED)
    if not in_process:
        command = command if command is not None else default_command()
        if not command:
            raise PreviewError(errors.FAILED)
    request = {
        "service": service,
        "video": video_id,
        "name": slot.audio.name,
        "seconds": max_seconds,
        "bytes": max_bytes,
        "deadline": max(1, math.ceil(control.remaining())),
    }
    if in_process:
        proc, tree = _InProcess(request, slot.folder, ydl_class), None
    else:
        try:
            proc = _spawn(command, slot.folder, child_env(sandbox))
        except OSError:
            raise PreviewError(errors.FAILED) from None
        tree = _Tree(proc)
    try:
        if tree is not None:
            tree.attach()
            _send(proc, request)
        while (status := proc.poll()) is None:
            if _size(slot.audio) > max_bytes:
                raise PreviewError(errors.TOO_LARGE)
            control.check()
            control.wait(poll)
        problem = errors.from_exit(status)
        if problem:
            raise PreviewError(problem)
        if _size(slot.audio) > max_bytes:
            raise PreviewError(errors.TOO_LARGE)
        control.check()
    except OSError:
        raise PreviewError(errors.FAILED) from None
    finally:
        if tree is not None:
            tree.kill()
        else:
            proc.kill()
        if proc.stdin is not None:
            with contextlib.suppress(OSError, ValueError):
                proc.stdin.close()
        with contextlib.suppress(subprocess.TimeoutExpired):
            proc.wait(THREAD_JOIN if tree is None else 10)
        if tree is not None:
            tree.close()
