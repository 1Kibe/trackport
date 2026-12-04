"""Pasta das prévias: própria, fora da biblioteca e do programa, com limite total, e que só apaga o que criou.

    <pasta>/previas.trava                 trava curta, só para reservar espaço e limpar sobras
    <pasta>/dono-<32 hex>.trava           travada enquanto o TrackPort dono está aberto
    <pasta>/dono-<32 hex>/                as prévias desse TrackPort
        <32 hex>.reserva                  prévia em andamento: conta o máximo até ser conferida
        <32 hex>.audio                    o áudio (parcial enquanto baixa)
        <32 hex>.audio-Frag<N>            um pedaço do áudio em pedaços (SoundCloud), enquanto é juntado

Cada TrackPort aberto cria o seu dono, com um nome aleatório, e segura a trava dele até fechar. Se o
programa cair, o sistema solta a trava: na próxima abertura (ou quando faltar espaço), outro TrackPort
consegue travá-la e só então apaga as sobras. Um dono travado nunca é tocado, então dois TrackPorts
abertos não apagam a prévia um do outro. Onde a trava de arquivo não funciona, nada de outro dono é
apagado e as prévias ficam indisponíveis.

Só são apagados arquivos comuns com os nomes exatos acima, dentro de uma pasta de dono que é uma pasta
de verdade. Links simbólicos e junções nunca são seguidos nem apagados, e qualquer coisa com outro nome
fica (a pasta do dono também). A remoção é definitiva: são temporários que este módulo criou.

O total da pasta não passa de `max_total`: cada prévia em andamento reserva o máximo dela (`reserve`) até
o áudio ser conferido; depois conta o tamanho de verdade. A conta inclui as prévias de todos os donos,
os arquivos parciais e os que estão em uso.
"""

from __future__ import annotations

import contextlib
import os
import re
import secrets
import shutil
import stat
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

from trackport.preview import errors
from trackport.preview.errors import PreviewError
from trackport.web import filelock

MAX_TOTAL = 100_000_000  # bytes: todas as prévias juntas
RESERVE = 41_000_000  # bytes: 40 MB do áudio e uma folga para o último bloco antes de o limite parar
LOCK_WAIT = 1.0  # segundos esperando a trava curta
GLOBAL_LOCK = "previas.trava"
AUDIO, RESERVED = ".audio", ".reserva"

OWNER = re.compile(r"dono-[0-9a-f]{32}")
OWNER_LOCK = re.compile(r"(dono-[0-9a-f]{32})\.trava")
SLOT_FILE = re.compile(r"([0-9a-f]{32})(\.audio|\.reserva)")
# o que o yt-dlp deriva do nome do áudio enquanto baixa (retomada, parcial, temporário e os pedaços do HLS)
EXTRA_SUFFIXES = (".ytdl", ".part", ".temp")
SLOT_EXTRAS = re.compile(r"[0-9a-f]{32}\.audio(\.ytdl|\.part|\.temp|-Frag[0-9]{1,6}(\.part)?)")
_FRAGMENT = re.compile(r"-Frag[0-9]{1,6}(\.part)?")
_SLOT_NAME = re.compile(r"[0-9a-f]{32}")
_PACKAGE = Path(__file__).resolve().parents[1]  # o próprio programa: a pasta nunca fica aí dentro

_BINARY = getattr(os, "O_BINARY", 0)
_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)


def _is_reparse(st: os.stat_result) -> bool:
    """Link simbólico, junção ou outro ponto de nova análise do Windows."""
    return bool(getattr(st, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _plain_file(st: os.stat_result) -> bool:
    return stat.S_ISREG(st.st_mode) and not _is_reparse(st)


def _plain_dir(st: os.stat_result) -> bool:
    return stat.S_ISDIR(st.st_mode) and not _is_reparse(st)


def _same_file(a: os.stat_result, b: os.stat_result) -> bool:
    return (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)


def _create_empty(path: Path) -> None:
    """Cria o arquivo; nunca abre um que já exista."""
    os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | _BINARY | _NOFOLLOW, 0o600))


