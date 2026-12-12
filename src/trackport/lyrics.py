"""Letras sincronizadas (LRC) de duas fontes gratuitas, sem chave: o YouTube Music e a LRCLIB.

Primeiro olha o `<nome>.lrc` ao lado da faixa em "Todas as músicas". Se não houver, pergunta:

1. ao YouTube Music, pelo id do vídeo de onde o áudio veio (só esse id é enviado);
2. à LRCLIB (artista, título, álbum e duração), quando o YouTube Music não tem a letra com tempo ou a
   faixa não tem o id.

A letra achada fica nesse arquivo, com a fonte na primeira linha (`[trackport:lrclib]`), para a troca
de fonte saber de onde ela veio. Só as duas URLs fixas da LRCLIB e o cliente do YouTube Music são
usados: nada que venha do pedido vira endereço ou caminho, e o id do vídeo é conferido antes de ir.
"""

from __future__ import annotations

import contextlib
import re
import threading
from dataclasses import dataclass
from pathlib import Path

import requests

from trackport import __version__, origin, ytmusic
from trackport.library import Song, _write_atomic

GET_URL = "https://lrclib.net/api/get"
SEARCH_URL = "https://lrclib.net/api/search"
HEADERS = {"User-Agent": f"TrackPort/{__version__} (https://github.com/1Kibe/trackport)"}
TIMEOUT = 8
DURATION_SLACK = 3  # segundos de diferença aceitos na busca

LRCLIB, YOUTUBE_MUSIC = "lrclib", "youtube_music"
SOURCES = (YOUTUBE_MUSIC, LRCLIB)  # na ordem em que são perguntadas

_STAMP = re.compile(r"\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]")
_LINE_STAMPS = re.compile(r"^\s*((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+)(.*)$")
_ORIGIN = re.compile(r"\[trackport:([a-z_]{1,20})\]")
_NOTE = "♪"  # o YouTube Music marca assim as partes sem voz; a LRCLIB usa a linha vazia


class SourceError(Exception):
    """A fonte não respondeu (rede) ou respondeu num formato que não dá para ler."""


@dataclass
class Lyrics:
    lines: list[dict]
    synced: bool
    instrumental: bool
    source: str  # de onde veio agora: "arquivo", "lrclib" ou "youtube_music"
    origin: str | None = (
        None  # de que serviço veio a letra; None: desconhecido (arquivo antigo ou feito à mão)
    )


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


def to_lrc(lines: list[tuple[int, str]]) -> str:
    """Linhas (início em milissegundos, texto) em LRC. A nota "♪" vira linha vazia, como na LRCLIB."""
    out = []
    for ms, text in lines:
        minutes, rest = divmod(max(0, round(ms / 10)), 6000)
        seconds, hundredths = divmod(rest, 100)
        words = text.strip()
        out.append(f"[{minutes:02d}:{seconds:02d}.{hundredths:02d}]{'' if words == _NOTE else words}")
    return "\n".join(out)


def read_origin(text: str) -> str | None:
    """A fonte gravada na primeira linha do .lrc (`[trackport:lrclib]`), ou None."""
    first = text.lstrip("﻿").lstrip().split("\n", 1)[0].strip()
    match = _ORIGIN.fullmatch(first)
    return match.group(1) if match and match.group(1) in SOURCES else None


def _lyrics(text: str, source: str, instrumental: bool = False, origin_: str | None = None) -> Lyrics | None:
    lines = parse_lrc(text)
    if not any(line["text"].replace(_NOTE, "").strip() for line in lines) and not instrumental:
        return None  # vazia ou só com notas: não é letra
    return Lyrics(lines, any(line["time"] is not None for line in lines), instrumental, source, origin_)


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


def _from_lrclib(song: Song) -> tuple[str, bool] | None:
    """(texto, instrumental) da LRCLIB, ou None."""
    try:
        data = _fetch(song)
    except (requests.RequestException, ValueError) as e:  # ValueError: resposta que não é JSON
        raise SourceError(f"LRCLIB: {e.__class__.__name__}") from e
    if not data:
        return None
    text = data.get("syncedLyrics") or data.get("plainLyrics") or ""
    return (text if isinstance(text, str) else ""), bool(data.get("instrumental"))


def _from_youtube(video_id: str) -> str | None:
    """A letra do YouTube Music para o vídeo (LRC com tempo, ou só o texto), ou None."""
    try:
        yt = ytmusic.client()
        browse = (yt.get_watch_playlist(videoId=video_id, limit=1) or {}).get("lyrics")
        if not browse:
            return None
        found = yt.get_lyrics(browse, timestamps=True)
        if not found:
            return None
        lines = found.get("lyrics")
        if found.get("hasTimestamps") and isinstance(lines, list):
            return to_lrc([(int(x.start_time), str(x.text)) for x in lines])
        return lines if isinstance(lines, str) else None
    except Exception as e:  # a API do YouTube Music não é pública: qualquer erro é falha da fonte
        raise SourceError(f"YouTube Music: {e.__class__.__name__}") from e


