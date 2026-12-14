"""Troca do áudio de uma música que já está na biblioteca.

Isto pode destruir a música da pessoa, então a ordem é fixa e cada passo que muda alguma coisa tem
volta. O áudio novo é baixado e preparado inteiro numa pasta temporária; só depois o antigo é guardado e
os nomes são trocados, um a um, por substituição atômica (`os.replace`): quem olha um nome vê o arquivo
antigo inteiro ou o novo inteiro, nunca um pedaço.

Passos, com a trava da música (`songlock`) segurada em todos:
  0. a recuperação de uma troca interrompida antes (`ensure_recovered`) já terminou nesta biblioteca;
  1. baixar e converter o áudio novo numa pasta temporária própria dentro de "Todas as músicas", e
     conferir se ele abre e não é mais curto que o original (os hashes só provam que as cópias são iguais);
  2. copiar para ele as tags do arquivo antigo (título, artista, álbum, faixa, capa, letra, códigos da
     origem...), trocar só a parte do áudio, tirar o ReplayGain antigo, medir o novo e forçá-lo para o
     disco (as cópias completas do passo 4 também);
  3. (com as travas das pastas de playlist) achar as cópias do arquivo: "Todas as músicas" e cada pasta
     de playlist da biblioteca com o mesmo nome, só se for o mesmo arquivo (link físico) ou tiver o mesmo
     conteúdo. Nome igual com conteúdo diferente, link simbólico ou outra coisa não é tocado e volta em
     `kept`;
  4. guardar o antigo em `.trackport-audios-antigos/<AAAAMMDD-HHMMSS>-<aleatório>/` na raiz da biblioteca
     (link físico, ou cópia conferida), com o `manifest.json`; preparar ao lado de cada cópia o arquivo
     novo e o de desfazer (nomes ocultos `.part`); gravar no manifesto, em disco, tudo que a recuperação
     precisa (SHA-256 do antigo e do novo, as pastas exatas, o carimbo dos `.part`) e só então trocar cada
     cópia, as playlists primeiro e "Todas as músicas" por último. Se o manifesto não pôde ser gravado,
     nada é trocado;
  5. qualquer erro no meio: todas as cópias já trocadas voltam ao áudio antigo (e são conferidas);
  6. com tudo certo: marca a troca como concluída (arquivo `concluida` e estado `swapped` no manifesto) e
     APAGA o áudio antigo de vez (`_cleanup`), sem Lixeira, mas só depois de forçar as pastas para o disco
     e se tudo for conferido de novo com as travas ainda seguradas: a marca está em disco, TODA cópia
     registrada existe, é um arquivo comum e tem exatamente o SHA-256 do áudio novo, nenhuma é o mesmo
     arquivo da cópia de segurança, e a cópia de segurança ainda tem o SHA-256 do antigo. Qualquer dúvida:
     nada é apagado e o resultado traz `backup_kept`. Apagar nunca desfaz uma troca que deu certo;
  7. quem chamou guarda a escolha e a lista de músicas é relida (o nome do arquivo não muda).

Só são apagados os arquivos exatos que a troca criou na subpasta (o MP3 primeiro; depois o manifesto e a
marca), e só se forem arquivos comuns e a subpasta não tiver mais nada; depois `rmdir` da subpasta e, se
ficar vazia, da pasta `.trackport-audios-antigos`. Nada de `rmtree` nem de curinga (só a subpasta
recém-criada sai inteira, se guardar o antigo falhar antes da troca). Depois de uma volta
verificada (todas as cópias com o áudio ANTIGO), a cópia de segurança também sai, com as mesmas conferências
e o SHA-256 antigo como esperado; ela nunca é a última cópia do áudio antigo. Se algo falhar (arquivo em uso
no Windows, por exemplo), a subpasta fica e a próxima abertura tenta de novo.

Recuperação (`recover`), antes de qualquer download, troca ou sincronização da biblioteca (na abertura e
quando a pasta das músicas muda): só DESFAZ uma troca que NÃO terminou (estado `swapping` ou
`rollback_failed`, sem a marca `concluida`). Trocas `created`, `swapped` e `rolled_back` nunca são
restauradas: uma música apagada depois de uma troca concluída não volta. Cada cópia registrada só é
restaurada se continua sendo um arquivo comum (nunca link simbólico) cujo SHA-256 é exatamente o do áudio
NOVO daquela troca; antes de trocar, faz uma cópia conferida do antigo ao lado. Cópia que sumiu não é
recriada; conteúdo diferente não é tocado. Se TODAS as cópias registradas têm o áudio novo, a troca tinha
terminado (a queda foi só antes da marca) e é marcada como concluída. Tudo que vem do manifesto é validado
(nomes simples, pastas reais da biblioteca) e a recuperação pode rodar de novo depois de falhar em
qualquer ponto. Também termina a limpeza que parou no meio, repetindo todas as conferências.
"""

