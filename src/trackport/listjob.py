"""O fim de um job de lista colada: a ordem da playlist, os metadados, o que saiu da lista e a retirada
dessas músicas.

A regra de ouro é que **falha de leitura nunca vira remoção**: o que já estava na playlist e a lista
nova não cobre (música não lida, ou que saiu da lista) continua na pasta e na ordem até a pessoa
pedir para tirar. Cada função aqui é chamada com a trava da playlist (`library.playlist_lock`). As que
gravam levantam OSError, sem mudar nada, se não deu para ler o .m3u8 ou os metadados que já existem."""

from __future__ import annotations

import contextlib
import os
from dataclasses import dataclass
from pathlib import Path

from trackport import identity, library, naming, places, review
from trackport.models import Collection, Track


@dataclass(frozen=True)
class Leaving:
    """Uma música que espera a escolha do áudio para esta playlist e saiu da lista."""

    pid: str  # a pendência (fica no servidor: nunca vai para fora)
    name: str  # o nome planejado nesta playlist, que a pessoa vê
    mark: tuple  # como ela esperava esta playlist na conferência (`review.mark`)
    in_order: bool  # o nome dela em `order` não é usado por nenhuma música da lista


@dataclass(frozen=True)
class Missing:
    """O que está na playlist e não na lista: MP3 (pelo nome) e músicas que esperam a escolha do áudio.
    Para fora vão só os nomes (`names`); dois nomes iguais são duas músicas."""

    files: tuple[str, ...] = ()
    pending: tuple[Leaving, ...] = ()

    def names(self) -> list[str]:
        return sorted([*self.files, *(p.name for p in self.pending)], key=str.casefold)

    def __bool__(self) -> bool:
        return bool(self.files or self.pending)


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


def with_mine(outdir: Path, names: list[str], meta: library.SavedMeta | None) -> list[str]:
    """As músicas de uma playlist de link (`names`, na ordem da origem) com as que a pessoa pôs à mão, cada
    uma no lugar em que estava. Sem saber quais são (`meta` None: os dados não puderam ser lidos), ficam
    todas as da pasta: nenhuma some da lista por engano. OSError se não deu para ler a lista."""
    data = meta.data if meta else {}
    mine = {naming.name_key(n) for n in data.get("mine", [])}
    if meta and not mine:
        return names
    known = mine | {naming.name_key(n) for n in names}
    current = folder_order(outdir, data.get("order", []))
    return merge_order([n for n in current if not meta or naming.name_key(n) in known], names)


def write_result(
    outdir: Path,
    names: list[str],
    failed: list[dict],
    planned: list[str],
    meta: library.SavedMeta,
    root: Path,
    *,
    source: str,
    name: str,
    truncated: bool,
) -> bool:
    """Grava a ordem (.m3u8) e os metadados; False se alguma das duas não foi salva. `names`: as músicas
    da lista que estão na pasta, na ordem da lista; `planned`: os nomes de todas, inclusive das que ainda
    não têm arquivo; `meta`: a leitura dos metadados que deu as falhas, feita com esta mesma trava."""
    saved = meta.data.get("order", [])
    current = folder_order(outdir, saved)
    files = merge_order(current, names)
    order_saved = library.saved(library.write_playlist, outdir, files, root)
    data_saved = library.saved(
        library.write_meta,
        outdir,
        source=source,
        name=name,
        files=files,
        failed=failed,
        truncated=truncated,
        order=planned_order(saved, current, planned),
        current=meta,
    )
    return order_saved and data_saved


def _waiting_photo(root: Path, playlist: str, waiting: dict[str, dict]) -> tuple:
    return tuple(sorted((pid, review.mark(root, entry, playlist)) for pid, entry in waiting.items()))


def photo(outdir: Path, root: Path) -> tuple | None:
    """A foto da playlist (`library.playlist_snapshot`) com as pendências que esperam entrar nela. None
    se alguma parte não pôde ser lida: uma foto assim nunca vale como igual a outra."""
    files = library.playlist_snapshot(outdir)
    try:
        waiting = review.in_playlist(root, outdir.name)
    except review.StoreError:
        return None
    return None if files is None else (files, _waiting_photo(root, outdir.name, waiting))


def _shown(name: str) -> str:
    return name.encode("utf-8", "replace").decode("utf-8")


def _leaving(
    outdir: Path, root: Path, col: Collection, planned: list[str], waiting: dict[str, dict]
) -> tuple[Leaving, ...]:
    """As pendências desta playlist cuja música não está na lista: nem pelo id, nem como a mesma gravação
    vinda de outro serviço (mesmo nome e `identity.same_track`)."""
    ids = {review.track_key(t) for t in col.tracks}
    by_name: dict[str, list[Track]] = {}
    for t in col.tracks:
        by_name.setdefault(naming.name_key(naming.base_name(t)), []).append(t)
    used = {naming.name_key(n) for n in planned}
    found = []
    for pid, entry in waiting.items():
        track = review.track_of(entry)
        same_name = by_name.get(naming.name_key(naming.base_name(track)), [])
        if pid in ids or any(identity.same_track(track, t) for t in same_name):
            continue
        name = review.slot_in(root, entry, outdir.name)
        mark = review.mark(root, entry, outdir.name)
        found.append(Leaving(pid, _shown(name), mark, naming.name_key(name) not in used))
    return tuple(found)


