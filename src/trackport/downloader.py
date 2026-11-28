"""Baixa o áudio de uma faixa, converte pra MP3 e grava as tags."""

from __future__ import annotations

import glob
from collections.abc import Callable
from pathlib import Path

from trackport import loudness, matcher, tagger, ytdlp
from trackport.models import Track
from trackport.utils import safe_name

# Resultado de download(): "ok", "skipped" (o MP3 já existe), "not_found" ou "failed".
OK, SKIPPED, NOT_FOUND, FAILED = "ok", "skipped", "not_found", "failed"

# Etapas avisadas para on_progress(etapa, fração 0..1 ou None, velocidade em bytes/s ou None).
SEARCHING, DOWNLOADING, CONVERTING, TAGGING = "searching", "downloading", "converting", "tagging"

ProgressFn = Callable[[str, "float | None", "float | None"], None]

_PARTIAL_SUFFIXES = {".part", ".ytdl", ".webm", ".m4a", ".opus", ".mp4", ".temp", ".tmp"}


class Cancelled(Exception):
    """O download foi interrompido por should_cancel() (cancelamento ou pausa)."""


def _noop(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
    pass


def outtmpl(outdir: Path, name: str) -> str:
    """Modelo de nome do yt-dlp. `%` é código de formatação para ele, então o nome da
    faixa e da pasta entram com `%` escapado e só a extensão fica como campo."""
    return str(outdir / name).replace("%", "%%") + ".%(ext)s"


def _cleanup_partials(outdir: Path, name: str) -> None:
    """Remove o que o yt-dlp deixou pela metade (o MP3 final só existe se terminou)."""
    for p in outdir.glob(f"{glob.escape(name)}.*"):
        if p.suffix.lower() in _PARTIAL_SUFFIXES or p.name.endswith(".part"):
            p.unlink(missing_ok=True)


def file_name(t: Track) -> str:
    """Nome do MP3 de uma faixa, sem extensão."""
    return safe_name(f"{t.artist} - {t.title}")


def download(
    t: Track,
    outdir: Path,
    bitrate: str,
    on_progress: ProgressFn | None = None,
    should_cancel: Callable[[], bool] | None = None,
) -> tuple[str, str]:
    """Devolve (status, nome do arquivo sem extensão). Levanta Cancelled se should_cancel()
    ficar verdadeiro no meio do caminho."""
    notify = on_progress or _noop
    cancelled = should_cancel or (lambda: False)
    name = file_name(t)
    final = outdir / f"{name}.mp3"
    if final.exists():
        return SKIPPED, name
    if cancelled():
        raise Cancelled
    notify(SEARCHING, None, None)
    vid = matcher.find_video(t)
    if not vid:
        return NOT_FOUND, name
    if cancelled():
        raise Cancelled
    import yt_dlp
    from yt_dlp.utils import DownloadCancelled

    def progress_hook(d: dict) -> None:
        if cancelled():
            raise DownloadCancelled("interrompido")
        if d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            fraction = min(1.0, (d.get("downloaded_bytes") or 0) / total) if total else None
            notify(DOWNLOADING, fraction, d.get("speed"))

    def postprocessor_hook(d: dict) -> None:
        if d.get("status") == "started":
            notify(CONVERTING, None, None)

    opts = ytdlp.options(
        quiet=True,
        no_warnings=True,
        noprogress=True,
        format="bestaudio/best",
        outtmpl=outtmpl(outdir, name),
        postprocessors=[{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": bitrate}],
        progress_hooks=[progress_hook],
        postprocessor_hooks=[postprocessor_hook],
    )
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([f"https://music.youtube.com/watch?v={vid}"])
    except DownloadCancelled:
        _cleanup_partials(outdir, name)
        raise Cancelled from None
    if not final.exists():
        return FAILED, name
    notify(TAGGING, None, None)
    tagger.tag_mp3(final, t)
    loudness.apply(final)  # ReplayGain: se falhar, a faixa fica sem ganho e o download vale
    return OK, name
