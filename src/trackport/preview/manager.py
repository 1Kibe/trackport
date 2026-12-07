"""Prévias do Ouvir: uma por vez, só de opções que o servidor já mostrou, num arquivo temporário.

Estados de uma prévia (`status`): "preparing" (esperando a vez, baixando ou conferindo, em `stage`),
"ready" (tem o código do áudio), "error" ou "cancelled" (com `code` e `message`). Em todos, `link` é o
endereço do áudio no serviço dele (YouTube Music ou SoundCloud), a alternativa que a tela sempre oferece.

Regras:
* `allow`/`add` registram as opções de cada música (ver `allowed.py`). Pedir uma opção fora do registro
  daquela música é recusado (NOT_ALLOWED) e não mexe na prévia atual.
* Uma prévia por vez, com vaga própria (não usa as vagas dos downloads): pedir outra cancela a anterior,
  esteja ela esperando, baixando, sendo conferida ou tocando. O resultado tardio de uma prévia trocada é
  jogado fora: o código só é criado para a prévia atual.
* Trocar a lista de uma música (`allow`) sem a opção da prévia atual, ou esquecer a música (`forget`),
  cancela a prévia dela, baixando ou tocando (NOT_ALLOWED). A validade e o limite de tamanho do registro
  só impedem pedidos novos: a prévia atual segue com as próprias validades.
* Prazos: 60 s do pedido até ficar pronta (TIMEOUT) e 30 min sem uso depois de pronta (o código deixa de
  valer). 20 minutos e 40 MB são conferidos antes, durante (no processo que baixa) e depois, pelo conteúdo.
* O código do áudio é `secrets.token_urlsafe(32)`, sem relação com o nome do arquivo, e só vale para a
  prévia atual enquanto ela está pronta: cancelar, trocar, vencer ou fechar o derruba na hora, e quem
  estava lendo o arquivo é cortado. O arquivo é aberto só pelo lugar guardado pelo servidor, nunca por
  um caminho do pedido, sem seguir link, e só se for exatamente o arquivo conferido.
* Nenhuma trava fica presa durante o download nem enquanto o arquivo é lido. Os avisos (`on_change`)
  saem sem trava nenhuma.
* Cada arquivo só é apagado depois que ninguém o lê. Se o sistema não deixar (arquivo em uso no Windows),
  tenta de novo mais tarde, com intervalos crescentes, sem travar nada; até lá ele continua contando no
  limite total da pasta.
"""

from __future__ import annotations

import contextlib
import os
import re
import secrets
import stat
import threading
import time
import weakref
from collections import OrderedDict
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

from trackport import origin
from trackport.preview import errors, fetch, media
from trackport.preview.allowed import Allowed
from trackport.preview.errors import PreviewError
from trackport.preview.fetch import Control
from trackport.preview.folder import PreviewFolder, Slot

PREPARING, READY, ERROR, CANCELLED = "preparing", "ready", "error", "cancelled"
WAITING, DOWNLOADING, CHECKING = "waiting", "downloading", "checking"

MAX_SECONDS = 20 * 60
MAX_BYTES = 40_000_000
READY_IN = 60.0  # segundos do pedido até a prévia ficar pronta
IDLE = 30 * 60.0  # segundos que uma prévia pronta vale sem ser usada
HISTORY = 32  # prévias de antes que ainda respondem ao status (cancelada, erro)
RETRY_FIRST, RETRY_MAX = 0.5, 30.0  # segundos entre tentativas de apagar um arquivo em uso
IDLE_WAIT = 5.0  # segundos máximos entre duas faxinas enquanto há algo a vigiar
CHUNK = 64 * 1024
RESERVE_SLACK = 1_000_000  # bytes além do limite do áudio que uma prévia em andamento reserva

_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_CANCEL_CODES = {errors.CANCELLED, errors.NOT_ALLOWED}
_BINARY = getattr(os, "O_BINARY", 0)
_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)


# ───────────── Range ─────────────


@dataclass(frozen=True)
class ByteRange:
    start: int
    end: int  # inclusive
    partial: bool  # False: o arquivo inteiro (200); True: só o pedaço (206)