from __future__ import annotations

import contextlib
import errno
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path

from trackport import downloader, library, loudness, matcher, naming, origin, songlock, tagger
from trackport.models import Track

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

log = logging.getLogger("trackport.swap")

BACKUP_DIR = ".trackport-audios-antigos"  # pasta única com uma subpasta por troca
DONE_MARK = "concluida"  # arquivo gravado na subpasta quando a troca terminou
MANIFEST_VERSION = 2
STAGE_PREFIX = ".trackport-swap-"
UNDO_PREFIX = ".trackport-undo-"
MANIFEST = "manifest.json"
SHORT_SECONDS = 3  # quanto o MP3 novo pode ser mais curto que o original (vídeo ou faixa)
CHUNK = 1 << 20

MSG_IN_USE = "A música está em uso. Pare a música e tente de novo."
MSG_DOWNLOAD = "Não consegui baixar esse áudio. Tente de novo."
MSG_PREVIEW = "O SoundCloud só deu a prévia de 30 s desse áudio. Nada foi mudado; escolha outro."
MSG_INCOMPLETE = "O áudio novo veio incompleto. Nada foi mudado; tente de novo ou escolha outro."
MSG_TAGS = "Não consegui preparar o novo áudio. Nada foi mudado."
MSG_CHANGED = "A música mudou durante a troca. Nada foi mudado; tente de novo."
MSG_FAILED = "Não consegui trocar o áudio. A música continua como estava."
MSG_BACKUP = "Não consegui guardar o áudio antigo. Nada foi mudado."
MSG_ROLLBACK = (
    "A troca falhou e não consegui voltar tudo ao áudio antigo. O áudio antigo está guardado na pasta de "
    "áudios antigos da biblioteca."
)
MSG_BACKUP_KEPT = (
    "Não consegui apagar o áudio antigo com segurança: ele ficou guardado na pasta de áudios antigos da "
    "biblioteca."
)


class SwapError(Exception):
    """A troca não aconteceu (ou foi desfeita). `code` é para a interface; `message` é para a pessoa."""

    def __init__(self, code: str, message: str, *, backup_kept: bool = False) -> None:
        super().__init__(message)
        self.code, self.message, self.backup_kept = code, message, backup_kept


@dataclass
class Result:
    kept: list[dict] = field(default_factory=list)  # [{"playlist", "reason"}]: cópias que não foram tocadas
    playlists: list[str] = field(default_factory=list)  # pastas de playlist que receberam o áudio novo
    backup_kept: bool = (
        False  # o áudio antigo NÃO foi apagado (algo não pôde ser conferido) e continua guardado
    )
    backup: str = ""  # o nome da subpasta dele (nunca o caminho)
    message: str = ""


# ───────────── passos que mexem no disco (os testes injetam falhas aqui) ─────────────


def _replace(src: Path, dst: Path) -> None:
    os.replace(src, dst)


def _link(src: Path, dst: Path) -> None:
    os.link(src, dst)


def _copy(src: Path, dst: Path) -> None:
    shutil.copyfile(src, dst)


def _sync_fd(fd: int) -> None:
    """Força para o disco. No macOS, o fsync comum pode parar na memória do próprio disco."""
    full = getattr(fcntl, "F_FULLFSYNC", None)
    if full is not None:
        try:
            fcntl.fcntl(fd, full)
            return
        except OSError:  # nem todo disco aceita
            pass
    os.fsync(fd)


def _sync_file(path: Path) -> None:
    with open(path, "r+b") as f:  # o Windows só aceita num arquivo aberto para escrita
        _sync_fd(f.fileno())


