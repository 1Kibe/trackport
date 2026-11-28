"""Download de ponta a ponta sem internet: um áudio gerado pelo ffmpeg entra no lugar do YouTube
e passa pelo pós-processamento real do yt-dlp (conversão pra MP3) e pelas tags."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
import yt_dlp

from conftest import FakeResponse
from trackport import downloader, matcher, ytdlp
from trackport.models import Track

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100


def test_js_runtimes_order():
    o = ytdlp.options(quiet=True)
    assert list(o["js_runtimes"]) == ["deno", "node", "bun"] and o["quiet"] is True


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="precisa do ffmpeg no PATH")
def test_download_converts_and_tags(tmp_path: Path, monkeypatch, fake_get):
    from mutagen.id3 import ID3
    from mutagen.mp3 import MP3

    src = tmp_path / "src.webm"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=3",
            "-c:a",
            "libopus",
            str(src),
        ],
        check=True,
    )

    class FakeYDL(yt_dlp.YoutubeDL):
        def download(self, urls):  # usa o arquivo local e roda o pós-processamento de verdade
            info = {"id": "x", "ext": "webm", "title": "t", "url": src.as_uri(), "filepath": None}
            out = self.prepare_filename(info)
            Path(out).write_bytes(src.read_bytes())
            info["filepath"], info["__files_to_move"] = out, {}
            self.post_process(out, info)

    monkeypatch.setattr(matcher, "find_video", lambda t: "vid")
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    fake_get({"https://capa": FakeResponse(content=PNG)})

    t = Track(
        "Teste", ["Artista Teste"], album="Album X", track_no=3, cover_url="https://capa", isrc="BR0001"
    )
    out = tmp_path / "out"
    out.mkdir()
    status, name = downloader.download(t, out, "0")
    mp3 = out / f"{name}.mp3"
    assert status == "ok" and mp3.exists()

    tags = ID3(mp3)
    assert str(tags["TIT2"]) == "Teste" and str(tags["TPE1"]) == "Artista Teste"
    assert str(tags["TALB"]) == "Album X" and str(tags["TRCK"]) == "3" and str(tags["TSRC"]) == "BR0001"
    assert tags.getall("APIC")[0].mime == "image/png"
    assert MP3(mp3).info.length == pytest.approx(3, abs=0.2)

    assert downloader.download(t, out, "0")[0] == "pulado"


def test_not_found(tmp_path, monkeypatch):
    monkeypatch.setattr(matcher, "find_video", lambda t: None)
    assert downloader.download(Track("X", ["Y"]), tmp_path, "0") == ("não encontrado", "Y - X")