class RangeNotSatisfiable(Exception):
    """O pedaço pedido começa depois do fim do arquivo: responder 416 com `Content-Range: bytes */size`."""

    def __init__(self, size: int) -> None:
        super().__init__(size)
        self.size = size


_RANGE = re.compile(r"bytes=([0-9]{0,18})-([0-9]{0,18})")


def byte_range(header: str | None, size: int) -> ByteRange:
    """O pedaço de um cabeçalho `Range` (um só pedaço). Vazio, inválido ou com vários pedaços: o arquivo
    inteiro. Levanta RangeNotSatisfiable se o pedaço não existe."""
    full = ByteRange(0, size - 1, False)
    m = _RANGE.fullmatch((header or "").strip())
    if not m or (not m.group(1) and not m.group(2)):
        return full
    first, last = m.group(1), m.group(2)
    if not first:  # os últimos N bytes
        suffix = int(last)
        if suffix == 0:
            raise RangeNotSatisfiable(size)
        return ByteRange(max(0, size - suffix), size - 1, True)
    start = int(first)
    end = int(last) if last else size - 1
    if last and end < start:
        return full  # inválido: ignorado
    if start >= size:
        raise RangeNotSatisfiable(size)
    return ByteRange(start, min(end, size - 1), True)


def range_headers(r: ByteRange, size: int) -> dict[str, str]:
    """Cabeçalhos da resposta do áudio (o tipo vai em `media_type`)."""
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(r.end - r.start + 1),
        "Cache-Control": "no-store",
    }
    if r.partial:
        headers["Content-Range"] = f"bytes {r.start}-{r.end}/{size}"
    return headers


# ───────────── leitura do arquivo ─────────────


class PreviewFile:
    """O arquivo de uma prévia aberto para leitura, em pedaços, sem nunca o carregar inteiro.

    `close()` (ou o cancelamento da prévia) fecha na hora; se um pedaço está sendo lido do disco naquele
    momento, ele fecha assim que esse pedaço terminar. Nenhuma trava fica segurada durante a leitura."""

    def __init__(self, fd: int, size: int, media_type: str, on_close: Callable[[PreviewFile], None]) -> None:
        self.size, self.media_type = size, media_type
        self._fd: int | None = fd
        self._lock = threading.Lock()
        self._busy = False
        self._closing = False
        self._on_close = on_close

    @property
    def closed(self) -> bool:
        with self._lock:
            return self._fd is None

    def read_at(self, offset: int, n: int) -> bytes:
        with self._lock:
            if self._closing or self._fd is None:
                raise PreviewError(errors.NOT_FOUND)
            self._busy, fd = True, self._fd
        try:
            os.lseek(fd, offset, os.SEEK_SET)
            return os.read(fd, n)
        finally:
            with self._lock:
                self._busy = False
                release = self._closing
            if release:
                self._release()

    def stream(self, start: int, end: int, chunk: int = CHUNK) -> _Stream:
        """Os bytes de `start` a `end` (inclusive). Termina antes se a prévia for fechada; sempre fecha o
        arquivo no fim, inclusive se quem pediu nunca leu nada e soltou o iterador (rede de segurança)."""
        return _Stream(self, start, end, chunk)

    def close(self) -> None:
        with self._lock:
            if self._closing:
                return
            self._closing = True
            if self._busy:
                return  # quem está lendo fecha quando o pedaço terminar
        self._release()

    def _release(self) -> None:
        with self._lock:
            fd, self._fd = self._fd, None
        if fd is None:
            return
        with contextlib.suppress(OSError):
            os.close(fd)
        with contextlib.suppress(Exception):
            self._on_close(self)

    def __enter__(self) -> PreviewFile:
        return self

    def __exit__(self, *exc) -> None:
        self.close()


