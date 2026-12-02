"""Confere pelo conteúdo que o arquivo da prévia é o áudio esperado e mede a duração de verdade.

Só passam dois formatos, sem conversão: M4A com uma única faixa de áudio AAC (`audio/mp4`, inclusive o
fragmentado do DASH) e WebM com uma única faixa de áudio Opus (`audio/webm`). Vídeo, mais de uma faixa,
áudio protegido, outro codec, MP3, página de erro ou arquivo cortado: recusado (UNSUPPORTED), qualquer
que seja a extensão.

A duração é a soma das amostras (MP4) ou o último bloco (WebM), e não só a que o cabeçalho diz. Se o
cabeçalho disser mais, vale o maior dos dois: o limite de tempo nunca depende de um número que o servidor
de vídeos possa ter informado errado.

O arquivo é lido em pedaços limitados, nunca inteiro na memória, e nunca por um link.
"""

from __future__ import annotations

import math
import os
import stat
import struct
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from trackport.preview import errors
from trackport.preview.errors import PreviewError

MP4, WEBM = "audio/mp4", "audio/webm"
MAX_BOX = 8 << 20  # bytes de uma caixa de índice (moov, moof) lida de uma vez
CHECK_EVERY = 256  # elementos entre uma olhada e outra no cancelamento

_BINARY = getattr(os, "O_BINARY", 0)
_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
_NONBLOCK = getattr(os, "O_NONBLOCK", 0)  # um FIFO no lugar do arquivo não trava a leitura
_UNKNOWN = {0xFFFFFFFF, 0xFFFFFFFFFFFFFFFF}


class _Bad(Exception):
    """O conteúdo não é o áudio esperado."""


@dataclass(frozen=True)
class Audio:
    media_type: str
    seconds: float
    size: int
    identity: tuple[int, int, int, int]  # (dispositivo, inode, tamanho, mtime_ns) do arquivo conferido


def identity(st: os.stat_result) -> tuple[int, int, int, int]:
    return (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)