def _sync_dir(path: Path) -> None:
    """Força os nomes da pasta para o disco. Onde isso não existe (Windows, alguns discos), não é erro."""
    if os.name == "nt":
        return
    fd = os.open(path, os.O_RDONLY)
    try:
        _sync_fd(fd)
    except OSError as e:
        if e.errno not in (errno.EINVAL, errno.ENOTSUP):
            raise
    finally:
        os.close(fd)


def _stage(src: Path, dest: Path, *, link: bool = True) -> None:
    """Põe em `dest` (um nome novo, que não pode existir) uma cópia de `src`: link físico onde dá (e `link`
    é verdadeiro) e, senão, cópia completa, conferida pelo tamanho e já gravada no disco. Nunca deixa um
    pedaço: se falhar, `dest` não fica. Um `dest` que já existia nunca é tocado."""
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
        _sync_file(dest)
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


def _signature(path: Path) -> tuple[int, int, str]:
    """Tamanho, data em ns e conteúdo (hash) do arquivo. Só tamanho e data deixam passar uma regravação
    no mesmo instante do relógio do sistema (ou com a data restaurada); o hash pega essa."""
    st = path.stat()
    digest = hashlib.blake2b()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return st.st_size, st.st_mtime_ns, digest.hexdigest()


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
    # o ID3v2.3 guarda vários artistas num texto só, com ", "; separados, a comparação acha o canal de cada um
    names = [n for value in tags["TPE1"].text for n in str(value).split(", ")] if "TPE1" in tags else []
    artists = [n.strip() for n in names if n.strip()]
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
    *,
    slots=None,
    kind: str = "review",
    wait: bool = True,
    on_hold: Callable[[], None] | None = None,
) -> Result:
    """Troca o áudio do arquivo `name` de "Todas as músicas" pelo áudio `video_id` (vídeo do YouTube ou
    `artista/faixa` do SoundCloud). Levanta SwapError
    (nada mudou, ou tudo foi desfeito) ou downloader.Cancelled (nada mudou).

    A vaga de download (`slots`) e as travas da música são pegas juntas, sem esperar uma segurando a outra.
    Com `wait=False`, uma música ocupada levanta songlock.Busy (nada mudou, a vaga volta). `on_hold` avisa
    que a vaga e as travas já estão na mão."""
    root = Path(root)
    ensure_recovered(root)
    lib = library.all_songs_dir(root)
    old = lib / name
    _check_file(name, old)
    track = track_from_file(old)
    keys = _lock_keys(lib, track, name)
    with songlock.hold_all(
        keys, slots=slots, kind=kind, should_cancel=should_cancel, wait=wait, on_hold=on_hold
    ):
        return _run_locked(root, lib, name, old, video_id, fetch_audio, bitrate, on_progress, should_cancel)


def _lock_keys(lib: Path, track: Track | None, name: str) -> list:
    """As chaves de `songlock` de uma música: a do nome base e a do nome do arquivo, em ordem fixa. Sem a
    faixa (o MP3 antigo já foi apagado), só a do nome do arquivo."""
    keys = {library.name_lock_key(lib, name)}
    if track is not None:
        keys.add(library.lock_key(lib, track))
    return sorted(keys)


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
    try:
        with _parent_lock:  # antes de baixar: se a pasta dos antigos não presta, nada muda
            _backup_parent(root, create=False)
    except OSError:
        raise SwapError("backup_failed", MSG_BACKUP) from None
    work = Path(tempfile.mkdtemp(prefix=downloader.TMP_PREFIX, dir=lib))
    try:
        try:
            ready, info = fetch_audio(track, video_id, work, bitrate, notify, cancelled)
        except downloader.Cancelled:
            raise
        except downloader.PreviewOnly:
            raise SwapError("preview_only", MSG_PREVIEW) from None
        except Exception:  # noqa: BLE001 — a pessoa vê a mensagem curta, nunca o erro interno
            raise SwapError("download_failed", MSG_DOWNLOAD) from None
        if not ready or not Path(ready).is_file() or Path(ready).stat().st_size == 0:
            raise SwapError("download_failed", MSG_DOWNLOAD)
        ready = Path(ready)
        if cancelled():
            raise downloader.Cancelled
        try:
            _check_audio(ready, info)
        except Exception:  # noqa: BLE001
            raise SwapError("incomplete", MSG_INCOMPLETE) from None
        try:
            _prepare(old, ready, track, video_id, info)
        except Exception:  # noqa: BLE001
            raise SwapError("tags_failed", MSG_TAGS) from None
        loudness.apply(ready)  # nunca levanta: sem ganho, a faixa fica sem ReplayGain
        try:
            _sync_file(ready)  # uma queda de energia não pode levar o novo depois de o antigo sair
        except OSError:
            raise SwapError("failed", MSG_FAILED) from None
        return _swap_files(root, lib, name, old, ready, before)
    finally:
        downloader.remove_tmp(work)


