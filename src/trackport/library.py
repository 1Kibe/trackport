"""Biblioteca: uma pasta com todas as músicas e uma pasta por playlist.

    TrackPort/
      Todas as músicas/   ← o arquivo de cada faixa, uma vez só
      Minha playlist/     ← link físico (hardlink) para os arquivos de "Todas as músicas"
        Minha playlist.m3u8

A faixa é baixada uma vez em "Todas as músicas" e entra em cada playlist como link físico:
aparece como arquivo normal nas duas pastas, mas o espaço em disco conta uma vez só. Se o link
não for possível (outro disco, pendrive em FAT/exFAT), o arquivo é copiado. Funciona no
Windows (NTFS), no macOS (APFS/HFS+) e no Linux.
"""

from __future__ import annotations

import contextlib
import fnmatch
import hashlib
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from trackport import downloader, loudness, naming, places, songlock
from trackport.models import Collection, Track
from trackport.sources import LIST_SOURCE
from trackport.utils import os_error, publish_new, safe_name

ALL_SONGS = "Todas as músicas"

# Uma trava (reentrante) por pasta de playlist para tudo que lê, muda e grava o `.m3u8` e o
# `.trackport.json` dela. Nunca é segurada durante um download. Ordem das travas do projeto:
#   songlock (por música: dentro de fetch e durante toda a troca de áudio, em swap.py) -> playlist_lock
#   (a troca de áudio pede várias, sempre em ordem de nome) -> review._store_lock -> review._cv.
# A trava da playlist nunca é pedida por quem já segura a do arquivo de pendências.
_plock_guard = threading.Lock()
_plocks: dict[str, list] = {}  # chave da pasta -> [trava, quantos a usam ou esperam]


def _plock_key(folder: Path) -> str:
    return naming.name_key(os.path.abspath(folder))


@contextlib.contextmanager
def playlist_lock(folder: Path):
    """Segura a trava da pasta da playlist (reentrante). A entrada some quando ninguém mais a usa."""
    key = _plock_key(folder)
    with _plock_guard:
        entry = _plocks.setdefault(key, [threading.RLock(), 0])
        entry[1] += 1
    try:
        with entry[0]:
            yield
    finally:
        with _plock_guard:
            entry[1] -= 1
            if entry[1] == 0:
                del _plocks[key]


def playlist_lock_users(folder: Path) -> int:
    """Quantos usam ou esperam a trava dessa pasta (para testes e diagnóstico)."""
    with _plock_guard:
        entry = _plocks.get(_plock_key(folder))
        return entry[1] if entry else 0


def all_songs_dir(root: Path) -> Path:
    return Path(root) / ALL_SONGS


def playlist_dir(root: Path, name: str) -> Path:
    folder = safe_name(name)
    if folder.casefold() == ALL_SONGS.casefold():  # playlist com o mesmo nome da pasta geral
        folder += " (playlist)"
    return Path(root) / folder


def find_playlist(root: Path, name: str) -> Path | None:
    """O que já existe na biblioteca com o nome de pasta desta playlist (o mesmo `playlist_dir`, e
    maiúsculas e acentos compostos não diferenciam: o Windows e o macOS os tratam como o mesmo nome).
    Pode ser uma pasta, um link simbólico ou um arquivo."""
    target = naming.name_key(playlist_dir(root, name).name)
    try:
        with os.scandir(root) as entries:
            return next((Path(e.path) for e in entries if naming.name_key(e.name) == target), None)
    except OSError:
        return None


def playlist_exists(root: Path, name: str) -> bool:
    return find_playlist(root, name) is not None


def place(src: Path, dest_dir: Path, *, copy: bool = True) -> Path:
    """Põe o arquivo em dest_dir como link físico (sem ocupar espaço de novo) ou, se não der e
    copy=True, como cópia. Não mexe se já houver algo com esse nome.

    Links simbólicos não são seguidos: alguém que consiga criar arquivos na pasta (uma pasta
    sincronizada, um zip extraído) não pode usar um symlink para sobrescrever outro arquivo
    nem trazer para a biblioteca um arquivo de fora dela."""
    if src.is_symlink():
        raise OSError(f"{src.name} é um link simbólico")
    dest = dest_dir / src.name
    if os.path.lexists(dest):  # inclui symlink quebrado, que exists() não vê
        return dest
    dest_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.link(src, dest)
    except FileExistsError:  # outra thread pôs o mesmo nome agora há pouco
        pass
    except OSError:
        if not copy:
            raise
        _copy_in(src, dest)
    return dest


def _copy_in(src: Path, dest: Path) -> None:
    """Copia para um temporário na mesma pasta e só então dá o nome final, sem sobrescrever: quem
    olha `dest` vê o arquivo inteiro ou nada, e nunca se escreve através de um link que tenha
    aparecido em `dest` no meio do caminho."""
    fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=".trackport-", suffix=".part")
    os.close(fd)
    try:
        shutil.copy2(src, tmp)
        publish_new(Path(tmp), dest)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(tmp)


def _mp3s(folder: Path) -> list[Path]:
    """Os MP3 da pasta, sem links simbólicos. Uma pasta que não dá para listar conta como vazia.
    O tipo de cada arquivo vem junto da listagem: sem uma consulta ao disco por arquivo, que no
    Windows e no celular pesa com milhares de músicas."""
    try:
        with os.scandir(folder) as entries:
            return [
                folder / e.name
                for e in entries
                if fnmatch.fnmatch(e.name, "*.mp3") and not e.is_symlink() and e.is_file()
            ]
    except OSError:
        return []


_LIB_PREFIX = f"../{ALL_SONGS}/"  # como o .m3u8 aponta para "Todas as músicas"


def _lib_names(folder: Path) -> list[str]:
    """Nomes de arquivo do .m3u8 que valem para achar a música em "Todas as músicas": só "Nome.mp3" ou
    "../Todas as músicas/Nome.mp3". Qualquer outra linha com caminho é ignorada. Vazio se não deu para ler."""
    try:
        entries = _load_entries(folder)
    except OSError:
        return []
    names = []
    for line in entries:
        name = line.removeprefix(_LIB_PREFIX)
        if "/" in name or "\\" in name or ":" in name or not name.lower().endswith(".mp3"):
            continue
        names.append(name)
    return names


