"""Baixa o áudio de uma faixa, converte pra MP3 e grava as tags."""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from trackport import loudness, matcher, naming, origin, places, soundcloud, tagger, ytdlp
from trackport.models import Track
from trackport.utils import is_sibling_name, publish_new

# Resultado de download(): "ok", "skipped" (o MP3 já existe), "not_found" ou "failed".
OK, SKIPPED, NOT_FOUND, FAILED = "ok", "skipped", "not_found", "failed"

# Etapas avisadas para on_progress(etapa, fração 0..1 ou None, velocidade em bytes/s ou None).
SEARCHING, DOWNLOADING, CONVERTING, TAGGING = "searching", "downloading", "converting", "tagging"

ProgressFn = Callable[[str, "float | None", "float | None"], None]

# Cada download trabalha numa pasta exclusiva dentro da pasta de destino e só publica o MP3 pronto.
TMP_PREFIX = ".trackport-tmp-"
_TMP_NAME = re.compile(rf"{re.escape(TMP_PREFIX)}\w+")
STALE_AFTER = 24 * 3600  # segundos: pastas temporárias mais velhas que isso são de um download morto
# SoundCloud: o melhor formato que houver (sem qualidade mínima), nunca a prévia de 30 s das faixas Go+
SOUNDCLOUD_FORMAT = "bestaudio[format_id!*=preview]/best[format_id!*=preview]"


class Cancelled(Exception):
    """O download foi interrompido por should_cancel() (cancelamento ou pausa)."""


class PreviewOnly(Exception):
    """O SoundCloud só deu a prévia de 30 s da faixa (Go+), ou o áudio saiu muito mais curto que ela.
    Nada foi publicado."""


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