class _Stream:
    """Iterador dos bytes de um pedaço do arquivo. Diferente de um gerador, fechar ou soltar antes do
    primeiro `next()` também fecha o arquivo: o `finally` de um gerador que nunca começou não roda."""

    def __init__(self, file: PreviewFile, start: int, end: int, chunk: int) -> None:
        self._gen = self._read(file, start, end, chunk)
        self._finalizer = weakref.finalize(self, file.close)

    @staticmethod
    def _read(file: PreviewFile, pos: int, end: int, chunk: int) -> Iterator[bytes]:
        try:
            while pos <= end:
                try:
                    data = file.read_at(pos, min(chunk, end - pos + 1))
                except (PreviewError, OSError):
                    return
                if not data:
                    return
                yield data
                pos += len(data)
        finally:
            file.close()

    def __iter__(self) -> _Stream:
        return self

    def __next__(self) -> bytes:
        return next(self._gen)

    def close(self) -> None:
        self._gen.close()
        self._finalizer()


def _open_checked(path: Path, identity: tuple[int, int, int, int]) -> int:
    """Abre o arquivo conferido: comum, sem link e exatamente o mesmo (inode, tamanho, data)."""
    try:
        if not media._plain_file(os.lstat(path)):
            raise PreviewError(errors.NOT_FOUND)
        fd = os.open(path, os.O_RDONLY | _BINARY | _NOFOLLOW)
    except OSError:
        raise PreviewError(errors.NOT_FOUND) from None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or media.identity(st) != identity:
            raise PreviewError(errors.NOT_FOUND)
    except BaseException:
        os.close(fd)
        raise
    return fd


def _size(path: Path | None) -> int:
    if path is None:
        return 0
    try:
        return os.lstat(path).st_size
    except OSError:
        return 0


# ───────────── prévias ─────────────


@dataclass(eq=False)
class _Job:
    id: str
    key: str
    video: str
    control: Control
    state: str = PREPARING
    stage: str | None = WAITING
    code: str = ""
    slot: Slot | None = None
    audio: media.Audio | None = None
    token: str | None = None
    used_at: float = 0.0
    busy: bool = False  # a thread das prévias está trabalhando nela
    opening: int = 0  # aberturas em andamento
    readers: set = field(default_factory=set)
    trashed: bool = False


@dataclass(eq=False)
class _Trash:
    slot: Slot
    due: float
    delay: float = RETRY_FIRST
    running: bool = False