def members(folder: Path, root: Path) -> list[Path]:
    """Os MP3 da playlist: os arquivos da pasta, se houver algum; senão os do .m3u8, achados só
    pelo nome dentro de "Todas as músicas" (nunca fora dela). Na ordem do .m3u8."""
    if not folder.is_dir() or folder.is_symlink():
        return []
    order = _m3u_order(folder)
    files = _mp3s(folder)
    if files:
        return sorted(files, key=lambda p: (order.get(p.name, len(order)), p.name.casefold()))
    lib = all_songs_dir(root)
    found = []
    for name in dict.fromkeys(_lib_names(folder)):
        path = lib / name
        if path.parent == lib and not path.is_symlink() and path.is_file():  # nunca fora da pasta
            found.append(path)
    return found


def fetch(
    download: Callable[..., tuple[str, str]],
    t: Track,
    root: Path,
    playlist: Path | None,
    bitrate: str,
    *,
    copy: bool = True,
    slots=None,
    kind: str = "playlist",
    on_hold: Callable[[], None] | None = None,
    **kw,
) -> tuple[str, str]:
    """Baixa a faixa para "Todas as músicas" (ou aproveita a que já está lá) e põe na playlist
    (sem playlist, só fica em "Todas as músicas"). Com copy=False, se o link físico não for
    possível a faixa não é copiada: entra na playlist só pelo .m3u8 (armazenamento sem links,
    como o do Android).

    Uma música por vez em cada pasta: quem chega enquanto outra thread baixa a mesma faixa espera
    (ainda atento a pausar e cancelar) e, ao entrar, vê o arquivo pronto. Se o primeiro falhar ou for
    cancelado, o próximo tenta. Devolve (status, nome do arquivo sem extensão).

    `slots` (vagas de download, ver slots.py): a vaga e a trava da música são pegas juntas, e a vaga vale até
    o fim do download; quem espera continua atento a pausar e cancelar. `kind` diz de quem é a vez.
    `on_hold` avisa que a vaga e a trava já estão na mão."""
    lib = all_songs_dir(root)
    lib.mkdir(parents=True, exist_ok=True)
    keys = [lock_key(lib, t)]
    # a música pode já estar num arquivo com outro nome: a trava é também a dele, a mesma que a troca de
    # áudio e o volume seguram. Olhado antes de travar, para o índice se montar sem vaga nem trava na mão
    found, exists = naming.choose_name(lib, t, playlist)
    if exists:
        keys.append(name_lock_key(lib, found))
    with songlock.hold_all(
        keys, slots=slots, kind=kind, should_cancel=kw.get("should_cancel"), on_hold=on_hold
    ):
        name, exists = naming.choose_name(lib, t, playlist)
        if exists and playlist is not None and not os.path.lexists(lib / f"{name}.mp3"):
            # pasta de antes da biblioteca existir
            place(playlist / f"{name}.mp3", lib)
            return downloader.SKIPPED, name
        if name != downloader.file_name(t):  # nome alternativo: o download precisa saber qual
            kw = {**kw, "name": name}
        status, name = download(t, lib, bitrate, **kw)
    src = lib / f"{name}.mp3"
    if status in (downloader.OK, downloader.SKIPPED) and src.exists() and playlist is not None:
        if copy:
            place(src, playlist)
        else:
            with contextlib.suppress(OSError):
                place(src, playlist, copy=False)
    return status, name


def lock_key(lib: Path, t: Track) -> tuple[str, str]:
    return naming.name_key(str(lib.resolve())), naming.name_key(downloader.file_name(t))


def name_lock_key(lib: Path, name: str) -> tuple[str, str]:
    """A chave de `songlock` do nome do arquivo de uma música ("Artista - Título.mp3" ou sem o .mp3)."""
    return naming.name_key(str(lib.resolve())), naming.name_key(Path(name).stem)


_lock_key = lock_key  # nome antigo


def cleanup_temp(root: Path) -> int:
    """Apaga as pastas temporárias de downloads que não terminaram há mais de 24 h."""
    lib = all_songs_dir(root)
    removed = downloader.clean_stale(lib) + downloader.clean_stale_siblings(lib)
    return removed + sum(downloader.clean_stale(work) for work in places.work_dirs(root))


def write_playlist(playlist: Path, names: list[str], root: Path | None = None) -> Path | None:
    """Lista .m3u8 na ordem da playlist, com caminhos relativos (abre em qualquer player). None sem músicas.
    A faixa que só está em "Todas as músicas" (playlist sem links físicos) entra apontando para lá.
    OSError, sem mudar nada, se a que já existe não pôde ser lida ou é um link simbólico (KeptLink)."""
    lib = all_songs_dir(root) if root is not None else None
    files = []
    for n in names:
        if (playlist / f"{n}.mp3").exists():
            files.append(f"{n}.mp3")
        elif lib is not None and (lib / f"{n}.mp3").exists():
            files.append(f"{_LIB_PREFIX}{n}.mp3")
    if not files:
        return None
    m3u = playlist / f"{playlist.name}.m3u8"
    with playlist_lock(playlist):
        if m3u.is_symlink():
            raise KeptLink(m3u.name)
        _load_m3u(playlist)
        _write_atomic(m3u, "#EXTM3U\n" + "\n".join(files) + "\n")
    return m3u


def _replace(tmp: str, path: Path) -> None:
    """Troca o arquivo. No Windows a troca é recusada enquanto alguém o lê (outra thread, o antivírus): como
    a leitura acaba logo, tenta de novo por menos de meio segundo antes de desistir."""
    for wait in (0.02, 0.05, 0.1, 0.2):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if os.name != "nt":
                raise
            time.sleep(wait)
    os.replace(tmp, path)


