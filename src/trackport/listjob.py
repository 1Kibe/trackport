"""O fim de um job de lista colada: a ordem da playlist, os metadados, o que saiu da lista e a retirada
dessas músicas.

A regra de ouro é que **falha de leitura nunca vira remoção**: o que já estava na playlist e a lista
nova não cobre (música não lida, ou que saiu da lista) continua na pasta e na ordem até a pessoa
pedir para tirar. Cada função aqui é chamada com a trava da playlist (`library.playlist_lock`)."""

from __future__ import annotations

import contextlib
from pathlib import Path

from trackport import library, naming
from trackport.models import Collection
from trackport.sources import LIST_SOURCE


def merge_order(old: list[str], new: list[str]) -> list[str]:
    """A ordem nova (`new`, a da lista colada) com tudo o que já estava na playlist e ela não cobre.
    Esses nomes ficam ancorados na música que vinha antes deles na ordem antiga (ou no começo, se
    nenhuma vinha), então uma música que não deu para ler continua onde a pessoa a conhece."""
    covered = {naming.name_key(n) for n in new}
    anchored: dict[str | None, list[str]] = {}
    previous: str | None = None
    for name in old:
        key = naming.name_key(name)
        if key in covered:
            previous = key
        else:
            anchored.setdefault(previous, []).append(name)
    merged = list(anchored.get(None, []))
    placed: set[str] = set()
    for name in new:
        merged.append(name)
        key = naming.name_key(name)
        if key not in placed:  # uma música repetida na lista leva os ancorados só na primeira vez
            placed.add(key)
            merged.extend(anchored.get(key, []))
    return merged


def write_result(
    outdir: Path,
    root: Path,
    col: Collection,
    names: list[str],
    failed: list[dict],
    *,
    name: str,
    complete: bool,
) -> tuple[list[str], tuple]:
    """Grava a ordem (.m3u8) e os metadados, e devolve (as músicas que estão na playlist e não na
    lista, a foto da playlist). `names`: as músicas da lista que estão na pasta, na ordem da lista.
    `complete`: todas as músicas foram lidas e o job não foi cancelado; só então algo "saiu da lista"."""
    order = merge_order(library.playlist_order(outdir), names)
    with contextlib.suppress(OSError):
        library.write_playlist(outdir, order)
    with contextlib.suppress(OSError):
        library.write_meta(outdir, source=LIST_SOURCE, name=name, files=order, failed=failed, truncated=False)
    missing = library.compare(outdir, col, root)["removed"] if complete else []
    return missing, library.playlist_snapshot(outdir)


def remove_names(outdir: Path, root: Path, names: list[str]) -> int:
    """Tira da playlist só estes nomes (a música continua em "Todas as músicas"), e acerta o .m3u8 e
    os metadados. Devolve quantas saíram."""
    removed = library.remove_from_playlist(outdir, root, names)
    gone = {naming.name_key(n) for n in names if not (outdir / f"{n}.mp3").exists()}
    order = library.playlist_order(outdir)
    m3u = outdir / f"{outdir.name}.m3u8"
    if order:
        with contextlib.suppress(OSError):
            library.write_playlist(outdir, order)
    else:
        with contextlib.suppress(OSError):
            m3u.unlink()
    meta = library.read_meta(outdir)
    if meta:
        files = [n for n in meta.get("files", []) if isinstance(n, str) and naming.name_key(n) not in gone]
        failed = [f for f in meta.get("failed", []) if isinstance(f, dict)]
        with contextlib.suppress(OSError):
            library.write_meta(
                outdir,
                source=str(meta.get("source", "")),
                name=str(meta.get("name", "")),
                files=files,
                failed=failed,
                truncated=bool(meta.get("truncated")),
            )
    return removed
