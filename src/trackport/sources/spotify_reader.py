"""Leitura das músicas de uma lista colada, uma a uma, pelas páginas públicas do Spotify.

Nunca usa credenciais, e o único endereço consultado é montado com um id já validado. Para não
sobrecarregar o Spotify nem ser barrado:

* 2 leituras por vez, e uma lista por vez no processo: as outras esperam a vez, em fila;
* recusa (429, 5xx ou falha de rede): uma pausa **compartilhada** entre as duas leituras, que
  respeita o `Retry-After` (até 60 s) e dobra a cada recusa; até 5 tentativas por música;
* 404 ou página válida sem música: não lida, sem repetir;
* bloqueio sem pedido de espera (403, página sem os dados ou outra resposta que não diz se a música
  existe): não lida, sem repetir. Depois de 10 seguidos, contados pelas duas leituras juntas, nenhum
  pedido novo sai, e o resto fica como não lido. Só uma música lida zera a contagem: 404, página sem
  música e recusas não contam nem zeram;
* se 3 músicas seguidas esgotam as tentativas, o Spotify está recusando de verdade: para e deixa o
  resto como não lido (a pessoa tenta de novo depois), em vez de esperar horas.

Pausar e cancelar valem em até ~0,2 s, inclusive durante a pausa de uma recusa e na espera da vez.
Uma lista pausada **devolve a vez**: senão uma lista esquecida em pausa travaria as outras para
sempre. Ao continuar, ela volta para o fim da fila. Um pedido que já saiu não dá para abortar: ele
termina antes de a leitura devolver o controle, em no máximo 30 s (`READ_DEADLINE`), mesmo com uma
resposta que chega aos poucos. Redirecionamento só vale dentro de `open.spotify.com`, e uma página de
mais de 2 MB é recusada: os dois contam como bloqueio."""

from __future__ import annotations

import contextlib
import email.utils
import re
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timezone

import requests

from trackport.models import Track
from trackport.sources import spotify, spotify_list
from trackport.sources.spotify_cache import TrackCache

WORKERS = 2
MAX_ATTEMPTS = 5  # por música, contando a primeira
RETRY_CAP = 60.0  # segundos: o teto de qualquer pausa
INITIAL_DELAY = 1.0
GIVE_UP_AFTER = 3  # músicas seguidas que esgotaram as tentativas
BLOCK_LIMIT = 10  # respostas seguidas de bloqueio, sem pedido de espera
MISSING_STATUS = (404, 410)  # dizem que a música não existe; os outros 4xx não dizem nada sobre ela
POLL = 0.2  # segundos entre uma olhada e outra em pausar/cancelar enquanto espera
# cada pedido: redirecionamento só dentro do Spotify, página de até 2 MB e no máximo 30 s no total
READ_HOSTS = frozenset({"open.spotify.com"})
READ_MAX_BYTES = 2 * 1024 * 1024
READ_DEADLINE = 30.0

Fetch = Callable[[str], "Track | None"]
Progress = Callable[[int, int, bool], None]  # (lidas, total, esperando a vez)


def parse_retry_after(value: object, now: float) -> float | None:
    """O `Retry-After` em segundos (0 a 60), ou None se faltar ou for inválido. Vale número de
    segundos ou data HTTP; `now` é a hora atual em segundos (time.time)."""
    if value is None:
        return None
    text = str(value).strip()
    if re.fullmatch(r"[0-9]{1,9}", text):
        return min(float(int(text)), RETRY_CAP)
    if re.fullmatch(r"[0-9]{10,}", text):
        return RETRY_CAP
    try:
        when = email.utils.parsedate_to_datetime(text)
        if when is None:
            return None
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        return max(0.0, min(when.timestamp() - now, RETRY_CAP))
    except (TypeError, ValueError, OverflowError, IndexError, OSError):
        return None


class Backoff:
    """A pausa compartilhada por todas as leituras."""

    def __init__(self, clock: Callable[[], float]) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._until = 0.0
        self._delay = INITIAL_DELAY
        self.epoch = 0  # sobe a cada recusa nova: quem já estava no ar quando ela veio não dobra de novo

    def state(self) -> tuple[float, int]:
        """O tempo que falta da pausa e a época, lidos juntos (com a mesma trava)."""
        with self._lock:
            return max(0.0, self._until - self._clock()), self.epoch

    def refused(self, epoch: int, retry_after: float | None) -> None:
        """Uma recusa de um pedido que saiu quando a época era `epoch`."""
        with self._lock:
            now = self._clock()
            if epoch == self.epoch:
                self._until = max(self._until, now + min(max(self._delay, retry_after or 0.0), RETRY_CAP))
                self._delay = min(self._delay * 2, RETRY_CAP)
                self.epoch += 1
            elif retry_after:  # outra leitura já pausou, mas o Spotify pediu mais tempo
                self._until = max(self._until, now + retry_after)

    def succeeded(self, epoch: int) -> None:
        """Um sucesso só zera a espera se nenhuma recusa veio depois de o pedido sair."""
        with self._lock:
            if epoch == self.epoch:
                self._delay = INITIAL_DELAY