def _write_atomic(path: Path, text: str) -> None:
    """Grava num temporário e troca o nome: um symlink no lugar do arquivo é substituído, não seguido. Se
    algo falhar, o arquivo fica como estava, e só o temporário desta chamada é apagado."""
    # a extensão do destino: na pasta Música do Android só valem .m3u8, .lrc e as de áudio
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".trackport-", suffix=path.suffix or ".tmp")
    try:
        try:
            # closefd=False: o descritor é fechado uma vez só, aqui, também se o fdopen falhar
            with os.fdopen(fd, "w", encoding="utf-8", closefd=False) as f:
                f.write(text)
        finally:
            os.close(fd)
        _replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    places.changed(path)


class KeptLink(OSError):
    """Há um link simbólico no lugar do arquivo: ele não é seguido, trocado nem apagado. Nada foi gravado."""


def saved(write: Callable[..., object], *args, **kw) -> bool:
    """Tenta uma gravação da playlist e diz se deu certo. A lista e os dados são um extra: uma falha (em
    uso, sem permissão, sem espaço, link mantido, nome que não dá para gravar) vira um aviso, nunca impede
    a outra gravação nem mexe nas músicas."""
    try:
        write(*args, **kw)
    except Exception:  # noqa: BLE001 — o motivo pode ter caminhos: só interessa que não foi salvo
        return False
    return True


# ───────────── de onde veio a playlist e o que mudou ─────────────

META = ".trackport.json"  # link de origem, ordem das faixas e as que falharam
DAMAGED = ".trackport.danificado-"  # começo do nome da cópia dos dados que não deu para entender

_META_TEXTS = ("source", "name", "previous_source")
_META_LISTS = {
    "files": lambda v: isinstance(v, str),
    "order": lambda v: isinstance(v, str),
    "mine": lambda v: isinstance(v, str),  # as que a pessoa pôs à mão: a atualização não as tira
    "failed": lambda v: isinstance(v, dict) and isinstance(v.get("file", ""), str),
}


@dataclass(frozen=True)
class SavedMeta:
    """Uma leitura do `.trackport.json`. Quem decide o que gravar com ela também grava com ela
    (`write_meta(current=...)`), sem soltar a trava da playlist no meio."""

    data: dict  # o que deu para entender
    damaged: bytes | None = None  # o arquivo inteiro, se algo nele não deu para entender
    link: bool = False  # há um link simbólico no lugar do arquivo


def _understand(raw: bytes) -> tuple[dict, bool]:
    """(o que dá para usar, se deu para entender tudo). Nada aqui levanta erro por causa do conteúdo, e o
    que volta sempre pode ser mostrado e gravado de novo."""
    try:
        data = json.loads(raw.decode("utf-8"))
        json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (ValueError, RecursionError):  # inclui texto fora de UTF-8 e JSON aninhado demais
        return {}, False
    if not isinstance(data, dict):
        return {}, False
    good = {k: v for k, v in data.items() if k not in _META_TEXTS or isinstance(v, str)}
    for key, valid in _META_LISTS.items():
        if isinstance(good.get(key), list):
            good[key] = [v for v in good[key] if valid(v)]
        else:
            good.pop(key, None)
    return good, good == data


def load_meta(folder: Path) -> SavedMeta:
    """Os dados da playlist, para quem vai gravá-los de novo. Só "não existe" (ou um link simbólico, nunca
    seguido nem trocado) vale como vazio. Outro erro de leitura é OSError: ninguém grava por cima do que não
    leu."""
    path = places.control(folder / META)
    if path.is_symlink():
        return SavedMeta({}, link=True)
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return SavedMeta({})
    data, whole = _understand(raw)
    return SavedMeta(data, None if whole else raw)


def read_meta(folder: Path) -> dict:
    """Os mesmos dados, só para mostrar: vazio se não deu para ler."""
    try:
        return load_meta(folder).data
    except OSError:
        return {}


def _write_new(path: Path, raw: bytes) -> None:
    """Cria `path` com esses bytes, já gravados no disco (o conteúdo e o nome). FileExistsError se já há
    algo com esse nome. Se falhar no meio, não deixa um pedaço."""
    from trackport import swap  # aqui, e não no começo: swap importa este módulo

    created = False
    try:
        with open(path, "xb", opener=lambda name, flags: os.open(name, flags, 0o600)) as f:
            created = True
            f.write(raw)
            f.flush()
            swap._sync_fd(f.fileno())
        swap._sync_dir(path.parent)
    except BaseException:
        if created:
            with contextlib.suppress(OSError):
                path.unlink()
        raise


def _keep_damaged(folder: Path, raw: bytes) -> None:
    """Guarda na pasta da playlist uma cópia dos dados que não deu para entender e vão ser trocados. OSError
    se não deu: nada pode ser trocado. Uma cópia igual que já esteja lá basta: gravações que falham várias
    vezes não as acumulam."""
    from trackport import swap

    folder = places.control(folder / DAMAGED, create=True).parent  # no Android, ficam com os dados
    for kept in sorted(folder.glob(f"{DAMAGED}*.json")):
        with contextlib.suppress(OSError):
            if not kept.is_symlink() and kept.is_file() and kept.read_bytes() == raw:
                swap._sync_file(kept)
                swap._sync_dir(folder)
                return
    for attempt in range(10):
        name = f"{DAMAGED}{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}.json"
        try:
            _write_new(folder / name, raw)
            return
        except FileExistsError:
            if attempt == 9:
                raise


def _save_meta(folder: Path, current: SavedMeta, data: dict) -> None:
    """Grava `data` no lugar de `current`, a leitura em que ele se baseou. Chamado com a trava da playlist.
    KeptLink se há um link no lugar do arquivo."""
    meta = places.control(folder / META, create=True)
    if current.link or meta.is_symlink():
        raise KeptLink(META)
    text = json.dumps(data, ensure_ascii=False, indent=2)
    if current.damaged is not None:
        text.encode("utf-8")  # um texto que não dá para gravar falha antes de qualquer cópia
        _keep_damaged(folder, current.damaged)
    _write_atomic(meta, text)


