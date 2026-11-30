"""Baixa o áudio de uma faixa, converte pra MP3 e grava as tags."""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from trackport import loudness, matcher, naming, tagger, ytdlp
from trackport.models import Track
from trackport.utils import publish_new

# Resultado de download(): "ok", "skipped" (o MP3 já existe), "not_found" ou "failed".
OK, SKIPPED, NOT_FOUND, FAILED = "ok", "skipped", "not_found", "failed"

# Etapas avisadas para on_progress(etapa, fração 0..1 ou None, velocidade em bytes/s ou None).
SEARCHING, DOWNLOADING, CONVERTING, TAGGING = "searching", "downloading", "converting", "tagging"

ProgressFn = Callable[[str, "float | None", "float | None"], None]

# Cada download trabalha numa pasta exclusiva dentro da pasta de destino e só publica o MP3 pronto.
TMP_PREFIX = ".trackport-tmp-"
_TMP_NAME = re.compile(rf"{re.escape(TMP_PREFIX)}\w+")
STALE_AFTER = 24 * 3600  # segundos: pastas temporárias mais velhas que isso são de um download morto


class Cancelled(Exception):
    """O download foi interrompido por should_cancel() (cancelamento ou pausa)."""


class NeedsChoice(Exception):
    """Nenhum resultado é certo, mas há opções: a pessoa escolhe. Nada foi baixado nem criado."""

    def __init__(self, options: list[matcher.Candidate]) -> None:
        super().__init__(f"{len(options)} opções para conferir")
        self.options = options


def _noop(stage: str, fraction: float | None = None, speed: float | None = None) -> None:
    pass


def outtmpl(outdir: Path, name: str) -> str:
    """Modelo de nome do yt-dlp. `%` é código de formatação para ele, então o nome da
    faixa e da pasta entram com `%` escapado e só a extensão fica como campo."""
    return str(outdir / name).replace("%", "%%") + ".%(ext)s"


def is_tmp_name(name: str) -> bool:
    """O nome inteiro é o de uma pasta temporária de download (nada antes, nada depois)."""
    return _TMP_NAME.fullmatch(name) is not None


def _real_dir(path: Path) -> bool:
    """Pasta de verdade: nem link simbólico nem junção do Windows."""
    isjunction = getattr(os.path, "isjunction", lambda p: False)
    return path.is_dir() and not path.is_symlink() and not isjunction(path)


def remove_tmp(path: Path) -> None:
    """Apaga uma pasta temporária de download. Só apaga pasta de verdade com o nome exato do
    prefixo: nada que tenha outro nome, nem link, é tocado."""
    if is_tmp_name(path.name) and _real_dir(path):
        shutil.rmtree(path, ignore_errors=True)


def clean_stale(folder: Path, older_than: float = STALE_AFTER) -> int:
    """Apaga as pastas temporárias que sobraram de downloads interrompidos há mais de `older_than`
    segundos (queda de energia, processo morto). Devolve quantas apagou."""
    removed = 0
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return 0
    for entry in entries:
        path = Path(entry.path)
        try:
            old = time.time() - entry.stat(follow_symlinks=False).st_mtime > older_than
        except OSError:
            continue
        if old and is_tmp_name(entry.name) and _real_dir(path):
            remove_tmp(path)
            removed += 1
    return removed


def file_name(t: Track) -> str:
    """Nome base do MP3 de uma faixa, sem extensão. Quem escolhe o nome de verdade (outra gravação
    com o mesmo nome, arquivo de antes) é naming.choose_name, que olha o disco."""
    return naming.base_name(t)


def download(
    t: Track,
    outdir: Path,
    bitrate: str,
    on_progress: ProgressFn | None = None,
    should_cancel: Callable[[], bool] | None = None,
    name: str | None = None,
) -> tuple[str, str]:
    """Devolve (status, nome do arquivo sem extensão). Levanta Cancelled se should_cancel()
    ficar verdadeiro no meio do caminho e NeedsChoice (antes de criar pasta ou arquivo) se nenhum
    resultado é certo e há opções; matcher.SearchError se nenhuma busca respondeu. `name` é o nome já
    escolhido (library.fetch); sem ele, vale o nome base da faixa.

    Tudo (baixar, converter, tags, volume) acontece numa pasta temporária exclusiva: o nome final
    só aparece com o MP3 pronto e nunca sobrescreve um arquivo que já exista."""
    notify = on_progress or _noop
    cancelled = should_cancel or (lambda: False)
    name = name or file_name(t)
    final = outdir / f"{name}.mp3"
    if os.path.lexists(final):
        return SKIPPED, name
    if cancelled():
        raise Cancelled
    notify(SEARCHING, None, None)
    found = matcher.find(t)
    if not found.sure:
        if found.options:
            raise NeedsChoice(found.options)
        return NOT_FOUND, name
    vid = found.sure.video_id
    if cancelled():
        raise Cancelled
    outdir.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=TMP_PREFIX, dir=outdir))
    try:
        ready = _convert(t, vid, work, bitrate, notify, cancelled)
        if not ready:
            return FAILED, name
        notify(TAGGING, None, None)
        tagger.tag_mp3(ready, t)
        loudness.apply(ready)  # ReplayGain: se falhar, a faixa fica sem ganho e o download vale
        # outro processo pode ter terminado a mesma música enquanto este baixava: fica o dele
        return (OK if publish_new(ready, final) else SKIPPED), name
    finally:
        remove_tmp(work)


def _convert(t, vid, work: Path, bitrate: str, notify, cancelled) -> Path | None:
    """Baixa o vídeo e converte para MP3 dentro de `work`. Devolve o MP3, ou None se não saiu."""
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
        outtmpl=outtmpl(work, "audio"),
        postprocessors=[{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": bitrate}],
        progress_hooks=[progress_hook],
        postprocessor_hooks=[postprocessor_hook],
    )
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([f"https://music.youtube.com/watch?v={vid}"])
    except DownloadCancelled:
        raise Cancelled from None
    mp3 = work / "audio.mp3"
    return mp3 if mp3.is_file() else None
