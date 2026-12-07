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

from trackport import places
from trackport.library import _write_atomic

STATS_FILE = ".trackport-stats.json"
FAVORITES_FILE = ".trackport-favorites.json"
AUDIO_OK_FILE = ".trackport-audio-ok.json"  # músicas que a pessoa disse estar com o áudio certo
AUDIO_OK_MAX = 20000
RECENT_MAX = 200
LIST_MAX = 50

_lock = threading.Lock()


class UserDataError(OSError):
    """O arquivo existe, mas não deu para ler, entender ou gravar: nada foi gravado e ele ficou como está."""


_LABELS = {STATS_FILE: "reproduções", FAVORITES_FILE: "favoritas", AUDIO_OK_FILE: "confirmações de áudio"}


def _refuse(path: Path, action: str) -> UserDataError:
    label = _LABELS.get(path.name, "dados")
    return UserDataError(
        f"Não foi possível {action} o arquivo de {label}. Ele foi mantido como está, e esta mudança não foi "
        "salva. Veja se ele está em uso, sem permissão ou corrompido (um link também não é aceito)."
    )


def _read(path: Path, kinds: type | tuple[type, ...]):
    """Conteúdo do arquivo; None só se ele não existe. Se existe mas não dá para ler ou entender, ou
    se é um link (que não é seguido nem trocado), levanta UserDataError: nunca vira "vazio"."""
    if path.is_symlink():
        raise _refuse(path, "ler")
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return None
    except OSError:
        raise _refuse(path, "ler") from None
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError):  # inclui texto que não é UTF-8
        raise _refuse(path, "entender") from None
    if not isinstance(data, kinds):
        raise _refuse(path, "entender")
    return data


def _save(path: Path, data) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        _write_atomic(path, json.dumps(data, ensure_ascii=False))
    except OSError:
        raise _refuse(path, "gravar") from None


def _stats_data(root: Path) -> dict:
    data = _read(places.control(Path(root) / STATS_FILE), dict) or {}
    if not isinstance(data.get("plays", {}), dict) or not isinstance(data.get("recent", []), list):
        raise _refuse(places.control(Path(root) / STATS_FILE), "entender")
    plays = data.get("plays", {})
    return {"plays": plays, "recent": [n for n in data.get("recent", []) if isinstance(n, str)]}


def _stats(root: Path) -> dict:
    try:
        return _stats_data(root)
    except UserDataError:  # leitura nunca derruba a tela; só a gravação é recusada
        return {"plays": {}, "recent": []}


def record_play(root: Path, name: str) -> None:
    with _lock:
        data = _stats_data(root)
        entry = data["plays"].get(name)
        count = entry.get("count", 0) if isinstance(entry, dict) else 0
        data["plays"][name] = {"count": int(count) + 1, "last": time.time()}
        data["recent"] = [name, *(n for n in data["recent"] if n != name)][:RECENT_MAX]
        _save(places.control(Path(root) / STATS_FILE), data)


def stats(root: Path) -> dict:
    """Os dados guardados: {"plays": {nome: {"count", "last"}}, "recent": [nomes]}."""
    with _lock:
        return _stats(root)


def favorites(root: Path) -> list[str]:
    """Nomes de arquivo das favoritas, a mais nova primeiro."""
    try:
        return favorite_names(root)
    except UserDataError:
        return []


def favorite_names(root: Path) -> list[str]:
    """Como `favorites`, mas UserDataError se o arquivo existe e não pôde ser lido: para quem decide o que
    pode sair da biblioteca, "não li" nunca vira "nenhuma favorita"."""
    with _lock:
        data = _read(places.control(Path(root) / FAVORITES_FILE), list) or []
    return [n for n in data if isinstance(n, str)]


def set_favorite(root: Path, name: str, on: bool) -> list[str]:
    with _lock:
        data = _read(places.control(Path(root) / FAVORITES_FILE), list) or []
        names = [n for n in data if isinstance(n, str)]
        names = [n for n in names if n != name]
        if on:
            names.insert(0, name)
        _save(places.control(Path(root) / FAVORITES_FILE), names)
    return names


def audio_confirmed(root: Path) -> dict[str, str]:
    """Nome do arquivo -> impressão do áudio (`library.audio_signature`) que a pessoa confirmou."""
    with _lock:
        try:
            data = _read(places.control(Path(root) / AUDIO_OK_FILE), dict) or {}
        except UserDataError:
            return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}


def confirm_audio(root: Path, name: str, signature: str) -> None:
    """Guarda que o áudio desse arquivo está certo. Só vale enquanto o áudio for o mesmo."""
    with _lock:
        data = _read(places.control(Path(root) / AUDIO_OK_FILE), dict) or {}
        data = {k: v for k, v in data.items() if isinstance(v, str)}
        data.pop(name, None)
        data[name] = signature
        while len(data) > AUDIO_OK_MAX:
            del data[next(iter(data))]
        _save(places.control(Path(root) / AUDIO_OK_FILE), data)