def _free_space(path: Path) -> int:
    return shutil.disk_usage(path).free


def _scan(path: Path) -> list[os.DirEntry]:
    try:
        with os.scandir(path) as it:
            return list(it)
    except OSError:
        return []


def _overlaps(a: Path, b: Path) -> bool:
    a, b = Path(a).resolve(), Path(b).resolve()
    return a == b or b in a.parents or a in b.parents


def _unlink_plain(path: Path) -> bool:
    """Apaga o arquivo se for um arquivo comum (nunca link). True se ele não existe mais."""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return True
    except OSError:
        return False
    if not _plain_file(st):
        return False
    try:
        os.unlink(path)
    except FileNotFoundError:
        return True
    except OSError:  # em uso (Windows), sem permissão...: fica para a próxima tentativa
        return False
    return True


def _is_ours(name: str) -> bool:
    return SLOT_FILE.fullmatch(name) is not None or SLOT_EXTRAS.fullmatch(name) is not None


def _remove_owner_dir(folder: Path) -> bool:
    """Apaga os arquivos de nome exato e, se nada mais sobrar, a pasta. True se a pasta não existe mais."""
    try:
        st = os.lstat(folder)
    except FileNotFoundError:
        return True
    except OSError:
        return False
    if not _plain_dir(st):
        return False
    ok = True
    for entry in _scan(folder):
        ours = _is_ours(entry.name)  # outro nome: não é dele e fica
        ok = ours and _unlink_plain(Path(entry.path)) and ok
    if not ok:
        return False
    try:
        os.rmdir(folder)
    except FileNotFoundError:
        return True
    except OSError:
        return False
    return True


@dataclass(frozen=True)
class Slot:
    """O lugar de uma prévia: os nomes exatos dos arquivos dela."""

    folder: Path
    name: str

    @property
    def audio(self) -> Path:
        return self.folder / f"{self.name}{AUDIO}"

    @property
    def reserve(self) -> Path:
        return self.folder / f"{self.name}{RESERVED}"


