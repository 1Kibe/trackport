"""Trava por música dentro do processo: a mesma música nunca é baixada por duas threads ao mesmo
tempo (dois jobs, ou a mesma faixa repetida numa lista). Quem espera continua atento a pausar e
cancelar, e entra quando o primeiro termina, falhando ou não."""

from __future__ import annotations

import contextlib
import threading
from collections.abc import Callable, Hashable, Iterator

from trackport.downloader import Cancelled

POLL = 0.2  # segundos entre uma olhada e outra em should_cancel enquanto espera

_guard = threading.Lock()  # protege só a tabela; nunca fica segurado enquanto se espera outra trava


class _Entry:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.users = 0  # quem tem ou espera a trava: a entrada some quando chega a zero


_entries: dict[Hashable, _Entry] = {}


def users(key: Hashable) -> int:
    """Quantas threads têm ou esperam a trava dessa chave (para testes e diagnóstico)."""
    with _guard:
        entry = _entries.get(key)
        return entry.users if entry else 0


@contextlib.contextmanager
def hold(
    key: Hashable, should_cancel: Callable[[], bool] | None = None, poll: float = POLL
) -> Iterator[None]:
    """Segura a trava da chave. Levanta Cancelled se should_cancel() ficar verdadeiro enquanto espera.
    A trava é liberada em qualquer saída (erro, cancelamento) e não cresce sem fim: a entrada some
    quando ninguém mais a usa."""
    with _guard:
        entry = _entries.setdefault(key, _Entry())
        entry.users += 1
    try:
        while not entry.lock.acquire(timeout=poll):
            if should_cancel and should_cancel():
                raise Cancelled
        try:
            yield
        finally:
            entry.lock.release()
    finally:
        with _guard:
            entry.users -= 1
            if entry.users == 0:
                del _entries[key]
