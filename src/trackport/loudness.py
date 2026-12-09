"""Volume por faixa (ReplayGain 2, referência de -18 LUFS), medido com o ffmpeg e gravado nas tags."""

from __future__ import annotations

import contextlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterable
from pathlib import Path

REFERENCE_LUFS = -18.0
TIMEOUT = 120  # segundos por faixa
GAIN_TAG, PEAK_TAG = "REPLAYGAIN_TRACK_GAIN", "REPLAYGAIN_TRACK_PEAK"
# No app do Windows não há console: sem esta marca, cada ffmpeg abria uma janela de terminal na frente.
HIDDEN = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}

_LOUDNESS = re.compile(r"\bI:\s+(-?\d+(?:\.\d+)?)\s+LUFS")
_PEAK = re.compile(r"\bPeak:\s+(-?\d+(?:\.\d+)?|-inf)\s+dBFS")
_NUMBER = re.compile(r"-?\d+(?:\.\d+)?")


def parse_summary(output: str) -> tuple[float, float] | None:
    """(ganho em dB, pico linear) a partir do resumo final do filtro ebur128 do ffmpeg."""
    summary = output.rsplit("Summary:", 1)[-1]
    loud, peak = _LOUDNESS.findall(summary), _PEAK.findall(summary)
    if not loud or not peak or peak[-1] == "-inf":
        return None
    return REFERENCE_LUFS - float(loud[-1]), 10 ** (float(peak[-1]) / 20)


