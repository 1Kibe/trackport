"""Cache das músicas já lidas da lista colada: id -> título, artistas e duração.

Guarda só isso: nunca o texto colado, os links nem leituras que falharam. Funciona sem nunca
derrubar a leitura: arquivo corrompido, de tipos errados ou enorme é ignorado (e trocado na próxima
gravação), e erro ao gravar só deixa o cache na memória.

Cada gravação relê o arquivo e junta o que há nele com o que está na memória, e troca o arquivo de
uma vez (temporário + replace): duas instâncias, ou dois processos, não perdem as músicas um do
outro, e quem lê vê o arquivo inteiro ou o anterior. Dentro do processo tudo isso acontece sob uma
trava só; entre processos sobra uma janela mínima entre ler e trocar, e o pior caso é perder as
músicas novas do outro, que serão lidas de novo."""

from __future__ import annotations

import contextlib
import json
import os
import re
import tempfile
import threading
from pathlib import Path

from trackport.models import Track

FILE_NAME = "spotify_tracks.json"
VERSION = 1
MAX_ENTRIES = 20_000
MAX_FILE_BYTES = 8 * 1024 * 1024  # um arquivo maior que isso não é lido nem confiado
FLUSH_EVERY = 25  # músicas novas entre uma gravação e outra
_MAX_TITLE, _MAX_ARTIST, _MAX_ARTISTS, _MAX_DURATION = 300, 200, 20, 24 * 3600
_ID = re.compile(r"[A-Za-z0-9]{22}")
_disk = threading.Lock()  # ler, juntar e trocar o arquivo, por qualquer instância deste processo


def _encodable(s: str) -> bool:
    """False para texto que não vira UTF-8 (um surrogate solto): não dá para gravar."""
    try:
        s.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _entry(t: str, a: object, d: object) -> tuple[str, list[str], int] | None:
    """Os três valores já conferidos, ou None se algum tiver o tipo, o tamanho ou os caracteres errados."""
    if not isinstance(t, str) or not 0 < len(t) <= _MAX_TITLE or not _encodable(t):
        return None
    if not isinstance(a, list) or len(a) > _MAX_ARTISTS:
        return None
    if not all(isinstance(x, str) and 0 < len(x) <= _MAX_ARTIST and _encodable(x) for x in a):
        return None
    if isinstance(d, bool) or not isinstance(d, int) or not 0 <= d <= _MAX_DURATION:
        return None
    return t, list(a), d


def _read(path: Path) -> dict[str, tuple[str, list[str], int]]:
    """As entradas válidas do arquivo; vazio se não existir, for link simbólico, enorme ou ilegível."""
    try:
        if path.is_symlink() or path.stat().st_size > MAX_FILE_BYTES:
            return {}
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, ValueError, RecursionError):  # RecursionError: JSON aninhado demais
        return {}
    if not isinstance(data, dict) or data.get("version") != VERSION:  # versão desconhecida: não confia
        return {}
    tracks = data.get("tracks")
    if not isinstance(tracks, dict):
        return {}
    found = {}
    for sid, value in tracks.items():
        if isinstance(sid, str) and _ID.fullmatch(sid) and isinstance(value, dict):
            entry = _entry(value.get("t"), value.get("a"), value.get("d"))
            if entry:
                found[sid] = entry
    return dict(list(found.items())[-MAX_ENTRIES:])


class TrackCache:
    def __init__(self, path: Path, *, flush_every: int = FLUSH_EVERY) -> None:
        self.path = Path(path)
        self._flush_every = flush_every
        self._lock = threading.Lock()
        self._items: dict[str, tuple[str, list[str], int]] | None = None  # carregado na primeira vez
        self._dirty = 0

    def _load(self) -> dict[str, tuple[str, list[str], int]]:
        if self._items is None:
            self._items = _read(self.path)
        return self._items

    def __len__(self) -> int:
        with self._lock:
            return len(self._load())

    def get(self, sid: str) -> Track | None:
        with self._lock:
            hit = self._load().get(sid)
        if hit is None:
            return None
        title, artists, duration = hit
        # a origem é o próprio id, como em `read_track`: não precisa ser guardada no arquivo
        return Track(title, list(artists), duration=duration, spotify_id=sid, source="spotify", source_id=sid)

    def put(self, sid: str, track: Track) -> None:
        """Guarda uma música lida. Sem título (ou com valores absurdos), não guarda."""
        entry = _entry(track.title, track.artists, int(track.duration))
        if not entry or not _ID.fullmatch(sid):
            return
        with self._lock:
            items = self._load()
            items.pop(sid, None)  # a mais recente fica no fim: o limite descarta as mais antigas
            items[sid] = entry
            while len(items) > MAX_ENTRIES:
                del items[next(iter(items))]
            self._dirty += 1
            if self._dirty >= self._flush_every:
                self._save()

    def flush(self) -> None:
        with self._lock:
            if self._dirty:
                self._save()

    def _save(self) -> None:
        """Junta com o que está no disco e troca o arquivo. Chamado com a trava da instância."""
        items = self._load()
        tmp = None
        with _disk:
            merged = {**{k: v for k, v in _read(self.path).items() if k not in items}, **items}
            merged = dict(list(merged.items())[-MAX_ENTRIES:])
            data = {
                "version": VERSION,
                "tracks": {sid: {"t": t, "a": a, "d": d} for sid, (t, a, d) in merged.items()},
            }
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                fd, tmp = tempfile.mkstemp(dir=self.path.parent, prefix=".trackport-", suffix=".tmp")
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
                os.replace(tmp, self.path)
                tmp = None
                self._items = merged
                self._dirty = 0
            except (OSError, ValueError):  # ValueError: texto que não vira UTF-8 (última proteção)
                pass  # o cache é um extra: continua na memória e tenta de novo na próxima
            finally:
                if tmp:
                    with contextlib.suppress(OSError):
                        os.unlink(tmp)
