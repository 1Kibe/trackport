"""Índice dos MP3 de uma pasta pelos códigos de identidade gravados neles (Spotify, ISRC, vídeo).

Serve para achar a música que já foi baixada mesmo quando o arquivo tem outro nome (a origem mudou o
título, ou a pessoa renomeou). Fica só na memória e é refeito aos poucos: a pasta só é listada de novo
quando muda, e só os arquivos novos ou alterados têm as tags lidas. O que o índice sugere é conferido no
próprio arquivo antes de ser devolvido: ele pode deixar de achar uma música, nunca apontar a errada."""

from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from trackport import identity
from trackport.models import Track

# Uma pasta mexida há menos que isto é sempre listada de novo: a data dela não muda quando um arquivo
# entra no mesmo tique do relógio (cerca de 15 ms no Windows, 2 s num pendrive em FAT)
_SETTLED_NS = 3_000_000_000


@dataclass
class _Folder:
    stamp: int = -1  # data de modificação da pasta (ns) na última listagem
    # nome do arquivo -> ((data, tamanho), códigos)
    files: dict[str, tuple[tuple[int, int], dict[str, str]]] = field(default_factory=dict)


_folders: dict[str, _Folder] = {}
_lock = threading.Lock()


def _refresh(folder: Path) -> _Folder:
    """Chamado com a trava. OSError se a pasta não dá para ler."""
    stamp = os.stat(folder).st_mtime_ns
    known = _folders.setdefault(str(folder), _Folder())
    if known.stamp == stamp:
        return known
    files = {}
    with os.scandir(folder) as entries:
        for entry in entries:
            # oculto: a sobra de uma cópia que não terminou (`.trackport-novo-*`) não é música
            if entry.name.startswith(".") or not entry.name.endswith(".mp3"):
                continue
            if entry.is_symlink() or not entry.is_file():
                continue
            st = entry.stat()
            key = (st.st_mtime_ns, st.st_size)
            old = known.files.get(entry.name)
            unchanged = old is not None and old[0] == key
            files[entry.name] = old if unchanged else (key, identity.file_codes(folder / entry.name))
    known.files = files
    known.stamp = stamp if time.time_ns() - stamp > _SETTLED_NS else -1
    return known


def find(folder: Path, track: Track) -> list[str]:
    """Os nomes (sem .mp3), em ordem, dos MP3 de `folder` com algum código igual ao da faixa."""
    wanted = identity.track_codes(track)
    if not wanted:
        return []
    folder = Path(folder)
    with _lock:
        try:
            files = _refresh(folder).files
        except OSError:
            return []
        names = sorted(n for n, (_, codes) in files.items() if identity.same_code(wanted, codes))
    return [n[:-4] for n in names if identity.same_code(wanted, identity.file_codes(folder / n))]