def write_meta(
    folder: Path,
    *,
    source: str,
    name: str,
    files: list[str],
    failed: list[dict],
    truncated: bool,
    order: list[str] | None = None,
    current: SavedMeta | None = None,
    mine: list[str] | None = None,
) -> None:
    """`order`: todos os nomes planejados, na ordem da lista, inclusive os que ainda esperam escolha.
    `current`: a leitura em que estes dados se basearam (sem ela, o arquivo é lido agora). `mine`: as músicas
    que a pessoa pôs à mão (sem ele, continuam as que já estavam). OSError, sem mudar nada, se o que existe
    não pôde ser lido, se é um link (KeptLink) ou se não deu para copiar antes o que está danificado."""
    data = {
        "source": source,
        "name": name,
        "updated_at": time.time(),
        "truncated": truncated,
        "files": files,
        "failed": failed,
    }
    if order is not None:
        data["order"] = order
    with playlist_lock(folder):
        current = load_meta(folder) if current is None else current
        previous = previous_source(current.data, source)
        if previous:
            data["previous_source"] = previous
        kept = current.data.get("mine", []) if mine is None else mine
        if kept:
            data["mine"] = kept
        _save_meta(folder, current, data)


def previous_source(meta: dict, source: str) -> str:
    """O link de antes, guardado em `previous_source` só como registro: nada é baixado nem lido dele. Muda
    quando a origem deixa de ser um link de verdade (na prática, quando uma lista colada toma o lugar do
    link); em qualquer outra gravação continua o que já estava. `meta`: os dados lidos agora."""
    before = str(meta.get("source", "")).strip()
    if before and before != LIST_SOURCE and source.strip() != before:
        return before
    kept = meta.get("previous_source", "")
    return kept if isinstance(kept, str) else ""


def _insert_after_neighbor(items: list[str], item: str, order: list[str] | None, key: str) -> None:
    """Põe `item` em `items` depois do vizinho anterior de `order` que já está em `items`; sem vizinho,
    no começo; sem `order` (ou sem `key` nele), no fim. Não mexe no resto da ordem."""
    if item in items:
        return
    if order is None or key not in order:
        items.append(item)
        return
    for before in reversed(order[: order.index(key)]):
        if before in items:
            items.insert(items.index(before) + 1, item)
            return
    items.insert(0, item)


def add_to_playlist(folder: Path, name: str, slot: str | None = None, *, mine: bool = False) -> None:
    """Põe o MP3 `name` (sem extensão), que acabou de entrar na pasta, na lista .m3u8 e no
    `.trackport.json` da playlist, no lugar que ele tem na ordem original (`order`). `slot` é o nome
    planejado para a faixa em `order`, se for diferente de `name`. `mine`: a pessoa a pôs à mão. Nada é
    recriado: só entra o que foi pedido, e o resto da ordem fica como está. OSError, sem mudar nada, se não
    deu para ler os dois."""
    with playlist_lock(folder):
        current = load_meta(folder)
        meta = dict(current.data)
        order = meta.get("order")
        key = slot or name
        m3u = folder / f"{folder.name}.m3u8"
        if not m3u.is_symlink():  # um link fica como está
            files = _load_m3u(folder)
            outside = {
                e.removeprefix(_LIB_PREFIX) for e in _load_entries(folder) if e.startswith(_LIB_PREFIX)
            }
            here, lib = folder / f"{name}.mp3", all_songs_dir(folder.parent) / f"{name}.mp3"
            if not here.exists() and lib.is_file():  # sem link na pasta: aponta para "Todas as músicas"
                outside.add(f"{name}.mp3")
            names = [f"{n}.mp3" for n in order] if order is not None else None
            _insert_after_neighbor(files, f"{name}.mp3", names, f"{key}.mp3")
            lines = [f"{_LIB_PREFIX}{n}" if n in outside else n for n in files]
            _write_atomic(m3u, "#EXTM3U\n" + "\n".join(lines) + "\n")
        if mine and not meta and not current.link:  # pasta sem dados: passa a ter, para a marca não se perder
            meta = {"source": "", "name": folder.name, "updated_at": time.time(), "truncated": False}
            meta["files"] = [Path(n).stem for n in _m3u_names(folder)]
        if meta:  # vazio também se for um link, que fica como está
            if mine and name not in meta.get("mine", []):
                meta["mine"] = [*meta.get("mine", []), name]
            listed = list(meta.get("files", []))
            _insert_after_neighbor(listed, name, order, key)
            meta["files"] = listed
            meta["failed"] = [f for f in meta.get("failed", []) if f.get("file") not in (name, key)]
            _save_meta(folder, current, meta)


# ───────────── músicas postas à mão ─────────────


def mine(folder: Path) -> set[str]:
    """As músicas que a pessoa pôs nesta playlist (chaves de `naming.name_key`, sem o .mp3)."""
    return {naming.name_key(n) for n in read_meta(folder).get("mine", [])}


def removable(meta: dict) -> set[str]:
    """As que a pessoa pôs e pode tirar: as da origem (`order`) voltariam na próxima atualização."""
    order = {naming.name_key(n) for n in meta.get("order", [])}
    return {k for k in map(naming.name_key, meta.get("mine", [])) if k not in order}


def create_playlist(folder: Path) -> bool:
    """Cria a pasta de uma playlist feita à mão, sem músicas ainda. False se já havia algo com esse nome."""
    folder.parent.mkdir(parents=True, exist_ok=True)
    with playlist_lock(folder):
        try:
            folder.mkdir()
        except FileExistsError:
            return False
        write_meta(folder, source="", name=folder.name, files=[], failed=[], truncated=False)
    return True


def drop_if_empty(folder: Path) -> bool:
    """Apaga a pasta de uma playlist feita à mão que ficou sem nada (desfeita logo depois de criada, ou a
    música não veio). Só se nela há, no máximo, os dados do TrackPort e a lista, já sem músicas: qualquer
    outro arquivo a mantém."""
    with playlist_lock(folder):
        if not folder.is_dir() or folder.is_symlink():
            return False
        try:
            meta = load_meta(folder)
            path = places.control(folder / META)
            m3u = folder / f"{folder.name}.m3u8"
            extra = [e for e in os.listdir(folder) if e not in (META, m3u.name)]
            if extra or _load_m3u(folder) or meta.link or meta.damaged:
                return False
            if meta.data.get("source") or meta.data.get("failed"):
                return False
            m3u.unlink(missing_ok=True)
            path.unlink(missing_ok=True)
            if path.parent != folder:  # no Android, os dados ficam noutra pasta
                with contextlib.suppress(OSError):
                    path.parent.rmdir()
            folder.rmdir()
        except OSError:
            return False
    return True


