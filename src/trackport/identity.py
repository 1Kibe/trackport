"""Identidade de uma gravação: os códigos da origem ficam nas tags do MP3, e a comparação diz se um
arquivo (ou outra faixa) é a mesma gravação de uma faixa.

Dois "mesma música" diferentes não podem virar um arquivo só (versão ao vivo e de estúdio, movimentos
de uma obra clássica), e a mesma gravação com códigos diferentes (single e álbum) não pode virar dois.
Por isso os códigos só provam quando batem; códigos diferentes sozinhos não provam nada."""

from __future__ import annotations

import os
import threading
import time
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from trackport.models import Track
from trackport.utils import os_error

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


def track_codes(t: Track) -> dict[str, str]:
    """Os códigos da origem da faixa, já normalizados para comparar."""
    return _track_codes(t)


def same_code(a: dict[str, str], b: dict[str, str]) -> bool:
    """Algum código do mesmo tipo é igual: prova que é a mesma gravação."""
    return _same_code(a, b)


def file_codes(path: Path) -> dict[str, str]:
    """Os códigos gravados no MP3; vazio se não tem, se não dá para ler ou se não é um arquivo comum."""
    return sure_codes(path) or {}


def sure_codes(path: Path) -> dict[str, str] | None:
    """Como `file_codes`, mas None quando a resposta só vale para agora (ver `_info`): não dá para guardar."""
    if path.is_symlink() or not path.is_file():
        return {}
    try:
        info, sure = _info(path)
    except OSError:
        return {}
    if not sure:
        return None
    return info.codes if info else {}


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


@dataclass(frozen=True)
class _Info:
    """O que interessa de um MP3 para comparar: só texto e números (nunca a capa)."""

    codes: dict[str, str]
    duration: int  # a da origem, gravada nas tags; 0 se não houver
    title: str  # normalizados
    artist: str


# No Windows, o antivírus e a cópia de segurança abrem um arquivo sem deixar mais ninguém ler. Acaba logo:
# esperar menos de meio segundo evita tratar uma gravação como outra. Se nem assim ele abriu, os próximos
# não esperam por um tempo: numa pasta sem permissão de leitura, seria uma espera por música
_WAITS = (0.02, 0.05, 0.1, 0.2)
_HURRY = 5.0
_hurry_until = 0.0


def _open_tags(path: Path):
    """As tags (ID3) do arquivo. OSError se ele não abriu; outro erro se as tags são ilegíveis."""
    global _hurry_until
    from mutagen.id3 import ID3

    waits = _WAITS if os.name == "nt" and time.monotonic() >= _hurry_until else ()
    for wait in (*waits, None):
        try:
            return ID3(path)
        except Exception as e:
            held = os_error(e)
            if held is None:
                raise
            if not isinstance(held, PermissionError):
                raise held from e
            if wait is None:
                if waits:
                    _hurry_until = time.monotonic() + _HURRY
                raise held from e
            time.sleep(wait)


def _parse(path: Path) -> _Info | None:
    """Lê as tags do arquivo; None se ilegíveis (tratado como arquivo de antes). OSError se ele não abriu."""
    try:
        tags = _open_tags(path)
    except OSError:
        raise
    except Exception:  # noqa: BLE001 — tag ilegível
        return None
    return _Info(
        _codes(_frame(tags, SPOTIFY_TAG), _frame(tags, ISRC_TAG), _frame(tags, VIDEO_TAG)),
        _number(_frame(tags, DURATION_TAG)),
        normalize(_text(tags, "TIT2")),
        normalize(_text(tags, "TPE1")),
    )


@dataclass(frozen=True)
class _Hit:
    key: tuple[int, int]  # data de modificação (ns) e tamanho
    info: _Info | None


_CACHE_MAX = 20000
_cache: dict[str, _Hit] = {}
_cache_lock = threading.Lock()

# Um arquivo mexido há menos que isto ainda pode mudar sem mudar de data: o relógio dos arquivos anda aos
# saltos (cerca de 15 ms no Windows, 2 s num pendrive em FAT)
SETTLED_NS = 3_000_000_000


def _info(path: Path) -> tuple[_Info | None, bool]:
    """`_parse` com cache por arquivo: o mesmo arquivo, sem mudar de data e tamanho, não é lido de
    novo (o `compare` e a escolha de nomes olham cada arquivo a cada conferência).

    O segundo valor diz se a resposta é firme. Não é, e não fica guardada, quando o arquivo não abriu
    (outro programa o segura) ou quando ele acabou de ser mexido e está sem tags (pode estar no meio da
    gravação): guardar um desses enganos valeria até o arquivo mudar. FileNotFoundError se ele sumiu."""
    st = path.stat()
    key, name = (st.st_mtime_ns, st.st_size), str(path)
    with _cache_lock:
        hit = _cache.get(name)
    if hit is not None and hit.key == key:
        return hit.info, True
    try:
        info = _parse(path)
    except FileNotFoundError:
        raise
    except OSError:
        return None, False
    if info is None and abs(time.time_ns() - st.st_mtime_ns) < SETTLED_NS:
        return None, False
    with _cache_lock:
        if len(_cache) >= _CACHE_MAX:
            for old in list(_cache)[: _CACHE_MAX // 4]:  # as mais antigas entraram primeiro
                del _cache[old]
        _cache[name] = _Hit(key, info)
    return info, True


def _text_differs(info: _Info, t: Track) -> bool:
    """O título ou o artista inteiros gravados nas tags não são os da faixa. Tag vazia não conta."""
    return any(
        theirs and theirs != normalize(mine)
        for theirs, mine in ((info.title, t.title), (info.artist, t.artist))
    )


def recording_match(path: Path, t: Track, check_text: bool = False) -> int:
    """NONE, WEAK ou STRONG para o arquivo e a faixa. Link simbólico e o que não é arquivo: NONE.
    Não usa a duração do áudio do arquivo: ela vem do YouTube e pode diferir bastante da da origem.

    Por padrão decide só por códigos e pela duração da origem, e o resto é WEAK: quem corrigiu o
    título ou o artista de um MP3 à mão não pode perdê-lo. Com check_text=True, título ou artista
    inteiros diferentes dos da faixa são outra gravação; vale só onde o nome é ambíguo (o nome
    antigo, cortado em 120 caracteres, que serviu a movimentos diferentes de uma mesma obra)."""
    if path.is_symlink() or not path.is_file():
        return NONE
    try:
        info, _ = _info(path)
    except OSError:
        return NONE
    if info is None:
        return WEAK
    if _same_code(info.codes, _track_codes(t)):
        return STRONG
    if check_text and _text_differs(info, t):
        return NONE
    if info.duration and t.duration > 0:
        return STRONG if abs(info.duration - t.duration) <= TOLERANCE else NONE
    return WEAK


def same_recording(path: Path, track: Track) -> bool:
    """O arquivo é a gravação desta faixa? Confere também o título e o artista inteiros das tags.
    Arquivo de antes (sem as tags novas, ou com tags ilegíveis) com o mesmo artista e título conta
    como a mesma, como sempre contou."""
    return recording_match(path, track, check_text=True) > NONE


def same_track(a: Track, b: Track) -> bool:
    """As duas faixas de uma lista são a mesma gravação? Mesmas regras de `same_recording`."""
    if _same_code(_track_codes(a), _track_codes(b)):
        return True
    if normalize(a.artist) != normalize(b.artist) or normalize(a.title) != normalize(b.title):
        return False
    if a.duration > 0 and b.duration > 0:
        return abs(a.duration - b.duration) <= TOLERANCE
    return True
