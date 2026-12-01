"""Identificação, pelo conteúdo, do que entra na compilação da interface (a pasta `web/`).

Datas não contam (o git muda a data sem mudar o arquivo) e o fim de linha dos textos também não
(CRLF e LF geram a mesma interface). A seleção é por exclusão: um arquivo de configuração novo
passa a contar sozinho, enquanto uma lista fixa que o esquecesse deixaria as telas velhas.
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Iterator
from pathlib import Path

# dependências e saídas. Nomes começados com ponto (.vite, .env, .DS_Store, trocas de editor) ou
# com # também ficam de fora; o .env, assim, nunca é aberto
SKIP_DIRS = {"node_modules", "dist", "dev-dist", "coverage"}
SKIP_FILES = {"thumbs.db", "desktop.ini"}
SKIP_SUFFIXES = ("~", ".swp", ".swo", ".tmp", ".bak", ".orig", ".rej", ".log", ".local", ".tsbuildinfo")


def _skipped(name: str, is_dir: bool) -> bool:
    if name.startswith((".", "#")):
        return True
    if is_dir:
        return name in SKIP_DIRS
    # ".timestamp-": cópia temporária da configuração que o Vite cria enquanto compila
    return name.lower() in SKIP_FILES or name.endswith(SKIP_SUFFIXES) or ".timestamp-" in name


def normalize(data: bytes) -> bytes:
    """Textos com LF; um byte nulo indica arquivo binário, que fica como está."""
    return data if b"\0" in data else data.replace(b"\r\n", b"\n")


def _walk(folder: str, prefix: str) -> Iterator[tuple[str, bytes]]:
    """(caminho relativo, conteúdo) de cada arquivo. Links não são seguidos, porque poderiam sair
    de web/ ou dar voltas: deles conta só o destino escrito."""
    with os.scandir(folder) as scan:
        entries = list(scan)
    for entry in entries:
        is_dir = entry.is_dir()
        if _skipped(entry.name, is_dir):
            continue
        name = prefix + entry.name
        path = os.path.join(folder, entry.name)
        # o realpath também revela as junções do Windows, que o is_symlink() não reconhece
        if os.path.normcase(os.path.realpath(path)) != os.path.normcase(path):
            yield name, b"link:" + os.fsencode(os.readlink(path))
        elif is_dir:
            yield from _walk(path, name + "/")
        elif entry.is_file():
            yield name, normalize(Path(path).read_bytes())


def fingerprint(web_dir: Path) -> str:
    """Muda se, e só se, mudar o nome ou o conteúdo de algum arquivo usado na compilação."""
    digest = hashlib.sha256()
    for name, content in sorted(_walk(os.path.realpath(web_dir), "")):
        digest.update(f"{name}\0{len(content)}\0".encode("utf-8", "surrogateescape"))
        digest.update(content)
    return digest.hexdigest()
