"""Vagas de download: o limite total de downloads de áudio ao mesmo tempo, somando playlists, escolhas
de áudio e trocas. Quem espera fica numa fila; quando há vaga e esperam dois tipos de trabalho, a vez
alterna entre eles, para uma playlist grande não deixar as trocas paradas (nem o contrário).

Quem espera continua atento a pausar e cancelar (`should_cancel`), e nunca fica segurando uma trava
enquanto espera uma vaga (ver `songlock.hold_all`)."""

from __future__ import annotations

import os
import threading
from collections.abc import Callable

from trackport.downloader import Cancelled

POLL = 0.2  # segundos entre uma olhada e outra em should_cancel enquanto espera


def default_workers() -> int:
    """Vagas no computador quando ninguém disse quantas: metade dos processadores, entre 4 e 8 (cada vaga
    converte com um ffmpeg). Num PC de 22 processadores, 8 vagas baixaram 12 músicas em cerca de 3/4 do
    tempo de 4. No Android continuam 4."""
    return max(4, min(8, (os.cpu_count() or 8) // 2))


class _Waiter:
    def __init__(self, kind: str) -> None:
        self.kind = kind


class DownloadSlots:
    def __init__(self, limit: int) -> None:
        self._limit = max(1, int(limit))
        self._cv = threading.Condition()
        self._in_use = 0
        self._waiting: list[_Waiter] = []  # ordem de chegada
        self._last: str | None = None  # o tipo que recebeu a última vaga

    @property
    def limit(self) -> int:
        return self._limit

    @property
    def in_use(self) -> int:
        with self._cv:
            return self._in_use

    @property
    def waiting(self) -> int:
        with self._cv:
            return len(self._waiting)

    def _next(self) -> _Waiter | None:
        """Quem tem a vez: o primeiro de tipo diferente do último servido; senão, o primeiro da fila."""
        for w in self._waiting:
            if w.kind != self._last:
                return w
        return self._waiting[0] if self._waiting else None

    def acquire(self, kind: str, should_cancel: Callable[[], bool] | None = None, poll: float = POLL) -> None:
        """Espera uma vaga. Levanta Cancelled se should_cancel() ficar verdadeiro enquanto espera (e sai da
        fila de espera)."""
        me = _Waiter(kind)
        with self._cv:
            self._waiting.append(me)
        try:
            while True:
                with self._cv:
                    if self._in_use < self._limit and self._next() is me:
                        self._waiting.remove(me)
                        self._in_use += 1
                        self._last = kind
                        self._cv.notify_all()  # sobrando vaga, o próximo da fila também pode entrar
                        return
                    self._cv.wait(poll)
                if should_cancel and should_cancel():
                    raise Cancelled
        except BaseException:
            with self._cv:
                if me in self._waiting:
                    self._waiting.remove(me)
                    self._cv.notify_all()
            raise

    def release(self) -> None:
        with self._cv:
            self._in_use = max(0, self._in_use - 1)
            self._cv.notify_all()