class PreviewFolder:
    def __init__(
        self,
        base: Path,
        *,
        avoid: Callable[[], Iterable[Path]] = tuple,
        max_total: int = MAX_TOTAL,
        reserve: int = RESERVE,
        free_space: Callable[[Path], int] = _free_space,
        lock_wait: float = LOCK_WAIT,
    ) -> None:
        base = Path(base)
        if not base.is_absolute():
            raise ValueError("a pasta das prévias precisa de um caminho completo")
        self.base = base
        self._avoid, self._max_total, self._reserve = avoid, max_total, reserve
        self._free_space, self._lock_wait = free_space, lock_wait
        self._mutex = threading.Lock()
        self._pause = threading.Event()  # nunca é ligado: só para esperar a trava curta
        self._lock_fd: int | None = None
        self._owner = ""
        self._clean_on_open = True

    # ───────────── abrir e fechar ─────────────

    def open(self) -> None:
        """Cria a pasta e o dono deste TrackPort e limpa as sobras de quem já fechou. Levanta PreviewError."""
        with self._mutex:
            if self._lock_fd is not None:
                return
            self.check_place()
            try:
                self._make_base()
                self._take_owner()
            except OSError as e:
                raise PreviewError(errors.code_for(e)) from None
        if self._clean_on_open:
            self.clean_leftovers()

    def close(self) -> bool:
        """Apaga as prévias deste dono e solta a trava. True se não sobrou nada dele."""
        with self._mutex:
            fd = self._lock_fd
            if fd is None:
                return True
            removed = _remove_owner_dir(self.owner_dir)
            self._lock_fd = None
            filelock.release(fd)
            if removed:  # outro TrackPort pode chegar antes e apagar também: sem problema
                with contextlib.suppress(OSError):
                    os.unlink(self.lock_path)
            return removed

    @property
    def owner_dir(self) -> Path:
        return self.base / self._owner

    @property
    def lock_path(self) -> Path:
        return self.base / f"{self._owner}.trava"

    @property
    def sandbox(self) -> Path:
        """Um caminho que nunca pode ser criado (fica "dentro" de um arquivo): para onde vão as pastas de
        cache e temporárias do processo que baixa, para ele não gravar nada fora daqui."""
        return self.lock_path / "nada"

    def check_place(self) -> None:
        """A pasta não pode estar na biblioteca, no programa nem conter um deles. Levanta PreviewError."""
        try:
            for other in (_PACKAGE, *self._avoid()):
                if _overlaps(self.base, Path(other)):
                    raise PreviewError(errors.FAILED)
        except OSError:
            raise PreviewError(errors.FAILED) from None

    def _make_base(self) -> None:
        self.base.parent.mkdir(parents=True, exist_ok=True)
        with contextlib.suppress(FileExistsError):
            os.mkdir(self.base, 0o700)
        st = os.lstat(self.base)
        if not _plain_dir(st):
            raise PreviewError(errors.FAILED)
        if os.name != "nt":
            if st.st_uid != os.geteuid():
                raise PreviewError(errors.FAILED)
            if stat.S_IMODE(st.st_mode) & 0o077:
                os.chmod(self.base, 0o700)

    def _take_owner(self) -> None:
        for _ in range(5):
            name = f"dono-{secrets.token_hex(16)}"
            lock = self.base / f"{name}.trava"
            try:
                fd = os.open(lock, os.O_RDWR | os.O_CREAT | os.O_EXCL | _BINARY | _NOFOLLOW, 0o600)
            except FileExistsError:
                continue
            if not filelock.try_lock(fd):  # outro TrackPort limpando: tenta outro nome
                os.close(fd)
                continue
            try:
                mine = _same_file(os.fstat(fd), os.lstat(lock))
            except OSError:
                mine = False
            if not mine:
                filelock.release(fd)
                continue
            try:
                os.mkdir(self.base / name, 0o700)
            except OSError:
                filelock.release(fd)
                with contextlib.suppress(OSError):
                    os.unlink(lock)
                raise
            self._lock_fd, self._owner = fd, name
            return
        raise PreviewError(errors.FAILED)

    # ───────────── reservar, liberar e apagar ─────────────

    def new_slot(self) -> Slot:
        """Reserva o lugar de uma prévia nova. Levanta PreviewError: NO_SPACE se passaria do limite total ou
        se o disco está quase cheio; FAILED se a pasta não presta ou a trava curta não veio a tempo."""
        if self._lock_fd is None:
            raise PreviewError(errors.FAILED)
        self.check_place()
        try:
            if not _plain_dir(os.lstat(self.owner_dir)):
                raise PreviewError(errors.FAILED)
        except OSError:
            raise PreviewError(errors.FAILED) from None
        with self._global() as got:
            if not got:
                raise PreviewError(errors.FAILED)
            if self._usage() + self._reserve > self._max_total:
                self._clean_locked()  # sobras de quem fechou contam até sair
                if self._usage() + self._reserve > self._max_total:
                    raise PreviewError(errors.NO_SPACE)
            try:
                free = self._free_space(self.owner_dir)
            except OSError:
                free = 0
            if free < self._reserve:
                raise PreviewError(errors.NO_SPACE)
            slot = Slot(self.owner_dir, secrets.token_hex(16))
            try:
                _create_empty(slot.reserve)
            except OSError as e:
                raise PreviewError(errors.code_for(e)) from None
        return slot

    def release_reserve(self, slot: Slot) -> None:
        """O áudio foi conferido: passa a contar só o tamanho dele."""
        if self._mine(slot):
            _unlink_plain(slot.reserve)

    def remove(self, slot: Slot) -> bool:
        """Apaga os arquivos da prévia. True se não sobrou nenhum; False se algum está em uso."""
        if not self._mine(slot):
            return False
        ok = _unlink_plain(slot.audio)
        for suffix in EXTRA_SUFFIXES:
            ok = _unlink_plain(slot.folder / f"{slot.audio.name}{suffix}") and ok
        prefix = slot.audio.name
        for entry in _scan(slot.folder):  # pedaços que sobraram de um áudio em pedaços cortado no meio
            if entry.name.startswith(prefix) and _FRAGMENT.fullmatch(entry.name[len(prefix) :]):
                ok = _unlink_plain(Path(entry.path)) and ok
        return _unlink_plain(slot.reserve) and ok

    def _mine(self, slot: Slot) -> bool:
        return (
            self._lock_fd is not None
            and slot.folder == self.owner_dir
            and _SLOT_NAME.fullmatch(slot.name) is not None
        )

    def usage(self) -> int:
        """Bytes que as prévias de todos os donos ocupam (ou têm reservados)."""
        return self._usage()

    def _usage(self) -> int:
        total = 0
        for entry in _scan(self.base):
            if not OWNER.fullmatch(entry.name):
                continue
            try:
                if not _plain_dir(entry.stat(follow_symlinks=False)):
                    continue
            except OSError:
                continue
            total += self._owner_usage(Path(entry.path))
        return total

    def _owner_usage(self, folder: Path) -> int:
        sizes: dict[str, int] = {}
        reserved: set[str] = set()
        other = 0
        for entry in _scan(folder):
            try:
                st = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if not _plain_file(st):
                continue
            m = SLOT_FILE.fullmatch(entry.name)
            if m is None:  # (os extras do yt-dlp também caem aqui: ocupam a pasta e contam)
                other += st.st_size  # não é de prévia, mas ocupa a pasta: conta
            elif m.group(2) == RESERVED:
                reserved.add(m.group(1))
            else:
                sizes[m.group(1)] = st.st_size
        slots = sizes.keys() | reserved
        return other + sum(max(sizes.get(s, 0), self._reserve if s in reserved else 0) for s in slots)

    # ───────────── sobras de quem já fechou ─────────────

    def clean_leftovers(self) -> None:
        """Apaga as prévias dos TrackPorts que fecharam sem limpar. Nunca espera a trava curta além do
        limite e nunca toca num dono que ainda está aberto."""
        with self._global() as got:
            if got:
                self._clean_locked()

    def _clean_locked(self) -> None:
        owners = set()
        for entry in _scan(self.base):
            m = OWNER_LOCK.fullmatch(entry.name)
            if m:
                owners.add(m.group(1))
        owners.discard(self._owner)
        for name in sorted(owners):
            self._clean_owner(name)

    def _clean_owner(self, name: str) -> None:
        """Só com a trava do dono na mão (ele fechou) e se ela ainda é o mesmo arquivo. Uma pasta de dono
        sem o arquivo da trava não é apagada: sem a trava, não dá para provar que ele fechou."""
        lock = self.base / f"{name}.trava"
        try:
            st = os.lstat(lock)
            if not _plain_file(st):
                return
            fd = os.open(lock, os.O_RDWR | _BINARY | _NOFOLLOW)
        except OSError:
            return
        if not filelock.try_lock(fd):
            os.close(fd)
            return
        try:
            removed = _same_file(os.fstat(fd), st) and _remove_owner_dir(self.base / name)
        except OSError:
            removed = False
        finally:
            filelock.release(fd)
        if removed:
            with contextlib.suppress(OSError):
                os.unlink(lock)

    @contextlib.contextmanager
    def _global(self) -> Iterator[bool]:
        """A trava curta entre TrackPorts. Entrega False se não veio em `lock_wait` segundos."""
        path = self.base / GLOBAL_LOCK
        try:
            st = os.lstat(path)
            if not _plain_file(st):
                yield False
                return
        except FileNotFoundError:
            pass
        except OSError:
            yield False
            return
        try:
            fd = filelock.open_lock(path)
        except OSError:
            yield False
            return
        try:
            deadline = time.monotonic() + self._lock_wait
            got = filelock.try_lock(fd)
            while not got and time.monotonic() < deadline:
                self._pause.wait(0.02)
                got = filelock.try_lock(fd)
            yield got
        finally:
            filelock.release(fd)
