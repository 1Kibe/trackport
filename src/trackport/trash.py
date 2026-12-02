"""Mandar para a Lixeira do sistema sem nunca apagar de vez.

Algumas chamadas do sistema apagam de vez, sem avisar, o que não cabe na Lixeira (no Windows: caminho
longo demais, arquivo maior que a Lixeira, disco sem Lixeira). Por isso, cada envio segue três passos:

1. Recusar antes de tentar o que não dá para garantir: sistema sem Lixeira conhecida (Android, outros),
   disco que não é NTFS no Windows, item em outro disco, link simbólico ou junção, caminho com 260
   caracteres ou mais no Windows (também dentro da Lixeira), item maior que metade da Lixeira e Lixeira
   que apaga de vez (`NukeOnDelete`).
2. Criar, numa pasta de segurança da biblioteca (mesmo disco), um link físico de cada arquivo do item e
   anotar quantos links ele passa a ter. Um link físico é o mesmo arquivo com outro nome: não ocupa espaço.
   Um registro (`manifesto.json`) diz de onde veio cada link, para a recuperação na próxima abertura.
3. Mandar para a Lixeira e conferir. Na Lixeira, o arquivo só muda de nome e continua com os mesmos links.
   Se algum perdeu um link, foi apagado de vez: ele volta para o lugar de origem pelo link de segurança
   (nunca por cima de outro arquivo) e o envio termina em erro. Só então os links de segurança saem, e um
   link só sai se o arquivo ainda tiver outro: o último nunca é apagado.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import stat
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

SAFETY_DIR = ".trackport-lixeira"  # na raiz da biblioteca: o mesmo disco das playlists
MANIFEST = "manifesto.json"
VERSION = 1
MAX_PATH = 260  # no Windows, a partir daqui a Lixeira apaga de vez sem avisar
# o que o caminho ganha dentro da Lixeira do Windows: "C:\$Recycle.Bin\<SID do usuário>\$R0ABC12\" (folgado)
BIN_PREFIX = 80
_REPARSE = 0x400  # FILE_ATTRIBUTE_REPARSE_POINT: link simbólico, junção, arquivo de nuvem

UNSUPPORTED = "trash_unsupported"
OTHER_DISK = "trash_other_disk"
LINK = "trash_link"
PATH_TOO_LONG = "trash_path_too_long"
TOO_BIG = "trash_too_big"
NUKE = "trash_nuke"
NO_SAFETY = "trash_no_safety"
FAILED = "trash_failed"
PARTIAL = "trash_partial"
DELETED = "trash_deleted"

MESSAGES = {
    UNSUPPORTED: "Não dá para garantir a Lixeira neste sistema ou neste disco. Nada foi removido.",
    OTHER_DISK: "Há arquivos em outro disco. O TrackPort só manda para a Lixeira o que está no disco da "
    "biblioteca. Nada foi removido.",
    LINK: "A pasta tem atalhos (links simbólicos ou junções). O TrackPort não os manda para a Lixeira. "
    "Nada foi removido.",
    PATH_TOO_LONG: "Há nomes de pastas ou arquivos longos demais para a Lixeira do Windows. "
    "Nada foi removido.",
    TOO_BIG: "Os arquivos são grandes demais para a Lixeira deste disco. Nada foi removido.",
    NUKE: "A Lixeira deste disco está configurada para apagar de vez. Nada foi removido.",
    NO_SAFETY: "Não consegui preparar a cópia de segurança antes de mandar para a Lixeira. "
    "Nada foi removido.",
    FAILED: "A Lixeira não aceitou os arquivos agora. Eles podem estar em uso. Nada foi removido.",
    PARTIAL: "Só uma parte foi para a Lixeira: um arquivo pode estar em uso. O resto continua no lugar.",
    DELETED: "O sistema apagou arquivos de vez em vez de mandá-los para a Lixeira. O TrackPort os trouxe "
    "de volta e parou.",
}


class TrashError(Exception):
    """O envio não terminou. `restored`: arquivos que o sistema apagou de vez e voltaram ao lugar; `kept`: os
    que só existem na pasta de segurança (não deu para voltar sem gravar por cima de outro arquivo)."""

    def __init__(self, code: str, message: str | None = None, *, restored: int = 0, kept: int = 0) -> None:
        super().__init__(message or MESSAGES[code])
        self.code = code
        self.message = message or MESSAGES[code]
        self.restored = restored
        self.kept = kept


@dataclass(frozen=True)
class Volume:
    """O que o Windows diz da Lixeira do disco."""

    fs: str  # sistema de arquivos ("NTFS", "exFAT"...)
    capacity: int | None  # bytes que a Lixeira do disco aceita; None se não há limite conhecido
    nuke: bool  # a Lixeira desse disco apaga de vez


@dataclass(frozen=True)
class Recovery:
    """O que a abertura fez com as sobras de um envio interrompido."""

    restored: int = 0  # voltaram para o lugar de origem (o sistema tinha apagado de vez)
    kept: int = 0  # continuam só na pasta de segurança
    cleaned: int = 0  # links extras tirados (o arquivo continua no lugar ou na Lixeira)


# ───────────── o sistema ─────────────


class _System:
    def __init__(self, kind: str, volume: Callable[[Path], Volume] | None = None) -> None:
        self.kind = kind
        self._volume = volume

    def volume(self, path: Path) -> Volume:
        if self._volume is None:
            return Volume("", None, False)
        return self._volume(path)


def _is_android() -> bool:
    return sys.platform == "android" or hasattr(sys, "getandroidapilevel") or "ANDROID_ROOT" in os.environ


def default_system() -> _System:
    """ "windows" (com as conferências do disco), "posix" (macOS e Linux) ou "unsupported"."""
    if _is_android():
        return _System("unsupported")
    if sys.platform == "win32":
        return _System("windows", windows_volume)
    if sys.platform == "darwin" or sys.platform.startswith("linux"):
        return _System("posix")
    return _System("unsupported")


def default_send(path: str) -> None:
    from send2trash import send2trash  # só quando manda de verdade: os testes nunca chegam aqui

    send2trash(path)


def windows_volume(path: Path) -> Volume:
    """Lê do Windows o sistema de arquivos e a Lixeira do disco de `path`. TrashError se não der para saber
    (sem a chave da Lixeira, sem permissão) ou se a Lixeira foi desligada por política."""
    import ctypes
    import winreg
    from ctypes import wintypes

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.GetVolumePathNameW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD]
    k32.GetVolumeNameForVolumeMountPointW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD]
    k32.GetVolumeInformationW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.LPWSTR,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
        wintypes.LPWSTR,
        wintypes.DWORD,
    ]
    mount = ctypes.create_unicode_buffer(1024)
    guid = ctypes.create_unicode_buffer(1024)
    fs = ctypes.create_unicode_buffer(64)
    if not k32.GetVolumePathNameW(os.path.abspath(path), mount, 1024):
        raise TrashError(UNSUPPORTED)
    if not k32.GetVolumeInformationW(mount.value, None, 0, None, None, None, fs, 64):
        raise TrashError(UNSUPPORTED)
    if not k32.GetVolumeNameForVolumeMountPointW(mount.value, guid, 1024):
        raise TrashError(UNSUPPORTED)
    volume_id = _volume_key(guid.value)
    if not volume_id:
        raise TrashError(UNSUPPORTED)

    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        with contextlib.suppress(OSError):
            policy = r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer"
            with winreg.OpenKey(hive, policy) as key:
                if winreg.QueryValueEx(key, "NoRecycleFiles")[0] == 1:
                    raise TrashError(UNSUPPORTED)

    base = r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, base) as volumes:
            index = 0
            while True:
                name = winreg.EnumKey(volumes, index)
                index += 1
                if name.casefold() != volume_id:
                    continue
                with winreg.OpenKey(volumes, name) as key:
                    capacity = winreg.QueryValueEx(key, "MaxCapacity")[0]
                    nuke = winreg.QueryValueEx(key, "NukeOnDelete")[0]
                break
    except OSError:  # sem a chave deste disco (ou sem os valores): não dá para garantir
        raise TrashError(UNSUPPORTED) from None
    if not isinstance(capacity, int) or not isinstance(nuke, int) or capacity <= 0:
        raise TrashError(UNSUPPORTED)
    return Volume(fs.value, capacity * 1024 * 1024, nuke == 1)


def _volume_key(name: str) -> str:
    """A chave da Lixeira no registro: o GUID do disco, entre chaves e em minúsculas ("" se não há)."""
    start, end = name.find("{"), name.find("}")
    return name[start : end + 1].casefold() if 0 <= start < end else ""


# ───────────── arquivos ─────────────


def _device(path: Path) -> int:
    return os.lstat(path).st_dev


def _link(src: Path, dst: Path) -> None:
    os.link(src, dst)  # `src` é sempre um arquivo comum: os links simbólicos já foram recusados


def _is_link(st: os.stat_result) -> bool:
    return stat.S_ISLNK(st.st_mode) or bool(getattr(st, "st_file_attributes", 0) & _REPARSE)


def _sync_dir(path: Path) -> None:
    if os.name == "nt":
        return
    with contextlib.suppress(OSError):
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _write_new(path: Path, text: str) -> None:
    """Grava um arquivo novo (nunca por cima) e força para o disco."""
    with open(path, "x", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    _sync_dir(path.parent)


@dataclass(frozen=True)
class _File:
    rel: str  # caminho dentro do item ("" se o item é o próprio arquivo), sempre com "/"
    path: Path
    size: int


class Trash:
    """A Lixeira da biblioteca `root`. `send(caminho)` manda para a Lixeira do sistema; `system` diz que
    sistema é esse (os testes passam um de mentira, junto com `send`)."""

    def __init__(self, root: Path, *, send: Callable[[str], None] | None = None, system=None) -> None:
        self.root = Path(root)
        self._send = send or default_send
        self._system = system or default_system()

    @property
    def supported(self) -> bool:
        """Este sistema tem uma Lixeira que o TrackPort sabe usar (no Android, por exemplo, não)."""
        return self._system.kind != "unsupported"

    @property
    def safety(self) -> Path:
        return self.root / SAFETY_DIR

    # conferências

    def _scan(self, item: Path) -> tuple[list[_File], list[str]]:
        """(os arquivos do item, as pastas dentro dele). TrashError com o motivo se algo não dá para
        garantir: link, junção, arquivo especial ou outro disco."""
        device = _device(self.root)
        st = os.lstat(item)
        if _is_link(st):
            raise TrashError(LINK)
        if _device(item) != device:
            raise TrashError(OTHER_DISK)
        if stat.S_ISREG(st.st_mode):
            return [_File("", item, st.st_size)], []
        if not stat.S_ISDIR(st.st_mode):
            raise TrashError(UNSUPPORTED)
        found: list[_File] = []
        dirs: list[str] = []
        stack = [(item, "")]
        while stack:
            folder, rel = stack.pop()
            with os.scandir(folder) as entries:
                for entry in entries:
                    path = Path(entry.path)
                    inner = f"{rel}/{entry.name}" if rel else entry.name
                    est = entry.stat(follow_symlinks=False)
                    if _is_link(est):
                        raise TrashError(LINK)
                    if _device(path) != device:
                        raise TrashError(OTHER_DISK)
                    if stat.S_ISDIR(est.st_mode):
                        dirs.append(inner)
                        stack.append((path, inner))
                    elif stat.S_ISREG(est.st_mode):
                        found.append(_File(inner, path, est.st_size))
                    else:
                        raise TrashError(UNSUPPORTED)
        return found, dirs

    def _check_one(self, item: Path) -> list[_File]:
        kind = self._system.kind
        if kind not in ("windows", "posix"):
            raise TrashError(UNSUPPORTED)
        try:
            found, dirs = self._scan(item)
        except TrashError:
            raise
        except OSError:
            raise TrashError(FAILED) from None
        if kind == "windows":
            try:
                volume = self._system.volume(item)
            except TrashError:
                raise
            except Exception:  # noqa: BLE001 — erro do Windows ao ler o disco: não dá para garantir
                raise TrashError(UNSUPPORTED) from None
            if volume.fs.upper() != "NTFS":
                raise TrashError(UNSUPPORTED)
            if volume.nuke:
                raise TrashError(NUKE)
            inner = [f.rel for f in found if f.rel] + dirs
            paths = [os.path.abspath(item), *(os.path.abspath(item / r) for r in inner)]
            if any(len(p) >= MAX_PATH for p in paths) or any(BIN_PREFIX + len(r) >= MAX_PATH for r in inner):
                raise TrashError(PATH_TOO_LONG)
            if volume.capacity is not None and sum(f.size for f in found) > volume.capacity // 2:
                raise TrashError(TOO_BIG)
        return found

    def check(self, items: list[Path]) -> None:
        """Confere, sem mudar nada, se todos os itens podem ir para a Lixeira com garantia."""
        for item in items:
            self._check_one(Path(item))

    # envio

    def _safety_dir(self) -> Path:
        safety = self.safety
        try:
            if os.path.lexists(safety):
                st = os.lstat(safety)
                if _is_link(st) or not stat.S_ISDIR(st.st_mode):
                    raise TrashError(NO_SAFETY)
            else:
                safety.mkdir()
            if _device(safety) != _device(self.root):
                raise TrashError(NO_SAFETY)
            folder = safety / f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}"
            folder.mkdir()
        except TrashError:
            raise
        except OSError:
            raise TrashError(NO_SAFETY) from None
        return folder

    def _rel(self, item: Path) -> str:
        return PurePosixPath(*Path(os.path.relpath(item, self.root)).parts).as_posix()

    def send(self, item: Path) -> None:
        """Manda `item` (arquivo ou pasta inteira) para a Lixeira, com a garantia descrita no começo.
        TrashError se não foi: com FAILED e com as recusas, nada mudou; com PARTIAL, parte foi e nada foi
        apagado de vez; com DELETED, o que o sistema apagou voltou (ou ficou na pasta de segurança)."""
        item = Path(item)
        found = self._check_one(item)
        folder = self._safety_dir()
        entries = []
        try:
            # um link de segurança por arquivo: dois nomes do mesmo arquivo (link físico dentro do próprio
            # item) dividem o link e a contagem esperada
            first: dict[tuple[int, int], dict] = {}
            for n, f in enumerate(found):
                st = os.lstat(f.path)
                same = first.get((st.st_dev, st.st_ino))
                if same is None:
                    same = first[(st.st_dev, st.st_ino)] = {"link": f"{n:06d}", "nlink": st.st_nlink + 1}
                entries.append({"path": f.rel, **same})
            record = {"version": VERSION, "item": self._rel(item), "files": entries}
            _write_new(folder / MANIFEST, json.dumps(record, ensure_ascii=False))
            for f, entry in zip(found, entries, strict=True):
                link = folder / entry["link"]
                if not os.path.lexists(link):
                    _link(f.path, link)
                elif not _same(f.path, link):
                    raise OSError("o arquivo mudou")
                if os.lstat(link).st_nlink != entry["nlink"]:  # mudou no meio: outro programa mexeu
                    raise OSError("o arquivo mudou")
            again, _ = self._scan(item)
            if sorted(f.rel for f in again) != sorted(f.rel for f in found):  # entrou ou saiu um arquivo
                raise OSError("a pasta mudou")
        except (OSError, ValueError, TrashError):
            self._drop(folder, entries, item)
            raise TrashError(NO_SAFETY) from None

        try:
            self._send(str(item))
            error = None
        except Exception as e:  # noqa: BLE001 — o motivo do sistema não interessa: o que vale é a conferência
            error = e
        moved, still, restored, lost = self._verify(folder, item, entries)
        kept = self._drop(folder, entries, item)  # o que existe em outro lugar não fica guardado
        if restored or lost:
            raise TrashError(DELETED, restored=restored, kept=kept)
        if error is not None or still:
            raise TrashError(PARTIAL if moved else FAILED)

    def _verify(self, folder: Path, item: Path, entries: list[dict]) -> tuple[int, int, int, int]:
        """(foram para a Lixeira, continuam no lugar, voltaram, apagados de vez sem poder voltar)."""
        moved = still = restored = lost = 0
        for entry in entries:
            link = folder / entry["link"]
            original = item / entry["path"] if entry["path"] else item
            try:
                links = os.lstat(link).st_nlink
            except OSError:
                lost += 1  # não deveria acontecer; o registro fica para a abertura
                continue
            if _same(original, link):
                still += 1
            elif links >= entry["nlink"]:
                moved += 1
            elif _put_back(link, original, self.root, drop=False):  # o link sai em _drop, depois de todos
                restored += 1
            else:
                lost += 1
        return moved, still, restored, lost

    def _drop(self, folder: Path, entries: list[dict], item: Path) -> int:
        """Tira os links de segurança cujo arquivo ainda tem outro link; o que sobrar fica com o registro.
        Quantos ficaram."""
        left = 0
        for entry in entries:
            link = folder / entry["link"]
            if not os.path.lexists(link):
                continue
            if not _unlink_extra(link):
                left += 1
        if not left:
            with contextlib.suppress(OSError):
                (folder / MANIFEST).unlink()
            _rmdir(folder)
            _rmdir(self.safety)
        return left

    # abertura

    def recover(self) -> Recovery:
        """Na abertura: resolve as sobras de um envio interrompido. Link de um arquivo que ainda existe em
        outro lugar (no lugar de origem ou na Lixeira) sai; arquivo que só existe aqui volta para o lugar
        de origem, se estiver livre; o resto fica guardado e é contado em `kept`."""
        safety = self.safety
        try:
            st = os.lstat(safety)
        except OSError:
            return Recovery()
        if _is_link(st) or not stat.S_ISDIR(st.st_mode):
            return Recovery()
        restored = kept = cleaned = 0
        for folder in sorted(p for p in safety.iterdir() if p.is_dir() and not p.is_symlink()):
            manifest = _load(folder / MANIFEST)
            known: dict[str, list[Path]] = {}  # um link pode ser de dois nomes do mesmo arquivo
            if manifest is not None:
                item = self._inside(manifest["item"])
                for entry in manifest["files"]:
                    target = self._inside_of(item, entry["path"]) if item is not None else None
                    if target is not None:
                        known.setdefault(entry["link"], []).append(target)
            for path in sorted(folder.iterdir()):
                if path.name == MANIFEST:
                    continue
                if path.is_symlink() or not path.is_file():
                    kept += 1
                    continue
                if _unlink_extra(path):
                    cleaned += 1
                    continue
                back = sum(_put_back(path, t, self.root, drop=False) for t in known.get(path.name, []))
                if back:
                    restored += back
                    _unlink_extra(path)
                else:
                    kept += 1
            if all(p.name == MANIFEST for p in folder.iterdir()):
                with contextlib.suppress(OSError):
                    (folder / MANIFEST).unlink()
                _rmdir(folder)
        for path in safety.iterdir() if safety.is_dir() else []:
            if path.is_file() or path.is_symlink():
                kept += 1  # solto, fora de um envio: fica
        _rmdir(safety)
        return Recovery(restored, kept, cleaned)

    def _inside(self, rel: object) -> Path | None:
        """O caminho do registro dentro da biblioteca, ou None se sairia dela."""
        if not isinstance(rel, str) or not rel or "\\" in rel:
            return None
        parts = PurePosixPath(rel).parts
        if PurePosixPath(rel).is_absolute() or any(p in ("", ".", "..") for p in parts) or ":" in rel:
            return None
        return self.root.joinpath(*parts)

    def _inside_of(self, item: Path, rel: object) -> Path | None:
        if rel == "":
            return item
        if not isinstance(rel, str) or "\\" in rel or ":" in rel:
            return None
        parts = PurePosixPath(rel).parts
        if PurePosixPath(rel).is_absolute() or any(p in ("", ".", "..") for p in parts):
            return None
        return item.joinpath(*parts)


def _same(a: Path, b: Path) -> bool:
    try:
        return os.path.samefile(a, b) and not os.path.islink(a)
    except OSError:
        return False


def _put_back(link: Path, original: Path, root: Path, *, drop: bool = True) -> bool:
    """O arquivo que só existe no link de segurança volta ao lugar de origem, sem gravar por cima de nada e
    sem passar por um link dentro da biblioteca `root`. Com `drop`, o link de segurança sai depois (sem ele,
    o mesmo link ainda pode voltar para outro nome)."""
    if os.path.lexists(original):
        return False
    try:
        parent = original.parent
        for p in [parent, *parent.parents]:
            if p == root or root not in p.parents:
                break
            if os.path.lexists(p) and _is_link(os.lstat(p)):
                return False
        parent.mkdir(parents=True, exist_ok=True)
        _link(link, original)
    except OSError:
        return False
    if drop:
        _unlink_extra(link)
    return True


def _unlink_extra(link: Path) -> bool:
    """Tira o link só se o arquivo tem outro (nunca o último). True se saiu."""
    try:
        if os.lstat(link).st_nlink < 2:
            return False
        os.unlink(link)
    except OSError:
        return False
    return True


def _rmdir(path: Path) -> None:
    """Tira a pasta só se estiver vazia."""
    with contextlib.suppress(OSError):
        path.rmdir()


def _load(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or data.get("version") != VERSION:
        return None
    if not isinstance(data.get("files"), list):
        return None
    files = [
        f
        for f in data["files"]
        if isinstance(f, dict) and isinstance(f.get("link"), str) and isinstance(f.get("path"), str)
    ]
    return {"item": data.get("item"), "files": files}
