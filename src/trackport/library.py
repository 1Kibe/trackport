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
import hashlib
import json
import os
import shutil
import tempfile
import threading
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path

from trackport import downloader, loudness, naming, songlock
from trackport.models import Collection, Track
from trackport.utils import publish_new, safe_name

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
    """Os MP3 da pasta, sem links simbólicos."""
    return [p for p in folder.glob("*.mp3") if not p.is_symlink() and p.is_file()]


_LIB_PREFIX = f"../{ALL_SONGS}/"  # como o .m3u8 aponta para "Todas as músicas"


def _m3u_entries(folder: Path) -> list[str]:
    """Linhas do .m3u8 da playlist que valem, na ordem. Só vale "Nome.mp3" ou "../Todas as
    músicas/Nome.mp3": qualquer outra linha com caminho é ignorada. Um link simbólico no lugar do
    .m3u8 nunca é seguido: as linhas seriam de um arquivo de fora."""
    m3u = folder / f"{folder.name}.m3u8"
    if m3u.is_symlink():
        return []
    try:
        lines = m3u.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    entries = []
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name = line.removeprefix(_LIB_PREFIX)
        if "/" in name or "\\" in name or ":" in name or not name.lower().endswith(".mp3"):
            continue
        entries.append(line)
    return entries


def _m3u_names(folder: Path) -> list[str]:
    """Nomes de arquivo do .m3u8 da playlist, na ordem."""
    return [e.removeprefix(_LIB_PREFIX) for e in _m3u_entries(folder)]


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
    for name in dict.fromkeys(_m3u_names(folder)):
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
    **kw,
) -> tuple[str, str]:
    """Baixa a faixa para "Todas as músicas" (ou aproveita a que já está lá) e põe na playlist
    (sem playlist, só fica em "Todas as músicas"). Com copy=False, se o link físico não for
    possível a faixa não é copiada: entra na playlist só pelo .m3u8 (armazenamento sem links,
    como o do Android).

    Uma música por vez em cada pasta: quem chega enquanto outra thread baixa a mesma faixa espera
    (ainda atento a pausar e cancelar) e, ao entrar, vê o arquivo pronto. Se o primeiro falhar ou for
    cancelado, o próximo tenta. Devolve (status, nome do arquivo sem extensão)."""
    lib = all_songs_dir(root)
    lib.mkdir(parents=True, exist_ok=True)
    with songlock.hold(lock_key(lib, t), kw.get("should_cancel")):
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


_lock_key = lock_key  # nome antigo


def cleanup_temp(root: Path) -> int:
    """Apaga as pastas temporárias de downloads que não terminaram há mais de 24 h."""
    return downloader.clean_stale(all_songs_dir(root))


def write_playlist(playlist: Path, names: list[str], root: Path | None = None) -> Path | None:
    """Lista .m3u8 na ordem da playlist, com caminhos relativos (abre em qualquer player). A faixa
    que só está em "Todas as músicas" (playlist sem links físicos) entra apontando para lá."""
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
    _write_atomic(m3u, "#EXTM3U\n" + "\n".join(files) + "\n")
    return m3u


def _write_atomic(path: Path, text: str) -> None:
    """Grava num temporário e troca o nome: um symlink no lugar do arquivo é substituído, não seguido."""
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".trackport-", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


# ───────────── de onde veio a playlist e o que mudou ─────────────

META = ".trackport.json"  # link de origem, ordem das faixas e as que falharam


def read_meta(folder: Path) -> dict:
    path = folder / META
    if path.is_symlink():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_meta(
    folder: Path,
    *,
    source: str,
    name: str,
    files: list[str],
    failed: list[dict],
    truncated: bool,
    order: list[str] | None = None,
) -> None:
    """`order`: todos os nomes planejados, na ordem da lista, inclusive os que ainda esperam escolha."""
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
    _write_atomic(folder / META, json.dumps(data, ensure_ascii=False, indent=2))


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


def add_to_playlist(folder: Path, name: str, slot: str | None = None) -> None:
    """Põe o MP3 `name` (sem extensão), que acabou de entrar na pasta, na lista .m3u8 e no
    `.trackport.json` da playlist, no lugar que ele tem na ordem original (`order`). `slot` é o nome
    planejado para a faixa em `order`, se for diferente de `name`. Nada é recriado: só entra o que
    foi pedido, e o resto da ordem fica como está."""
    with playlist_lock(folder):
        meta = read_meta(folder)
        order = meta.get("order")
        order = [str(n) for n in order] if isinstance(order, list) else None
        key = slot or name
        m3u = folder / f"{folder.name}.m3u8"
        if not m3u.is_symlink():  # um link fica como está
            files = _m3u_names(folder)
            outside = {e.removeprefix(_LIB_PREFIX) for e in _m3u_entries(folder) if e.startswith(_LIB_PREFIX)}
            here, lib = folder / f"{name}.mp3", all_songs_dir(folder.parent) / f"{name}.mp3"
            if not here.exists() and lib.is_file():  # sem link na pasta: aponta para "Todas as músicas"
                outside.add(f"{name}.mp3")
            names = [f"{n}.mp3" for n in order] if order is not None else None
            _insert_after_neighbor(files, f"{name}.mp3", names, f"{key}.mp3")
            lines = [f"{_LIB_PREFIX}{n}" if n in outside else n for n in files]
            _write_atomic(m3u, "#EXTM3U\n" + "\n".join(lines) + "\n")
        if meta:
            listed = [str(n) for n in meta.get("files", [])] if isinstance(meta.get("files"), list) else []
            _insert_after_neighbor(listed, name, order, key)
            meta["files"] = listed
            meta["failed"] = [
                f for f in meta.get("failed", []) if not (isinstance(f, dict) and f.get("file") == name)
            ]
            _write_atomic(folder / META, json.dumps(meta, ensure_ascii=False, indent=2))


