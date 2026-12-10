"""Busca adiantada: as faixas de um download são procuradas antes de terem vaga.

Sem isto, cada vaga de download (slots.py) fica parada enquanto a busca da própria faixa não volta, e uma
busca lenta (quando o SoundCloud entra) segura a vaga por vários segundos. Aqui as buscas rodam num pool
próprio, um pouco à frente da faixa que está sendo baixada, e a faixa só entra na vaga com o resultado
pronto. O resultado é o mesmo que o download acharia: é a mesma função de busca, e se a adiantada
falhou o download busca de novo, como antes."""

from __future__ import annotations

import concurrent.futures as cf
import threading
from collections.abc import Callable

from trackport import matcher
from trackport.downloader import Cancelled
from trackport.models import Track

WORKERS = 6  # buscas ao mesmo tempo, somando todos os downloads
AHEAD = 40  # quantas faixas além da que pediu já são buscadas: cancelar não deixa centenas feitas à toa
POLL = 0.2  # segundos entre uma olhada e outra em should_cancel enquanto espera

Find = Callable[[Track], matcher.Result]


class Lookahead:
    """As buscas de um job. `track(i)` diz o que buscar para a faixa i, ou None se não precisa (já está na
    biblioteca, ou o áudio já é conhecido); `key(faixa)` junta as faixas repetidas numa busca só."""

    def __init__(
        self,
        pool: cf.Executor,
        count: int,
        track: Callable[[int], Track | None],
        find: Find,
        *,
        key: Callable[[Track], str],
        before: Callable[[], None] | None = None,
        ahead: int = AHEAD,
    ) -> None:
        self._pool = pool
        self._count = count
        self._track = track
        self._find = find
        self._key = key
        self._before = before  # roda na thread da busca, antes dela (espera a pausa, levanta se cancelou)
        self._ahead = max(0, ahead)
        self._lock = threading.Lock()
        self._next = 0  # a primeira faixa ainda não olhada
        self._futures: dict[str, cf.Future] = {}
        self._keys: dict[int, str] = {}
        self._closed = False

    def _run(self, track: Track) -> matcher.Result:
        if self._before is not None:
            self._before()
        return self._find(track)

    def _fill(self, index: int) -> cf.Future | None:
        """Põe na fila as buscas até `ahead` faixas depois de `index`; devolve a da faixa (ou None)."""
        with self._lock:
            end = min(self._count, index + 1 + self._ahead)
            while self._next < end and not self._closed:
                i, self._next = self._next, self._next + 1
                track = self._track(i)
                if track is None:
                    continue
                key = self._keys[i] = self._key(track)
                if key not in self._futures:
                    try:
                        self._futures[key] = self._pool.submit(self._run, track)
                    except RuntimeError:  # o pool fechou ou não há thread: a faixa busca na hora
                        del self._keys[i]
            return self._futures.get(self._keys.get(index, ""))

    def wait(self, index: int, should_cancel: Callable[[], bool], poll: float = POLL) -> None:
        """Espera a busca da faixa, sem vaga na mão. Levanta Cancelled se should_cancel() ficar verdadeiro;
        um erro da busca não sai aqui (o download busca de novo, por `finder`)."""
        future = self._fill(index)
        while future is not None and not future.done():
            if should_cancel():
                raise Cancelled
            cf.wait([future], timeout=poll)

    def finder(self, index: int) -> Find:
        """A função de busca do download da faixa: o resultado adiantado. Sem busca adiantada para ela, ou
        se a adiantada falhou ou foi cancelada, busca na hora: um erro de minutos atrás (rede que caiu e
        voltou) não vale para o download de agora."""
        future = self._futures.get(self._keys.get(index, ""))

        def find(track: Track) -> matcher.Result:
            if future is None or future.cancelled() or future.exception() is not None:
                return self._find(track)
            return future.result()

        return find

    def close(self) -> None:
        """Descarta as buscas que nem começaram; as que estão rodando terminam sozinhas."""
        with self._lock:
            self._closed = True
            for future in self._futures.values():
                future.cancel()
