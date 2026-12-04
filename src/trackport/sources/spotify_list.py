"""Lista colada de músicas do Spotify: lê só os ids.

Nunca se acessa o que a pessoa colou: só vale `https://open.spotify.com/[intl-xx/]track/<id>` e
`spotify:track:<id>`, com id de 22 letras ou números, e o endereço consultado depois é montado só
com o id. As regras (e os exemplos, que a interface testa também) estão em
`tests/fixtures/spotify_list_cases.json`.

A leitura é linear no tamanho do texto: nada de expressão regular com repetição aninhada, e os
limites (1 MB, 10.000 músicas) valem antes de qualquer trabalho caro.

`looks_like_page_text` reconhece o que o Ctrl+A copia no Spotify aberto no navegador: o texto da página
inteira, sem os links das músicas. Só serve para escolher o aviso quando o texto não tem música nenhuma;
as regras e os exemplos estão em `tests/fixtures/spotify_page_text_cases.json`, testado também pela
interface."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from itertools import islice

MAX_BYTES = 1_048_576  # tamanho do texto, em bytes UTF-8
MAX_TRACKS = 10_000  # músicas diferentes
ID_LENGTH = 22

_ID = r"[A-Za-z0-9]{22}"
_TRACK = re.compile(rf"https://open\.spotify\.com/(?:intl-[a-z]{{2}}/)?track/({_ID})([?#][\s\S]*)?")
_URI = re.compile(rf"spotify:track:({_ID})")
_ID_ONLY = re.compile(_ID)
# texto de página: palavras do menu do Spotify (cada grupo conta uma vez) e durações como 3:41
_PAGE_WORDS = (
    ("spotify",),
    ("premium",),
    ("início", "inicio"),
    ("buscar",),
    ("sua biblioteca", "your library", "tu biblioteca"),
)
_DURATION = re.compile(r"\b\d{1,2}:[0-5]\d\b", re.ASCII)
_PAGE_MIN_LINES = 3
_PAGE_MIN_DURATIONS = 3
_LINES = re.compile(r"\r\n|\r|\n")
_SEPARATORS = " \t 　"  # espaço, tab, espaço sem quebra e espaço ideográfico
_SPLIT = re.compile(r"[ \t 　]+")


class ListTooLong(Exception):
    """O texto passa de 1 MB ou a lista de 10.000 músicas diferentes."""


@dataclass
class ParsedList:
    ids: list[str] = field(default_factory=list)  # em ordem, sem repetir
    duplicates: int = 0  # ocorrências a mais (as repetidas ignoradas)
    invalid: list[str] = field(default_factory=list)  # o texto de cada linha que não é música


def is_valid_id(sid: str) -> bool:
    return _ID_ONLY.fullmatch(sid) is not None


def track_url(sid: str) -> str:
    """O link público da música, montado só com o id (o id precisa ser válido)."""
    if not is_valid_id(sid):
        raise ValueError("id de música inválido")
    return f"https://open.spotify.com/track/{sid}"


def check_size(text: str) -> None:
    """ListTooLong se o texto passar de 1 MB. Barato: só conta, não analisa."""
    if len(text) > MAX_BYTES or len(text.encode("utf-8", "surrogatepass")) > MAX_BYTES:
        raise ListTooLong


def looks_like_page_text(text: str) -> bool:
    """O texto parece o da página do Spotify (o que o Ctrl+A copia no navegador) e não uma lista de links.
    Precisa de 3 ou mais linhas com texto e de sinais da página: pelo menos 2 palavras do menu
    diferentes, ou 3 durações de música (3:41), ou 1 palavra do menu e 1 duração. Quem chama só pergunta
    quando o texto não tem música nenhuma."""
    lines = sum(1 for line in _LINES.split(text) if line.strip(_SEPARATORS))
    if lines < _PAGE_MIN_LINES:
        return False
    low = text.lower()
    words = sum(1 for group in _PAGE_WORDS if any(word in low for word in group))
    durations = sum(1 for _ in islice(_DURATION.finditer(low), _PAGE_MIN_DURATIONS))
    return words >= 2 or durations >= _PAGE_MIN_DURATIONS or (words >= 1 and durations >= 1)


def _looks_like_address(token: str) -> bool:
    low = token.lower()
    return "://" in token or low.startswith(("spotify:", "mailto:")) or "open.spotify.com" in low


def _track_id(token: str) -> str | None:
    m = _TRACK.fullmatch(token)
    if m:
        tail = (m.group(2) or "").lower()  # depois de ? ou #: outro endereço colado, o token todo é inválido
        return None if "://" in tail or "spotify:" in tail else m.group(1)
    m = _URI.fullmatch(token)
    return m.group(1) if m else None


def parse_list(text: str, max_tracks: int | None = None) -> ParsedList:
    """Os ids das músicas do texto, em ordem e sem repetir, quantas eram repetidas e as linhas
    que não servem. Uma linha é inválida se não tiver música ou se tiver outro endereço (então
    nem as músicas dela entram). Texto comum ao lado de uma música válida é ignorado.

    max_tracks: ListTooLong assim que passar de tantas músicas diferentes (sem ler o resto)."""
    check_size(text)
    if text.startswith("﻿"):
        text = text[1:]
    result, seen = ParsedList(), set()
    for line in _LINES.split(text):
        found, foreign = [], False
        for token in _SPLIT.split(line):
            if not token:
                continue
            sid = _track_id(token)
            if sid:
                found.append(sid)
            elif _looks_like_address(token):
                foreign = True
        if foreign or not found:
            stripped = line.strip(_SEPARATORS)
            if stripped:  # linha em branco não conta
                result.invalid.append(stripped)
            continue
        for sid in found:
            if sid in seen:
                result.duplicates += 1
                continue
            seen.add(sid)
            result.ids.append(sid)
            if max_tracks is not None and len(result.ids) > max_tracks:
                raise ListTooLong
    return result