class Turn:
    """Uma lista por vez, em fila: quem chegou antes lê antes."""

    def __init__(self, poll: float = POLL) -> None:
        self._poll = poll
        self._cond = threading.Condition()
        self._queue: deque[object] = deque()
        self._busy = False

    def acquire(self, interrupted: Callable[[], bool]) -> bool:
        """Espera a vez. False se `interrupted()` ficar verdadeiro antes (pausa ou cancelamento)."""
        ticket = object()
        with self._cond:
            self._queue.append(ticket)
            try:
                while self._busy or self._queue[0] is not ticket:
                    if interrupted():
                        return False
                    self._cond.wait(self._poll)
                self._busy = True
                return True
            finally:
                self._queue.remove(ticket)
                self._cond.notify_all()

    def release(self) -> None:
        with self._cond:
            self._busy = False
            self._cond.notify_all()

    @property
    def busy(self) -> bool:
        with self._cond:
            return self._busy


@dataclass
class ReadLimits:
    """O que é compartilhado por todas as listas do processo: a vez e a pausa."""

    clock: Callable[[], float] = time.monotonic
    poll: float = POLL
    turn: Turn = field(init=False)
    backoff: Backoff = field(init=False)

    def __post_init__(self) -> None:
        self.turn = Turn(self.poll)
        self.backoff = Backoff(self.clock)


PROCESS_LIMITS = ReadLimits()


def read_track(sid: str) -> Track | None:
    """Lê uma música pela página pública. None se a página é válida e não traz música; MissingPage se ela
    diz que a música não existe; outro erro se não dá para saber. O endereço é montado só com o id, e um
    id inválido nem sai: ValueError."""
    if not spotify_list.is_valid_id(sid):
        raise ValueError("id de música inválido")
    page = spotify.from_embed(
        "track", sid, strict=True, hosts=READ_HOSTS, max_bytes=READ_MAX_BYTES, deadline=READ_DEADLINE
    )
    track = (page.tracks or [None])[0]
    if track is None or not track.title:
        return None
    # sempre o id pedido: o da página pode ser o de outra versão da mesma música
    track.spotify_id = track.source_id = sid
    track.source = "spotify"
    return track


@dataclass
class ReadResult:
    tracks: dict[str, Track] = field(default_factory=dict)  # as lidas, por id
    unread: list[str] = field(default_factory=list)  # as que não deu para ler, na ordem da lista
    cancelled: bool = False
    stalled: bool = False  # parou porque o Spotify seguia recusando ou bloqueando

    def ordered(self, ids: list[str]) -> list[Track]:
        """As músicas lidas na ordem da lista, qualquer que tenha sido a ordem em que terminaram."""
        return [self.tracks[i] for i in ids if i in self.tracks]


_OK, _UNREAD, _BLOCKED, _GAVE_UP, _STOP = "ok", "unread", "blocked", "gave_up", "stop"