def compare(
    folder: Path,
    col: Collection,
    root: Path | None = None,
    pending: Callable[[Track], bool] | None = None,
) -> dict:
    """O que mudou entre a lista atual (col) e a pasta da playlist: faixas novas, as que falharam
    da outra vez (serão tentadas de novo) e as que saíram da playlist. Com a lista cortada
    (col.truncated), nada é dado como removido: a faixa pode só estar além do corte. root é a
    biblioteca (padrão: a pasta de cima), onde ficam as faixas de playlists feitas só pelo .m3u8. Os
    nomes esperados são os de `naming.plan_names`, os mesmos do download: gravações
    diferentes com o mesmo nome contam separadas, e faixas repetidas, uma vez.
    `pending(faixa)`: faixas que esperam a escolha da pessoa; vêm à parte, em `review`, e não contam como
    novas, falhas nem removidas."""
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
    present = [(t, local[k]) for k, t in expected.items() if k in local]
    missing = [(k, t) for k, t in expected.items() if k not in local]
    waiting = [(k, t) for k, t in missing if pending is not None and pending(t)]
    missing = [(k, t) for k, t in missing if (k, t) not in waiting]
    return {
        "exists": folder.is_dir(),
        "added": [t for k, t in missing if k not in failed],
        "retry": [t for k, t in missing if k in failed],
        "review": [t for _, t in waiting],
        "removed": []
        if col.truncated
        else sorted((n for k, n in local.items() if k not in expected), key=str.casefold),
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
    Playlist sem MP3 na pasta (só o .m3u8): a linha sai do .m3u8 e nada é apagado."""
    lib = all_songs_dir(root)
    removed = 0
    with playlist_lock(folder):
        if not _mp3s(folder):
            return _remove_from_m3u8(folder, names)
        for name in names:
            if Path(name).name != name:  # nunca um caminho
                continue
            path = folder / f"{name}.mp3"
            if path.is_symlink() or not path.is_file():
                continue
            keep = lib / path.name
            try:
                if os.path.lexists(keep):
                    if keep.is_symlink() or not keep.is_file() or not _same_audio(path, keep):
                        continue
                    path.unlink()
                else:
                    lib.mkdir(parents=True, exist_ok=True)
                    os.replace(path, keep)
            except OSError:
                continue
            removed += 1
    return removed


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
    key: tuple[float, int]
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
    """Lê título, artista, álbum, duração e se há capa no MP3 (ID3). Sem tags, usa o nome."""
    from mutagen.id3 import ID3
    from mutagen.mp3 import MP3

    st = path.stat()
    title, artist, album, duration, cover = path.stem, "", "", 0, False
    gain = peak = None
    with contextlib.suppress(Exception):  # sem tags: fica com o nome do arquivo
        tags = ID3(path)
        title = str(tags.get("TIT2") or title)
        artist = ", ".join(str(a) for a in tags["TPE1"].text) if "TPE1" in tags else ""  # vários artistas
        album = str(tags.get("TALB") or "")
        cover = bool(tags.getall("APIC"))
        gain, peak = loudness.read_gain(tags)
    with contextlib.suppress(Exception):  # áudio corrompido: duração desconhecida
        duration = int(MP3(path).info.length)
    if not artist and " - " in title:
        artist, title = title.split(" - ", 1)
    return Song(
        song_id(path), path.name, title, artist, album, duration, st.st_size, st.st_mtime, cover, gain, peak
    )


@dataclass
class LibraryIndex:
    """Lista as músicas e playlists da pasta, com cache por arquivo (data e tamanho), e guarda o
    caminho de cada id para servir a capa sem receber caminho do navegador."""

    _cache: dict[Path, _Cached] = field(default_factory=dict)
    _paths: dict[str, Path] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def _song(self, path: Path) -> Song:
        st = path.stat()
        key = (st.st_mtime, st.st_size)
        hit = self._cache.get(path)
        if not hit or hit.key != key:
            hit = _Cached(key, read_song(path), path)
            self._cache[path] = hit
        self._paths[hit.song.id] = path
        return hit.song

    def scan(self, root: Path) -> dict:
        root = Path(root)
        with self._lock:
            self._paths.clear()
            by_file: dict[str, Song] = {}
            lib = all_songs_dir(root)
            for mp3 in sorted(_mp3s(lib)) if lib.is_dir() and not lib.is_symlink() else []:
                with contextlib.suppress(OSError):
                    by_file[mp3.name] = self._song(mp3)
            playlists = []
            for folder in playlist_dirs(root):
                files = members(folder, root)
                ids = []
                for mp3 in files:
                    with contextlib.suppress(OSError):
                        song = by_file.get(mp3.name) or self._song(mp3)
                        by_file.setdefault(mp3.name, song)
                        ids.append(song.id)
                meta = read_meta(folder)
                have = {p.stem for p in files}
                failed = [
                    {"title": str(f.get("title", "")), "artist": str(f.get("artist", ""))}
                    for f in meta.get("failed", [])
                    if isinstance(f, dict) and f.get("file") not in have
                ]
                if ids or failed:
                    playlists.append(
                        {
                            "name": folder.name,
                            "songs": ids,
                            "source": str(meta.get("source", "")),
                            "updated_at": meta.get("updated_at"),
                            "failed": failed,
                        }
                    )
            songs = sorted(by_file.values(), key=lambda s: -s.added)
            return {
                "root": str(root),
                "all_songs_dir": str(lib),
                "songs": [asdict(s) for s in songs],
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


def _m3u_order(folder: Path) -> dict[str, int]:
    order: dict[str, int] = {}
    for i, name in enumerate(_m3u_names(folder)):
        order.setdefault(name, i)
    return order