def check(
    outdir: Path, root: Path, col: Collection, planned: list[str], *, complete: bool
) -> tuple[Missing, tuple | None]:
    """(o que está na playlist e não na lista, a foto da playlist). `complete`: todas as músicas foram
    lidas e o job não foi cancelado; só então algo "saiu da lista". StoreError se não deu para ler as
    pendências: sem elas, não há conferência."""
    files_photo = library.playlist_snapshot(outdir)
    waiting = review.in_playlist(root, outdir.name)
    files = tuple(library.compare(outdir, col, root)["removed"]) if complete else ()
    pending = _leaving(outdir, root, col, planned, waiting) if complete else ()
    shot = None if files_photo is None else (files_photo, _waiting_photo(root, outdir.name, waiting))
    return Missing(files, pending), shot


def still_there(outdir: Path, name: str, root: Path | None = None) -> bool:
    """O MP3 `name` continua na playlist: na pasta dela ou, sem link físico, citado no .m3u8 e em "Todas
    as músicas" (com `root`). Se não deu para conferir, vale como se continuasse."""
    try:
        os.lstat(outdir / f"{name}.mp3")
    except FileNotFoundError:
        return root is not None and f"{name}.mp3" in {p.name for p in library.members(outdir, root)}
    except OSError:
        pass
    return True


def _save_order(outdir: Path, order: list[str], root: Path | None = None) -> None:
    """A lista .m3u8 depois de uma retirada. Sem músicas, o arquivo sai (um link nunca sai: KeptLink)."""
    m3u = outdir / f"{outdir.name}.m3u8"
    if order:
        library.write_playlist(outdir, order, root)
    elif m3u.is_symlink():
        raise library.KeptLink(m3u.name)
    else:
        m3u.unlink(missing_ok=True)
        places.changed(m3u)


@dataclass(frozen=True)
class Removal:
    count: int  # quantas músicas saíram de verdade
    saved: bool  # a ordem e os metadados foram salvos depois
    left: Missing = Missing()  # o que continua na playlist (em uso, ou esperando uma escolha que já começou)
    gone: frozenset[str] = frozenset()  # as pendências que saíram desta playlist


def remove_names(outdir: Path, root: Path, names: list[str]) -> Removal:
    """Tira da playlist só estes MP3 (a música continua em "Todas as músicas")."""
    return remove(outdir, root, Missing(tuple(names)))


def remove(outdir: Path, root: Path, missing: Missing, queue: review.ReviewQueue | None = None) -> Removal:
    """Tira da playlist o que a pessoa confirmou: os MP3 (a música continua em "Todas as músicas") e as
    pendências (só desta playlist, pela fila de escolhas), e acerta o .m3u8 e os metadados. Antes de mudar
    qualquer coisa: OSError se a playlist não pôde ser lida, e review.Changed se uma pendência não está
    mais como na conferência. Depois da primeira retirada, nada mais levanta erro."""
    read = library.load_meta(outdir)
    meta = read.data
    saved = meta.get("order", [])
    current = folder_order(outdir, saved)
    gone_pending: set[str] = set()
    if missing.pending and queue is not None:
        wanted = {p.pid: p.mark for p in missing.pending}
        # sem gravar o arquivo de pendências, elas continuam esperando, e em `missing`
        with contextlib.suppress(review.StoreError):
            gone_pending = queue.leave(root, outdir.name, wanted)
    removed = library.remove_from_playlist(outdir, root, list(missing.files))
    left = Missing(
        tuple(n for n in missing.files if still_there(outdir, n, root)),
        tuple(p for p in missing.pending if p.pid not in gone_pending),
    )
    gone = {naming.name_key(n) for n in missing.files if not still_there(outdir, n, root)}
    order = [n for n in current if naming.name_key(n) not in gone]
    # sai de `order` só o nome que nenhuma outra música usa: um MP3 que ficou ou uma pendência que espera
    drop = gone | {naming.name_key(p.name) for p in missing.pending if p.pid in gone_pending and p.in_order}
    drop -= {naming.name_key(n) for n in order} | _waiting_names(outdir, root, missing, gone_pending)
    order_saved = library.saved(_save_order, outdir, order, root)
    data_saved = not read.link and read.damaged is None  # sem dados, só falta salvar se havia algo ali
    if meta:
        data_saved = library.saved(
            library.write_meta,
            outdir,
            source=meta.get("source", ""),
            name=meta.get("name", ""),
            files=[n for n in meta.get("files", []) if naming.name_key(n) not in gone],
            failed=meta.get("failed", []),
            truncated=bool(meta.get("truncated")),
            order=[n for n in saved if naming.name_key(n) not in drop] if "order" in meta else None,
            current=read,
            mine=[n for n in meta.get("mine", []) if naming.name_key(n) not in gone],
        )
    count = removed + len(gone_pending)
    return Removal(count, order_saved and data_saved, left, frozenset(gone_pending))


def remove_mine(outdir: Path, root: Path, name: str) -> int | None:
    """Tira da playlist uma música que a pessoa pôs à mão (continua em "Todas as músicas"). None se ela não é
    uma dessas; 0 se não deu agora (em uso). OSError, sem mudar nada, se não deu para ler a playlist."""
    with library.playlist_lock(outdir):
        if naming.name_key(name) not in library.removable(library.load_meta(outdir).data):
            return None
        return remove_names(outdir, root, [name]).count


def _waiting_names(outdir: Path, root: Path, missing: Missing, gone: set[str]) -> set[str]:
    """Os nomes das pendências que ainda esperam esta playlist (para não tirá-los de `order`)."""
    if not gone:
        return set()
    try:
        waiting = review.in_playlist(root, outdir.name)
    except review.StoreError:  # sem saber quem ainda espera, nenhum nome de pendência sai
        return {naming.name_key(p.name) for p in missing.pending}
    return {naming.name_key(review.slot_in(root, e, outdir.name)) for e in waiting.values()}
