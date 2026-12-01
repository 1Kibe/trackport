"""O que o ouvinte faz na biblioteca: quantas vezes tocou cada faixa e quais são as favoritas.

Fica em arquivos ocultos na raiz da biblioteca (a raiz só lista pastas como playlists, então
nunca uma pasta nova), chaveados pelo nome do arquivo da faixa: o id muda se a pasta mudar de
lugar, o nome não.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from trackport.library import _write_atomic

STATS_FILE = ".trackport-stats.json"
FAVORITES_FILE = ".trackport-favorites.json"
AUDIO_OK_FILE = ".trackport-audio-ok.json"  # músicas que a pessoa disse estar com o áudio certo
AUDIO_OK_MAX = 20000
RECENT_MAX = 200
LIST_MAX = 50

_lock = threading.Lock()


def _read(path: Path):
    if path.is_symlink():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _save(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _write_atomic(path, json.dumps(data, ensure_ascii=False))


def _stats(root: Path) -> dict:
    data = _read(Path(root) / STATS_FILE)
    data = data if isinstance(data, dict) else {}
    plays = data.get("plays") if isinstance(data.get("plays"), dict) else {}
    recent = data.get("recent") if isinstance(data.get("recent"), list) else []
    return {"plays": plays, "recent": [n for n in recent if isinstance(n, str)]}


def record_play(root: Path, name: str) -> None:
    with _lock:
        data = _stats(root)
        entry = data["plays"].get(name)
        count = entry.get("count", 0) if isinstance(entry, dict) else 0
        data["plays"][name] = {"count": int(count) + 1, "last": time.time()}
        data["recent"] = [name, *(n for n in data["recent"] if n != name)][:RECENT_MAX]
        _save(Path(root) / STATS_FILE, data)


def stats(root: Path) -> dict:
    """Os dados guardados: {"plays": {nome: {"count", "last"}}, "recent": [nomes]}."""
    with _lock:
        return _stats(root)


def favorites(root: Path) -> list[str]:
    """Nomes de arquivo das favoritas, a mais nova primeiro."""
    with _lock:
        data = _read(Path(root) / FAVORITES_FILE)
    return [n for n in data if isinstance(n, str)] if isinstance(data, list) else []


def set_favorite(root: Path, name: str, on: bool) -> list[str]:
    with _lock:
        data = _read(Path(root) / FAVORITES_FILE)
        names = [n for n in data if isinstance(n, str)] if isinstance(data, list) else []
        names = [n for n in names if n != name]
        if on:
            names.insert(0, name)
        _save(Path(root) / FAVORITES_FILE, names)
    return names


def audio_confirmed(root: Path) -> dict[str, str]:
    """Nome do arquivo -> impressão do áudio (`library.audio_signature`) que a pessoa confirmou."""
    with _lock:
        data = _read(Path(root) / AUDIO_OK_FILE)
    if not isinstance(data, dict):
        return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}


def confirm_audio(root: Path, name: str, signature: str) -> None:
    """Guarda que o áudio desse arquivo está certo. Só vale enquanto o áudio for o mesmo."""
    with _lock:
        data = _read(Path(root) / AUDIO_OK_FILE)
        data = {k: v for k, v in data.items() if isinstance(v, str)} if isinstance(data, dict) else {}
        data.pop(name, None)
        data[name] = signature
        while len(data) > AUDIO_OK_MAX:
            del data[next(iter(data))]
        _save(Path(root) / AUDIO_OK_FILE, data)
