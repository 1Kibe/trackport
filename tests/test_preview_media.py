"""Conferência pelo conteúdo: só M4A (AAC) ou WebM (Opus), com a duração das amostras."""

from __future__ import annotations

import os
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

from trackport.preview import errors, media
from trackport.preview.errors import PreviewError

# ───────────── MP4 feito à mão ─────────────


def box(kind: bytes, payload: bytes = b"") -> bytes:
    return struct.pack(">I", 8 + len(payload)) + kind + payload


def full(kind: bytes, payload: bytes, version: int = 0, flags: int = 0) -> bytes:
    return box(kind, struct.pack(">I", (version << 24) | flags) + payload)


def mvhd(timescale: int, duration: int) -> bytes:
    return full(b"mvhd", struct.pack(">IIII", 0, 0, timescale, duration) + b"\0" * 80)


def mdhd(timescale: int, duration: int) -> bytes:
    return full(b"mdhd", struct.pack(">IIII", 0, 0, timescale, duration) + b"\0" * 4)


def hdlr(handler: bytes) -> bytes:
    return full(b"hdlr", b"\0" * 4 + handler + b"\0" * 12 + b"som\0")


def trak(handler=b"soun", codec=b"mp4a", timescale=1000, stts=((10, 1000),), claimed=0) -> bytes:
    entry = box(codec, b"\0" * 28)
    stsd = full(b"stsd", struct.pack(">I", 1) + entry)
    stts_box = full(b"stts", struct.pack(">I", len(stts)) + b"".join(struct.pack(">II", *e) for e in stts))
    stbl = box(b"stbl", stsd + stts_box)
    minf = box(b"minf", box(b"smhd", b"\0" * 8) + stbl)
    mdia = box(b"mdia", mdhd(timescale, claimed) + hdlr(handler) + minf)
    return box(b"trak", full(b"tkhd", b"\0" * 80) + mdia)


def mp4(*, traks=None, claimed=0, mvex=b"", tail=b"", mdat=True) -> bytes:
    traks = [trak()] if traks is None else traks
    moov = box(b"moov", mvhd(1000, claimed) + b"".join(traks) + mvex)
    return box(b"ftyp", b"M4A \0\0\0\0M4A isom") + moov + tail + (box(b"mdat", b"\x21" * 64) if mdat else b"")


def moof(durations=None, count=0, default=None) -> bytes:
    tf_flags = 0x020000 | (0x08 if default is not None else 0)
    tfhd = full(
        b"tfhd",
        struct.pack(">I", 1) + (struct.pack(">I", default) if default is not None else b""),
        0,
        tf_flags,
    )
    if durations is not None:
        trun = full(
            b"trun",
            struct.pack(">I", len(durations)) + b"".join(struct.pack(">I", d) for d in durations),
            0,
            0x100,
        )
    else:
        trun = full(b"trun", struct.pack(">I", count), 0, 0)
    return box(b"moof", full(b"mfhd", struct.pack(">I", 1)) + box(b"traf", tfhd + trun))


def trex(default: int) -> bytes:
    return box(b"mvex", full(b"trex", struct.pack(">IIIII", 1, 1, default, 0, 0)))


# ───────────── WebM feito à mão ─────────────


def vint_size(n: int) -> bytes:
    return bytes([0x01]) + n.to_bytes(7, "big")  # 8 bytes, sempre cabe


