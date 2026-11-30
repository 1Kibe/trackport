"""Troca do áudio de uma música que já está na biblioteca.

Isto pode destruir a música da pessoa, então a ordem é fixa e cada passo que muda alguma coisa tem
volta. O áudio novo é baixado e preparado inteiro numa pasta temporária; só depois o antigo é guardado e
os nomes são trocados, um a um, por substituição atômica (`os.replace`): quem olha um nome vê o arquivo
antigo inteiro ou o novo inteiro, nunca um pedaço.

Passos, com a trava da música (`songlock`) segurada em todos:
  1. baixar e converter o áudio novo numa pasta temporária própria dentro de "Todas as músicas";
  2. copiar para ele as tags do arquivo antigo (título, artista, álbum, faixa, capa, letra, códigos da
     origem...), trocar só a parte do áudio, tirar o ReplayGain antigo e medir o novo;
  3. (com as travas das pastas de playlist) achar as cópias do arquivo: "Todas as músicas" e cada pasta
     de playlist da biblioteca com o mesmo nome, só se for o mesmo arquivo (link físico) ou tiver o mesmo
     conteúdo. Nome igual com conteúdo diferente, link simbólico ou outra coisa não é tocado e volta em
     `kept`;
  4. guardar o antigo numa pasta de segurança `.trackport-old-<aleatório>` na raiz da biblioteca (link
     físico, ou cópia conferida), preparar ao lado de cada cópia o arquivo novo e o de desfazer (nomes
     ocultos `.part`) e só então trocar cada cópia, as playlists primeiro e "Todas as músicas" por último;
  5. qualquer erro no meio: todas as cópias já trocadas voltam ao áudio antigo (e são conferidas);
  6. só depois de tudo certo o antigo vai para a Lixeira. Se a Lixeira não existir ou falhar, a pasta de
     segurança fica, a troca não é desfeita e o resultado avisa (`backup_kept`);
  7. quem chamou guarda a escolha e a lista de músicas é relida (o nome do arquivo não muda).

A pasta de segurança nunca é apagada pelo programa: nem pela limpeza de temporários (o prefixo não é o
dos downloads), nem na abertura. A recuperação (`recover`) só restaura um original que
sumiu de "Todas as músicas", e nunca sobrescreve nada.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import secrets
import shutil
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path

from trackport import downloader, library, loudness, matcher, naming, origin, songlock
from trackport.models import Track
from trackport.utils import publish_new

BACKUP_PREFIX = ".trackport-old-"
STAGE_PREFIX = ".trackport-swap-"
UNDO_PREFIX = ".trackport-undo-"
MANIFEST = "manifest.json"
CHUNK = 1 << 20

MSG_IN_USE = "A música está em uso. Pare a música e tente de novo."
MSG_DOWNLOAD = "Não consegui baixar esse áudio. Tente de novo."
MSG_TAGS = "Não consegui preparar o novo áudio. Nada foi mudado."
MSG_CHANGED = "A música mudou durante a troca. Nada foi mudado; tente de novo."
MSG_FAILED = "Não consegui trocar o áudio. A música continua como estava."
MSG_BACKUP = "Não consegui guardar o áudio antigo. Nada foi mudado."
MSG_ROLLBACK = (
    "A troca falhou e não consegui voltar tudo ao áudio antigo. O áudio antigo está guardado na pasta de "
    "segurança da biblioteca."
)
MSG_BACKUP_KEPT = (
    "O áudio antigo ficou guardado na pasta de segurança da biblioteca "
    "(não consegui mandá-lo para a Lixeira)."
)


class SwapError(Exception):
    """A troca não aconteceu (ou foi desfeita). `code` é para a interface; `message` é para a pessoa."""

    def __init__(self, code: str, message: str, *, backup_kept: bool = False) -> None:
        super().__init__(message)
        self.code, self.message, self.backup_kept = code, message, backup_kept


class TrashUnavailable(Exception):
    """Não há como mandar um arquivo para a Lixeira."""


def send_to_trash(path: Path) -> None:
    """Manda uma pasta para a Lixeira do sistema. O projeto ainda não tem essa função (e não se apaga nada
    de forma permanente), então ela só avisa que não dá: a pasta de segurança fica onde está. Os testes
    substituem esta função; quando houver uma de verdade, é aqui que ela entra."""
    raise TrashUnavailable("a Lixeira não está disponível")


@dataclass
class Result:
    kept: list[dict] = field(default_factory=list)  # [{"playlist", "reason"}]: cópias que não foram tocadas
    playlists: list[str] = field(default_factory=list)  # pastas de playlist que receberam o áudio novo
    backup_kept: bool = False  # a pasta de segurança continua na biblioteca
    backup: str = ""  # o nome dela (nunca o caminho)
    message: str = ""


# ───────────── passos que mexem no disco (os testes injetam falhas aqui) ─────────────


def _replace(src: Path, dst: Path) -> None:
    os.replace(src, dst)


def _link(src: Path, dst: Path) -> None:
    os.link(src, dst)


def _copy(src: Path, dst: Path) -> None:
    shutil.copyfile(src, dst)


def _stage(src: Path, dest: Path, *, link: bool = True) -> None:
    """Põe em `dest` (um nome novo, que não pode existir) uma cópia de `src`: link físico onde dá (e `link`
    é verdadeiro) e, senão, cópia completa conferida pelo tamanho. Nunca deixa um pedaço: se falhar,
    `dest` não fica. Um `dest` que já existia nunca é tocado."""
    if os.path.lexists(dest):
        raise FileExistsError(dest)
    if link:
        try:
            _link(src, dest)
            return
        except FileExistsError:
            raise
        except OSError:
            pass
    try:
        _copy(src, dest)
        if dest.stat().st_size != src.stat().st_size:
            raise OSError("cópia incompleta")
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(dest)
        raise


def _hash(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            h.update(chunk)
    return h.hexdigest()


def _same_bytes(a: Path, b: Path) -> bool:
    if a.stat().st_size != b.stat().st_size:
        return False
    return _hash(a) == _hash(b)


def _same_file(a: Path, b: Path) -> bool:
    """O mesmo arquivo (link físico) ou conteúdo idêntico."""
    try:
        return os.path.samefile(a, b) or _same_bytes(a, b)
    except OSError:
        return False


def _signature(path: Path) -> tuple[int, int]:
    st = path.stat()
    return st.st_size, st.st_mtime_ns


# ───────────── a faixa a partir das tags ─────────────


def track_from_file(path: Path) -> Track:
    """A faixa descrita pelas tags do MP3 (título, artistas, álbum, códigos da origem). A duração é a da
    origem (tag própria); sem ela, 0 (desconhecida): a duração do áudio, que pode estar errado, não serve."""
    from mutagen.id3 import ID3

    from trackport import identity

    try:
        tags = ID3(path)
    except Exception:  # noqa: BLE001 — sem tags: vale o nome do arquivo
        tags = ID3()

    def text(key: str) -> str:
        frame = tags.get(key)
        return " ".join(str(x) for x in frame.text).strip() if frame is not None else ""

    title = text("TIT2") or path.stem
    artists = [str(a).strip() for a in tags["TPE1"].text if str(a).strip()] if "TPE1" in tags else []
    if not artists and " - " in title:
        artist, title = title.split(" - ", 1)
        artists = [artist.strip()]
    track_no = text("TRCK").split("/")[0].strip()
    found = origin.read_origin(tags) or {}
    try:
        duration = max(0, int(identity._frame(tags, identity.DURATION_TAG) or 0))
    except ValueError:
        duration = 0
    return Track(
        title=title,
        artists=artists or ["Desconhecido"],
        album=text("TALB"),
        duration=duration,
        track_no=int(track_no) if track_no.isdigit() else None,
        isrc=text("TSRC"),
        video_id=identity._frame(tags, identity.VIDEO_TAG),
        source=found.get("service", ""),
        source_id=found.get("id", ""),
        spotify_id=identity._frame(tags, identity.SPOTIFY_TAG),
    )


# ───────────── a troca ─────────────

FetchAudio = Callable[..., "tuple[Path | None, dict]"]


def run(
    root: Path,
    name: str,
    video_id: str,
    fetch_audio: FetchAudio,
    bitrate: str,
    on_progress: Callable[..., None] | None = None,
    should_cancel: Callable[[], bool] | None = None,
) -> Result:
    """Troca o áudio do arquivo `name` de "Todas as músicas" pelo do vídeo `video_id`. Levanta SwapError
    (nada mudou, ou tudo foi desfeito) ou downloader.Cancelled (nada mudou)."""
    root = Path(root)
    lib = library.all_songs_dir(root)
    old = lib / name
    _check_file(name, old)
    track = track_from_file(old)
    keys = sorted(
        {library.lock_key(lib, track), (library.lock_key(lib, track)[0], naming.name_key(old.stem))}
    )
    with contextlib.ExitStack() as stack:
        for key in keys:
            stack.enter_context(songlock.hold(key, should_cancel))
        return _run_locked(root, lib, name, old, video_id, fetch_audio, bitrate, on_progress, should_cancel)


def _check_file(name: str, path: Path) -> None:
    if Path(name).name != name or not name.lower().endswith(".mp3") or name.startswith("."):
        raise SwapError("not_found", "Música não encontrada.")
    if path.is_symlink() or not path.is_file():
        raise SwapError("not_found", "Música não encontrada.")


def _run_locked(root, lib, name, old, video_id, fetch_audio, bitrate, on_progress, should_cancel) -> Result:
    cancelled = should_cancel or (lambda: False)
    notify = on_progress or (lambda *a: None)
    _check_file(name, old)  # pode ter mudado enquanto esperava a trava
    track = replace(track_from_file(old), audio_id=video_id)
    before = _signature(old)
    work = Path(tempfile.mkdtemp(prefix=downloader.TMP_PREFIX, dir=lib))
    try:
        try:
            ready, info = fetch_audio(track, video_id, work, bitrate, notify, cancelled)
        except downloader.Cancelled:
            raise
        except Exception:  # noqa: BLE001 — a pessoa vê a mensagem curta, nunca o erro interno
            raise SwapError("download_failed", MSG_DOWNLOAD) from None
        if not ready or not Path(ready).is_file() or Path(ready).stat().st_size == 0:
            raise SwapError("download_failed", MSG_DOWNLOAD)
        ready = Path(ready)
        if cancelled():
            raise downloader.Cancelled
        try:
            _prepare(old, ready, track, video_id, info)
        except Exception:  # noqa: BLE001
            raise SwapError("tags_failed", MSG_TAGS) from None
        loudness.apply(ready)  # nunca levanta: sem ganho, a faixa fica sem ReplayGain
        return _swap_files(root, lib, name, old, ready, before)
    finally:
        downloader.remove_tmp(work)


def _prepare(old: Path, ready: Path, track: Track, video_id: str, info: dict) -> None:
    """Passo 2: as tags do antigo no novo, só o áudio atualizado e sem o ReplayGain antigo."""
    from mutagen.id3 import ID3, ID3NoHeaderError

    try:
        tags = ID3(old)
    except ID3NoHeaderError:
        tags = ID3()
    for desc in (loudness.GAIN_TAG, loudness.PEAK_TAG):
        tags.delall(f"TXXX:{desc}")
    direct = matcher.Candidate(video_id, "", "", 0, False, matcher.SURE, None, [])
    origin.write_audio(tags, downloader.audio_info(track, direct, info))
    tags.save(ready, v2_version=3, v23_sep=", ")


def _copies(root: Path, name: str, old: Path) -> tuple[list[tuple[str, Path]], list[dict]]:
    """As cópias de `name` nas playlists da biblioteca que são o mesmo arquivo, e as que ficam de fora."""
    targets: list[tuple[str, Path]] = []
    kept: list[dict] = []
    for folder in library.playlist_dirs(root):
        path = folder / name
        if not os.path.lexists(path):
            continue
        if path.is_symlink():
            kept.append({"playlist": folder.name, "reason": "symlink"})
        elif not path.is_file():
            kept.append({"playlist": folder.name, "reason": "not_file"})
        elif _same_file(old, path):
            targets.append((folder.name, path))
        else:
            kept.append({"playlist": folder.name, "reason": "different"})
    return targets, kept


def _swap_files(root: Path, lib: Path, name: str, old: Path, ready: Path, before) -> Result:
    folders = [f for f in library.playlist_dirs(root) if os.path.lexists(f / name)]
    with contextlib.ExitStack() as locks:
        for folder in sorted(folders, key=lambda f: naming.name_key(f.name)):
            locks.enter_context(library.playlist_lock(folder))
        _check_file(name, old)
        if (
            _signature(old) != before
        ):  # outra coisa mexeu no arquivo desde o começo: as tags copiadas são velhas
            raise SwapError("changed", MSG_CHANGED)
        targets, kept = _copies(root, name, old)
        order = [*targets, (library.ALL_SONGS, old)]  # as playlists primeiro, "Todas as músicas" por último
        try:
            backup = _make_backup(root, name, old, [label for label, _ in order])
        except Exception:  # noqa: BLE001
            raise SwapError("backup_failed", MSG_BACKUP) from None
        stamp = secrets.token_hex(4)
        new_files: list[Path] = []
        undo_files: list[Path] = []
        try:
            for i, (_, path) in enumerate(order):
                new_files.append(path.parent / f"{STAGE_PREFIX}{stamp}-{i}.part")
                _stage(ready, new_files[-1])
                undo_files.append(path.parent / f"{UNDO_PREFIX}{stamp}-{i}.part")
                _stage(backup / name, undo_files[-1])
        except Exception:  # noqa: BLE001 — nada foi trocado ainda
            _remove(new_files + undo_files)
            kept_backup = _dispose(backup)
            raise SwapError("failed", MSG_FAILED, backup_kept=kept_backup) from None
        _set_state(backup, "swapping")
        done: list[int] = []
        try:
            for i, (_, path) in enumerate(order):
                _replace(new_files[i], path)
                done.append(i)
        except Exception as e:  # noqa: BLE001
            problems = _rollback(order, done, undo_files, backup / name)
            _remove(new_files)  # os que não chegaram a ser usados
            if problems:
                _set_state(backup, "rollback_failed")
                raise SwapError("rollback_failed", MSG_ROLLBACK, backup_kept=True) from None
            _set_state(backup, "rolled_back")
            kept_backup = _dispose(backup)
            if isinstance(e, PermissionError) or getattr(e, "winerror", None) in (5, 32):
                raise SwapError("in_use", MSG_IN_USE, backup_kept=kept_backup) from None
            raise SwapError("failed", MSG_FAILED, backup_kept=kept_backup) from None
        _remove(undo_files)
        _set_state(backup, "swapped")
    kept_backup = _dispose(backup)
    return Result(
        kept=kept,
        playlists=[label for label, _ in targets],
        backup_kept=kept_backup,
        backup=backup.name if kept_backup else "",
        message=MSG_BACKUP_KEPT if kept_backup else "",
    )


def _rollback(order, done: list[int], undo_files: list[Path], backup_file: Path) -> list[str]:
    """Volta cada cópia já trocada ao áudio antigo e confere. Devolve o que não voltou."""
    problems: list[str] = []
    for i in reversed(done):
        label, path = order[i]
        try:
            _replace(undo_files[i], path)
            if not _same_bytes(path, backup_file):
                problems.append(label)
        except Exception:  # noqa: BLE001 — o arquivo de desfazer fica para a recuperação à mão
            problems.append(label)
    _remove([u for j, u in enumerate(undo_files) if j not in done])
    return problems


def _remove(paths: list[Path]) -> None:
    """Apaga só arquivos temporários que este programa criou (nomes `.part` ocultos)."""
    for p in paths:
        with contextlib.suppress(OSError):
            os.unlink(p)


def _dispose(backup: Path) -> bool:
    """Manda a pasta de segurança para a Lixeira. True se ela continua na biblioteca."""
    try:
        send_to_trash(backup)
    except Exception:  # noqa: BLE001 — sem Lixeira, ou ela falhou: a cópia de segurança fica
        return True
    return False


# ───────────── pasta de segurança ─────────────


def _make_backup(root: Path, name: str, old: Path, labels: list[str]) -> Path:
    """Guarda o antigo em `.trackport-old-<aleatório>/<nome>.mp3` (link físico ou cópia conferida) e o
    registro `manifest.json`. Se não deu, a pasta pela metade sai (o original nunca foi tocado)."""
    folder = Path(tempfile.mkdtemp(prefix=BACKUP_PREFIX, dir=root))
    try:
        kept = folder / name
        _stage(old, kept)
        if not (os.path.samefile(old, kept) or _same_bytes(old, kept)):
            raise OSError("cópia de segurança diferente do original")
        manifest = {
            "version": 1,
            "name": name,
            "size": kept.stat().st_size,
            "sha256": _hash(kept),
            "created_at": time.time(),
            "targets": labels,
            "state": "created",
        }
        library._write_atomic(folder / MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)  # só o que acabou de ser criado, sem o original
        raise
    return folder


def _set_state(backup: Path, state: str) -> None:
    with contextlib.suppress(OSError, ValueError):
        manifest = json.loads((backup / MANIFEST).read_text(encoding="utf-8"))
        manifest["state"] = state
        library._write_atomic(backup / MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))


# ───────────── recuperação na abertura ─────────────


def recover(root: Path) -> list[str]:
    """Se o programa parou no meio de uma troca, o áudio antigo continua nas pastas de segurança. Aqui só
    se restaura um original que SUMIU de "Todas as músicas", e só quando a cópia de segurança é claramente
    ele (mesmo tamanho e conteúdo do registro). Nunca sobrescreve um arquivo, nunca apaga uma pasta de
    segurança. Devolve os nomes restaurados."""
    root = Path(root)
    lib = library.all_songs_dir(root)
    restored: list[str] = []
    try:
        entries = sorted(root.iterdir())
    except OSError:
        return restored
    for folder in entries:
        if not folder.name.startswith(BACKUP_PREFIX) or folder.is_symlink() or not folder.is_dir():
            continue
        try:
            manifest = json.loads((folder / MANIFEST).read_text(encoding="utf-8"))
            name = manifest["name"]
            if not isinstance(name, str) or Path(name).name != name or not name.lower().endswith(".mp3"):
                continue
            kept, target = folder / name, lib / name
            if os.path.lexists(target) or kept.is_symlink() or not kept.is_file():
                continue
            if kept.stat().st_size != manifest.get("size") or _hash(kept) != manifest.get("sha256"):
                continue
            lib.mkdir(parents=True, exist_ok=True)
            stage = lib / f"{UNDO_PREFIX}{secrets.token_hex(4)}.part"
            _stage(kept, stage, link=False)  # cópia de verdade: a de segurança nunca é alterada
            try:
                if publish_new(stage, target):
                    restored.append(name)
            finally:
                _remove([stage])
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return restored