def add_song(root: Path, folder: Path, src: Path, *, copy: bool = True) -> bool:
    """Põe na playlist uma música da biblioteca, à mão: ela fica depois das outras e as atualizações não a
    tiram. False, sem mudar nada, se a playlist já tem uma música com esse nome. `copy` como em `fetch`.
    songlock.Busy se a música está em uso (troca de áudio, exclusão); OSError se não deu para gravar."""
    lib = all_songs_dir(root)
    with songlock.hold_all([name_lock_key(lib, src.name)], wait=False), playlist_lock(folder):
        if not folder.is_dir() or folder.is_symlink():
            raise FileNotFoundError(folder.name)
        there = {naming.name_key(p.name) for p in members(folder, root)}
        if naming.name_key(src.name) in there or os.path.lexists(folder / src.name):
            return False
        if src.parent != lib:  # música que só está na pasta de outra playlist
            src = place(src, lib)
        placed = None
        try:
            placed = place(src, folder, copy=copy)
        except OSError:
            if copy:
                raise
        try:
            add_to_playlist(folder, src.stem, mine=True)
        except OSError:
            if placed is not None:  # o arquivo é deste pedido: sem a lista, ele não fica pela metade
                with contextlib.suppress(OSError):
                    placed.unlink()
            raise
        places.changed(*([placed] if placed else []))
    return True


def dismiss_failed(folder: Path) -> int:
    """Tira da playlist o aviso das faixas que não foram encontradas (`failed` nos dados). As músicas e a
    lista não mudam. Devolve quantos avisos saíram. OSError, sem mudar nada, se os dados não puderam ser
    lidos ou se são um link (KeptLink)."""
    with playlist_lock(folder):
        current = load_meta(folder)
        failed = current.data.get("failed", [])
        if not failed:
            return 0
        _save_meta(folder, current, {**current.data, "failed": []})
        return len(failed)


def playlist_files(folder: Path) -> tuple[list[str], list[str]]:
    """Os nomes (sem .mp3) dos arquivos da playlist: (os que a lista .m3u8 cita, na ordem dela e com as
    repetidas; os outros, que a pessoa vê depois desses, por nome). OSError se não deu para ler a lista."""
    files = {naming.name_key(p.name): p.stem for p in members(folder, folder.parent)}
    ordered, listed = [], set()
    for key in map(naming.name_key, _load_m3u(folder)):
        if key in files:
            ordered.append(files[key])
            listed.add(key)
    others = sorted((n for k, n in files.items() if k not in listed), key=str.casefold)
    return ordered, others


def _content(path: Path) -> tuple[str, ...]:
    """O que há em `path`, sem seguir links: nada, um link (e para onde aponta) ou um arquivo (e o resumo do
    conteúdo dele). OSError se não deu para saber."""
    if path.is_symlink():
        return "link", os.readlink(path)
    try:
        return "file", hashlib.sha1(path.read_bytes()).hexdigest()
    except FileNotFoundError:
        return ("nothing",)


def playlist_snapshot(folder: Path) -> tuple | None:
    """Uma foto do conteúdo da playlist: os nomes dos MP3 e o conteúdo da lista .m3u8 e dos metadados.
    Igual só se nada mudou (nem a ordem, nem de onde a playlist veio, nem as falhas). None se alguma parte
    não pôde ser lida: uma foto assim não prova nada e nunca vale como igual a outra."""
    try:
        with os.scandir(folder):  # o glob trata como vazia uma pasta que não dá para listar
            names = tuple(sorted(naming.name_key(p.name) for p in members(folder, folder.parent)))
        return names, _content(folder / f"{folder.name}.m3u8"), _content(places.control(folder / META))
    except OSError:
        return None


def compare(
    folder: Path,
    col: Collection,
    root: Path | None = None,
    pending: Callable[[Track], bool] | None = None,
    ignored: Callable[[Track], bool] | None = None,
) -> dict:
    """O que mudou entre a lista atual (col) e a pasta da playlist: faixas novas, as que falharam
    da outra vez (serão tentadas de novo) e as que saíram da playlist. Com a lista cortada
    (col.truncated), nada é dado como removido: a faixa pode só estar além do corte. root é a
    biblioteca (padrão: a pasta de cima), onde ficam as faixas de playlists feitas só pelo .m3u8. Os
    nomes esperados são os de `naming.plan_names`, os mesmos do download: gravações
    diferentes com o mesmo nome contam separadas, e faixas repetidas, uma vez.
    `pending(faixa)`: faixas que esperam a escolha da pessoa; vêm à parte, em `review`, e não contam como
    novas, falhas nem removidas. O mesmo vale para `ignored(faixa)`: as que a pessoa mandou ignorar. Uma
    música que a pessoa pôs à mão nunca conta como removida."""
    real = folder.is_dir() and not folder.is_symlink()
    lib = all_songs_dir(root if root is not None else folder.parent)
    planned = naming.plan_names(col.tracks, lib, folder if real else None)
    expected = {naming.name_key(n): t for n, t in zip(planned, col.tracks, strict=True)}
    found = members(folder, root if root is not None else folder.parent) if real else []
    local = {naming.name_key(p.stem): p.stem for p in found}
    failed = {
        naming.name_key(str(f.get("file", "")))
        for f in read_meta(folder).get("failed", [])
        if isinstance(f, dict)
    }
    by_hand = mine(folder) if real else set()
    present = [(t, local[k]) for k, t in expected.items() if k in local]
    missing = [(k, t) for k, t in expected.items() if k not in local]
    waiting = [(k, t) for k, t in missing if pending is not None and pending(t)]
    missing = [(k, t) for k, t in missing if (k, t) not in waiting]
    skipped = [(k, t) for k, t in missing if ignored is not None and ignored(t)]
    missing = [(k, t) for k, t in missing if (k, t) not in skipped]
    return {
        "exists": folder.is_dir(),
        "added": [t for k, t in missing if k not in failed],
        "retry": [t for k, t in missing if k in failed],
        "review": [t for _, t in waiting],
        "ignored": [t for _, t in skipped],
        "removed": []
        if col.truncated
        else sorted(
            (n for k, n in local.items() if k not in expected and k not in by_hand), key=str.casefold
        ),
        "present": present,  # (faixa, nome do arquivo sem extensão) das que já estão na pasta
        "kept": len(present),
        "truncated": col.truncated,
    }


