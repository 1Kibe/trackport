"""As opções que o servidor já mostrou, por música: só elas podem virar prévia.

Quem chama registra os áudios de cada música ou pendência (a lista de opções, o resultado de uma busca,
o vídeo ou a faixa de um link colado): o id do vídeo do YouTube ou `artista/faixa` do SoundCloud. Um
pedido com um id fora do registro daquela música é recusado, mesmo que o id tenha o formato certo. Cada
opção vale por um tempo, cada música guarda um número limitado de opções e o registro guarda um número
limitado de músicas: o mais antigo sai primeiro.
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable

from trackport import origin

TTL = 30 * 60  # segundos que uma opção mostrada continua valendo
MAX_KEYS = 200
MAX_IDS = 100
MAX_KEY = 200  # caracteres da chave da música


def valid_video(video_id: object) -> bool:
    """Um id de áudio de algum serviço: o vídeo do YouTube ou `artista/faixa` do SoundCloud."""
    return origin.audio_service(video_id) is not None


def _check_key(key: object) -> str:
    if not isinstance(key, str) or not 0 < len(key) <= MAX_KEY:
        raise ValueError("chave de música inválida")
    return key


class Allowed:
    def __init__(
        self,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = TTL,
        max_keys: int = MAX_KEYS,
        max_ids: int = MAX_IDS,
    ) -> None:
        self._clock, self._ttl, self._max_keys, self._max_ids = clock, ttl, max_keys, max_ids
        self._lock = threading.Lock()
        # chave -> (id -> vence em); a música mexida por último fica no fim
        self._keys: OrderedDict[str, OrderedDict[str, float]] = OrderedDict()

    def __len__(self) -> int:
        with self._lock:
            return len(self._keys)

    def replace(self, key: str, video_ids: Iterable[object]) -> None:
        """A lista da música passa a ser só esta: os ids de antes deixam de valer."""
        key = _check_key(key)
        with self._lock:
            self._keys.pop(key, None)
            self._put(key, video_ids, keep_first=True)

    def add(self, key: str, video_ids: Iterable[object]) -> None:
        """Acrescenta à lista da música (busca, link colado). Passou do limite: as mais antigas saem."""
        key = _check_key(key)
        with self._lock:
            self._put(key, video_ids, keep_first=False)

    def forget(self, key: str) -> None:
        with self._lock:
            self._keys.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._keys.clear()

    def allows(self, key: object, video_id: object) -> bool:
        if not isinstance(key, str) or not valid_video(video_id):
            return False
        with self._lock:
            ids = self._keys.get(key)
            until = ids.get(video_id) if ids else None
            return until is not None and self._clock() < until

    def _put(self, key: str, video_ids: Iterable[object], keep_first: bool) -> None:
        now = self._clock()
        ids = self._keys.pop(key, None) or OrderedDict()
        for vid, until in list(ids.items()):  # as vencidas saem antes de contar o limite
            if until <= now:
                del ids[vid]
        for vid in video_ids:
            if not valid_video(vid):
                continue
            if keep_first and vid not in ids and len(ids) >= self._max_ids:
                break
            ids.pop(vid, None)
            ids[vid] = now + self._ttl
            while len(ids) > self._max_ids:
                ids.popitem(last=False)
        self._keys[key] = ids
        while len(self._keys) > self._max_keys:
            self._keys.popitem(last=False)
