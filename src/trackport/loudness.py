"""Volume por faixa (ReplayGain 2, referência de -18 LUFS), medido com o ffmpeg e gravado nas tags."""

from __future__ import annotations

import contextlib
import re
import subprocess
import time
from collections.abc import Callable, Iterable
from pathlib import Path

REFERENCE_LUFS = -18.0
TIMEOUT = 120  # segundos por faixa
GAIN_TAG, PEAK_TAG = "REPLAYGAIN_TRACK_GAIN", "REPLAYGAIN_TRACK_PEAK"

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
        done = subprocess.run(cmd, capture_output=True, text=True, timeout=TIMEOUT, errors="replace")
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
    vezes por segundo, mais o aviso final. Devolve quantas ganharam a tag."""
    todo = [p for p in paths if not p.is_symlink() and p.is_file() and not has_gain(p)]
    notify = on_progress or (lambda done, total: None)
    stop = should_stop or (lambda: False)
    written, last = 0, 0.0
    notify(0, len(todo))
    for i, path in enumerate(todo, 1):
        if stop():
            break
        written += apply(path)
        if time.monotonic() - last >= interval and i < len(todo):
            last = time.monotonic()
            notify(i, len(todo))
    else:
        notify(len(todo), len(todo))
    return written