def _same_audio(a: Path, b: Path) -> bool:
    """O mesmo arquivo (link físico) ou o mesmo áudio, byte a byte, sem contar as tags ID3 do começo: sem
    links físicos, o volume pode ter sido gravado só numa das cópias."""
    from mutagen.id3 import ID3

    if os.path.samefile(a, b):
        return True
    with open(a, "rb") as x, open(b, "rb") as y:
        for f, path in ((x, a), (y, b)):
            with contextlib.suppress(Exception):  # sem tags: compara desde o começo
                f.seek(ID3(path).size)
        while True:
            chunk = x.read(1 << 20)
            if chunk != y.read(1 << 20):
                return False
            if not chunk:
                return True


def remove_from_playlist(folder: Path, root: Path, names: list[str]) -> int:
    """Tira as faixas da pasta da playlist (só o link: "Todas as músicas" continua com elas). Se
    a faixa só existir nessa pasta, ela é movida para "Todas as músicas" em vez de apagada. Se lá houver
    outro áudio com o mesmo nome (a troca de áudio deixa um arquivo diferente como está), ela fica.
    Playlist sem MP3 na pasta (só o .m3u8): a linha sai do .m3u8 e nada é apagado.

    Uma música ocupada (troca de áudio, exclusão de playlist) também fica, sem esperar, e sai na próxima
    atualização: um link a menos no meio de um envio para a Lixeira pareceria um arquivo apagado de vez."""
    lib = all_songs_dir(root)
    removed: list[str] = []
    with playlist_lock(folder):
        if not _mp3s(folder):
            return _remove_from_m3u8(folder, names)
        for name in names:
            if Path(name).name != name:  # nunca um caminho
                continue
            path = folder / f"{name}.mp3"
            keep = lib / path.name
            try:
                with songlock.hold_all([name_lock_key(lib, path.name)], wait=False):
                    if path.is_symlink() or not path.is_file():
                        continue
                    if os.path.lexists(keep):
                        if keep.is_symlink() or not keep.is_file() or not _same_audio(path, keep):
                            continue
                        path.unlink()
                    else:
                        lib.mkdir(parents=True, exist_ok=True)
                        os.replace(path, keep)
            except (OSError, songlock.Busy):
                continue
            removed.append(name)
            places.changed(path, keep)
        if removed and not _mp3s(folder):
            # saiu a última: sem MP3 na pasta, quem diz o que há na playlist é o .m3u8, e elas voltariam
            _remove_from_m3u8(folder, removed)
    return len(removed)


def _remove_from_m3u8(folder: Path, names: list[str]) -> int:
    m3u = folder / f"{folder.name}.m3u8"
    if m3u.is_symlink():
        return 0
    drop = {f"{n}.mp3" for n in names if Path(n).name == n}
    try:
        lines = m3u.read_text(encoding="utf-8").splitlines()
    except OSError:
        return 0
    kept, gone = [], set()
    for line in lines:
        name = line.strip().removeprefix(_LIB_PREFIX)
        if name in drop and not line.lstrip().startswith("#"):
            gone.add(name)
        else:
            kept.append(line)
    if gone:
        with contextlib.suppress(OSError):
            _write_atomic(m3u, "\n".join(kept) + "\n")
            return len(gone)
    return 0


def playlist_dirs(root: Path) -> list[Path]:
    root = Path(root)
    if not root.is_dir():
        return []
    return sorted(
        (
            p
            for p in root.iterdir()
            if p.is_dir() and not p.is_symlink() and p.name != ALL_SONGS and not p.name.startswith(".")
        ),
        key=lambda p: p.name.casefold(),
    )


def sync(root: Path) -> int:
    """Põe em "Todas as músicas" as faixas que só estão em pastas de playlist (as baixadas antes
    da biblioteca existir, ou copiadas à mão). Só com link físico: se a pasta escolhida estiver
    num disco sem links, nada é copiado em massa. Devolve quantas entraram."""
    lib = all_songs_dir(root)
    added = 0
    for folder in playlist_dirs(root):
        for mp3 in _mp3s(folder):
            if not os.path.lexists(lib / mp3.name):
                with contextlib.suppress(OSError):
                    place(mp3, lib, copy=False)
                    added += 1
    return added


# ───────────── leitura para a interface ─────────────


@dataclass
class Song:
    id: str
    file: str  # nome do arquivo
    title: str
    artist: str
    album: str
    duration: int
    size: int
    added: float  # data de modificação do arquivo
    has_cover: bool
    gain: float | None = None  # ReplayGain da faixa, em dB
    peak: float | None = None  # pico (linear, 1.0 = fundo de escala)


@dataclass
class _Cached:
    key: tuple[int, int, int]  # data de modificação (ns), tamanho e número do arquivo
    song: Song
    path: Path


def audio_signature(path: Path) -> str:
    """Impressão do ÁUDIO do arquivo: o tamanho do que vem depois das tags ID3 e o começo desse trecho.
    Reescrever as tags (ReplayGain, corrigir o título) não muda; trocar o áudio muda."""
    from mutagen.id3 import ID3

    size = 0
    with contextlib.suppress(Exception):
        size = ID3(path).size
    with open(path, "rb") as f:
        f.seek(size)
        head = f.read(65536)
    return f"{path.stat().st_size - size}:{hashlib.sha1(head).hexdigest()[:20]}"


def song_id(path: Path) -> str:
    return hashlib.sha1(str(path.resolve()).encode("utf-8")).hexdigest()[:16]