def _check_audio(ready: Path, info: dict) -> None:
    """O MP3 novo abre e não é mais curto que o original (vídeo ou faixa). Os hashes só provam que as
    cópias são iguais a ele, não que ele veio inteiro. Sem a duração do original, basta abrir."""
    from mutagen.mp3 import MP3

    length = MP3(ready).info.length
    try:
        wanted = float(info.get("duration") or 0)
    except (TypeError, ValueError):
        wanted = 0.0
    if length <= 0 or wanted - length > SHORT_SECONDS:
        raise ValueError("o áudio veio incompleto")


def _prepare(old: Path, ready: Path, track: Track, video_id: str, info: dict) -> None:
    """Passo 2: as tags do antigo no novo, só o áudio atualizado e sem o ReplayGain antigo. O antigo sem capa
    ganha a do novo áudio, se houver (`tagger.fetch_cover`)."""
    from mutagen.id3 import APIC, ID3, ID3NoHeaderError

    try:
        tags = ID3(old)
    except ID3NoHeaderError:
        tags = ID3()
    for desc in (loudness.GAIN_TAG, loudness.PEAK_TAG):
        tags.delall(f"TXXX:{desc}")
    service = origin.audio_service(video_id) or origin.YOUTUBE_MUSIC
    direct = matcher.Candidate(video_id, "", "", 0, False, matcher.SURE, None, [], service)
    audio = downloader.audio_info(track, direct, info)
    origin.write_audio(tags, audio)
    if not tags.getall("APIC"):
        img = _cover(track, audio, info)
        if img:
            mime = "image/png" if img[:4] == b"\x89PNG" else "image/jpeg"
            tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=img))
    tags.update_to_v23()  # de ID3v2.4: TDRC vira TYER/TDAT, TIPL vira IPLS... em vez de se perderem
    tags.save(ready, v2_version=3, v23_sep=", ")


def _cover(track: Track, audio: origin.AudioInfo, info: dict) -> bytes | None:
    """A capa para a música que não tinha nenhuma. Sem capa, a troca vale do mesmo jeito."""
    try:
        return tagger.fetch_cover(track, audio, str(info.get("thumbnail") or ""))
    except Exception:  # noqa: BLE001
        return None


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


def _keep_times(path: Path, times: tuple[int, int], name: str) -> None:
    """Põe em `path` o último acesso e a modificação (ns) guardados. A data é só um detalhe: se o disco não
    aceita, ou o valor não cabe, só avisa. Nunca levanta, para não desfazer nem estragar a troca."""
    try:
        os.utime(path, ns=times)
    except Exception as e:  # noqa: BLE001 — OSError, OverflowError, ValueError...
        log.warning("Não consegui manter a data de %s: %s", name, e)