def _plain_file(st: os.stat_result) -> bool:
    reparse = getattr(st, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    return stat.S_ISREG(st.st_mode) and not reparse


def inspect(path: Path, check: Callable[[], None] = lambda: None) -> Audio:
    """Tipo e duração do áudio. Levanta PreviewError: UNSUPPORTED se não é o áudio esperado; FAILED se não
    deu para ler; e o que `check()` levantar (cancelamento, tempo esgotado), que é chamado no caminho."""
    check()
    try:
        before = os.lstat(path)
        if not _plain_file(before):
            raise PreviewError(errors.UNSUPPORTED)
        fd = os.open(path, os.O_RDONLY | _BINARY | _NOFOLLOW | _NONBLOCK)
    except PreviewError:
        raise
    except OSError:
        raise PreviewError(errors.UNSUPPORTED) from None
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or (st.st_dev, st.st_ino) != (before.st_dev, before.st_ino):
            raise PreviewError(errors.UNSUPPORTED)
        try:
            head = f.read(8)
            if head[4:8] == b"ftyp":
                kind, seconds = MP4, _mp4(f, st.st_size, check)
            elif head[:4] == b"\x1a\x45\xdf\xa3":
                kind, seconds = WEBM, _webm(f, st.st_size, check)
            else:
                raise _Bad
        except (_Bad, struct.error, ValueError, IndexError, OverflowError):
            raise PreviewError(errors.UNSUPPORTED) from None
        except OSError:
            raise PreviewError(errors.FAILED) from None
        if not (math.isfinite(seconds) and seconds > 0):
            raise PreviewError(errors.UNSUPPORTED)
        if identity(os.fstat(fd)) != identity(st):  # mudou enquanto era lido
            raise PreviewError(errors.FAILED)
    return Audio(kind, seconds, st.st_size, identity(st))


# ───────────── MP4 ─────────────


def _boxes(f: BinaryIO, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    """(tipo, início do conteúdo, fim) de cada caixa entre `start` e `end` do arquivo."""
    pos = start
    while pos < end:
        if end - pos < 8:
            raise _Bad
        f.seek(pos)
        size, kind = struct.unpack(">I4s", f.read(8))
        head = 8
        if size == 1:
            size, head = struct.unpack(">Q", f.read(8))[0], 16
        elif size == 0:
            size = end - pos
        if size < head or pos + size > end:
            raise _Bad
        yield kind, pos + head, pos + size
        pos += size


def _mem(buf: bytes, start: int, end: int) -> Iterator[tuple[bytes, int, int]]:
    """O mesmo que `_boxes`, dentro de uma caixa já lida."""
    pos = start
    while pos < end:
        if end - pos < 8:
            raise _Bad
        size, kind = struct.unpack_from(">I4s", buf, pos)
        head = 8
        if size == 1:
            size, head = struct.unpack_from(">Q", buf, pos + 8)[0], 16
        elif size == 0:
            size = end - pos
        if size < head or pos + size > end:
            raise _Bad
        yield kind, pos + head, pos + size
        pos += size


def _read(f: BinaryIO, start: int, end: int) -> bytes:
    if end - start > MAX_BOX:
        raise _Bad
    f.seek(start)
    data = f.read(end - start)
    if len(data) != end - start:
        raise _Bad
    return data


def _header_time(buf: bytes, at: int) -> tuple[int, int]:
    """(escala, duração) de um mvhd ou mdhd."""
    if buf[at] == 1:
        scale, duration = struct.unpack_from(">IQ", buf, at + 20)
    else:
        scale, duration = struct.unpack_from(">II", buf, at + 12)
    return scale, 0 if duration in _UNKNOWN else duration


@dataclass
class _Track:
    scale: int = 0
    claimed: int = 0
    samples: int = 0  # soma do stts, na escala da faixa
    handler: bytes = b""
    codec: bytes = b""


def _mp4(f: BinaryIO, size: int, check: Callable[[], None]) -> float:
    track: _Track | None = None
    claims: list[float] = []
    trex = 0
    fragments = 0
    has_data = False
    for n, (kind, a, b) in enumerate(_boxes(f, 0, size)):
        if n % CHECK_EVERY == 0:
            check()
        if n == 0:
            if kind != b"ftyp":
                raise _Bad
        elif kind == b"moov":
            if track is not None:
                raise _Bad
            track, claims, trex = _moov(_read(f, a, b))
        elif kind == b"moof":
            if track is None:
                raise _Bad
            fragments += _moof(_read(f, a, b), trex)
            check()
        elif kind == b"mdat":
            has_data = True
    if track is None or not has_data:
        raise _Bad
    real = (track.samples + fragments) / track.scale
    return max(real, *claims) if real > 0 else 0.0


def _moov(buf: bytes) -> tuple[_Track, list[float], int]:
    movie_scale = movie_duration = fragment_duration = trex = 0
    tracks: list[_Track] = []
    for kind, a, b in _mem(buf, 0, len(buf)):
        if kind == b"mvhd":
            movie_scale, movie_duration = _header_time(buf, a)
        elif kind == b"trak":
            tracks.append(_trak(buf, a, b))
        elif kind == b"mvex":
            for k, a2, _ in _mem(buf, a, b):
                if k == b"mehd":
                    fmt = ">Q" if buf[a2] == 1 else ">I"
                    fragment_duration = struct.unpack_from(fmt, buf, a2 + 4)[0]
                elif k == b"trex":
                    trex = struct.unpack_from(">I", buf, a2 + 12)[0]
    if len(tracks) != 1:
        raise _Bad
    t = tracks[0]
    if t.handler != b"soun" or t.codec != b"mp4a" or t.scale <= 0:
        raise _Bad
    claims = [t.claimed / t.scale]
    if movie_scale > 0:
        claims += [movie_duration / movie_scale, fragment_duration / movie_scale]
    return t, claims, trex


def _trak(buf: bytes, a: int, b: int) -> _Track:
    t = _Track()
    for kind, a2, b2 in _mem(buf, a, b):
        if kind != b"mdia":
            continue
        for k, a3, b3 in _mem(buf, a2, b2):
            if k == b"mdhd":
                t.scale, t.claimed = _header_time(buf, a3)
            elif k == b"hdlr":
                t.handler = buf[a3 + 8 : a3 + 12]
            elif k == b"minf":
                for k4, a4, b4 in _mem(buf, a3, b3):
                    if k4 == b"stbl":
                        _stbl(buf, a4, b4, t)
    return t


def _stbl(buf: bytes, a: int, b: int, t: _Track) -> None:
    for kind, a2, b2 in _mem(buf, a, b):
        if kind == b"stsd":
            if struct.unpack_from(">I", buf, a2 + 4)[0] != 1:
                raise _Bad
            entries = list(_mem(buf, a2 + 8, b2))
            if len(entries) != 1:
                raise _Bad
            t.codec = entries[0][0]
        elif kind == b"stts":
            count = struct.unpack_from(">I", buf, a2 + 4)[0]
            if a2 + 8 + count * 8 > b2:
                raise _Bad
            t.samples += sum(n * d for n, d in struct.iter_unpack(">II", buf[a2 + 8 : a2 + 8 + count * 8]))


def _moof(buf: bytes, trex: int) -> int:
    total = 0
    for kind, a, b in _mem(buf, 0, len(buf)):
        if kind != b"traf":
            continue
        default = trex
        for k, a2, b2 in _mem(buf, a, b):
            flags = int.from_bytes(buf[a2 + 1 : a2 + 4], "big")
            if k == b"tfhd":
                at = a2 + 8 + (8 if flags & 0x01 else 0) + (4 if flags & 0x02 else 0)
                if flags & 0x08:
                    default = struct.unpack_from(">I", buf, at)[0]
            elif k == b"trun":
                count = struct.unpack_from(">I", buf, a2 + 4)[0]
                at = a2 + 8 + (4 if flags & 0x01 else 0) + (4 if flags & 0x04 else 0)
                per = 4 * sum(1 for bit in (0x100, 0x200, 0x400, 0x800) if flags & bit)
                if at + count * per > b2:
                    raise _Bad
                if flags & 0x100:
                    total += sum(struct.unpack_from(">I", buf, at + i * per)[0] for i in range(count))
                else:
                    total += count * default
    return total


# ───────────── WebM ─────────────

_EBML, _DOCTYPE, _SEGMENT = 0x1A45DFA3, 0x4282, 0x18538067
_INFO, _SCALE, _DURATION = 0x1549A966, 0x2AD7B1, 0x4489
_TRACKS, _ENTRY, _NUMBER, _TYPE, _CODEC = 0x1654AE6B, 0xAE, 0xD7, 0x83, 0x86
_CLUSTER, _TIMESTAMP, _SIMPLE, _GROUP, _BLOCK = 0x1F43B675, 0xE7, 0xA3, 0xA0, 0xA1


def _element(f: BinaryIO, pos: int, end: int) -> tuple[int, int, int, bool]:
    """(id, início do conteúdo, fim, tamanho desconhecido) do elemento em `pos`."""
    f.seek(pos)
    first = f.read(1)
    if not first or first[0] == 0:
        raise _Bad
    id_len = 8 - first[0].bit_length() + 1
    if id_len > 4:
        raise _Bad
    raw_id = first + f.read(id_len - 1)
    lead = f.read(1)
    if len(raw_id) != id_len or not lead or lead[0] == 0:
        raise _Bad
    size_len = 8 - lead[0].bit_length() + 1
    rest = f.read(size_len - 1)
    if len(rest) != size_len - 1:
        raise _Bad
    value = int.from_bytes(bytes([lead[0] & (0xFF >> size_len)]) + rest, "big")
    unknown = value == (1 << (7 * size_len)) - 1
    start = pos + id_len + size_len
    stop = end if unknown else start + value
    if stop > end:
        raise _Bad
    return int.from_bytes(raw_id, "big"), start, stop, unknown


def _children(f: BinaryIO, start: int, end: int) -> Iterator[tuple[int, int, int]]:
    pos = start
    while pos < end:
        ident, a, b, unknown = _element(f, pos, end)
        if unknown:
            raise _Bad
        yield ident, a, b
        pos = b


def _bytes(f: BinaryIO, a: int, b: int, limit: int = 64) -> bytes:
    if b - a > limit:
        raise _Bad
    f.seek(a)
    data = f.read(b - a)
    if len(data) != b - a:
        raise _Bad
    return data


def _uint(f: BinaryIO, a: int, b: int) -> int:
    return int.from_bytes(_bytes(f, a, b, 8), "big")


def _webm(f: BinaryIO, size: int, check: Callable[[], None]) -> float:
    ident, a, b, unknown = _element(f, 0, size)
    if ident != _EBML or unknown:
        raise _Bad
    doctype = b""
    for k, a2, b2 in _children(f, a, b):
        if k == _DOCTYPE:
            doctype = _bytes(f, a2, b2).rstrip(b"\0")
    if doctype != b"webm":
        raise _Bad
    ident, seg_a, seg_b, _ = _element(f, b, size)
    if ident != _SEGMENT:
        raise _Bad
    scale, claimed = 1_000_000, 0.0
    tracks: list[tuple[int, int, bytes]] = []
    last: int | None = None
    blocks = 0
    for n, (k, a2, b2) in enumerate(_children(f, seg_a, seg_b)):
        if n % CHECK_EVERY == 0:
            check()
        if k == _INFO:
            for k3, a3, b3 in _children(f, a2, b2):
                if k3 == _SCALE:
                    scale = _uint(f, a3, b3)
                elif k3 == _DURATION:
                    raw = _bytes(f, a3, b3, 8)
                    value = struct.unpack(">d" if len(raw) == 8 else ">f", raw)[0]
                    claimed = value if math.isfinite(value) and value > 0 else 0.0
        elif k == _TRACKS:
            for k3, a3, b3 in _children(f, a2, b2):
                if k3 == _ENTRY:
                    tracks.append(_track_entry(f, a3, b3))
        elif k == _CLUSTER:
            if len(tracks) != 1:
                raise _Bad
            end, count = _cluster(f, a2, b2, tracks[0][0], check)
            blocks += count
            if end is not None:
                last = end if last is None else max(last, end)
    if len(tracks) != 1 or tracks[0][1:] != (2, b"A_OPUS") or not blocks or scale <= 0:
        raise _Bad
    real = (last or 0) * scale / 1e9
    return max(real, claimed * scale / 1e9) if real > 0 else 0.0


def _track_entry(f: BinaryIO, a: int, b: int) -> tuple[int, int, bytes]:
    number = kind = 0
    codec = b""
    for k, a2, b2 in _children(f, a, b):
        if k == _NUMBER:
            number = _uint(f, a2, b2)
        elif k == _TYPE:
            kind = _uint(f, a2, b2)
        elif k == _CODEC:
            codec = _bytes(f, a2, b2).rstrip(b"\0")
    return number, kind, codec


def _cluster(f: BinaryIO, a: int, b: int, track: int, check: Callable[[], None]) -> tuple[int | None, int]:
    """(maior tempo de bloco, quantidade de blocos) do cluster, na escala do arquivo."""
    base = 0
    rels: list[int] = []
    for n, (k, a2, b2) in enumerate(_children(f, a, b)):
        if n % CHECK_EVERY == CHECK_EVERY - 1:
            check()
        if k == _TIMESTAMP:
            base = _uint(f, a2, b2)
        elif k == _SIMPLE:
            rels.append(_block_time(f, a2, b2, track))
        elif k == _GROUP:
            for k3, a3, b3 in _children(f, a2, b2):
                if k3 == _BLOCK:
                    rels.append(_block_time(f, a3, b3, track))
    return (base + max(rels) if rels else None), len(rels)


def _block_time(f: BinaryIO, a: int, b: int, track: int) -> int:
    f.seek(a)
    head = f.read(min(b - a, 11))
    if not head or head[0] == 0:
        raise _Bad
    n = 8 - head[0].bit_length() + 1
    if len(head) < n + 3:
        raise _Bad
    number = int.from_bytes(bytes([head[0] & (0xFF >> n)]) + head[1:n], "big")
    if number != track:
        raise _Bad
    return struct.unpack_from(">h", head, n)[0]
