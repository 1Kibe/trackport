"""Onde o som de cada música começa e termina, para o crossfade do player.

Os MP3 baixados costumam ter de 3 a 6 s quase mudos depois do fim do som. Contado do fim do arquivo, o
crossfade misturava a próxima música com esse silêncio, e sobrava ~1 s de mistura de verdade. Aqui o
ffmpeg lê só as pontas (os primeiros 12 s e os últimos 40 s) e mede a sonoridade a cada 100 ms (filtro
ebur128, a mesma régua do volume igualado).

O fim volta como segundos de silêncio ANTES do fim do arquivo, não como um instante: a busca pelo fim de
um MP3 é aproximada, mas o pedaço lido sempre termina no fim do arquivo. Nada é gravado nos MP3.
"""

from __future__ import annotations

import re
import subprocess
import threading
from pathlib import Path
from typing import NamedTuple

from trackport.loudness import HIDDEN, REFERENCE_LUFS

HEAD_SECONDS = 12
TAIL_SECONDS = 40
TIMEOUT = 30  # segundos por ponta
BELOW_SONG = 30.0  # som = até 30 LU abaixo da sonoridade da música
FLOOR_LUFS = -70.0
MAX_WAITING = 4  # pedidos de medição na fila ao mesmo tempo (o que mede e os que esperam)
WINDOW = 0.4  # o "M" do ebur128 olha os últimos 400 ms
STEP = 0.1  # e sai a cada 100 ms

_FRAME = re.compile(r"\bt:\s*([\d.]+)\s+TARGET:.*?\bM:\s*(-?[\d.]+|-inf|nan)")


class Edges(NamedTuple):
    head: float  # segundos mudos no começo
    tail: float  # segundos mudos antes do fim do arquivo


def _frames(path: Path, before_input: list[str]) -> list[tuple[float, float]] | None:
    """(tempo, sonoridade de 400 ms) a cada 100 ms do trecho; None se o ffmpeg não der conta."""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        *before_input,
        "-i",
        str(path),
        "-af",
        "ebur128",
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
    if done.returncode != 0:
        return None
    frames = []
    for t, m in _FRAME.findall(done.stderr):
        frames.append((float(t), float(m) if m not in ("-inf", "nan") else -120.0))
    return frames or None


def measure_edges(path: Path, gain_db: float | None) -> Edges | None:
    """Silêncio no começo e no fim. None se não der para medir ou se a cauda inteira for muda.

    O limiar acompanha a música: 30 LU abaixo da sonoridade dela (pelo ReplayGain, quando há) ou do trecho
    mais alto da cauda. Assim uma música baixinha não tem o fim confundido com silêncio."""
    try:
        tail = _frames(path, ["-sseof", f"-{TAIL_SECONDS}"])
        if not tail:
            return None
        if gain_db is not None:
            limit = REFERENCE_LUFS - gain_db - BELOW_SONG
        else:
            limit = max(m for _, m in tail) - BELOW_SONG
        limit = max(limit, FLOOR_LUFS)
        loud = [t for t, m in tail if m > limit]
        if not loud:
            return None
        # o som acaba ~300 ms antes do último quadro alto (a janela de 400 ms ainda pegava um pedaço dele)
        end_gap = max(0.0, tail[-1][0] - (loud[-1] - (WINDOW - STEP)))
        head = _frames(path, ["-t", str(HEAD_SECONDS)])
        first = next((t for t, m in head or [] if m > limit), None)
        # o primeiro quadro alto já pega o começo do som
        start_gap = max(0.0, first - STEP) if first is not None else 0.0
        return Edges(round(start_gap, 2), round(end_gap, 2))
    except Exception:  # noqa: BLE001 - o crossfade é um extra: sem medição, volta ao fim do arquivo
        return None


class EdgeCache:
    """Medição por música, uma de cada vez (troca rápida de música não enfileira ffmpegs em paralelo).

    A chave inclui data e tamanho do arquivo: trocar o áudio mede de novo. Resultado vazio também fica
    guardado, para não rodar o ffmpeg a cada pedido. No máximo `MAX_WAITING` pedidos ficam na fila (o que
    mede e os que esperam): pedidos em massa não prendem as threads do servidor, e os que passam do limite
    voltam na hora sem medição, sem guardar nada (podem pedir de novo depois)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._guard = threading.Lock()
        self._waiting = 0
        self._known: dict[tuple[str, int, int], Edges | None] = {}

    def get(self, song_id: str, path: Path, gain_db: float | None) -> Edges | None:
        try:
            st = path.stat()
        except OSError:
            return None
        key = (song_id, st.st_mtime_ns, st.st_size)
        with self._guard:
            if key in self._known:
                return self._known[key]
            if self._waiting >= MAX_WAITING:
                return None
            self._waiting += 1
        try:
            with self._lock:  # quem chega com a mesma música espera e pega o resultado de quem mediu
                if key in self._known:
                    return self._known[key]
                found = measure_edges(path, gain_db)
                with self._guard:
                    if len(self._known) > 5000:
                        self._known.clear()
                    self._known[key] = found
                return found
        finally:
            with self._guard:
                self._waiting -= 1