def _swap_files(
    root: Path,
    lib: Path,
    name: str,
    old: Path,
    ready: Path,
    before,
    times: tuple[int, int] | None = None,
) -> Result:
    """Põe `ready` no lugar de `old` e das cópias dele (ver o passo 4 do texto do módulo). Com `times`
    (último acesso e modificação, em ns), cada arquivo novo recebe essa data ANTES de entrar no nome final:
    a música não "muda de dia". Sem `times`, a data é a de agora, como em qualquer arquivo novo."""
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
        stamp = secrets.token_hex(4)
        try:
            backup = _make_backup(root, name, old, [label for label, _ in order], ready, stamp)
        except Exception:  # noqa: BLE001
            raise SwapError("backup_failed", MSG_BACKUP) from None
        new_files: list[Path] = []
        undo_files: list[Path] = []
        try:
            for i, (_, path) in enumerate(order):
                new_files.append(path.parent / f"{STAGE_PREFIX}{stamp}-{i}.part")
                _stage(ready, new_files[-1])
                if times is not None:  # link físico: o arquivo é um só; cópia: cada uma recebe a sua
                    _keep_times(new_files[-1], times, name)
                undo_files.append(path.parent / f"{UNDO_PREFIX}{stamp}-{i}.part")
                _stage(backup / name, undo_files[-1])
            # tudo que a recuperação precisa já está em disco antes da primeira troca; se não deu, nada muda
            manifest = json.loads((backup / MANIFEST).read_text(encoding="utf-8"))
            manifest["state"] = "swapping"
            _write_manifest(backup, manifest)
        except Exception:  # noqa: BLE001 — nada foi trocado ainda
            _remove(new_files + undo_files)
            kept_backup = not _cleanup(root, backup, "old")
            raise SwapError("failed", MSG_FAILED, backup_kept=kept_backup) from None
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
            kept_backup = not _cleanup(root, backup, "old")
            if isinstance(e, PermissionError) or getattr(e, "winerror", None) in (5, 32):
                raise SwapError("in_use", MSG_IN_USE, backup_kept=kept_backup) from None
            raise SwapError("failed", MSG_FAILED, backup_kept=kept_backup) from None
        _remove(undo_files)
        marked = _mark_done(backup)
        # ainda com as travas: só apaga o áudio antigo se tudo conferir (senão fica guardado)
        kept_backup = not (marked and _cleanup(root, backup, "new"))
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


# ───────────── pasta dos áudios antigos ─────────────


def old_audios_dir(root: Path) -> Path:
    return Path(root) / BACKUP_DIR


def _real_dir(path: Path) -> bool:
    isjunction = getattr(os.path, "isjunction", lambda p: False)
    return path.is_dir() and not path.is_symlink() and not isjunction(path)


# A troca que termina apaga a pasta dos áudios antigos quando ela fica vazia. Sem esta trava, outra troca
# que acabou de conferir a pasta a via sumir antes de criar a subpasta dela, e falhava sem motivo.
_parent_lock = threading.Lock()


def _backup_parent(root: Path, create: bool = True) -> Path:
    """A pasta única dos áudios antigos. Levanta OSError se existe e é link ou não é pasta."""
    parent = old_audios_dir(root)
    if os.path.lexists(parent):
        if not _real_dir(parent):
            raise OSError("a pasta dos áudios antigos não é uma pasta comum")
    elif create:
        # duas trocas podem criar a pasta juntas: quem perde a corrida só confere que ela já é uma pasta comum
        try:
            parent.mkdir()
        except FileExistsError:
            if not _real_dir(parent):
                raise OSError("a pasta dos áudios antigos não é uma pasta comum") from None
    return parent


def _new_backup_folder(root: Path) -> Path:
    """Uma subpasta nova na pasta dos áudios antigos, sem que outra troca a apague vazia no meio."""
    with _parent_lock:
        folder = _backup_parent(root) / f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}"
        folder.mkdir()
    return folder


def _drop_empty_parent(parent: Path) -> None:
    """Tira a pasta dos áudios antigos se ela está vazia."""
    with _parent_lock, contextlib.suppress(OSError):
        _rmdir(parent)


def _durable_write(path: Path, text: str) -> None:
    """Grava num temporário, força para o disco e troca o nome: o arquivo é o antigo inteiro ou o novo."""
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(3)}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            _sync_fd(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    with contextlib.suppress(OSError):
        _sync_dir(path.parent)


def _write_manifest(folder: Path, manifest: dict) -> None:
    _durable_write(folder / MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))


def _make_backup(root: Path, name: str, old: Path, labels: list[str], ready: Path, stamp: str) -> Path:
    """Guarda o antigo em `<antigos>/<AAAAMMDD-HHMMSS>-<aleatório>/<nome>.mp3` (link físico ou cópia
    conferida) com o `manifest.json` (estado `created`: nada foi trocado ainda). Se não deu, a subpasta
    pela metade sai (o original nunca foi tocado)."""
    folder = _new_backup_folder(root)
    parent = folder.parent
    try:
        kept = folder / name
        _stage(old, kept)
        if not (os.path.samefile(old, kept) or _same_bytes(old, kept)):
            raise OSError("cópia de segurança diferente do original")
        _write_manifest(
            folder,
            {
                "version": MANIFEST_VERSION,
                "name": name,
                "size": kept.stat().st_size,
                "sha256": _hash(kept),
                "new_size": ready.stat().st_size,
                "new_sha256": _hash(ready),
                "targets": labels,  # só nomes de pasta de playlist e "Todas as músicas"
                "stamp": stamp,
                "created_at": time.time(),
                "state": "created",
            },
        )
        with contextlib.suppress(OSError):  # e os nomes das pastas novas
            _sync_dir(parent)
            _sync_dir(parent.parent)
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)  # só o que acabou de ser criado, sem o original
        raise
    return folder