class Previews:
    def __init__(
        self,
        base: Path,
        *,
        avoid: Callable[[], Iterable[Path]] = tuple,
        fetch: Callable[..., None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        on_change: Callable[[dict], None] | None = None,
        free_space: Callable[[Path], int] | None = None,
        max_seconds: float = MAX_SECONDS,
        max_bytes: int = MAX_BYTES,
        ready_in: float = READY_IN,
        idle: float = IDLE,
        command: list[str] | None = None,
        in_process: bool = False,
    ) -> None:
        kw = {"free_space": free_space} if free_space is not None else {}
        kw["reserve"] = max_bytes + RESERVE_SLACK  # o máximo do áudio e uma folga para o último bloco
        self.folder = PreviewFolder(Path(base), avoid=avoid, **kw)
        self._fetch = fetch or (lambda *a, **k: _download(*a, command=command, in_process=in_process, **k))
        self._inspect = media.inspect
        self._clock, self._on_change = clock, on_change
        self._max_seconds, self._max_bytes = max_seconds, max_bytes
        self._ready_in, self._idle = ready_in, idle
        self._allowed = Allowed(clock=clock)
        self._cv = threading.Condition(threading.RLock())
        self._current: _Job | None = None
        self._pending: _Job | None = None
        self._history: OrderedDict[str, _Job] = OrderedDict()
        self._trash: list[_Trash] = []
        self._worker: threading.Thread | None = None
        self._closing = False

    # ───────────── abrir e fechar ─────────────

    def open(self) -> None:
        """Prepara a pasta (e limpa as sobras de quem já fechou). Levanta PreviewError."""
        if self._closing:
            raise PreviewError(errors.FAILED)
        self.folder.open()

    def close(self) -> None:
        """Cancela a prévia, corta quem lê, espera a thread e apaga tudo que é deste TrackPort."""
        with self._cv:
            if self._closing and self._worker is None:
                return
            self._closing = True
            changed = self._end_current(errors.CANCELLED)
            self._pending = None
            worker = self._worker
            self._cv.notify_all()
        self._notify(changed)
        if worker is not None:
            worker.join(30)
        self.maintain()
        self.folder.close()

    # ───────────── opções permitidas ─────────────

    def allow(self, key: str, video_ids: Iterable[str]) -> None:
        """A lista de opções da música passa a ser esta. Se a prévia atual é dessa música e a opção dela
        saiu da lista, ela é cancelada (baixando ou tocando)."""
        with self._cv:
            self._allowed.replace(key, video_ids)
            changed = self._revoke_unless_allowed(key)
        self._notify(changed)

    def add(self, key: str, video_ids: Iterable[str]) -> None:
        """Mais opções mostradas para a música (busca, link colado)."""
        with self._cv:
            self._allowed.add(key, video_ids)

    def forget(self, key: str) -> None:
        with self._cv:
            self._allowed.forget(key)
            changed = self._revoke_unless_allowed(key)
        self._notify(changed)

    def forget_all(self) -> None:
        """Esquece todas as músicas (a pasta de músicas mudou, por exemplo) e cancela a prévia atual."""
        with self._cv:
            self._allowed.clear()
            changed = self._end_current(errors.NOT_ALLOWED)
        self._notify(changed)

    def _revoke_unless_allowed(self, key: str) -> list[_Job]:
        job = self._current
        active = job is not None and job.key == key and job.state in (PREPARING, READY)
        if active and not self._allowed.allows(key, job.video):
            return self._end(job, errors.NOT_ALLOWED)
        return []

    # ───────────── pedir, acompanhar e cancelar ─────────────

    def start(self, key: str, video_id: str) -> dict:
        """Pede a prévia da opção `video_id` da música `key`. Volta na hora com o estado (preparing); a
        anterior é cancelada. Levanta PreviewError(NOT_ALLOWED) se a opção não foi mostrada para ela."""
        with self._cv:
            if not self._allowed.allows(key, video_id):
                raise PreviewError(errors.NOT_ALLOWED)
        self.open()
        job = _Job(secrets.token_urlsafe(16), key, video_id, Control(self._ready_in, self._clock))
        with self._cv:
            closing = self._closing
        if closing:  # o close() chegou enquanto a pasta abria: ela abriu depois dele e fica a fechar
            self.folder.close()
            raise PreviewError(errors.FAILED)
        with self._cv:
            if self._closing:
                raise PreviewError(errors.FAILED)
            if not self._allowed.allows(key, video_id):  # a lista mudou enquanto a pasta abria
                raise PreviewError(errors.NOT_ALLOWED)
            changed = self._end_current(errors.CANCELLED)
            self._current = self._pending = job
            self._history[job.id] = job
            while len(self._history) > HISTORY:
                self._history.popitem(last=False)
            if self._worker is None:
                self._worker = threading.Thread(target=self._run, name="preview-worker", daemon=True)
                self._worker.start()
            self._cv.notify_all()
        self._notify([*changed, job])
        return self.status(job.id)

    def status(self, preview_id: str) -> dict:
        """O estado de uma prévia (a atual ou uma das últimas). Levanta PreviewError(NOT_FOUND)."""
        with self._cv:
            job = self._history.get(preview_id) if isinstance(preview_id, str) else None
            if job is None:
                raise PreviewError(errors.NOT_FOUND)
            view, path = self._view(job)
        view["bytes"] = _size(path)  # fora da trava: olhar o disco não segura ninguém
        return view

    def current(self) -> dict | None:
        with self._cv:
            job = self._current
        return self.status(job.id) if job else None

    def cancel(self, preview_id: str) -> bool:
        """Cancela a prévia se ela ainda é a atual (o cancelamento atrasado de outra aba não derruba a
        prévia nova). True se cancelou."""
        with self._cv:
            job = self._current
            if job is None or job.id != preview_id or job.state not in (PREPARING, READY):
                return False
            changed = self._end(job, errors.CANCELLED)
        self._notify(changed)
        return True

    def readers(self, preview_id: str) -> int:
        with self._cv:
            job = self._history.get(preview_id)
            return len(job.readers) + job.opening if job else 0

    def link(self, video_id: str) -> str | None:
        return origin.audio_url(video_id)

    # ───────────── abrir o áudio pelo código ─────────────

    def open_audio(self, token: object) -> PreviewFile:
        """O arquivo da prévia pronta com esse código. Levanta PreviewError(NOT_FOUND) para qualquer código
        que não seja o da prévia atual pronta, e se o arquivo não é mais o que foi conferido."""
        if not isinstance(token, str) or not _TOKEN.fullmatch(token):
            raise PreviewError(errors.NOT_FOUND)
        changed: list[_Job] = []
        try:
            with self._cv:
                job = self._current
                ok = job is not None and job.state == READY and job.token is not None
                if not ok or not secrets.compare_digest(job.token, token):
                    raise PreviewError(errors.NOT_FOUND)
                if self._expired(job):
                    changed = self._end(job, errors.NOT_FOUND)
                    raise PreviewError(errors.NOT_FOUND)
                job.opening += 1
                slot, audio = job.slot, job.audio
            try:
                fd = _open_checked(slot.audio, audio.identity)
            except PreviewError:
                with self._cv:
                    job.opening -= 1
                    changed = self._end(job, errors.NOT_FOUND)  # trocado ou apagado por fora
                raise
            with self._cv:
                job.opening -= 1
                if job.state != READY:
                    os.close(fd)
                    self._discard(job)
                    raise PreviewError(errors.NOT_FOUND)
                reader = PreviewFile(fd, audio.size, audio.media_type, lambda r: self._reader_closed(job, r))
                job.readers.add(reader)
                job.used_at = self._clock()
            return reader
        finally:
            self._notify(changed)

    def _reader_closed(self, job: _Job, reader: PreviewFile) -> None:
        with self._cv:
            job.readers.discard(reader)
            job.used_at = self._clock()
            if job.state != READY:
                self._discard(job)
            self._cv.notify_all()

    # ───────────── manutenção ─────────────

    def maintain(self) -> None:
        """Prazo de quem está preparando, validade de quem está pronta e arquivos a apagar. A thread das
        prévias chama sozinha; os testes chamam com o relógio falso."""
        now = self._clock()
        with self._cv:
            changed = []
            job = self._current
            if job and job.state == PREPARING and now >= job.control.deadline:
                changed = self._end(job, errors.TIMEOUT)
            elif job and job.state == READY and self._expired(job):
                changed = self._end(job, errors.NOT_FOUND)
            due = [t for t in self._trash if t.due <= now and not t.running]
            for t in due:
                t.running = True
        self._notify(changed)
        done = {}
        for t in due:
            try:
                done[id(t)] = self.folder.remove(t.slot)
            except Exception:  # noqa: BLE001 — fica para a próxima tentativa
                done[id(t)] = False
        with self._cv:
            for t in due:
                t.running = False
                if done[id(t)]:
                    self._trash.remove(t)
                else:
                    t.delay = min(t.delay * 2, RETRY_MAX)
                    t.due = self._clock() + t.delay

    def _expired(self, job: _Job) -> bool:
        idle = not job.readers and not job.opening
        return idle and self._clock() - job.used_at >= self._idle

    # ───────────── a thread das prévias ─────────────

    def _run(self) -> None:
        while True:
            self.maintain()
            with self._cv:
                if self._pending is None:
                    if self._closing or not self._watching():
                        self._worker = None
                        self._cv.notify_all()
                        return
                    self._cv.wait(self._next_wait())
                    continue
                job, self._pending = self._pending, None
                job.busy = True
            self._prepare(job)

    def _watching(self) -> bool:
        job = self._current
        return bool(self._trash) or (job is not None and job.state in (PREPARING, READY))

    def _next_wait(self) -> float:
        now = self._clock()
        waits = [IDLE_WAIT]
        job = self._current
        if job and job.state == READY:
            waits.append(job.used_at + self._idle - now)
        if job and job.state == PREPARING:
            waits.append(job.control.deadline - now)
        waits += [t.due - now for t in self._trash if not t.running]
        return max(0.01, min(waits))

    def _prepare(self, job: _Job) -> None:
        code: str | None = None
        audio = None
        try:
            job.control.check()
            slot = self.folder.new_slot()
            with self._cv:
                job.slot = slot
                if job.state == PREPARING:
                    job.stage = DOWNLOADING
            self._notify([job])
            self._fetch(
                job.video,
                slot,
                self.folder.sandbox,
                job.control,
                max_seconds=self._max_seconds,
                max_bytes=self._max_bytes,
            )
            with self._cv:
                if job.state == PREPARING:
                    job.stage = CHECKING
            self._notify([job])
            audio = self._inspect(slot.audio, job.control.check)
            if audio.size > self._max_bytes:
                raise PreviewError(errors.TOO_LARGE)
            if audio.seconds > self._max_seconds:
                raise PreviewError(errors.TOO_LONG)
            job.control.check()
            self.folder.release_reserve(slot)
        except PreviewError as e:
            code = e.code
        except Exception:  # noqa: BLE001 — a pessoa vê o código e o texto curto, nunca o erro interno
            code = errors.FAILED
        with self._cv:
            job.busy = False
            if code is None and job.state == PREPARING and job is self._current:
                job.audio, job.token = audio, secrets.token_urlsafe(32)
                job.state, job.stage, job.used_at = READY, None, self._clock()
            else:
                if job.state == PREPARING:
                    self._finish(job, code or errors.CANCELLED)
                self._discard(job)
            self._cv.notify_all()
        self._notify([job])

    # ───────────── por dentro (sempre com a trava) ─────────────

    def _end_current(self, code: str) -> list[_Job]:
        job = self._current
        if job is not None and job.state in (PREPARING, READY):
            return self._end(job, code)
        return []

    def _end(self, job: _Job, code: str) -> list[_Job]:
        """Termina a prévia: cancela o download, derruba o código, corta quem lê e manda o arquivo apagar."""
        job.control.cancel(code)
        if job.state in (PREPARING, READY):
            self._finish(job, code)
        for reader in list(job.readers):
            reader.close()
        self._discard(job)
        self._cv.notify_all()
        return [job]

    @staticmethod
    def _finish(job: _Job, code: str) -> None:
        job.state = CANCELLED if code in _CANCEL_CODES else ERROR
        job.code, job.stage, job.token = code, None, None

    def _discard(self, job: _Job) -> None:
        """O arquivo vai para a lista de apagar quando ninguém mais trabalha nele nem o lê."""
        if job.slot is None or job.trashed or job.busy or job.readers or job.opening:
            return
        job.trashed = True
        self._trash.append(_Trash(job.slot, self._clock()))
        self._cv.notify_all()

    def _view(self, job: _Job) -> tuple[dict, Path | None]:
        out = {
            "id": job.id,
            "video": job.video,
            "state": job.state,
            "stage": job.stage if job.state == PREPARING else None,
            "code": job.code or None,
            "message": errors.message(job.code, origin.audio_service(job.video)) if job.code else None,
            "bytes": 0,
            "audio": None,
            "link": origin.audio_url(job.video),
        }
        if job.state == READY and job.audio is not None:
            out["audio"] = {
                "token": job.token,
                "type": job.audio.media_type,
                "size": job.audio.size,
                "seconds": round(job.audio.seconds, 3),
            }
        path = job.slot.audio if job.state == PREPARING and job.slot is not None else None
        return out, path

    def _notify(self, jobs: list[_Job]) -> None:
        if self._on_change is None:
            return
        for job in jobs:
            with contextlib.suppress(Exception):  # um ouvinte com problema não derruba as prévias
                self._on_change(self.status(job.id))


def _download(*args, command: list[str] | None = None, in_process: bool = False, **kw) -> None:
    fetch.download(*args, command=command, in_process=in_process, **kw)
