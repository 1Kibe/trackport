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

from trackport import downloader, loudness
from trackport.models import Collection, Track
from trackport.utils import safe_name

ALL_SONGS = "Todas as músicas"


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
    except OSError:
        if not copy:
            raise
        # copia para um temporário na mesma pasta e só então troca o nome: nunca escreve
        # através de um link que tenha aparecido em dest no meio do caminho
        fd, tmp = tempfile.mkstemp(dir=dest_dir, prefix=".trackport-", suffix=".part")
        os.close(fd)
        try:
            shutil.copy2(src, tmp)
            os.replace(tmp, dest)
        finally:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(tmp)
    return dest


def _mp3s(folder: Path) -> list[Path]:
    """Os MP3 da pasta, sem links simbólicos."""
    return [p for p in folder.glob("*.mp3") if not p.is_symlink() and p.is_file()]


_LIB_PREFIX = f"../{ALL_SONGS}/"  # como o .m3u8 aponta para "Todas as músicas"


def _m3u_names(folder: Path) -> list[str]:
    """Nomes de arquivo do .m3u8 da playlist, na ordem. Só vale "Nome.mp3" ou "../Todas as
    músicas/Nome.mp3": qualquer outra linha com caminho é ignorada."""
    try:
        lines = (folder / f"{folder.name}.m3u8").read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    names = []
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#"):
            continue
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
    for name in dict.fromkeys(_m3u_names(folder)):
        path = lib / name
        if path.parent == lib and not path.is_symlink() and path.is_file():  # nunca fora da pasta
            found.append(path)
    return found


def fetch(
    download: Callable[..., tuple[str, str]],
    t: Track,
    root: Path,
    playlist: Path,
    bitrate: str,
    *,
    copy: bool = True,
    **kw,
) -> tuple[str, str]:
    """Baixa a faixa para "Todas as músicas" (ou aproveita a que já está lá) e põe na playlist.
    Com copy=False, se o link físico não for possível a faixa não é copiada: entra na playlist só
    pelo .m3u8 (armazenamento sem links, como o do Android)."""
    lib = all_songs_dir(root)
    lib.mkdir(parents=True, exist_ok=True)
    name = downloader.file_name(t)
    old = playlist / f"{name}.mp3"
    if old.exists() and not (lib / old.name).exists():  # pasta de antes da biblioteca existir
        place(old, lib)
        return downloader.SKIPPED, name
    status, name = download(t, lib, bitrate, **kw)
    src = lib / f"{name}.mp3"
    if status in (downloader.OK, downloader.SKIPPED) and src.exists():
        if copy:
            place(src, playlist)
        else:
            with contextlib.suppress(OSError):
                place(src, playlist, copy=False)
    return status, name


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
    folder: Path, *, source: str, name: str, files: list[str], failed: list[dict], truncated: bool
) -> None:
    data = {
        "source": source,
        "name": name,
        "updated_at": time.time(),
        "truncated": truncated,
        "files": files,
        "failed": failed,
    }
    _write_atomic(folder / META, json.dumps(data, ensure_ascii=False, indent=2))


def compare(folder: Path, col: Collection, root: Path | None = None) -> dict:
    """O que mudou entre a lista atual (col) e a pasta da playlist: faixas novas, as que falharam
    da outra vez (serão tentadas de novo) e as que saíram da playlist. Com a lista cortada
    (col.truncated), nada é dado como removido: a faixa pode só estar além do corte. root é a
    biblioteca (padrão: a pasta de cima), onde ficam as faixas de playlists feitas só pelo .m3u8."""
    expected = {downloader.file_name(t): t for t in col.tracks}
    local = {p.stem for p in members(folder, root if root is not None else folder.parent)}
    failed = {f.get("file") for f in read_meta(folder).get("failed", []) if isinstance(f, dict)}
    missing = [(n, t) for n, t in expected.items() if n not in local]
    return {
        "exists": folder.is_dir(),
        "added": [t for n, t in missing if n not in failed],
        "retry": [t for n, t in missing if n in failed],
        "removed": [] if col.truncated else sorted(local - set(expected), key=str.casefold),
        "kept": len(expected) - len(missing),
        "truncated": col.truncated,
    }


def remove_from_playlist(folder: Path, root: Path, names: list[str]) -> int:
    """Tira as faixas da pasta da playlist (só o link: "Todas as músicas" continua com elas). Se
    a faixa só existir nessa pasta, ela é movida para "Todas as músicas" em vez de apagada. Playlist
    sem MP3 na pasta (só o .m3u8): a linha sai do .m3u8 e nada é apagado."""
    lib = all_songs_dir(root)
    removed = 0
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
