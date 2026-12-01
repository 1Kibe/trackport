"""O fim de um job de lista colada: a ordem da playlist, os metadados, o que saiu da lista e a retirada
dessas músicas.

A regra de ouro é que **falha de leitura nunca vira remoção**: o que já estava na playlist e a lista
nova não cobre (música não lida, ou que saiu da lista) continua na pasta e na ordem até a pessoa
pedir para tirar. Cada função aqui é chamada com a trava da playlist (`library.playlist_lock`). As que
gravam levantam OSError, sem mudar nada, se não deu para ler o .m3u8 ou os metadados que já existem."""

from __future__ import annotations

import contextlib
import os
from pathlib import Path

from trackport import library, naming
from trackport.models import Collection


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


def folder_order(outdir: Path, saved: list[str]) -> list[str]:
    """As músicas que estão na pasta, na ordem em que a pessoa a vê: as que o .m3u8 cita e depois as
    outras. Uma que ele ainda não cita, mas que está em `saved`, fica no lugar dela: a escolha põe o MP3
    na pasta um instante antes de pôr a música na lista."""
    listed, others = library.playlist_files(outdir)
    files = {naming.name_key(n): n for n in [*listed, *others]}
    order = merge_order([files[k] for k in map(naming.name_key, saved) if k in files], listed)
    placed = {naming.name_key(n) for n in order}
    return order + [n for n in others if naming.name_key(n) not in placed]


def planned_order(saved: list[str], folder: list[str], planned: list[str]) -> list[str]:
    """A nova ordem planejada (`planned`, inclusive quem espera a escolha) com tudo que já tinha um lugar e
    ela não cobre, mesmo sem arquivo: só sai daqui a música que a pessoa confirmar tirar."""
    return merge_order(merge_order(saved, folder), planned)


def write_result(
    outdir: Path,
    root: Path,
    col: Collection,
    names: list[str],
    failed: list[dict],
    planned: list[str],
    meta: library.SavedMeta,
    *,
    source: str,
    name: str,
    truncated: bool,
    complete: bool,
) -> tuple[list[str], tuple | None]:
    """Grava a ordem (.m3u8) e os metadados, e devolve (as músicas que estão na playlist e não na
    lista, a foto da playlist). `names`: as músicas da lista que estão na pasta, na ordem da lista;
    `planned`: os nomes de todas, inclusive das que ainda não têm arquivo; `meta`: a leitura dos
    metadados que deu as falhas, feita com esta mesma trava.
    `complete`: todas as músicas foram lidas e o job não foi cancelado; só então algo "saiu da lista"."""
    saved = meta.data.get("order", [])
    current = folder_order(outdir, saved)
    files = merge_order(current, names)
    with contextlib.suppress(OSError):
        library.write_playlist(outdir, files)
    with contextlib.suppress(OSError):
        library.write_meta(
            outdir,
            source=source,
            name=name,
            files=files,
            failed=failed,
            truncated=truncated,
            order=planned_order(saved, current, planned),
            current=meta,
        )
    missing = library.compare(outdir, col, root)["removed"] if complete else []
    return missing, library.playlist_snapshot(outdir)


def still_there(outdir: Path, name: str) -> bool:
    """O MP3 `name` continua na pasta da playlist. Se não deu para conferir, vale como se continuasse."""
    try:
        os.lstat(outdir / f"{name}.mp3")
    except FileNotFoundError:
        return False
    except OSError:
        pass
    return True


def remove_names(outdir: Path, root: Path, names: list[str]) -> int:
    """Tira da playlist só estes nomes (a música continua em "Todas as músicas"), e acerta o .m3u8 e
    os metadados. Devolve quantas saíram. Depois da primeira retirada, nada mais levanta erro."""
    read = library.load_meta(outdir)
    meta = read.data
    saved = meta.get("order", [])
    current = folder_order(outdir, saved)
    removed = library.remove_from_playlist(outdir, root, names)
    gone = {naming.name_key(n) for n in names if not still_there(outdir, n)}
    order = [n for n in current if naming.name_key(n) not in gone]
    m3u = outdir / f"{outdir.name}.m3u8"
    with contextlib.suppress(OSError, UnicodeError):  # UnicodeError: um nome que não dá para gravar
        if order:
            library.write_playlist(outdir, order)
        elif not m3u.is_symlink():  # um link fica como está
            m3u.unlink()
    if meta:
        with contextlib.suppress(OSError, UnicodeError):
            library.write_meta(
                outdir,
                source=meta.get("source", ""),
                name=meta.get("name", ""),
                files=[n for n in meta.get("files", []) if naming.name_key(n) not in gone],
                failed=meta.get("failed", []),
                truncated=bool(meta.get("truncated")),
                order=[n for n in saved if naming.name_key(n) not in gone] if "order" in meta else None,
                current=read,
            )
    return removed
