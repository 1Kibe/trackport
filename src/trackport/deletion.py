"""Excluir uma playlist: a pasta vai para a Lixeira e, se a pessoa quiser, as músicas que só estão nela.

Duas opções:

* PLAYLIST: só a pasta vai para a Lixeira. As músicas continuam em "Todas as músicas"; a que só existia na
  pasta da playlist entra lá antes (link físico), sem trocar outra. Se não der para garantir isso para todas,
  nada é removido.
* SONGS: a pasta, as músicas que só estão nela e as letras `.lrc` delas vão para a Lixeira. Ficam as
  favoritas, as que estão em outras playlists e as que têm outro áudio com o mesmo nome em "Todas as
  músicas". Na dúvida, a música fica.

Duas músicas contam como a mesma se qualquer regra coincidir: o nome do arquivo (sem diferenciar maiúsculas
nem formas de acento), o mesmo arquivo (link físico) ou um código de identidade igual (Spotify, ISRC,
vídeo). Vale para todas as pastas, também quando as playlists usam cópias em vez de links físicos.

A pessoa vê antes o que vai acontecer (`plan`). Ao confirmar, tudo é calculado de novo, com as travas das
músicas e da playlist; se algo mudou, nada é movido. Enquanto a exclusão roda, uma marca na memória (`Marks`)
faz o que começaria na playlist recusar ou esperar; na opção SONGS, tudo o que baixa espera. Ordem das travas:
música (`songlock`), playlist, arquivo de pendências. Nada é apagado de vez (ver trash.py).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import stat
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

from trackport import downloader, identity, library, naming, review, songlock, swap, trash, userdata

PLAYLIST, SONGS = "playlist", "songs"
MODES = (PLAYLIST, SONGS)

# por que uma música fica na opção SONGS
FAVORITE, OTHER_PLAYLIST, DIFFERENT_AUDIO, DOUBT = "favorite", "other_playlist", "different_audio", "doubt"

NOT_FOUND = "not_found"
PLAN_CHANGED = "plan_changed"
SONGS_UNAVAILABLE = "songs_unavailable"
IN_USE = "in_use"
BUSY_DELETING = "busy_deleting"
LIBRARY_FAILED = "library_failed"

MSG_NOT_FOUND = "Playlist não encontrada."
MSG_CHANGED = "A playlist mudou desde que a janela foi aberta. Confira os números novos."
MSG_IN_USE = "Uma música desta playlist está em uso agora. Tente de novo em instantes."
MSG_BUSY_DELETING = "Outra playlist está sendo excluída. Tente de novo em instantes."
MSG_LIBRARY = (
    "Não consegui pôr em Todas as músicas as músicas que só estão nesta playlist. Nada foi removido."
)
MSG_FAVORITES = "Não consegui ler as favoritas: não dá para saber quais músicas precisam ficar."
MSG_PLAYLISTS = "Não consegui ler todas as playlists: não dá para saber quais músicas precisam ficar."
MSG_ALL_SONGS = "Não consegui ler Todas as músicas."
MSG_SAFETY_KEPT = "Alguns arquivos ficaram guardados na pasta de segurança da biblioteca."

LOCK_WAIT = 5.0  # segundos esperando as músicas ficarem livres antes de desistir


class DeleteError(Exception):
    """A exclusão não foi feita (ou parou). `plan`: o plano novo, quando a playlist mudou."""

    def __init__(self, code: str, message: str, status: int = 409, plan: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.plan = plan


# ───────────── marca de exclusão ─────────────


class Marks:
    """Playlists sendo excluídas agora (só na memória: some se o TrackPort fechar). `wide`: a opção SONGS,
    que tira músicas de "Todas as músicas"; enquanto ela roda, tudo o que baixa espera. A trava interna nunca
    fica presa enquanto se espera outra."""

    def __init__(self) -> None:
        self._cv = threading.Condition()
        self._folders: dict[str, int] = {}
        self._wide = 0

    @staticmethod
    def _key(folder: Path) -> str:
        return naming.name_key(os.path.abspath(folder))

    @contextlib.contextmanager
    def hold(self, folder: Path, *, wide: bool = False) -> Iterator[None]:
        key = self._key(folder)
        with self._cv:
            self._folders[key] = self._folders.get(key, 0) + 1
            self._wide += int(wide)
        try:
            yield
        finally:
            with self._cv:
                self._folders[key] -= 1
                if not self._folders[key]:
                    del self._folders[key]
                self._wide -= int(wide)
                self._cv.notify_all()

    def blocks(self, folder: Path | str) -> bool:
        """Essa pasta está sendo excluída (o nome sem diferenciar maiúsculas nem acentos)."""
        with self._cv:
            return self._key(Path(folder)) in self._folders

    def wide(self) -> bool:
        with self._cv:
            return self._wide > 0

    def active(self) -> bool:
        with self._cv:
            return bool(self._folders)

    def _wait(self, busy: Callable[[], bool], should_cancel: Callable[[], bool], poll: float) -> None:
        with self._cv:
            while busy():
                if should_cancel():
                    raise downloader.Cancelled
                self._cv.wait(poll)

    def wait_wide(self, should_cancel: Callable[[], bool], poll: float = 0.2) -> None:
        """Espera acabar a exclusão que tira músicas. downloader.Cancelled se `should_cancel()`."""
        self._wait(lambda: self._wide > 0, should_cancel, poll)

    def wait_folder(self, folder: Path, should_cancel: Callable[[], bool], poll: float = 0.2) -> None:
        """Espera acabar a exclusão desta pasta. downloader.Cancelled se `should_cancel()`."""
        key = self._key(folder)
        self._wait(lambda: key in self._folders, should_cancel, poll)

    def wait_idle(self, timeout: float | None = None) -> bool:
        """Espera não haver exclusão nenhuma. False se o tempo acabou antes."""
        end = None if timeout is None else time.monotonic() + timeout
        with self._cv:
            while self._folders:
                left = None if end is None else end - time.monotonic()
                if left is not None and left <= 0:
                    return False
                self._cv.wait(left)
        return True


# ───────────── o que vai e o que fica ─────────────


@dataclass
class _Song:
    path: Path  # o MP3 na pasta da playlist
    lib: Path | None = None  # o mesmo áudio em "Todas as músicas"
    other_audio: bool = False  # "Todas as músicas" tem outro áudio com esse nome
    keep: str = ""  # opção SONGS: por que fica ("" se vai para a Lixeira)
    lyrics: Path | None = None  # a letra em "Todas as músicas", se a música vai

    @property
    def name(self) -> str:
        return self.path.stem

    @property
    def only_here(self) -> bool:
        """Não está em "Todas as músicas" com esse nome (nem com outro áudio)."""
        return self.lib is None and not self.other_audio


@dataclass
class Survey:
    folder: Path
    songs: list[_Song] = field(default_factory=list)
    others: int = 0
    songs_error: str = ""  # opção SONGS indisponível: o motivo
    stamp: str = ""

    def adds(self, mode: str) -> list[_Song]:
        """As músicas que entram em "Todas as músicas" antes de a pasta sair."""
        return [s for s in self.songs if s.only_here and (mode == PLAYLIST or s.keep)]

    def going(self) -> list[_Song]:
        """Opção SONGS: as músicas de "Todas as músicas" que vão para a Lixeira."""
        return [s for s in self.songs if not s.keep and s.lib is not None]


def _list_mp3s(folder: Path) -> list[Path]:
    """Os MP3 da pasta, sem links. OSError se a pasta não pôde ser lida."""
    found = []
    with os.scandir(folder) as entries:
        for e in entries:
            if e.name.lower().endswith(".mp3") and not e.is_symlink() and e.is_file(follow_symlinks=False):
                found.append(Path(e.path))
    return sorted(found, key=lambda p: p.name)


def _own(folder: Path, name: str) -> bool:
    """Arquivo da própria playlist (a lista .m3u8, os dados e as cópias deles), que não conta como "outro"."""
    key = naming.name_key(name)
    return key in (naming.name_key(f"{folder.name}.m3u8"), naming.name_key(library.META)) or key.startswith(
        (".trackport-", naming.name_key(library.DAMAGED))
    )


def _codes(path: Path) -> dict[str, str] | None:
    """Os códigos de identidade gravados no MP3. {} sem tags; None se o arquivo não pôde ser lido."""
    from mutagen.id3 import ID3

    try:
        with open(path, "rb") as f:
            f.read(10)
    except OSError:
        return None
    try:
        tags = ID3(path)
    except Exception:  # noqa: BLE001 — sem tags ou tags ilegíveis: sem códigos (como em identity.py)
        return {}
    frame = identity._frame
    return identity._codes(
        frame(tags, identity.SPOTIFY_TAG), frame(tags, identity.ISRC_TAG), frame(tags, identity.VIDEO_TAG)
    )


def _inode(path: Path) -> tuple[int, int] | None:
    try:
        st = os.stat(path)
    except OSError:
        return None
    return st.st_dev, st.st_ino


def _same_audio(a: Path, b: Path) -> bool:
    """O mesmo arquivo ou o mesmo áudio (`library._same_audio`). Na dúvida (erro de leitura), não."""
    try:
        return library._same_audio(a, b)
    except OSError:
        return False


def _stat_line(path: Path, rel: str) -> list:
    try:
        st = os.lstat(path)
    except OSError:
        return [rel, "?"]
    return [rel, stat.S_IFMT(st.st_mode), st.st_size, st.st_mtime_ns, st.st_ino]


def _walk(folder: Path) -> tuple[list[list], int]:
    """(as linhas da foto da pasta, quantos "outros arquivos" há nela). OSError se não pôde ser lida."""
    lines: list[list] = []
    others = 0
    stack = [(folder, "")]
    while stack:
        current, rel = stack.pop()
        with os.scandir(current) as entries:
            for e in sorted(entries, key=lambda x: x.name):
                inner = f"{rel}/{e.name}" if rel else e.name
                lines.append(_stat_line(Path(e.path), inner))
                # junção do Windows não é link para o Python: não desce nela (a Lixeira a recusa)
                if e.is_dir(follow_symlinks=False) and not trash._is_link(e.stat(follow_symlinks=False)):
                    stack.append((Path(e.path), inner))
                    continue
                top = not rel
                if top and e.name.lower().endswith(".mp3") and e.is_file(follow_symlinks=False):
                    continue
                if top and _own(folder, e.name):
                    continue
                others += 1
    return sorted(lines), others


def survey(root: Path, folder: Path) -> Survey:
    """O que a exclusão faria agora. OSError se a pasta da playlist não pôde ser lida."""
    root, folder = Path(root), Path(folder)
    lib = library.all_songs_dir(root)
    found = Survey(folder)
    lines, found.others = _walk(folder)
    try:
        in_lib = {naming.name_key(p.name): p for p in _list_mp3s(lib)} if lib.is_dir() else {}
    except OSError:
        raise OSError(MSG_ALL_SONGS) from None
    for path in _list_mp3s(folder):
        song = _Song(path)
        twin = in_lib.get(naming.name_key(path.name))
        if twin is not None:
            if _same_audio(path, twin):
                song.lib = twin
            else:
                song.other_audio = True
        found.songs.append(song)
    _decide(root, folder, found)
    extra = []
    for s in found.going():
        lrc = lib / f"{s.lib.stem}.lrc"
        with contextlib.suppress(OSError):
            st = os.lstat(lrc)
            if stat.S_ISREG(st.st_mode):
                s.lyrics = lrc
        extra.append(_stat_line(s.lib, s.lib.name))
        if s.lyrics is not None:
            extra.append(_stat_line(s.lyrics, s.lyrics.name))
    decisions = [
        [s.path.name, s.lib.name if s.lib else "", s.other_audio, s.keep, s.lyrics is not None]
        for s in found.songs
    ]
    raw = json.dumps([lines, decisions, extra, found.songs_error], ensure_ascii=False, default=str)
    found.stamp = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]
    return found


def _decide(root: Path, folder: Path, found: Survey) -> None:
    """Opção SONGS: por que cada música fica. Sem ler as favoritas ou uma playlist, a opção fica fechada."""
    for s in found.songs:
        if s.other_audio:
            s.keep = DIFFERENT_AUDIO
    try:
        favorites = {naming.name_key(n) for n in userdata.favorite_names(root)}
    except userdata.UserDataError:
        found.songs_error = MSG_FAVORITES
        favorites = set()
    for s in found.songs:
        if not s.keep and naming.name_key(s.path.name) in favorites:
            s.keep = FAVORITE
    left = [s for s in found.songs if not s.keep]
    if not left:
        return
    codes: dict[int, dict[str, str]] = {}
    for i, s in enumerate(left):
        got = _codes(s.lib or s.path)
        if got is None or (s.lib is not None and _codes(s.path) is None):
            s.keep = DOUBT
        else:
            codes[i] = got
    others = _others(root, folder, need_codes=any(codes.values()))
    if others is None:
        found.songs_error = found.songs_error or MSG_PLAYLISTS
        return
    names, inodes, other_codes = others
    for i, s in enumerate(left):
        if s.keep:
            continue
        mine = {_inode(s.path), _inode(s.lib) if s.lib else None} - {None}
        same_code = any(identity._same_code(codes.get(i, {}), c) for c in other_codes)
        if naming.name_key(s.path.name) in names or mine & inodes or same_code:
            s.keep = OTHER_PLAYLIST


def _others(
    root: Path, folder: Path, *, need_codes: bool
) -> tuple[set[str], set[tuple[int, int]], list[dict[str, str]]] | None:
    """Os nomes, arquivos e códigos das músicas das outras playlists; None se alguma não pôde ser lida."""
    names: set[str] = set()
    inodes: set[tuple[int, int]] = set()
    codes: list[dict[str, str]] = []
    seen: set[tuple[int, int]] = set()
    for other in library.playlist_dirs(root):
        if other.name == folder.name or _same_dir(other, folder):
            continue
        try:
            mp3s = _list_mp3s(other)
        except OSError:
            return None
        for path in mp3s:
            names.add(naming.name_key(path.name))
            ino = _inode(path)
            if ino is None:
                return None
            inodes.add(ino)
            if need_codes and ino not in seen:
                seen.add(ino)
                got = _codes(path)
                if got is None:
                    return None
                if got:
                    codes.append(got)
    return names, inodes, codes


def _recheck(root: Path, folder: Path, going: list[_Song]) -> list[_Song]:
    """Opção SONGS, com a pasta já na Lixeira: confere de novo as favoritas e as outras playlists, que podem
    ter mudado desde a conferência (a pasta pode demorar a ir). Só vai o que continua só desta playlist; se
    não deu para ler as favoritas ou uma playlist, nada mais vai."""
    if not going:
        return []
    again = Survey(folder, songs=[_Song(s.lib, lib=s.lib) for s in going if s.lib is not None])
    _decide(root, folder, again)
    if again.songs_error:
        return []
    still = {a.path for a in again.songs if not a.keep}
    return [s for s in going if s.lib in still]


def _same_dir(a: Path, b: Path) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False


def public(found: Survey) -> dict:
    """O plano para a janela: números, nomes das músicas (sem .mp3) e nenhum caminho."""
    going = found.going()
    return {
        "name": found.folder.name,
        "songs": len(found.songs),
        "others": found.others,
        "different": sum(s.other_audio for s in found.songs),
        "to_library": len(found.adds(PLAYLIST)),
        "with_songs": {
            "available": not found.songs_error,
            "reason": found.songs_error,
            "go": [{"name": s.name} for s in going],  # saem de "Todas as músicas"
            # só existem na playlist: vão com a pasta
            "with_folder": [{"name": s.name} for s in found.songs if not s.keep and s.lib is None],
            "stay": [{"name": s.name, "reason": s.keep} for s in found.songs if s.keep],
            "trash": len(going),
            "lyrics": sum(s.lyrics is not None for s in going),
            "to_library": len(found.adds(SONGS)),
        },
        "stamp": found.stamp,
    }


def plan(root: Path, folder: Path) -> dict:
    """O que a janela mostra antes de confirmar. Nada é mudado."""
    return public(survey(root, folder))


# ───────────── excluir ─────────────

_one = threading.Lock()  # uma exclusão por vez (e nunca junto com a recuperação das sobras)


def recover(bin: trash.Trash) -> trash.Recovery:
    """Resolve as sobras de uma exclusão interrompida (ver `Trash.recover`). Espera a exclusão em andamento
    acabar: os links de segurança dela não são sobras."""
    with _one:
        return bin.recover()


def is_playlist(root: Path, folder: Path) -> bool:
    """Uma pasta de playlist de verdade, direto na biblioteca (nunca "Todas as músicas", link ou junção)."""
    try:
        st = os.lstat(folder)
    except OSError:
        return False
    if not stat.S_ISDIR(st.st_mode) or trash._is_link(st):
        return False
    if folder.name in ("", ".", "..") or folder.name.startswith("."):
        return False
    if naming.name_key(folder.name) == naming.name_key(library.ALL_SONGS):
        return False
    return naming.name_key(os.path.abspath(folder.parent)) == naming.name_key(os.path.abspath(root))


def _lock_keys(lib: Path, folder: Path) -> list:
    keys: set = set()
    with contextlib.suppress(OSError):
        for path in _list_mp3s(folder):
            try:
                track = swap.track_from_file(path)
            except Exception:  # noqa: BLE001 — tags ilegíveis: só a chave do nome do arquivo
                track = None
            keys.update(swap._lock_keys(lib, track, path.name))
    return sorted(keys)


def _add(lib: Path, songs: list[_Song]) -> list[tuple[Path, Path]]:
    """Põe em "Todas as músicas" (link físico) as músicas que só estão na playlist. Se uma não der, desfaz as
    que entraram e levanta DeleteError: nada é removido."""
    added: list[tuple[Path, Path]] = []
    try:
        if songs:
            lib.mkdir(parents=True, exist_ok=True)
        for s in songs:
            dest = lib / s.path.name
            if os.path.lexists(dest):  # apareceu agora: não troca outra
                raise OSError("já existe")
            os.link(s.path, dest)
            added.append((dest, s.path))
    except OSError:
        _undo(added)
        raise DeleteError(LIBRARY_FAILED, MSG_LIBRARY) from None
    return added


def _undo(added: list[tuple[Path, Path]]) -> None:
    """Tira os links que esta exclusão pôs em "Todas as músicas", só enquanto o mesmo arquivo continua na
    playlist: o arquivo nunca deixa de existir."""
    for dest, src in added:
        with contextlib.suppress(OSError):
            if os.path.samefile(dest, src) and os.lstat(dest).st_nlink >= 2:
                os.unlink(dest)


def delete(
    root: Path,
    folder: Path,
    mode: str,
    stamp: str,
    *,
    bin: trash.Trash,
    marks: Marks,
    busy: Callable[[bool], DeleteError | None] | None = None,
    queue: review.ReviewQueue | None = None,
    lock_wait: float = LOCK_WAIT,
) -> dict:
    """Exclui a playlist `folder` na opção `mode`, se o plano ainda é o de `stamp`. DeleteError (ou TrashError
    vira DeleteError com o código dela) se não foi; nesse caso nada foi removido, salvo o que a mensagem diz.

    `busy(wide)`: o que impede a exclusão agora (downloads, conferências, trocas), conferido já com a marca
    posta. `queue`: a fila de escolhas, para a pendência sair só desta playlist."""
    root, folder = Path(root), Path(folder)
    if mode not in MODES:
        raise DeleteError("invalid_mode", "Opção inválida.", status=400)
    if not is_playlist(root, folder):
        raise DeleteError(NOT_FOUND, MSG_NOT_FOUND, status=404)
    if not _one.acquire(blocking=False):
        raise DeleteError(BUSY_DELETING, MSG_BUSY_DELETING)
    try:
        with marks.hold(folder, wide=mode == SONGS):
            problem = busy(mode == SONGS) if busy is not None else None
            if problem is not None:
                raise problem
            lib = library.all_songs_dir(root)
            if os.path.lexists(lib) and trash._is_link(os.lstat(lib)):
                raise DeleteError(trash.LINK, trash.MESSAGES[trash.LINK])
            end = time.monotonic() + lock_wait
            try:
                keys = _lock_keys(lib, folder)
                songs = songlock.hold_all(keys, should_cancel=lambda: time.monotonic() > end)
                with songs, library.playlist_lock(folder):
                    return _run(root, folder, mode, stamp, bin, queue)
            except downloader.Cancelled:
                raise DeleteError(IN_USE, MSG_IN_USE) from None
    finally:
        _one.release()


def _run(
    root: Path, folder: Path, mode: str, stamp: str, bin: trash.Trash, queue: review.ReviewQueue | None
) -> dict:
    """Com as travas das músicas e da playlist."""
    try:
        found = survey(root, folder)
    except OSError:
        raise DeleteError(NOT_FOUND, MSG_NOT_FOUND, status=404) from None
    if found.stamp != stamp:
        raise DeleteError(PLAN_CHANGED, MSG_CHANGED, plan=public(found))
    if mode == SONGS and found.songs_error:
        raise DeleteError(SONGS_UNAVAILABLE, found.songs_error)
    lib = library.all_songs_dir(root)
    going = found.going() if mode == SONGS else []
    later = [p for s in going for p in (s.lib, s.lyrics) if p is not None]
    try:
        bin.check([folder, *later])
    except trash.TrashError as e:
        raise DeleteError(e.code, e.message) from None

    added = _add(lib, found.adds(mode))
    stop = False  # depois de um erro inesperado, nada mais vai para a Lixeira
    try:
        bin.send(folder)
    except trash.TrashError as e:
        _undo(added)  # só os links cujo arquivo continua na pasta: o resto fica em "Todas as músicas"
        raise DeleteError(e.code, f"{e.message} {MSG_SAFETY_KEPT}" if e.kept else e.message) from None
    except Exception:  # noqa: BLE001 — erro inesperado do sistema: vale o que a pasta de segurança garante
        _undo(added)
        with contextlib.suppress(Exception):
            bin.recover()  # o que foi para a Lixeira perde o link de segurança; o que foi apagado volta
        if os.path.lexists(folder):
            raise DeleteError(trash.FAILED, trash.MESSAGES[trash.FAILED]) from None
        stop = True

    if not stop:
        try:
            going = _recheck(root, folder, going)
        except Exception:  # noqa: BLE001 — sem conferir de novo, nada mais vai
            stop = True
    trashed, left = [], []
    lyrics = kept = 0
    for s in going:
        if stop:
            left.append(s.name)
            continue
        try:
            bin.send(s.lib)
        except trash.TrashError as e:
            left.append(s.name)
            kept += e.kept
            continue
        except Exception:  # noqa: BLE001 — erro inesperado: esta e as próximas ficam
            left.append(s.name)
            stop = True
            continue
        trashed.append(s.name)
        if s.lyrics is not None:
            try:
                bin.send(s.lyrics)
                lyrics += 1
            except trash.TrashError as e:
                kept += e.kept
            except Exception:  # noqa: BLE001 — a letra fica; e nada mais vai
                stop = True
    return {
        "name": folder.name,
        "mode": mode,
        "trashed": trashed,
        "left": left,
        "lyrics": lyrics,
        "to_library": len(added),
        "safety_kept": kept,
        "pending_gone": sorted(_leave_pending(root, folder, queue)),
    }


def _leave_pending(root: Path, folder: Path, queue: review.ReviewQueue | None) -> set[str]:
    """A playlist sai das pendências de escolha; a que não fica em nenhuma outra sai. Se o arquivo de
    pendências não pôde ser lido ou mudou, elas ficam como estão (a pasta já saiu: nada é recriado)."""
    if queue is None:
        return set()
    try:
        waiting = review.in_playlist(root, folder.name)
        wanted = {pid: review.mark(root, entry, folder.name) for pid, entry in waiting.items()}
        return queue.leave(root, folder.name, wanted)
    except Exception:  # noqa: BLE001 — a pasta já saiu: um erro aqui não desfaz a exclusão
        return set()