def _ask(source: str, song: Song, video_id: str | None) -> tuple[Lyrics, str] | None:
    """(letra, texto para o .lrc) de uma fonte só, ou None se ela não tem. SourceError se ela falhou."""
    instrumental = False
    if source == YOUTUBE_MUSIC:
        if not (video_id and origin.valid("youtube", video_id)):
            return None
        text = _from_youtube(video_id)
    elif source == LRCLIB:
        got = _from_lrclib(song)
        text, instrumental = got if got else (None, False)
    else:
        raise ValueError(f"fonte desconhecida: {source}")
    if text is None:
        return None
    found = _lyrics(text, source, instrumental, source)
    return (found, text) if found else None


def saved_unknown(lrc: Path) -> bool:
    """Há um .lrc com letra e sem a fonte gravada (antigo ou feito à mão): trocá-lo pede confirmação."""
    found = LyricsStore._from_file(lrc)
    return found is not None and found.origin is None


class LyricsStore:
    """Letras por faixa. Guarda em memória o que achou e o que não achou (as fontes não são consultadas
    de novo pela mesma faixa enquanto o programa estiver aberto), e quais fontes disseram que não têm.

    Uma faixa é buscada ou trocada por um pedido de cada vez: a tela da letra e a prévia do cartão lateral
    pedem juntas, e a troca não pode ser regravada por uma busca que terminou depois dela."""

    def __init__(self) -> None:
        self._memory: dict[str, Lyrics | None] = {}
        self._empty: dict[str, set[str]] = {}  # id da faixa -> fontes que não têm a letra
        self._songs: dict[str, threading.Lock] = {}  # id da faixa -> trava da busca e da troca
        self._lock = threading.Lock()

    def _song_lock(self, song_id: str) -> threading.Lock:
        with self._lock:
            return self._songs.setdefault(song_id, threading.Lock())

    def get(self, song: Song, lrc: Path, video_id: str | None = None) -> Lyrics | None:
        """Letra da faixa (lrc: o .lrc em "Todas as músicas"; video_id: o vídeo de onde o áudio veio) ou None.

        SourceError quando nada foi achado e alguma fonte falhou: nada fica na memória."""
        with self._lock:
            if song.id in self._memory:
                return self._memory[song.id]
        with self._song_lock(song.id):
            with self._lock:  # quem esperou usa o que o outro pedido achou
                if song.id in self._memory:
                    return self._memory[song.id]
            found = self._from_file(lrc) or self._from_sources(song, lrc, video_id)
            with self._lock:
                self._memory[song.id] = found
        return found

    def known(self, song_id: str) -> bool:
        """A faixa já foi buscada desde que o programa abriu (com ou sem letra achada)."""
        with self._lock:
            return song_id in self._memory

    def switch(self, song: Song, lrc: Path, source: str, video_id: str | None) -> Lyrics | None:
        """Busca só em `source` e, se achar, troca o .lrc. None (e o .lrc fica) se a fonte não tem."""
        with self._song_lock(song.id):
            got = _ask(source, song, video_id)
            if got is None:
                self._mark_empty(song.id, source)
                return None
            found = self._save(lrc, got)
            with self._lock:
                self._memory[song.id] = found
        return found

    def other(self, song_id: str, found: Lyrics, video_id: str | None) -> str | None:
        """A fonte que a troca oferece para esta letra, ou None."""
        if found.origin == YOUTUBE_MUSIC:
            candidate = LRCLIB
        elif video_id and origin.valid("youtube", video_id):
            candidate = YOUTUBE_MUSIC
        else:
            return None
        with self._lock:
            return None if candidate in self._empty.get(song_id, ()) else candidate

    def _mark_empty(self, song_id: str, source: str) -> None:
        with self._lock:
            self._empty.setdefault(song_id, set()).add(source)

    def _from_sources(self, song: Song, lrc: Path, video_id: str | None) -> Lyrics | None:
        """A primeira letra com tempo, na ordem das fontes; sem nenhuma, o primeiro texto ou instrumental."""
        without_time: list[tuple[Lyrics, str]] = []
        failed: SourceError | None = None
        for source in SOURCES:
            try:
                got = _ask(source, song, video_id)
            except SourceError as e:
                failed = e
                continue
            if got is None:
                self._mark_empty(song.id, source)
            elif got[0].synced:
                return self._save(lrc, got)
            else:
                without_time.append(got)
        if without_time:
            return self._save(lrc, without_time[0])
        if failed:
            raise failed
        return None

    @staticmethod
    def _save(lrc: Path, got: tuple[Lyrics, str]) -> Lyrics:
        found, text = got
        if text.strip():
            with contextlib.suppress(OSError):  # sem permissão de escrita: a letra vale só desta vez
                _write_atomic(lrc, f"[trackport:{found.origin}]\n{text}")
        return found

    @staticmethod
    def _from_file(lrc: Path) -> Lyrics | None:
        if lrc.is_symlink() or not lrc.is_file():
            return None
        try:
            text = lrc.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None
        return _lyrics(text, "arquivo", origin_=read_origin(text))
