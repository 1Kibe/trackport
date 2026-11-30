"""Identidade de uma gravação: os códigos da origem ficam nas tags do MP3, e a comparação diz se um
arquivo (ou outra faixa) é a mesma gravação de uma faixa.

Dois "mesma música" diferentes não podem virar um arquivo só (versão ao vivo e de estúdio, movimentos
de uma obra clássica), e a mesma gravação com códigos diferentes (single e álbum) não pode virar dois.
Por isso os códigos só provam quando batem; códigos diferentes sozinhos não provam nada."""

from __future__ import annotations

import unicodedata
from pathlib import Path

from trackport.models import Track

SPOTIFY_TAG, ISRC_TAG, VIDEO_TAG, DURATION_TAG = (
    "TRACKPORT_SPOTIFY",
    "TRACKPORT_ISRC",
    "TRACKPORT_VIDEO",
    "TRACKPORT_DURATION",
)
TOLERANCE = 5  # segundos: acima disso, com as duas durações conhecidas, são gravações diferentes

# Quanto uma faixa e um arquivo se parecem: NONE (outra gravação), WEAK (nada prova que seja outra:
# arquivo de antes, sem as tags novas) e STRONG (código ou duração confirmam)
NONE, WEAK, STRONG = 0, 1, 2


def write_identity(tags, t: Track) -> None:
    """Grava nas tags (ID3 já aberto) os códigos da origem e a duração informada por ela."""
    from mutagen.id3 import TXXX

    for desc, value in (
        (SPOTIFY_TAG, t.spotify_id),
        (ISRC_TAG, t.isrc),
        (VIDEO_TAG, t.video_id),
        (DURATION_TAG, str(int(t.duration)) if t.duration > 0 else ""),
    ):
        tags.delall(f"TXXX:{desc}")
        if value:
            tags.add(TXXX(encoding=3, desc=desc, text=value))


def normalize(text: str) -> str:
    """Só as letras e os números, sem maiúsculas nem acentos compostos: "Op. 5" e "op 5" empatam."""
    return "".join(c for c in unicodedata.normalize("NFC", text).casefold() if c.isalnum())


def _codes(spotify: str, isrc: str, video: str) -> dict[str, str]:
    codes = {"spotify": spotify, "isrc": isrc, "video": video}
    return {k: v.strip().casefold() for k, v in codes.items() if v and v.strip()}


def _same_code(a: dict[str, str], b: dict[str, str]) -> bool:
    return any(b.get(kind) == value for kind, value in a.items())


def _track_codes(t: Track) -> dict[str, str]:
    return _codes(t.spotify_id, t.isrc, t.video_id)


def _frame(tags, desc: str) -> str:
    frame = tags.get(f"TXXX:{desc}")
    return str(frame.text[0]) if frame is not None and frame.text else ""


def _number(text: str) -> int:
    try:
        return int(text)
    except ValueError:
        return 0


def _text(tags, key: str) -> str:
    frame = tags.get(key)
    return " ".join(str(x) for x in frame.text) if frame is not None else ""


def _load(path: Path):
    from mutagen.id3 import ID3

    try:
        return ID3(path)
    except Exception:  # noqa: BLE001 — tag ilegível: trata como arquivo de antes
        return None


def _text_differs(tags, t: Track) -> bool:
    """O título ou o artista inteiros gravados nas tags não são os da faixa. Tag vazia não conta."""
    for key, mine in (("TIT2", t.title), ("TPE1", t.artist)):
        theirs = normalize(_text(tags, key))
        if theirs and theirs != normalize(mine):
            return True
    return False


def recording_match(path: Path, t: Track) -> int:
    """NONE, WEAK ou STRONG para o arquivo e a faixa. Link simbólico e o que não é arquivo: NONE.
    Não usa a duração do áudio do arquivo: ela vem do YouTube e pode diferir bastante da da origem."""
    if path.is_symlink() or not path.is_file():
        return NONE
    tags = _load(path)
    if tags is None:
        return WEAK
    mine = _track_codes(t)
    theirs = _codes(_frame(tags, SPOTIFY_TAG), _frame(tags, ISRC_TAG), _frame(tags, VIDEO_TAG))
    if _same_code(theirs, mine):
        return STRONG
    if _text_differs(tags, t):
        return NONE
    known = _number(_frame(tags, DURATION_TAG))
    if known and t.duration > 0:
        return STRONG if abs(known - t.duration) <= TOLERANCE else NONE
    return WEAK


def same_recording(path: Path, track: Track) -> bool:
    """O arquivo é a gravação desta faixa? Arquivo de antes (sem as tags novas, ou com tags
    ilegíveis) com o mesmo artista e título conta como a mesma, como sempre contou."""
    return recording_match(path, track) > NONE


def same_track(a: Track, b: Track) -> bool:
    """As duas faixas de uma lista são a mesma gravação? Mesmas regras de `same_recording`."""
    if _same_code(_track_codes(a), _track_codes(b)):
        return True
    if normalize(a.artist) != normalize(b.artist) or normalize(a.title) != normalize(b.title):
        return False
    if a.duration > 0 and b.duration > 0:
        return abs(a.duration - b.duration) <= TOLERANCE
    return True
