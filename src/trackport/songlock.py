"""Trava por música dentro do processo: a mesma música nunca é baixada por duas threads ao mesmo
tempo (dois jobs, ou a mesma faixa repetida numa lista). Quem espera continua atento a pausar e
cancelar, e entra quando o primeiro termina, falhando ou não."""

from __future__ import annotations

import contextlib
import threading
from collections.abc import Callable, Hashable, Iterable, Iterator

from trackport.downloader import Cancelled
from trackport.slots import DownloadSlots

POLL = 0.2  # segundos entre uma olhada e outra em should_cancel enquanto espera

_guard = threading.Lock()  # protege só a tabela; nunca fica segurado enquanto se espera outra trava
# avisada em TODA soltura de trava (de `hold` e de `hold_all`): quem espera uma trava acorda na hora
_changed = threading.Condition(_guard)
_listeners: set[Callable[[], None]] = set()


class Busy(Exception):
    """Uma das travas pedidas já estava com outra thread e não se quis esperar (`key` é a dessa trava)."""

    def __init__(self, key: Hashable = None) -> None:
        super().__init__("a música está ocupada")
        self.key = key


class _Entry:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.users = 0  # quem tem ou espera a trava: a entrada some quando chega a zero


_entries: dict[Hashable, _Entry] = {}


def add_listener(fn: Callable[[], None]) -> None:
    """Chama `fn` (sem nenhuma trava na mão) depois de toda soltura de trava de música."""
    with _guard:
        _listeners.add(fn)


def remove_listener(fn: Callable[[], None]) -> None:
    with _guard:
        _listeners.discard(fn)


def _released(entry: _Entry | None = None, key: Hashable = None) -> None:
    """Desconta o uso (se houver), limpa a entrada que ninguém mais usa e avisa quem espera."""
    with _guard:
        if entry is not None:
            entry.users -= 1
            if entry.users == 0:
                del _entries[key]
        _changed.notify_all()
        listeners = list(_listeners)
    for fn in listeners:
        with contextlib.suppress(Exception):  # um ouvinte com problema não trava ninguém
            fn()


def is_held(key: Hashable) -> bool:
    """A trava dessa chave está com alguma thread agora."""
    with _guard:
        entry = _entries.get(key)
        return entry is not None and entry.lock.locked()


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
        _released(entry, key)


@contextlib.contextmanager
def hold_all(
    keys: Iterable[Hashable],
    *,
    slots: DownloadSlots | None = None,
    kind: str = "playlist",
    should_cancel: Callable[[], bool] | None = None,
    wait: bool = True,
    poll: float = POLL,
    on_hold: Callable[[], None] | None = None,
) -> Iterator[None]:
    """Vaga de download (se `slots`) e TODAS as travas, juntas. Repete até conseguir: pega a vaga, tenta
    cada trava sem esperar; se alguma está ocupada, devolve tudo e, com `wait=False`, levanta Busy; com
    `wait=True`, espera essa trava ser solta (atento a should_cancel) e tenta de novo. Assim ninguém espera
    uma vaga segurando uma trava, nem uma trava segurando uma vaga. Na saída solta as travas, na ordem
    inversa, e depois a vaga. Cancelled se should_cancel() ficar verdadeiro enquanto espera.

    `on_hold`: chamado assim que a vaga e todas as travas estão na mão, antes de o corpo rodar. Se levantar,
    nada fica preso (tudo é solto como na saída normal)."""
    keys = list(dict.fromkeys(keys))
    with _guard:
        entries = [_entries.setdefault(k, _Entry()) for k in keys]
        for e in entries:
            e.users += 1
    got: list[_Entry] = []
    slot = False
    try:
        while True:
            if slots is not None:
                slots.acquire(kind, should_cancel, poll)
                slot = True
            blocked = None
            for i, e in enumerate(entries):
                if not e.lock.acquire(blocking=False):
                    blocked = i
                    break
                got.append(e)
            if blocked is None:
                break
            gave_back = bool(got)
            for e in reversed(got):  # devolve o que pegou: quem espera por essas pode entrar
                e.lock.release()
            got.clear()
            if slot:
                slots.release()
                slot = False
            if gave_back:
                _released()
            if not wait:
                raise Busy(keys[blocked])
            entry = entries[blocked]
            while True:  # acorda na soltura (ou a cada `poll`, só para olhar should_cancel)
                with _changed:
                    if not entry.lock.locked():
                        break
                    _changed.wait(poll)
                if should_cancel and should_cancel():
                    raise Cancelled
        if on_hold is not None:
            on_hold()
        yield
    finally:
        for e in reversed(got):
            e.lock.release()
        if slot:
            slots.release()
        with _guard:
            for k, e in zip(keys, entries, strict=True):
                e.users -= 1
                if e.users == 0:
                    del _entries[k]
            _changed.notify_all()
            listeners = list(_listeners)
        for fn in listeners:
            with contextlib.suppress(Exception):
                fn()