def clean_stale_siblings(folder: Path, older_than: float = STALE_AFTER) -> int:
    """Apaga as cópias ocultas `.trackport-novo-*` que a publicação entre discos deixou na pasta (processo
    morto no meio) há mais de `older_than` segundos. Só o formato exato do nome, e só arquivo de verdade."""
    removed = 0
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return 0
    for entry in entries:
        try:
            old = time.time() - entry.stat(follow_symlinks=False).st_mtime > older_than
            if old and is_sibling_name(entry.name) and entry.is_file(follow_symlinks=False):
                os.unlink(entry.path)
                removed += 1
        except OSError:
            continue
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
    find: Callable[[Track], matcher.Result] | None = None,
) -> tuple[str, str]:
    """Devolve (status, nome do arquivo sem extensão). Levanta Cancelled se should_cancel()
    ficar verdadeiro no meio do caminho e NeedsChoice (antes de criar pasta ou arquivo) se nenhum
    resultado é certo e há opções; matcher.SearchError se nenhuma busca respondeu. `name` é o nome já
    escolhido (library.fetch); sem ele, vale o nome base da faixa. PreviewOnly se o áudio que a pessoa
    escolheu é só a prévia de 30 s do SoundCloud; se a busca achou a prévia sozinha, as outras opções vão
    para a pessoa (NeedsChoice) ou a faixa fica não encontrada. `find` é a busca a usar no lugar de
    matcher.find (a do job já vem adiantada, ver lookahead.py).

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
    found = (find or matcher.find)(t)
    if not found.sure:
        if found.options:
            raise NeedsChoice(found.options)
        return NOT_FOUND, name
    vid = found.sure.video_id
    if cancelled():
        raise Cancelled
    outdir.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=TMP_PREFIX, dir=places.work_for(outdir)))
    try:
        try:
            ready, info = _convert(t, vid, work, bitrate, notify, cancelled)
        except PreviewOnly:
            if t.audio_id:  # escolha da pessoa: ela fica sabendo
                raise
            rest = [o for o in found.options if o.video_id != vid and o.verdict != matcher.REJECTED]
            if rest:
                raise NeedsChoice(rest) from None
            return NOT_FOUND, name
        if not ready:
            return FAILED, name
        notify(TAGGING, None, None)
        tagger.tag_mp3(ready, t, audio_info(t, found.sure, info), thumb=str(info.get("thumbnail") or ""))
        loudness.apply(ready)  # ReplayGain: se falhar, a faixa fica sem ganho e o download vale
        # outro processo pode ter terminado a mesma música enquanto este baixava: fica o dele
        if publish_new(ready, final):
            places.changed(final)
            return OK, name
        return SKIPPED, name
    finally:
        remove_tmp(work)


def audio_info(t: Track, found: matcher.Candidate, info: dict | None = None) -> origin.AudioInfo:
    """O áudio que foi baixado, para gravar nas tags: o que o yt-dlp diz dele e, na falta, o que a busca
    viu. Quando o áudio veio direto (a origem é o YouTube ou a pessoa escolheu), o candidato só tem os
    dados da faixa, e título e canal ficam vazios se o yt-dlp não disse. No SoundCloud, o canal é quem
    publicou a faixa."""
    info = info or {}
    direct = bool(t.audio_id or t.video_id)
    title = info.get("title") or ("" if direct else found.title)
    channel = info.get("channel") or info.get("uploader") or ("" if direct else found.channel)
    secs = info.get("duration") or (0 if direct else found.duration)
    if direct:
        artist_channel = bool(channel) and matcher.channel_is_artist(t, str(channel))
    else:
        artist_channel = "channel" not in found.reasons and "artist" not in found.reasons
    try:
        duration = max(0, int(secs or 0))
    except (TypeError, ValueError):
        duration = 0
    return origin.AudioInfo(
        found.video_id, str(title), str(channel), duration, artist_channel, chosen=bool(t.audio_id)
    )


def fetch_audio(t: Track, vid: str, work: Path, bitrate: str, notify, cancelled) -> tuple[Path | None, dict]:
    """Baixa e converte o áudio `vid` (vídeo do YouTube ou `artista/faixa` do SoundCloud) para MP3 dentro de
    `work` (a troca de áudio usa isto). Devolve o MP3, ou None se não saiu, e o que o yt-dlp contou dele.
    PreviewOnly se o SoundCloud só tem a prévia de 30 s. `work` é uma pasta só deste download: se a primeira
    tentativa do YouTube falhar, tudo o que há dentro dela sai antes da segunda."""
    return _convert(t, vid, work, bitrate, notify, cancelled)


def _convert(t, vid, work: Path, bitrate: str, notify, cancelled) -> tuple[Path | None, dict]:
    """Baixa o áudio e converte para MP3 dentro de `work`. Devolve o MP3 (ou None se não saiu) e o que o
    yt-dlp contou dele (título, canal, duração, imagem). O endereço do SoundCloud é montado só com o caminho
    conferido."""
    import yt_dlp
    from yt_dlp.utils import DownloadCancelled

    sound = origin.audio_service(vid) == origin.SOUNDCLOUD
    url = soundcloud.page_url(vid) if sound else f"https://music.youtube.com/watch?v={vid}"
    seen: dict = {}

    def remember(d: dict) -> None:
        if isinstance(d.get("info_dict"), dict):
            seen.update(
                {
                    k: v
                    for k, v in d["info_dict"].items()
                    if k in ("title", "channel", "uploader", "duration", "thumbnail")
                }
            )

    def progress_hook(d: dict) -> None:
        remember(d)
        if cancelled():
            raise DownloadCancelled("interrompido")
        if d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            fraction = min(1.0, (d.get("downloaded_bytes") or 0) / total) if total else None
            notify(DOWNLOADING, fraction, d.get("speed"))

    def postprocessor_hook(d: dict) -> None:
        remember(d)
        if d.get("status") == "started":
            notify(CONVERTING, None, None)

    opts = ytdlp.options(
        quiet=True,
        no_warnings=True,
        noprogress=True,
        format=SOUNDCLOUD_FORMAT if sound else "bestaudio/best",
        # por padrão, o yt-dlp pula o pedaço que falha e o MP3 sai cortado: melhor falhar e tentar de novo
        skip_unavailable_fragments=False,
        fragment_retries=10,
        outtmpl=outtmpl(work, "audio"),
        postprocessors=[{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": bitrate}],
        progress_hooks=[progress_hook],
        postprocessor_hooks=[postprocessor_hook],
    )
    if sound:  # sem conta e sem cookie, e só o extrator de faixas do SoundCloud
        opts.update(
            cookiefile=None,
            cookiesfrombrowser=None,
            usenetrc=False,
            netrc_cmd=None,
            noplaylist=True,
            allowed_extractors=["soundcloud"],
        )
    try:
        if sound:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False, process=False)
                if not isinstance(info, dict) or info.get("_type", "video") != "video":
                    return None, seen
                remember({"info_dict": info})
                if soundcloud.only_preview(info):  # faixa Go+: só a prévia de 30 s
                    raise PreviewOnly
                ydl.process_ie_result(info, download=True)
        else:
            _youtube_audio(opts, url, work, cancelled)
    except DownloadCancelled:
        raise Cancelled from None
    mp3 = work / "audio.mp3"
    if not mp3.is_file():
        return None, seen
    if sound and cut_short(mp3, t, seen):
        raise PreviewOnly
    return mp3, seen


def _youtube_audio(opts: dict, url: str, work: Path, cancelled) -> None:
    """Baixa o áudio do YouTube primeiro pelos clientes sem o desafio JavaScript (`ytdlp.no_js`): o mesmo
    arquivo, sem rodar o JavaScript do player. Se o yt-dlp disser que essa tentativa falhou (formato que
    não existe nele, vídeo recusado, rede), vale o caminho de sempre, numa pasta sem as sobras dela. Um erro
    que não é do yt-dlp sobe como antes, e um cancelamento (no gancho de progresso, ou visto depois da
    falha) não tenta de novo."""
    import yt_dlp
    from yt_dlp.utils import DownloadError

    try:
        with yt_dlp.YoutubeDL(ytdlp.no_js(opts)) as ydl:
            ydl.download([url])
        return
    except DownloadError:  # a reserva é o caminho de antes, que dá o próprio erro se falhar também
        if cancelled():
            raise Cancelled from None
    _empty(work)
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.download([url])


def _empty(work: Path) -> None:
    """Tira tudo de dentro da pasta temporária do download (ela continua)."""
    for entry in list(work.iterdir()):
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry, ignore_errors=True)
        else:
            entry.unlink(missing_ok=True)


def cut_short(mp3: Path, t: Track, info: dict) -> bool:
    """O MP3 saiu muito mais curto (mais de matcher.REVIEW_SECONDS) que a faixa: a prévia de 30 s de uma
    faixa Go+ do SoundCloud, mesmo que a busca não tenha dito. Vale a duração que o SoundCloud informou e,
    na busca automática, também a da faixa; a escolha da pessoa só é comparada com a do SoundCloud."""
    from mutagen.mp3 import MP3

    try:
        length = MP3(mp3).info.length
    except Exception:  # noqa: BLE001 — não abre: não dá para dizer que é a prévia
        return False
    try:
        announced = max(0.0, float(info.get("duration") or 0))
    except (TypeError, ValueError):
        announced = 0.0
    expected = announced if t.audio_id else max(announced, float(t.duration or 0))
    return expected > 0 and length < expected - matcher.REVIEW_SECONDS