def measure(path: Path) -> tuple[float, float] | None:
    """Mede a faixa; None se o ffmpeg não existir, passar do tempo ou não entender o arquivo."""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        "-i",
        str(path),
        "-af",
        "ebur128=peak=true",
        "-f",
        "null",
        "-",
    ]
    try:
        done = subprocess.run(
            cmd, capture_output=True, text=True, timeout=TIMEOUT, errors="replace", **HIDDEN
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return parse_summary(done.stderr) if done.returncode == 0 else None


def write_gain(path: Path, gain_db: float, peak: float) -> None:
    """Grava ganho e pico nas tags, no próprio arquivo (os links físicos continuam apontando para ele)."""
    from mutagen.id3 import ID3, TXXX, ID3NoHeaderError

    try:
        tags = ID3(path)
    except ID3NoHeaderError:
        tags = ID3()
    for desc, value in ((GAIN_TAG, f"{gain_db:.2f} dB"), (PEAK_TAG, f"{peak:.6f}")):
        tags.delall(f"TXXX:{desc}")
        tags.add(TXXX(encoding=3, desc=desc, text=value))
    tags.update_to_v23()  # a leitura converte para v2.4; sem voltar, TDRC/TIPL iriam num cabeçalho v2.3
    tags.save(path, v2_version=3, v23_sep=", ")


def _number(tags, desc: str) -> float | None:
    frame = tags.get(f"TXXX:{desc}")
    found = _NUMBER.search(str(frame)) if frame else None
    return float(found.group()) if found else None


def read_gain(tags) -> tuple[float | None, float | None]:
    """(ganho em dB, pico linear) das tags ID3 já abertas; None onde não houver."""
    return _number(tags, GAIN_TAG), _number(tags, PEAK_TAG)


def apply(path: Path) -> bool:
    """Mede e grava o ganho. Nunca levanta: o volume é um extra, não pode derrubar um download."""
    try:
        found = measure(path)
        if not found:
            return False
        write_gain(path, *found)
    except Exception:  # noqa: BLE001
        return False
    return True


def apply_to_library(path: Path, should_stop: Callable[[], bool] | None = None) -> bool:
    """Mede e grava o ganho numa música que JÁ está em "Todas as músicas", sem tocar no arquivo no lugar.

    A medição (lenta) roda sem trava. Depois, com a trava da música (a mesma da troca de áudio), confere
    se o arquivo continua o mesmo, grava as tags numa cópia na pasta temporária, confere a cópia e usa a
    troca segura de `swap` (links físicos das playlists, gravação no disco, recuperação) para pô-la no
    lugar. Se o arquivo mudou durante a medição (por exemplo, uma troca de áudio), nada é gravado: o
    volume medido seria do áudio antigo. Qualquer falha deixa o MP3 original inteiro. Nunca levanta.

    A data do arquivo (último acesso e modificação) é a de antes: a Biblioteca a mostra como "adicionada",
    e medir o volume não pode levar a música para o topo. Se a data não puder voltar, só fica um aviso."""
    from trackport import downloader, library, songlock, swap

    try:
        lib = path.parent
        root = lib.parent
        name = path.name
        if lib != library.all_songs_dir(root) or path.is_symlink() or not path.is_file():
            return False
        swap.ensure_recovered(root)
        swap._check_file(name, path)
        st = path.stat()
        times = (st.st_atime_ns, st.st_mtime_ns)  # antes de medir, de ler tags e hash: é a data a manter
        seen = swap._signature(path)
        found = measure(path)
        if not found:
            return False
        track = swap.track_from_file(path)
        with contextlib.ExitStack() as stack:
            for key in swap._lock_keys(lib, track, name):
                stack.enter_context(songlock.hold(key, should_stop))
            swap._check_file(name, path)
            if swap._signature(path) != seen or has_gain(path):
                return False  # mudou enquanto media (ou outro já mediu): o número não vale
            work = Path(tempfile.mkdtemp(prefix=downloader.TMP_PREFIX, dir=lib))
            try:
                ready = work / name
                shutil.copyfile(path, ready)
                write_gain(ready, *found)
                if not _only_gain_changed(path, ready):
                    return False
                swap._sync_file(ready)
                swap._swap_files(root, lib, name, path, ready, seen, times)
            finally:
                downloader.remove_tmp(work)
    except Exception:  # noqa: BLE001 — SwapError, Cancelled, disco cheio, arquivo em uso...: fica como estava
        return False
    return True


def _only_gain_changed(old: Path, new: Path) -> bool:
    """A cópia tem o ganho, e o resto é o que `write_gain` deve gravar: as mesmas tags, com a capa e a
    letra inteiras, e o mesmo áudio."""
    from mutagen.id3 import ID3, ID3NoHeaderError

    try:
        a = ID3(old)
    except ID3NoHeaderError:
        a = ID3()
    start = a.size
    a.update_to_v23()  # a cópia é gravada em v2.3 (o ano vira TYER/TDAT)...
    b = ID3(new, translate=False)  # ...e é lida sem voltar para v2.4
    gain = {f"TXXX:{GAIN_TAG}", f"TXXX:{PEAK_TAG}"}
    if not gain <= set(b) or _frames(a, gain) != _frames(b, gain):
        return False
    return _audio(old, start) == _audio(new, b.size)


def _frames(tags, skip: set[str]) -> dict[str, dict]:
    from mutagen.id3 import TextFrame

    found = {}
    for key in set(tags) - skip:
        data = {k: v for k, v in vars(tags[key]).items() if k != "encoding"}
        if isinstance(tags[key], TextFrame):  # o v2.3 junta vários valores com ", "
            data["text"] = ", ".join(str(t) for t in data["text"])
        found[key] = data
    return found


def _audio(path: Path, start: int) -> bytes:
    """O áudio, sem o ID3v1 do fim (128 bytes), que o mutagen atualiza quando já existe."""
    data = path.read_bytes()[start:]
    return data[:-128] if data[-128:-125] == b"TAG" else data


def has_gain(path: Path) -> bool:
    from mutagen.id3 import ID3

    with contextlib.suppress(Exception):
        return read_gain(ID3(path))[0] is not None
    return False


def analyze_missing(
    paths: Iterable[Path],
    on_progress: Callable[[int, int], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
    interval: float = 0.3,
) -> int:
    """Mede as faixas que ainda não têm ganho. Avisa o progresso (feitas, total) no máximo algumas
    vezes por segundo, mais o aviso final. Devolve quantas ganharam a tag. Só mexe em músicas de
    "Todas as músicas"; o arquivo nunca é regravado no lugar (ver `apply_to_library`)."""
    todo = [p for p in paths if not p.is_symlink() and p.is_file() and not has_gain(p)]
    notify = on_progress or (lambda done, total: None)
    stop = should_stop or (lambda: False)
    written, last = 0, 0.0
    notify(0, len(todo))
    for i, path in enumerate(todo, 1):
        if stop():
            break
        written += apply_to_library(path, stop)
        if time.monotonic() - last >= interval and i < len(todo):
            last = time.monotonic()
            notify(i, len(todo))
    else:
        notify(len(todo), len(todo))
    return written
