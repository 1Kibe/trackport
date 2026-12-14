"""Letras guardadas para tocar sem internet.

A letra de uma música só ia para o `.lrc` quando alguém abria a tela da letra com internet: no avião ou
sem sinal, as músicas baixadas e nunca vistas ficavam sem letra. Aqui, em segundo plano, o TrackPort pede
a letra das músicas da biblioteca que ainda não têm `.lrc`: logo depois dos downloads, um pouco depois de
abrir e de tempos em tempos. Uma por vez, com pausa entre elas (as fontes são gratuitas), as mais novas
primeiro. Sem internet, a rodada para e fica para a próxima.

A busca é a mesma da tela da letra (`LyricsStore.get`): mesmas fontes, mesma ordem e o mesmo `.lrc`.
As músicas que nenhuma fonte tem ficam anotadas na pasta de dados (caminho do arquivo -> quando foi
perguntado) e só voltam a ser perguntadas depois de `RETRY_MISSING`: abrir o app não repete as mesmas
perguntas toda vez. A tela da letra continua perguntando como antes.
"""

from __future__ import annotations

import contextlib
import json
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from trackport import datadir
from trackport.lyrics import SourceError

START_DELAY = 30.0  # segundos depois de abrir: a primeira rodada não disputa com a abertura do app
DEBOUNCE = 10.0  # depois de um download, espera os seguintes para fazer uma rodada só
PAUSE = 1.0  # entre uma música e outra
INTERVAL = 30 * 60.0  # rodada de tempos em tempos (a internet pode ter voltado)
MAX_FAILURES = 3  # falhas seguidas das fontes: sem internet, a rodada para
RETRY_MISSING = 30 * 24 * 3600.0  # música que nenhuma fonte tem: pergunta de novo depois disso
STORE_NAME = "letras-sem.json"

log = logging.getLogger("trackport.lyrics")


@dataclass(frozen=True)
class Pending:
    """Uma música sem `.lrc`: `key` é o caminho do arquivo (para a anotação), `song_id` vai para a busca."""

    key: str
    song_id: str


class LyricsSaver:
    """Rodadas em segundo plano que guardam a letra das músicas sem `.lrc`.

    pending(): as músicas sem letra salva, das mais novas para as mais antigas.
    fetch(song_id): True se a letra ficou salva, False se nenhuma fonte tem (ou não deu para gravar),
    None se a música saiu da biblioteca; SourceError se uma fonte não respondeu."""

    def __init__(
        self,
        pending: Callable[[], list[Pending]],
        fetch: Callable[[str], bool | None],
        *,
        store: Path | None = None,
        clock: Callable[[], float] = time.time,
        start_delay: float = START_DELAY,
        debounce: float = DEBOUNCE,
        pause: float = PAUSE,
        interval: float = INTERVAL,
    ) -> None:
        self._pending = pending
        self._fetch = fetch
        self._store = store if store is not None else datadir.data_dir() / STORE_NAME
        self._clock = clock
        self.start_delay = start_delay
        self.debounce = debounce
        self.pause = pause
        self.interval = interval
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._sweeping = threading.Lock()  # uma rodada por vez
        self._thread: threading.Thread | None = None

    # ───────────── ciclo ─────────────

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._loop, name="lyrics-saver", daemon=True)
            self._thread.start()

    def kick(self) -> None:
        """Pede uma rodada logo (depois da espera que junta os downloads)."""
        self._wake.set()

    def close(self, timeout: float = 2.0) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout)

    def _loop(self) -> None:
        if self._stop.wait(self.start_delay):
            return
        while not self._stop.is_set():
            self._wake.clear()
            try:
                self.sweep()
            except Exception as e:  # noqa: BLE001 — uma rodada com erro não para as próximas
                log.warning("Não consegui guardar as letras: %s", e.__class__.__name__)
            self._wake.wait(self.interval)
            if self._wake.is_set() and not self._stop.is_set():
                self._stop.wait(self.debounce)  # junta os downloads que chegam em seguida

    # ───────────── rodada ─────────────

    def sweep(self) -> int:
        """Uma rodada: pede a letra das músicas sem `.lrc`. Devolve quantas ficaram salvas."""
        with self._sweeping:
            missing = self._load_missing()
            before = dict(missing)
            now = self._clock()
            saved = failures = 0
            seen: set[str] = set()
            finished = True
            for item in self._pending():
                if self._stop.is_set():
                    finished = False
                    break
                seen.add(item.key)
                asked = missing.get(item.key)
                if asked is not None and 0 <= now - asked < RETRY_MISSING:
                    continue
                try:
                    found = self._fetch(item.song_id)
                except SourceError:
                    failures += 1
                    if failures >= MAX_FAILURES:  # sem internet (ou as fontes fora do ar): fica para depois
                        finished = False
                        break
                    self._stop.wait(self.pause)
                    continue
                except Exception as e:  # noqa: BLE001 — uma música com problema não para as outras
                    log.warning("Não consegui guardar uma letra: %s", e.__class__.__name__)
                    continue
                failures = 0
                if found is True:
                    saved += 1
                    missing.pop(item.key, None)
                elif found is False:
                    missing[item.key] = now
                self._stop.wait(self.pause)
            if finished:  # só numa rodada inteira: o que não apareceu ganhou letra ou saiu da biblioteca
                missing = {k: v for k, v in missing.items() if k in seen}
            if missing != before:
                self._save_missing(missing)
            return saved

    def _load_missing(self) -> dict[str, float]:
        """A anotação das músicas sem letra. Qualquer erro ou valor fora do formato: começa vazia (o pior
        caso é perguntar de novo)."""
        with contextlib.suppress(Exception):
            if self._store.is_symlink():
                return {}
            data = json.loads(self._store.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    k: float(v)
                    for k, v in data.items()
                    if isinstance(k, str) and isinstance(v, (int, float)) and not isinstance(v, bool)
                }
        return {}

    def _save_missing(self, missing: dict[str, float]) -> None:
        try:
            datadir.write_private_json(self._store, missing)
        except OSError as e:  # sem gravar, a próxima abertura só pergunta de novo
            log.warning("Não consegui anotar as músicas sem letra: %s", e.__class__.__name__)