def read_song(path: Path) -> Song:
    """Lê título, artista, álbum, duração e se há capa no MP3 (ID3). Sem tags, usa o nome. OSError se o
    arquivo não abriu (sumiu, ou outro programa o segura): aí não dá para dizer que ele não tem tags."""
    from mutagen.id3 import ID3
    from mutagen.mp3 import MP3

    st = path.stat()
    duration, tags = 0, None
    try:  # uma leitura só devolve as tags e a duração (ler o arquivo duas vezes custava o triplo)
        audio = MP3(path)
        tags = audio.tags
        with contextlib.suppress(Exception):
            duration = int(audio.info.length)
    except Exception as e:  # áudio corrompido ou sem tags: tenta só as tags, a duração fica desconhecida
        held = os_error(e)
        if held is not None:
            raise held from e
        with contextlib.suppress(Exception):
            tags = ID3(path)
    return _song_of(path, st, tags, duration)


def _song_of(path: Path, st: os.stat_result, tags, duration: int) -> Song:
    """A música com o que as tags dizem; sem tags (None), com o nome do arquivo."""
    title, artist, album, cover = path.stem, "", "", False
    gain = peak = None
    if tags is not None:  # sem tags: fica com o nome do arquivo
        with contextlib.suppress(Exception):
            title = str(tags.get("TIT2") or title)
            artist = ", ".join(str(a) for a in tags["TPE1"].text) if "TPE1" in tags else ""  # vários artistas
            album = str(tags.get("TALB") or "")
            cover = bool(tags.getall("APIC"))
            gain, peak = loudness.read_gain(tags)
    if not artist and " - " in title:
        artist, title = title.split(" - ", 1)
    return Song(
        song_id(path), path.name, title, artist, album, duration, st.st_size, st.st_mtime, cover, gain, peak
    )


_STORE_VERSION = 1
_SONG_FIELDS = {
    "id": str,
    "file": str,
    "title": str,
    "artist": str,
    "album": str,
    "duration": int,
    "size": int,
    "added": (int, float),
    "has_cover": bool,
}


def _entry_to_json(c: _Cached) -> dict:
    return {"key": list(c.key), "song": dict(vars(c.song))}


def _entry_from_json(name: object, item: object) -> _Cached | None:
    """Uma entrada do arquivo de cache, ou None se qualquer parte não tiver o tipo esperado."""
    if not isinstance(name, str) or not isinstance(item, dict):
        return None
    key, raw = item.get("key"), item.get("song")
    if not isinstance(key, list) or len(key) != 3 or not isinstance(raw, dict):
        return None
    if not all(isinstance(k, int) and not isinstance(k, bool) for k in key):
        return None
    for name_, kind in _SONG_FIELDS.items():
        value = raw.get(name_)
        if not isinstance(value, kind) or (kind is not bool and isinstance(value, bool)):
            return None
    for name_ in ("gain", "peak"):
        value = raw.get(name_)
        if value is not None and (not isinstance(value, (int, float)) or isinstance(value, bool)):
            return None
    path = Path(name)
    # o nome tem de ser o do próprio arquivo, e o id, do formato que a interface manda de volta: um índice
    # adulterado não troca o arquivo que um nome ou um id alcança (conferir o id inteiro custaria resolver
    # o caminho, quase o mesmo que ler a tag)
    if raw["file"] != path.name or not re.fullmatch(r"[0-9a-f]{16}", raw["id"]):
        return None
    song = Song(**{k: raw[k] for k in (*_SONG_FIELDS, "gain", "peak") if k in raw})
    return _Cached((key[0], key[1], key[2]), song, path)


def _only_the_name(entry: _Cached) -> bool:
    """Só o nome do arquivo e 0:00: até a 0.6.2, a música presa por outro programa na hora da leitura ficava
    guardada assim. Vale ler de novo em vez de repetir o engano."""
    return entry.song.duration == 0 and entry.song.title == entry.path.stem.split(" - ", 1)[-1]


