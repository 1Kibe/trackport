"""Letras sincronizadas (LRC) da LRCLIB: serviço gratuito, sem chave.

Primeiro olha o `<nome>.lrc` ao lado da faixa em "Todas as músicas"; se não houver, pergunta à
LRCLIB e guarda a resposta nesse arquivo. Só as duas URLs fixas da LRCLIB são usadas: nada que
venha do pedido vira endereço ou caminho.
"""

from __future__ import annotations

import contextlib
import re
import threading
from dataclasses import dataclass
from pathlib import Path

import requests

from trackport import __version__
from trackport.library import Song, _write_atomic

GET_URL = "https://lrclib.net/api/get"
SEARCH_URL = "https://lrclib.net/api/search"
HEADERS = {"User-Agent": f"TrackPort/{__version__} (https://github.com/1Kibe/trackport)"}
TIMEOUT = 8
DURATION_SLACK = 3  # segundos de diferença aceitos na busca

_STAMP = re.compile(r"\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]")
_LINE_STAMPS = re.compile(r"^\s*((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+)(.*)$")


@dataclass
class Lyrics:
    lines: list[dict]
    synced: bool
    instrumental: bool
    source: str  # "arquivo" ou "lrclib"


def parse_lrc(text: str) -> list[dict]:
    """[{"time": segundos ou None, "text": linha}], em ordem de tempo. Etiquetas como [ar:] saem."""
    timed: list[tuple[float, str]] = []
    plain: list[str] = []
    for raw in text.splitlines():
        line = raw.strip().lstrip("﻿")
        match = _LINE_STAMPS.match(line)
        if match:
            words = match.group(2).strip()
            for minutes, seconds in _STAMP.findall(match.group(1)):
                timed.append((int(minutes) * 60 + float(seconds.replace(":", ".")), words))
        elif line and not re.fullmatch(r"\[[A-Za-z#]+:.*\]", line):
            plain.append(line)
    if timed:
        return [{"time": t, "text": w} for t, w in sorted(timed, key=lambda x: x[0])]
    return [{"time": None, "text": w} for w in plain]


def _lyrics(text: str, source: str, instrumental: bool = False) -> Lyrics | None:
    lines = parse_lrc(text)
    if not lines and not instrumental:
        return None
    return Lyrics(lines, any(line["time"] is not None for line in lines), instrumental, source)


def _fetch(song: Song) -> dict | None:
    """O registro da LRCLIB para a faixa (busca exata e, se não achar, a busca geral)."""
    params = {"artist_name": song.artist, "track_name": song.title, "album_name": song.album}
    if song.duration:
        params["duration"] = str(int(song.duration))
    r = requests.get(GET_URL, params=params, headers=HEADERS, timeout=TIMEOUT)
    if r.status_code != 404:
        r.raise_for_status()
        data = r.json()
        return data if isinstance(data, dict) else None
    r = requests.get(
        SEARCH_URL,
        params={"track_name": song.title, "artist_name": song.artist},
        headers=HEADERS,
        timeout=TIMEOUT,
    )
    r.raise_for_status()
    found = [x for x in r.json() if isinstance(x, dict)] if isinstance(r.json(), list) else []
    near = [
        x
        for x in found
        if isinstance(x.get("duration"), (int, float))
        and abs(x["duration"] - song.duration) <= DURATION_SLACK
    ]
    return (near or found or [None])[0]


class LyricsStore:
    """Letras por faixa. Guarda em memória o que achou e o que não achou (a LRCLIB não é
    consultada de novo pela mesma faixa enquanto o programa estiver aberto)."""

    def __init__(self) -> None:
        self._memory: dict[str, Lyrics | None] = {}
        self._lock = threading.Lock()

    def get(self, song: Song, lrc: Path) -> Lyrics | None:
        """Letra da faixa (lrc: o .lrc em "Todas as músicas") ou None.

        Erros de rede (requests.RequestException) sobem para quem chamou."""
        with self._lock:
            if song.id in self._memory:
                return self._memory[song.id]
        found = self._from_file(lrc) or self._from_lrclib(song, lrc)
        with self._lock:
            self._memory[song.id] = found
        return found

    @staticmethod
    def _from_file(lrc: Path) -> Lyrics | None:
        if lrc.is_symlink() or not lrc.is_file():
            return None
        try:
            return _lyrics(lrc.read_text(encoding="utf-8", errors="replace"), "arquivo")
        except OSError:
            return None

    @staticmethod
    def _from_lrclib(song: Song, lrc: Path) -> Lyrics | None:
        data = _fetch(song)
        if not data:
            return None
        text = data.get("syncedLyrics") or data.get("plainLyrics") or ""
        if not isinstance(text, str):
            text = ""
        found = _lyrics(text, "lrclib", instrumental=bool(data.get("instrumental")))
        if found and text.strip():
            with contextlib.suppress(OSError):  # sem permissão de escrita: a letra vale só desta vez
                _write_atomic(lrc, text)
        return found