def _set_state(backup: Path, state: str) -> bool:
    """Muda o estado no manifesto (em disco). False se não deu: quem chama não pode depender só disto."""
    try:
        manifest = json.loads((backup / MANIFEST).read_text(encoding="utf-8"))
        manifest["state"] = state
        _write_manifest(backup, manifest)
    except (OSError, ValueError):
        return False
    return True


def _mark_done(backup: Path) -> bool:
    """A troca terminou: o arquivo `concluida` (que não depende do manifesto) e o estado `swapped`.
    Basta um dos dois para a recuperação nunca desfazer esta troca. True se algum foi gravado em disco."""
    marked = False
    try:
        _durable_write(backup / DONE_MARK, "ok\n")
        marked = True
    except OSError:
        pass
    return _set_state(backup, "swapped") or marked


# ───────────── recuperação ─────────────

_HEX64 = re.compile(r"[0-9a-f]{64}")
_STAMP = re.compile(r"[0-9a-f]{8}")
_recover_lock = threading.Lock()
_recovered: set[str] = set()


def _simple_name(text: object, suffix: str = "") -> bool:
    """Um nome simples: sem separadores, sem `..`, sem unidade do Windows, sem caminho absoluto."""
    return (
        isinstance(text, str)
        and bool(text)
        and text not in (".", "..")
        and not text.startswith(".")
        and "/" not in text
        and "\\" not in text
        and ":" not in text
        and "\x00" not in text
        and not os.path.isabs(text)
        and Path(text).name == text
        and text.lower().endswith(suffix)
    )


