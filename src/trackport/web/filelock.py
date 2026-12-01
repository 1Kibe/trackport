"""Trava de arquivo entre processos, no Windows, no macOS e no Linux.

Quem segura é o arquivo aberto: se o programa fechar ou cair, o sistema solta sozinho. O arquivo
pode ficar no disco sem problema, porque a trava nunca é a existência dele.
"""

from __future__ import annotations

import contextlib
import os
import sys
from pathlib import Path

if sys.platform == "win32":
    import msvcrt

    def _lock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)

    def _unlock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)

else:
    import fcntl

    def _lock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _unlock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_UN)


def open_lock(path: str | Path) -> int:
    """Abre (ou cria) o arquivo da trava. Os processos filhos não herdam o descritor."""
    return os.open(path, os.O_RDWR | os.O_CREAT, 0o666)


def try_lock(fd: int) -> bool:
    """Trava sem esperar. False se outra abertura do arquivo já estiver com a trava."""
    try:
        _lock(fd)
    except OSError:
        return False
    return True


def release(fd: int) -> None:
    """Solta a trava, se for deste descritor, e fecha o arquivo."""
    with contextlib.suppress(OSError):
        _unlock(fd)
    os.close(fd)