def el(ident: int, payload: bytes) -> bytes:
    return ident.to_bytes((ident.bit_length() + 7) // 8, "big") + vint_size(len(payload)) + payload


def uint(ident: int, value: int) -> bytes:
    return el(ident, value.to_bytes(4, "big"))


def block(rel: int, track: int = 1) -> bytes:
    return el(0xA3, bytes([0x80 | track]) + struct.pack(">h", rel) + b"\x80" + b"\xfc\xff\xfe")


def webm(*, doctype=b"webm", track_type=2, codec=b"A_OPUS", claimed=None, clusters=((0, (0, 20)),), tracks=1):
    header = el(0x1A45DFA3, el(0x4282, doctype))
    info = uint(0x2AD7B1, 1_000_000) + (
        el(0x4489, struct.pack(">d", claimed)) if claimed is not None else b""
    )
    entry = el(0xAE, uint(0xD7, 1) + uint(0x83, track_type) + el(0x86, codec))
    body = el(0x1549A966, info) + el(0x1654AE6B, entry * tracks)
    for ts, rels in clusters:
        body += el(0x1F43B675, uint(0xE7, ts) + b"".join(block(r) for r in rels))
    return header + el(0x18538067, body)


def write(tmp_path: Path, data: bytes, name: str = "a.audio") -> Path:
    path = tmp_path / name
    path.write_bytes(data)
    return path


def unsupported(path: Path) -> None:
    with pytest.raises(PreviewError) as e:
        media.inspect(path)
    assert e.value.code == errors.UNSUPPORTED


# ───────────── M4A ─────────────


def test_plain_m4a_duration_comes_from_the_samples(tmp_path):
    # o cabeçalho diz 5 s; as amostras somam 30 s
    audio = media.inspect(write(tmp_path, mp4(traks=[trak(stts=((30, 1000),), claimed=5000)], claimed=5000)))
    assert audio.media_type == "audio/mp4"
    assert audio.seconds == pytest.approx(30)
    assert audio.size > 0


def test_header_longer_than_the_samples_counts_the_longer_one(tmp_path):
    audio = media.inspect(write(tmp_path, mp4(traks=[trak(stts=((10, 1000),))], claimed=3_600_000)))
    assert audio.seconds == pytest.approx(3600)


def test_fragmented_m4a_sums_every_fragment(tmp_path):
    data = mp4(
        traks=[trak(stts=())],
        mvex=trex(500),
        tail=moof([1000] * 20) + moof(count=40) + moof(count=10, default=2000),
    )
    audio = media.inspect(write(tmp_path, data))
    # 20 s + 40 x 0,5 s (padrão do trex) + 10 x 2 s (padrão do tfhd)
    assert audio.seconds == pytest.approx(60)


@pytest.mark.parametrize(
    "data",
    [
        mp4(traks=[trak(handler=b"vide", codec=b"avc1")]),
        mp4(traks=[trak(), trak(handler=b"vide", codec=b"avc1")]),
        mp4(traks=[trak(codec=b"enca")]),
        mp4(traks=[trak(codec=b"ac-3")]),
        mp4(traks=[]),
        mp4(traks=[trak(stts=())]),  # nenhuma amostra
        mp4(mdat=False),
        box(b"moov", b"") + box(b"ftyp", b"M4A "),
        box(b"ftyp", b"M4A ") + struct.pack(">I", 999_999) + b"moov",  # caixa passa do fim do arquivo
        box(b"ftyp", b"M4A ") + struct.pack(">I", 3) + b"moov",  # tamanho impossível
        mp4() + mp4(),  # dois moov
    ],
)
def test_anything_but_one_aac_audio_track_is_refused(tmp_path, data):
    unsupported(write(tmp_path, data))


# ───────────── WebM ─────────────


def test_webm_opus_duration_comes_from_the_blocks(tmp_path):
    # o cabeçalho diz 1 s; os blocos vão a 61 s
    data = webm(claimed=1000.0, clusters=((0, (0, 500)), (60_000, (0, 1000))))
    audio = media.inspect(write(tmp_path, data))
    assert audio.media_type == "audio/webm"
    assert audio.seconds == pytest.approx(61)


def test_webm_header_longer_than_blocks_counts_the_longer_one(tmp_path):
    audio = media.inspect(write(tmp_path, webm(claimed=2_000_000.0)))
    assert audio.seconds == pytest.approx(2000)


@pytest.mark.parametrize(
    "data",
    [
        webm(track_type=1, codec=b"V_VP9"),
        webm(codec=b"A_VORBIS"),
        webm(doctype=b"matroska"),
        webm(tracks=2),
        webm(clusters=()),
        webm()[:-3],  # cortado no meio de um bloco
    ],
)
def test_webm_that_is_not_one_opus_audio_track_is_refused(tmp_path, data):
    unsupported(write(tmp_path, data))


# ───────────── qualquer outra coisa ─────────────


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x64" * 100,  # MP3
        b"<!doctype html><html><body>erro</body></html>",
        b"\x00" * 4096,
        os.urandom(4096),
    ],
)
def test_other_content_is_refused_whatever_the_extension(tmp_path, data):
    unsupported(write(tmp_path, data, "audio.m4a"))