def _load_manifest(folder: Path) -> dict | None:
    """O manifesto da subpasta, ou None se faltar, estiver ilegível ou tiver qualquer campo suspeito."""
    path = folder / MANIFEST
    try:
        if path.is_symlink() or not path.is_file():
            return None
        m = json.loads(path.read_text(encoding="utf-8"))
        targets = m["targets"]
        ok = (
            isinstance(m, dict)
            and m["version"] == MANIFEST_VERSION
            and _simple_name(m["name"], ".mp3")
            and isinstance(m["size"], int)
            and _HEX64.fullmatch(str(m["sha256"]))
            and _HEX64.fullmatch(str(m["new_sha256"]))
            and _STAMP.fullmatch(str(m["stamp"]))
            and isinstance(m["state"], str)
            and isinstance(targets, list)
            and targets
            and len(set(targets)) == len(targets)
            and all(t == library.ALL_SONGS or _simple_name(t) for t in targets)
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return m if ok else None


def _target_path(root: Path, label: str, name: str) -> Path | None:
    """O arquivo de uma cópia registrada, ou None se a pasta não é uma pasta comum da biblioteca."""
    folder = library.all_songs_dir(root) if label == library.ALL_SONGS else root / label
    return folder / name if _real_dir(folder) else None


def _unlink(path: Path) -> None:
    os.unlink(path)


def _rmdir(path: Path) -> None:
    os.rmdir(path)


def _cleanup(root: Path, folder: Path, expect: str) -> bool:
    """Apaga de vez o áudio antigo guardado (sem Lixeira) se tudo conferir; True se a subpasta saiu.
    Nunca levanta: qualquer dúvida ou erro (arquivo em uso...) deixa tudo como está.

    expect="new": troca concluída; toda cópia registrada tem de ter o SHA-256 do áudio NOVO, e nenhuma
    pode ser o mesmo arquivo da cópia de segurança. expect="old": volta verificada; toda cópia registrada
    tem de ter o SHA-256 do ANTIGO (ela é um nome diferente da cópia de segurança, que então não é o último
    nome do áudio antigo). Chamado com as travas da música e das playlists seguradas."""
    try:
        return _cleanup_checked(root, folder, expect)
    except Exception:  # noqa: BLE001 — em uso, sem permissão, o que for: a pasta fica
        return False


def _cleanup_checked(root: Path, folder: Path, expect: str) -> bool:
    manifest = _load_manifest(folder)
    if manifest is None or manifest["sha256"] == manifest["new_sha256"]:
        return False
    name = manifest["name"]
    allowed = {name, MANIFEST, DONE_MARK}
    with os.scandir(folder) as it:
        present = {e.name: e for e in it}
    if not present.keys() <= allowed or MANIFEST not in present:  # qualquer coisa a mais: nada é apagado
        return False
    if any(e.is_symlink() or not e.is_file(follow_symlinks=False) for e in present.values()):
        return False
    state, marked = manifest["state"], DONE_MARK in present
    if expect == "new":
        if not (marked or state == "swapped"):
            return False  # a marca de conclusão não está em disco
        want = manifest["new_sha256"]
    elif expect == "old":
        if state not in ("created", "rolled_back") or marked:
            return False
        want = manifest["sha256"]
    else:
        return False
    kept = folder / name
    has_kept = name in present
    if has_kept and (kept.stat().st_size != manifest["size"] or _hash(kept) != manifest["sha256"]):
        return False
    lib = library.all_songs_dir(root)
    copies = [_target_path(root, label, name) for label in manifest["targets"]]
    if any(path is None for path in copies):
        return False
    for parent in {path.parent for path in copies}:  # os nomes trocados em disco; se não der, nada é apagado
        _sync_dir(parent)
    for path in copies:  # a conferência vem depois: é a última coisa antes de apagar
        if path.is_symlink() or not path.is_file() or _hash(path) != want:
            return False
        if expect == "new" and has_kept and os.path.samefile(path, kept):
            return False
    if not _real_dir(lib):
        return False
    # o MP3 antigo primeiro, o manifesto e a marca por último: uma queda no meio deixa o que
    # a recuperação precisa
    if has_kept:
        _unlink(kept)
    for n in (MANIFEST, DONE_MARK):
        if n in present:
            _unlink(folder / n)
    _rmdir(folder)
    _drop_empty_parent(folder.parent)
    return True


def _restore(path: Path, kept: Path, manifest: dict) -> None:
    """Troca o arquivo com o áudio novo pelo antigo: cópia conferida ao lado, troca atômica, conferência."""
    stage = path.parent / f"{UNDO_PREFIX}{manifest['stamp']}-r{secrets.token_hex(2)}.part"
    try:
        _stage(kept, stage, link=False)  # cópia de verdade: a de segurança nunca é alterada
        if _hash(stage) != manifest["sha256"]:
            raise OSError("cópia do áudio antigo diferente do registro")
        if _hash(path) != manifest["new_sha256"]:  # mudou desde que olhamos: não é mais da troca
            raise OSError("o arquivo mudou")
        _replace(stage, path)
        if _hash(path) != manifest["sha256"]:
            raise OSError("o arquivo restaurado não confere")
    finally:
        _remove([stage])


def _leftovers(manifest: dict, folders: list[Path]) -> list[Path]:
    """Os `.part` desta troca (pelo carimbo) dentro das pastas registradas, e só arquivos comuns."""
    found = []
    for folder in folders:
        for prefix in (STAGE_PREFIX, UNDO_PREFIX):
            for p in folder.glob(f"{prefix}{manifest['stamp']}-*.part"):
                if not p.is_symlink() and p.is_file():
                    found.append(p)
    return found


def _recover_one(root: Path, folder: Path) -> list[str]:
    manifest = _load_manifest(folder)
    if manifest is None:
        return []
    name, state = manifest["name"], manifest["state"]
    kept = folder / name
    has_kept = not kept.is_symlink() and kept.is_file()
    lib = library.all_songs_dir(root)
    track = track_from_file(kept) if has_kept else None
    placed = [(label, _target_path(root, label, name)) for label in manifest["targets"]]
    dirs = sorted(
        {p.parent for _, p in placed if p is not None and p.parent != lib},
        key=lambda f: naming.name_key(f.name),
    )
    restored: list[str] = []
    with contextlib.ExitStack() as stack:
        for key in _lock_keys(lib, track, name):
            stack.enter_context(songlock.hold(key))
        for d in dirs:
            stack.enter_context(library.playlist_lock(d))
        if os.path.lexists(folder / DONE_MARK) or state == "swapped":
            if state != "swapped":
                _set_state(folder, "swapped")
            _cleanup(root, folder, "new")  # termina a limpeza que parou no meio, se tudo ainda conferir
            return []
        if state in ("created", "rolled_back"):
            # nada foi trocado, ou tudo já voltou: os `.part` desta troca são só sobras
            _remove(_leftovers(manifest, [p.parent for _, p in placed if p is not None]))
            _cleanup(root, folder, "old")
            return []
        if state not in ("swapping", "rollback_failed"):
            return []
        if not has_kept or kept.stat().st_size != manifest["size"] or _hash(kept) != manifest["sha256"]:
            return []  # a cópia de segurança não é claramente o original: nada é feito
        kinds: dict[str, str] = {}
        for label, path in placed:
            if path is None or not os.path.lexists(path):
                kinds[label] = "missing"  # nunca recriada: a pessoa pode tê-la apagado
            elif path.is_symlink() or not path.is_file():
                kinds[label] = "other"
            else:
                digest = _hash(path)
                kinds[label] = (
                    "new"
                    if digest == manifest["new_sha256"]
                    else "old"
                    if digest == manifest["sha256"]
                    else "other"
                )
        if all(k == "new" for k in kinds.values()):  # todas trocadas: a troca tinha terminado
            if _mark_done(folder):
                _remove(_leftovers(manifest, [p.parent for _, p in placed if p is not None]))
                _cleanup(root, folder, "new")
            return []
        failed = False
        for label, path in placed:
            if kinds[label] != "new" or path is None:
                continue
            try:
                _restore(path, kept, manifest)
                restored.append(f"{label}/{name}")
            except Exception:  # noqa: BLE001 — em uso, sem espaço...: tenta de novo na próxima abertura
                failed = True
        if not failed and _set_state(folder, "rolled_back"):
            _remove(_leftovers(manifest, [p.parent for _, p in placed if p is not None]))
            _cleanup(root, folder, "old")  # só sai se toda cópia registrada voltou a ter o áudio antigo
    return restored


def recover(root: Path) -> list[str]:
    """Desfaz as trocas de áudio que foram interrompidas no meio (ver o texto no começo do arquivo).
    Devolve "<pasta>/<arquivo>" de cada cópia que voltou ao áudio antigo. Nunca apaga uma pasta de
    segurança nem sobrescreve um arquivo que não seja o áudio novo daquela troca; um arquivo em uso não
    impede nada (fica para a próxima vez)."""
    parent = old_audios_dir(Path(root))
    restored: list[str] = []
    try:
        if not _real_dir(parent):
            return restored
        folders = sorted(parent.iterdir())
    except OSError:
        return restored
    for folder in folders:
        if folder.is_symlink() or not _real_dir(folder):
            continue
        try:
            if _tidy(folder):
                continue
            restored += _recover_one(Path(root), folder)
        except Exception:  # noqa: BLE001 — qualquer problema: esta troca fica como está
            continue
    _drop_empty_parent(parent)
    return restored


def _tidy(folder: Path) -> bool:
    """Resto de uma limpeza que parou no meio: uma subpasta vazia, ou só com a marca `concluida` (o
    manifesto e o MP3 já saíram), é removida. Qualquer outra coisa não é tocada. True se a subpasta saiu."""
    with os.scandir(folder) as it:
        entries = list(it)
    if not entries:
        _rmdir(folder)
        return True
    if len(entries) == 1 and entries[0].name == DONE_MARK and entries[0].is_file(follow_symlinks=False):
        _unlink(folder / DONE_MARK)
        _rmdir(folder)
        return True
    return False


def _key(root: Path) -> str:
    return naming.name_key(os.path.abspath(root))


def recover_now(root: Path) -> list[str]:
    """Roda a recuperação (uma por vez) e marca a biblioteca como recuperada neste processo."""
    with _recover_lock:
        try:
            return recover(root)
        finally:
            _recovered.add(_key(Path(root)))


def ensure_recovered(root: Path) -> None:
    """Quem vai baixar, trocar ou sincronizar chama isto antes: a primeira chamada de cada biblioteca roda
    a recuperação e as outras esperam por ela."""
    if _key(Path(root)) in _recovered:
        return
    with _recover_lock:
        if _key(Path(root)) in _recovered:
            return
        try:
            recover(root)
        finally:
            _recovered.add(_key(Path(root)))