class ListReader:
    def __init__(
        self,
        cache: TrackCache,
        fetch: Fetch = read_track,
        *,
        limits: ReadLimits | None = None,
        sleep: Callable[[float], None] = time.sleep,
        wall: Callable[[], float] = time.time,
        workers: int = WORKERS,
        max_attempts: int = MAX_ATTEMPTS,
    ) -> None:
        self.cache = cache
        self._fetch = fetch
        self.limits = limits or PROCESS_LIMITS
        self._sleep = sleep
        self._wall = wall
        self._workers = max(1, workers)
        self._max_attempts = max_attempts

    def read(self, ids: list[str], ctrl, on_progress: Progress | None = None) -> ReadResult:
        """Lê as músicas (ids únicos e válidos). `ctrl`: `cancelled`, `paused`, `resumed` (Event) e
        `interrupted()`, como o controle de um job. Só devolve quando termina ou é cancelado: pausada,
        ela espera continuar sem segurar a vez."""
        result = ReadResult()
        total = len(ids)
        state = _Round()
        for sid in ids:
            hit = self.cache.get(sid)
            if hit is not None:
                result.tracks[sid] = hit
        pending = deque(sid for sid in ids if sid not in result.tracks)
        notify = self._notifier(on_progress, result, state, total)
        try:
            notify(False)
            while pending and not ctrl.cancelled and not state.stalled:
                while ctrl.paused and not ctrl.cancelled:  # pausada: sem segurar a vez de ninguém
                    ctrl.resumed.wait(self.limits.poll)
                if ctrl.cancelled:
                    break
                notify(True)
                if not self.limits.turn.acquire(ctrl.interrupted):
                    continue  # pausou ou cancelou esperando a vez: o início do laço resolve
                try:
                    notify(False)
                    self._round(pending, result, state, ctrl, notify)
                finally:
                    self.limits.turn.release()
        finally:
            self.cache.flush()  # ao terminar, parar ou cancelar: o que foi lido não se perde
        result.cancelled = bool(ctrl.cancelled)
        result.stalled = state.stalled
        if not result.cancelled:
            result.unread = [sid for sid in ids if sid not in result.tracks]
        notify(False)
        return result

    @staticmethod
    def _notifier(on_progress: Progress | None, result: ReadResult, state: _Round, total: int):
        def notify(waiting: bool) -> None:
            if on_progress is None:
                return
            # contar e avisar sob a mesma trava: o progresso nunca anda para trás. Ordem das travas:
            # a do progresso, depois a de quem avisa (o JobManager); ninguém chama o leitor com a dele presa
            with state.progress_lock:
                with state.lock:
                    done = len(result.tracks) + len(state.failed)
                with contextlib.suppress(Exception):  # um avisador com problema não derruba a leitura
                    on_progress(done, total, waiting)

        return notify

    # ───────────── uma rodada, com as leituras em paralelo ─────────────

    def _round(self, pending: deque, result: ReadResult, state: _Round, ctrl, notify) -> None:
        threads = [
            threading.Thread(
                target=self._work, args=(pending, result, state, ctrl, notify), name="list-read", daemon=True
            )
            for _ in range(self._workers)
        ]
        for th in threads:
            th.start()
        for th in threads:  # todos os caminhos param as leituras: pausa, cancelamento, fim ou erro
            th.join()

    def _work(self, pending: deque, result: ReadResult, state: _Round, ctrl, notify) -> None:
        while not ctrl.interrupted():
            with state.lock:
                if not pending or state.stalled:
                    return
                sid = pending.popleft()
            outcome, track = self._read_one(sid, state, ctrl)
            with state.lock:
                if outcome == _STOP:
                    pending.appendleft(sid)  # volta para a fila: segue de onde parou
                    return
                if outcome == _OK:
                    result.tracks[sid] = track
                    state.give_ups = state.blocks = 0
                else:
                    state.failed.add(sid)
                    if outcome == _GAVE_UP:
                        state.give_ups += 1
                        state.stalled = state.stalled or state.give_ups >= GIVE_UP_AFTER
                    elif outcome == _BLOCKED:
                        state.blocks += 1
                        state.blocked = state.blocked or state.blocks >= BLOCK_LIMIT
                        state.stalled = state.stalled or state.blocked
            if outcome == _OK:
                self.cache.put(sid, track)
            notify(False)

    def _read_one(self, sid: str, state: _Round, ctrl) -> tuple[str, Track | None]:
        backoff = self.limits.backoff
        for _ in range(self._max_attempts):
            epoch = self._wait_backoff(state, ctrl)
            if epoch is None:
                return _STOP, None
            # o pedido sai só se, com a trava da contagem, o limite de bloqueios ainda não chegou: depois
            # dele, nem uma música nova nem outra tentativa
            with state.lock:
                if state.blocked:
                    return _STOP, None
            try:
                track = self._fetch(sid)
            except requests.HTTPError as e:
                response = e.response
                status = getattr(response, "status_code", 0) or 0
                if status and status != 429 and status < 500:  # 404 e os outros 4xx: não adianta repetir
                    return (_UNREAD if status in MISSING_STATUS else _BLOCKED), None
                headers = getattr(response, "headers", None) or {}
                retry_after = parse_retry_after(headers.get("Retry-After"), self._wall())
            except requests.RequestException:  # rede fora do ar, tempo esgotado...
                retry_after = None
            except spotify.MissingPage:
                return _UNREAD, None
            except Exception:  # noqa: BLE001 — uma página que não se entende: pode ser um bloqueio
                return _BLOCKED, None
            else:
                if track is None:
                    return _UNREAD, None
                backoff.succeeded(epoch)
                return _OK, track
            backoff.refused(epoch, retry_after)
        return _GAVE_UP, None

    def _wait_backoff(self, state: _Round, ctrl) -> int | None:
        """Espera a pausa compartilhada acabar e devolve a época em que ela acabou (o pedido sai com
        ela). None se pausar, cancelar ou chegar ao limite de bloqueios antes."""
        while True:
            if ctrl.interrupted() or state.blocked:
                return None
            remaining, epoch = self.limits.backoff.state()
            if remaining <= 0:
                return epoch
            self._sleep(min(remaining, self.limits.poll))


class _Round:
    """O que as leituras de uma mesma chamada compartilham."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.progress_lock = threading.Lock()  # contar e avisar em ordem; sempre antes de `lock`
        self.failed: set[str] = set()  # não lidas de vez (para a contagem do progresso)
        self.give_ups = 0  # músicas seguidas que esgotaram as tentativas
        self.blocks = 0  # bloqueios seguidos, das duas leituras juntas (vale também depois de uma pausa)
        self.blocked = False  # chegou ao limite de bloqueios: nenhum pedido novo sai
        self.stalled = False  # para de ler (por qualquer um dos dois limites)
