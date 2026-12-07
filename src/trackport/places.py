"""Onde ficam as coisas da biblioteca: as músicas, as anotações e os temporários de download.

No computador, os três lugares são a própria pasta da biblioteca e nada aqui muda no disco. No Android
a biblioteca fica na pasta pública Música, onde o sistema só deixa criar `.mp3`, `.m3u8`, `.lrc` e
`.m4a`, e que fica em outro sistema de arquivos que a área do app. Então as anotações (`.json`) vão para
uma pasta do app (`state`) e os downloads são feitos noutra (`work`). O registro fica na memória do
processo porque a raiz da biblioteca já chega como argumento em dezenas de funções e rotas."""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

__all__ = ["changed", "configure", "control", "reset", "work_dirs", "work_for"]

log = logging.getLogger("trackport.places")


@dataclass(frozen=True)
class _Place:
    root: str  # caminho absoluto e normalizado da raiz
    state: Path
    work: Path
    on_change: Callable[[list[str]], object] | None


_lock = threading.Lock()
_places: list[_Place] = []


def _key(path: Path | str) -> str:
    return os.path.normcase(os.path.abspath(path))


def configure(
    root: Path, state: Path, work: Path, on_change: Callable[[list[str]], object] | None = None
) -> None:
    """Registra uma biblioteca com anotações e temporários fora dela. `on_change(caminhos)` avisa o
    índice de músicas do sistema. Registrar a mesma raiz de novo troca o registro."""
    place = _Place(_key(root), Path(state), Path(work), on_change)
    with _lock:
        _places[:] = [p for p in _places if p.root != place.root]
        _places.append(place)


def reset() -> None:
    """Tira todos os registros (testes)."""
    with _lock:
        _places.clear()


def _find(path: Path | str) -> tuple[_Place, str] | None:
    """O registro que contém `path` e o caminho relativo dentro dele ("" para a própria raiz)."""
    if not _places:
        return None
    here = _key(path)
    with _lock:
        candidates = list(_places)
    for place in candidates:
        if here == place.root:
            return place, ""
        if here.startswith(place.root + os.sep):
            return place, here[len(place.root) + 1 :]
    return None


def control(path: Path, create: bool = False) -> Path:
    """Onde fica o arquivo de anotação `path`: o mesmo caminho dentro de `state` se `path` está numa raiz
    registrada, senão o próprio. Quem grava passa `create=True` para criar a pasta pai em `state` (fora
    de uma raiz registrada, a pasta de `path` é de quem chama e nada é criado)."""
    found = _find(path)
    if found is None:
        return Path(path)
    place, rel = found
    mapped = place.state / rel if rel else place.state
    if create:
        mapped.parent.mkdir(parents=True, exist_ok=True)
    return mapped


def work_for(folder: Path) -> Path:
    """A pasta onde criar a pasta temporária de um download destinado a `folder`: a de trabalho, se
    `folder` está numa raiz registrada (criada aqui), senão a própria `folder`."""
    found = _find(folder)
    if found is None:
        return Path(folder)
    found[0].work.mkdir(parents=True, exist_ok=True)
    return found[0].work


def work_dirs(folder: Path) -> list[Path]:
    """As pastas de trabalho que existem para a biblioteca de `folder` (vazio sem registro)."""
    found = _find(folder)
    return [found[0].work] if found and found[0].work.is_dir() else []


def changed(*paths: Path | str) -> None:
    """Avisa o índice de músicas do Android dos arquivos criados, trocados ou apagados dentro da raiz.
    Sem registro, sem aviso registrado ou fora da raiz: nada. Um erro do aviso vai para o log e nunca
    derruba a operação."""
    if not _places:
        return
    by_callback: dict[int, tuple[Callable[[list[str]], object], list[str]]] = {}
    for path in paths:
        found = _find(path)
        if found is None or found[0].on_change is None:
            continue
        callback = found[0].on_change
        by_callback.setdefault(id(callback), (callback, []))[1].append(str(path))
    for callback, listed in by_callback.values():
        try:
            callback(list(dict.fromkeys(listed)))
        except Exception:  # o aviso é um favor ao índice: não pode falhar a operação
            log.warning("não consegui avisar o índice de músicas", exc_info=True)