@dataclass
class LibraryIndex:
    """Lista as músicas e playlists da pasta, com cache por arquivo (data, tamanho e número), e guarda o
    caminho de cada id para servir a capa sem receber caminho do navegador."""

    # arquivo onde o cache por arquivo fica guardado entre aberturas do app (None: só na memória)
    store: Path | None = None
    _cache: dict[Path, _Cached] = field(default_factory=dict)
    _paths: dict[str, Path] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _loaded: bool = False
    _seen: set[Path] = field(default_factory=set)  # arquivos vistos na listagem em andamento
    _dirty: bool = False  # algo novo, trocado ou removido desde a última gravação

    def _load_store(self) -> None:
        """Lê o cache do disco na primeira listagem. Qualquer erro, versão diferente ou entrada fora do
        formato é ignorado: o pior caso é reler as tags, nunca falhar nem confiar num valor torto."""
        self._loaded = True
        if self.store is None:
            return
        with contextlib.suppress(Exception):
            data = json.loads(Path(self.store).read_text(encoding="utf-8"))
            if not isinstance(data, dict) or data.get("version") != _STORE_VERSION:
                return
            entries = data.get("entries")
            if not isinstance(entries, dict):
                return
            for name, item in entries.items():
                with contextlib.suppress(Exception):
                    entry = _entry_from_json(name, item)
                    if entry and not _only_the_name(entry):
                        self._cache.setdefault(entry.path, entry)

    def _save_store(self, seen: set[Path]) -> None:
        """Tira do cache o que sumiu da pasta e, se algo mudou, grava o arquivo de uma vez (temporário na
        mesma pasta e troca), para uma queda no meio nunca deixar o cache pela metade."""
        gone = [p for p in self._cache if p not in seen]
        for p in gone:
            del self._cache[p]
        if gone:
            self._dirty = True
        if self.store is None or not self._dirty:
            return
        store = Path(self.store)
        tmp = store.with_name(f"{store.name}.{os.getpid()}.tmp")
        try:
            data = {
                "version": _STORE_VERSION,
                "entries": {str(p): _entry_to_json(c) for p, c in self._cache.items()},
            }
            store.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
            os.replace(tmp, store)
            self._dirty = False
        except Exception:  # noqa: BLE001 — o cache em disco é só um atalho: sem gravar, a próxima abertura relê as tags
            with contextlib.suppress(OSError):
                tmp.unlink()

    def _song(self, path: Path) -> Song:
        st = path.stat()
        # O número do arquivo (`st_ino`) entra na chave: a análise de volume põe um arquivo novo no lugar
        # com a data de antes, e o tamanho pode ficar igual (as tags cabem no espaço livre do ID3).
        key = (st.st_mtime_ns, st.st_size, st.st_ino)
        hit = self._cache.get(path)
        if not hit or hit.key != key:
            try:
                hit = _Cached(key, read_song(path), path)
            except FileNotFoundError:
                raise
            except OSError:  # preso por outro programa: aparece pelo nome, e a próxima listagem lê de novo
                hit = _Cached(key, _song_of(path, st, None, 0), path)
            else:
                self._cache[path] = hit
                self._dirty = True
        self._seen.add(path)
        self._paths[hit.song.id] = path
        return hit.song

    def scan(self, root: Path) -> dict:
        root = Path(root)
        with self._lock:
            if not self._loaded:
                self._load_store()
            self._paths.clear()
            self._seen = set()
            by_file: dict[str, Song] = {}
            lib = all_songs_dir(root)
            for mp3 in sorted(_mp3s(lib)) if lib.is_dir() and not lib.is_symlink() else []:
                with contextlib.suppress(OSError):
                    by_file[mp3.name] = self._song(mp3)
            playlists = []
            for folder in playlist_dirs(root):
                files = members(folder, root)
                ids, shown = [], []
                for mp3 in files:
                    with contextlib.suppress(OSError):
                        song = by_file.get(mp3.name) or self._song(mp3)
                        by_file.setdefault(mp3.name, song)
                        ids.append(song.id)
                        shown.append(mp3)
                meta = read_meta(folder)
                have = {p.stem for p in files}
                failed = [
                    {
                        "title": str(f.get("title", "")),
                        "artist": str(f.get("artist", "")),
                        "status": str(f.get("status", "")),
                        # o nome planejado (não é caminho): "Escolher o áudio" acha a falha por ele
                        "file": str(f.get("file", "")),
                    }
                    for f in meta.get("failed", [])
                    if isinstance(f, dict) and f.get("file") not in have
                ]
                if ids or failed:
                    own = removable(meta)
                    playlists.append(
                        {
                            "name": folder.name,
                            "songs": ids,
                            "source": str(meta.get("source", "")),
                            "previous_source": str(meta.get("previous_source", "")),
                            "updated_at": meta.get("updated_at"),
                            "failed": failed,
                            # as que a pessoa pôs à mão e pode tirar pelo menu da música
                            "mine": [
                                i
                                for i, p in zip(ids, shown, strict=True)
                                if own and naming.name_key(p.stem) in own
                            ],
                        }
                    )
            self._save_store(self._seen)
            songs = sorted(by_file.values(), key=lambda s: -s.added)
            return {
                "root": str(root),
                "all_songs_dir": str(lib),
                # só valores simples: uma cópia rasa basta (o asdict copia fundo, campo a campo)
                "songs": [dict(vars(s)) for s in songs],
                "playlists": playlists,
            }

    def song_at(self, path: Path) -> Song:
        """A música desse arquivo (com cache) e o id dela, que passa a valer para as rotas por id."""
        with self._lock:
            return self._song(path)

    def path(self, sid: str) -> Path | None:
        """Arquivo de uma música listada (para tocar), pelo id; nunca por caminho vindo de fora."""
        with self._lock:
            path = self._paths.get(sid)
        return path if path and path.is_file() and not path.is_symlink() else None

    def song(self, sid: str) -> Song | None:
        with self._lock:
            hit = self._cache.get(self._paths.get(sid, Path()))
        return hit.song if hit else None

    def cover(self, sid: str) -> tuple[bytes, str] | None:
        with self._lock:
            path = self._paths.get(sid)
        if not path:
            return None
        with contextlib.suppress(Exception):
            from mutagen.id3 import ID3

            pics = ID3(path).getall("APIC")
            if pics:
                return pics[0].data, pics[0].mime or "image/jpeg"
        return None

    def folder(self, root: Path, playlist: str | None) -> Path | None:
        """Pasta a abrir: "Todas as músicas" ou uma das playlists listadas (nunca um caminho livre)."""
        root = Path(root)
        if not playlist:
            return all_songs_dir(root)
        return next((p for p in playlist_dirs(root) if p.name == playlist), None)


def _m3u_line(raw: bytes) -> str:
    """Uma linha da lista .m3u8. Se não for UTF-8 (um editor antigo gravou), vale como cp1252; e latin-1,
    que aceita qualquer byte, no pior caso: um nome ilegível nunca derruba a leitura das outras linhas."""
    for encoding in ("utf-8", "cp1252"):
        with contextlib.suppress(UnicodeDecodeError):
            return raw.decode(encoding)
    return raw.decode("latin-1")


def _load_entries(folder: Path) -> list[str]:
    """O único leitor da lista .m3u8: as linhas com um arquivo (sem comentários), na ordem dela. Só "não
    existe" (ou um link simbólico, nunca seguido: as linhas seriam de um arquivo de fora) vale como vazia.
    Outro erro de leitura é OSError: ninguém grava por cima do que não leu."""
    m3u = folder / f"{folder.name}.m3u8"
    if m3u.is_symlink():
        return []
    try:
        raw = m3u.read_bytes()
    except FileNotFoundError:
        return []
    lines = [_m3u_line(line) for line in raw.splitlines()]
    return [line.strip() for line in lines if line.strip() and not line.startswith("#")]


def _load_m3u(folder: Path) -> list[str]:
    """Os nomes dos arquivos (com .mp3) da lista .m3u8, na ordem dela. OSError como em `_load_entries`."""
    return [Path(line).name for line in _load_entries(folder)]


def _m3u_names(folder: Path) -> list[str]:
    """Os mesmos nomes, só para mostrar: vazio se não deu para ler."""
    try:
        return _load_m3u(folder)
    except OSError:
        return []


def _m3u_order(folder: Path) -> dict[str, int]:
    order: dict[str, int] = {}
    for i, name in enumerate(_m3u_names(folder)):
        order.setdefault(name, i)
    return order
