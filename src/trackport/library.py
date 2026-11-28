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
import os
import shutil
import tempfile
import threading
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path

from trackport import downloader
from trackport.models import Track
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


def fetch(
    download: Callable[..., tuple[str, str]],
    t: Track,
    root: Path,
    playlist: Path,
    bitrate: str,
    **kw,
) -> tuple[str, str]:
    """Baixa a faixa para "Todas as músicas" (ou aproveita a que já está lá) e põe na playlist."""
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
        place(src, playlist)
    return status, name


def write_playlist(playlist: Path, names: list[str]) -> Path | None:
    """Lista .m3u8 na ordem da playlist, com caminhos relativos (abre em qualquer player)."""
    files = [f"{n}.mp3" for n in names if (playlist / f"{n}.mp3").exists()]
    if not files:
        return None
    m3u = playlist / f"{playlist.name}.m3u8"
    # grava num temporário e troca o nome: um symlink no lugar da lista é substituído, não seguido
    fd, tmp = tempfile.mkstemp(dir=playlist, prefix=".trackport-", suffix=".m3u8")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write("#EXTM3U\n" + "\n".join(files) + "\n")
    os.replace(tmp, m3u)
    return m3u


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
    with contextlib.suppress(Exception):  # sem tags: fica com o nome do arquivo
        tags = ID3(path)
        title = str(tags.get("TIT2") or title)
        artist = ", ".join(str(a) for a in tags["TPE1"].text) if "TPE1" in tags else ""  # vários artistas
        album = str(tags.get("TALB") or "")
        cover = bool(tags.getall("APIC"))
    with contextlib.suppress(Exception):  # áudio corrompido: duração desconhecida
        duration = int(MP3(path).info.length)
    if not artist and " - " in title:
        artist, title = title.split(" - ", 1)
    return Song(song_id(path), path.name, title, artist, album, duration, st.st_size, st.st_mtime, cover)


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
                order = _m3u_order(folder)
                files = sorted(
                    _mp3s(folder), key=lambda p: (order.get(p.name, len(order)), p.name.casefold())
                )
                ids = []
                for mp3 in files:
                    with contextlib.suppress(OSError):
                        song = by_file.get(mp3.name) or self._song(mp3)
                        by_file.setdefault(mp3.name, song)
                        ids.append(song.id)
                if ids:
                    playlists.append({"name": folder.name, "songs": ids})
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
    m3u = folder / f"{folder.name}.m3u8"
    try:
        lines = m3u.read_text(encoding="utf-8").splitlines()
    except OSError:
        return {}
    names = [line.strip() for line in lines if line.strip() and not line.startswith("#")]
    return {Path(n).name: i for i, n in enumerate(names)}