def test_a_link_is_never_followed(tmp_path):
    real = write(tmp_path, mp4(), "real.audio")
    link = tmp_path / "link.audio"
    try:
        link.symlink_to(real)
    except OSError:
        pytest.skip("o sistema não deixa criar links simbólicos")
    with pytest.raises(PreviewError):
        media.inspect(link)


def test_cancelling_during_the_check_stops_it(tmp_path):
    data = mp4(traks=[trak(stts=())], mvex=trex(500), tail=moof(count=10) * 50)
    calls = []

    def check():
        calls.append(1)
        if len(calls) == 3:
            raise PreviewError(errors.CANCELLED)

    with pytest.raises(PreviewError) as e:
        media.inspect(write(tmp_path, data), check)
    assert e.value.code == errors.CANCELLED


def test_identity_is_the_file_that_was_checked(tmp_path):
    path = write(tmp_path, mp4())
    audio = media.inspect(path)
    st = os.stat(path)
    assert audio.identity == (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)


# ───────────── arquivos de verdade, gerados pelo ffmpeg (sem rede) ─────────────

FFMPEG = shutil.which("ffmpeg")
VIDEO = "testsrc=duration=1:size=32x32:rate=5"


def ffmpeg(tmp_path: Path, name: str, *args: str) -> Path:
    out = tmp_path / name
    cmd = [FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", *args, str(out)]
    # com a máquina ocupada, gerar um vídeo pode demorar: o limite é folgado e os vídeos, mínimos
    if subprocess.run(cmd, capture_output=True, timeout=300).returncode or not out.exists():
        pytest.skip(f"este ffmpeg não gera {name}")
    return out


@pytest.mark.skipif(not FFMPEG, reason="sem ffmpeg")
@pytest.mark.parametrize(
    ("name", "args", "kind"),
    [
        ("a.m4a", ("-c:a", "aac"), "audio/mp4"),
        ("f.m4a", ("-c:a", "aac", "-movflags", "frag_keyframe+empty_moov+default_base_moof"), "audio/mp4"),
        ("d.m4a", ("-c:a", "aac", "-f", "mp4", "-movflags", "dash+frag_keyframe+empty_moov"), "audio/mp4"),
        ("o.webm", ("-c:a", "libopus"), "audio/webm"),
    ],
)
def test_real_files_made_by_ffmpeg(tmp_path, name, args, kind):
    audio = media.inspect(ffmpeg(tmp_path, name, *args))
    assert audio.media_type == kind
    assert audio.seconds == pytest.approx(3, abs=0.1)


@pytest.mark.skipif(not FFMPEG, reason="sem ffmpeg")
@pytest.mark.parametrize(
    ("name", "args"),
    [
        ("a.mp3", ("-c:a", "libmp3lame")),
        ("v.mp4", ("-f", "lavfi", "-i", VIDEO, "-c:v", "mpeg4", "-c:a", "aac", "-shortest")),
        (
            "v.webm",
            (
                "-f",
                "lavfi",
                "-i",
                VIDEO,
                "-c:v",
                "libvpx",
                "-deadline",
                "realtime",
                "-cpu-used",
                "8",
                "-c:a",
                "libopus",
                "-shortest",
            ),
        ),
        ("a.ogg", ("-c:a", "libopus")),
    ],
)
def test_real_files_that_are_not_the_expected_audio(tmp_path, name, args):
    unsupported(ffmpeg(tmp_path, name, *args))
