"""A pasta Música do Android, imitada no disco do teste com um gancho de auditoria do Python.

Dentro da raiz marcada, o celular só deixa criar `.mp3`, `.m3u8`, `.lrc` e `.m4a` (outro nome dá EPERM),
recusa link físico e simbólico (EACCES) e não deixa renomear entre a raiz e a área do app (EXDEV). Pastas
são livres. O gancho de auditoria é global e não sai depois de instalado: ele fica no processo e só age
quando `mark` aponta uma raiz."""

from __future__ import annotations

import errno
import os
import sys
from pathlib import Path

ALLOWED = (".mp3", ".m3u8", ".lrc", ".m4a")
_root: str | None = None
_installed = False


def _inside(path) -> bool:
    if _root is None or not isinstance(path, str | bytes | os.PathLike):
        return False
    here = os.path.normcase(os.path.abspath(os.fsdecode(path)))
    return here == _root or here.startswith(_root + os.sep)


def _writes(mode, flags) -> bool:
    if isinstance(mode, str) and any(c in mode for c in "wax+"):
        return True
    return isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC))


def _hook(event: str, args: tuple) -> None:
    if _root is None:
        return
    if event == "open":
        path, mode, flags = args
        name = os.fsdecode(path).lower() if isinstance(path, str | bytes | os.PathLike) else ""
        if _inside(path) and _writes(mode, flags) and not name.endswith(ALLOWED) and not os.path.isdir(path):
            raise PermissionError(errno.EPERM, "Operation not permitted", os.fsdecode(path))
    elif event in ("os.link", "os.symlink") and any(_inside(p) for p in args[:2]):
        raise PermissionError(errno.EACCES, "Permission denied", os.fsdecode(args[1]))
    elif event == "os.rename" and _inside(args[0]) != _inside(args[1]):
        raise OSError(errno.EXDEV, "Invalid cross-device link", os.fsdecode(args[1]))


def mark(root: Path | None) -> None:
    """Liga a imitação para `root` (None desliga). Instala o gancho na primeira vez."""
    global _root, _installed
    if not _installed:
        sys.addaudithook(_hook)
        _installed = True
    _root = None if root is None else os.path.normcase(os.path.abspath(root))
