"""Baixa o áudio de uma faixa, converte pra MP3 e grava as tags."""

from __future__ import annotations

from pathlib import Path

from trackport import matcher, tagger, ytdlp
from trackport.models import Track
from trackport.utils import safe_name


def download(t: Track, outdir: Path, bitrate: str) -> tuple[str, str]:
    """Devolve (status, nome do arquivo sem extensão).
    status: "ok", "pulado" (já existe), "não encontrado" ou "falhou"."""
    name = safe_name(f"{t.artist} - {t.title}")
    final = outdir / f"{name}.mp3"
    if final.exists():
        return "pulado", name
    vid = matcher.find_video(t)
    if not vid:
        return "não encontrado", name
    import yt_dlp

    opts = ytdlp.options(
        quiet=True,
        no_warnings=True,
        noprogress=True,
        format="bestaudio/best",
        outtmpl=str(outdir / f"{name}.%(ext)s"),
        postprocessors=[{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": bitrate}],
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.download([f"https://music.youtube.com/watch?v={vid}"])
    if not final.exists():
        return "falhou", name
    tagger.tag_mp3(final, t)
    return "ok", name
