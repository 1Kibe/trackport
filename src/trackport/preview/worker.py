"""O processo que baixa uma prévia: o lado de dentro.

Roda separado do servidor (`python -B -m trackport.preview.worker`, ou `TrackPort.exe --preview-worker`
no app empacotado), para o servidor poder encerrá-lo a qualquer momento junto com o que ele abriu (o
runtime JS do yt-dlp roda sem tempo limite). Recebe na entrada padrão uma linha JSON:

    {"video": "<11 caracteres>", "name": "<32 hex>.audio", "seconds": 1200, "bytes": 40000000, "deadline": 60}

e só grava `name` na pasta atual (a pasta das prévias do dono). Não escreve nada na saída: o resultado é
só o código de saída (`errors.exit_code`), sem nenhum texto do yt-dlp. Se a entrada padrão fechar (o
servidor fechou ou caiu) ou o prazo passar, encerra na hora, com o que ele tiver aberto.

O yt-dlp roda sem cookies, sem sessão do navegador, sem netrc, sem plugins, sem cache, sem configuração
do usuário (a API não lê arquivos de configuração), sem pós-processamento nem ffmpeg, sem legendas, capas
ou outros arquivos, e só com o extrator do YouTube, um vídeo e o formato original.
"""

from __future__ import annotations

import contextlib
import json
import math
import os
import re
import signal
import socket
import stat
import sys
import threading
from collections.abc import Callable
from typing import NoReturn

from trackport import ytdlp
from trackport.preview import errors

FLAG = "--preview-worker"
PLUGINS_OFF = "YTDLP_NO_PLUGINS"
# o original, sem conversão: m4a (toca em mais navegadores) e, se não houver, WebM com Opus; só áudio e só
# HTTPS direto (nada de HLS, DASH em pedaços, transmissão ao vivo ou juntar vídeo e áudio)
FORMAT = (
    "bestaudio[ext=m4a][acodec^=mp4a][vcodec=none][protocol=https]"
    "/bestaudio[ext=webm][acodec=opus][vcodec=none][protocol=https]"
)
BLOCK = 64 * 1024  # bytes por leitura: o limite de tamanho é conferido a cada bloco
MAX_LINE = 4096
SOCKET_TIMEOUT = 15

_VIDEO = re.compile(r"[A-Za-z0-9_-]{11}")
_NAME = re.compile(r"[0-9a-f]{32}\.audio")
_LIVE = {"is_live", "is_upcoming", "post_live"}
_EXTS = {"m4a", "webm"}


class Limit(Exception):
    """Um limite da prévia foi passado (ou o vídeo não serve): `code` é o erro."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class _Quiet:
    """Logger que não mostra nada: nenhum texto do yt-dlp sai deste processo."""

    def debug(self, msg: str) -> None:
        pass

    info = warning = error = debug


def options(name: str, max_bytes: int, hook: Callable[[dict], None]) -> dict:
    return ytdlp.options(
        quiet=True,
        no_warnings=True,
        noprogress=True,
        logger=_Quiet(),
        format=FORMAT,
        outtmpl={"default": name},  # só o nome: fica na pasta atual, que é a das prévias
        noplaylist=True,
        allowed_extractors=["youtube"],
        cachedir=False,
        cookiefile=None,
        cookiesfrombrowser=None,
        usenetrc=False,
        netrc_cmd=None,
        writesubtitles=False,
        writeautomaticsub=False,
        writethumbnail=False,
        writeinfojson=False,
        writedescription=False,
        writelink=False,
        getcomments=False,
        allow_unplayable_formats=False,
        live_from_start=False,
        postprocessors=[],
        fixup="never",
        external_downloader=None,
        nopart=True,
        continuedl=True,
        updatetime=False,
        buffersize=BLOCK,
        noresizebuffer=True,
        max_filesize=max_bytes,
        socket_timeout=SOCKET_TIMEOUT,
        retries=2,
        extractor_retries=1,
        progress_hooks=[hook],
    )


def check_progress(d: dict, name: str, max_bytes: int) -> None:
    """A cada bloco: o que já veio, o que o servidor anunciou e o arquivo no disco. Levanta Limit."""
    done = d.get("downloaded_bytes") or 0
    total = d.get("total_bytes") or 0
    if done > max_bytes or total > max_bytes:
        raise Limit(errors.TOO_LARGE)
    try:
        size = os.lstat(name).st_size
    except OSError:
        size = 0
    if size > max_bytes:
        raise Limit(errors.TOO_LARGE)


def _positive(value: object) -> bool:
    number = isinstance(value, int | float) and not isinstance(value, bool)
    return number and math.isfinite(value) and value > 0


def _number(value: object) -> float | None:
    return float(value) if _positive(value) else None


def _parse(req: object) -> tuple[str, str, float, int]:
    if not isinstance(req, dict):
        raise ValueError
    video, name, seconds, size = req["video"], req["name"], req["seconds"], req["bytes"]
    if not (isinstance(video, str) and _VIDEO.fullmatch(video)):
        raise ValueError
    if not (isinstance(name, str) and _NAME.fullmatch(name)):
        raise ValueError
    if not (_positive(seconds) and isinstance(size, int) and _positive(size) and _positive(req["deadline"])):
        raise ValueError
    return video, name, float(seconds), size


def _before(found: object, video: str, max_seconds: float, max_bytes: int) -> None:
    """O que o yt-dlp contou do vídeo e do formato escolhido, antes de baixar. Sem duração ou tamanho
    informados, segue: a conferência continua durante o download e depois, pelo conteúdo."""
    if not isinstance(found, dict) or found.get("_type", "video") != "video" or found.get("id") != video:
        raise Limit(errors.UNSUPPORTED)
    if found.get("is_live") or found.get("live_status") in _LIVE or found.get("requested_formats"):
        raise Limit(errors.UNSUPPORTED)
    if found.get("protocol") != "https" or found.get("ext") not in _EXTS:
        raise Limit(errors.UNSUPPORTED)
    if found.get("vcodec") not in (None, "none"):
        raise Limit(errors.UNSUPPORTED)
    duration = _number(found.get("duration"))
    if duration and duration > max_seconds:
        raise Limit(errors.TOO_LONG)
    size = _number(found.get("filesize")) or _number(found.get("filesize_approx"))
    if size and size > max_bytes:
        raise Limit(errors.TOO_LARGE)


def _after(name: str, max_bytes: int) -> None:
    try:
        st = os.lstat(name)
    except OSError:
        raise Limit(errors.FAILED) from None
    if not stat.S_ISREG(st.st_mode) or st.st_size == 0:
        raise Limit(errors.FAILED)
    if st.st_size > max_bytes:
        raise Limit(errors.TOO_LARGE)


def _is_network(exc: BaseException) -> bool:
    from yt_dlp.networking.exceptions import HTTPError, TransportError

    return isinstance(exc, TransportError | HTTPError | socket.timeout | TimeoutError | ConnectionError)


def _classify(exc: BaseException) -> str:
    """O erro a partir da exceção e das causas dela (o yt-dlp embrulha a original)."""
    todo, seen = [exc], set()
    while todo and len(seen) < 20:
        x = todo.pop()
        if x is None or id(x) in seen:
            continue
        seen.add(id(x))
        if isinstance(x, Limit):
            return x.code
        if isinstance(x, OSError) and errors.code_for(x) == errors.NO_SPACE:
            return errors.NO_SPACE
        if _is_network(x):
            return errors.NETWORK
        if "Requested format is not available" in str(x):
            return errors.UNSUPPORTED
        info = getattr(x, "exc_info", None)
        todo += [info[1] if info else None, getattr(x, "cause", None), x.__cause__, x.__context__]
    return errors.FAILED


def run(req: object, ydl_class=None) -> int:
    """Baixa a prévia pedida e devolve o código de saída."""
    try:
        video, name, max_seconds, max_bytes = _parse(req)
    except (KeyError, TypeError, ValueError):
        return errors.exit_code(errors.FAILED)
    if ydl_class is None:
        import yt_dlp

        ydl_class = yt_dlp.YoutubeDL
    try:
        with ydl_class(options(name, max_bytes, lambda d: check_progress(d, name, max_bytes))) as ydl:
            found = ydl.extract_info(f"https://music.youtube.com/watch?v={video}", download=False)
            _before(found, video, max_seconds, max_bytes)
            ydl.process_info(found)
        _after(name, max_bytes)
    except Exception as e:  # noqa: BLE001 — só o código sai daqui, nunca o texto
        return errors.exit_code(_classify(e))
    return 0


def watch_parent(stream, die: Callable[[], None]) -> None:
    """Espera a entrada padrão fechar (o servidor fechou ou caiu) e encerra."""
    with contextlib.suppress(OSError, ValueError):
        while stream.read(1024):
            pass
    die()


def _die() -> None:
    """Encerra na hora, com tudo que este processo abriu (no Windows, o Job do servidor faz isso)."""
    if os.name != "nt" and os.getpgrp() == os.getpid():  # só se for o líder do próprio grupo
        with contextlib.suppress(OSError):
            os.killpg(0, signal.SIGKILL)
    os._exit(errors.exit_code(errors.FAILED))


def _start_guards(stdin, deadline: float) -> None:
    threading.Thread(target=watch_parent, args=(stdin, _die), name="preview-parent", daemon=True).start()
    timer = threading.Timer(deadline, _die)
    timer.daemon = True
    timer.start()


def main(stdin=None) -> int:
    stream = stdin if stdin is not None else getattr(sys.stdin, "buffer", None)
    if stream is None:
        return errors.exit_code(errors.FAILED)
    try:
        line = stream.readline(MAX_LINE + 1)
        if len(line) > MAX_LINE:
            raise ValueError
        req = json.loads(line)
        deadline = req["deadline"]
        if not _positive(deadline):
            raise ValueError
    except (OSError, ValueError, KeyError, TypeError):
        return errors.exit_code(errors.FAILED)
    os.environ[PLUGINS_OFF] = "1"  # só neste processo, antes de o yt-dlp carregar
    _start_guards(stream, float(deadline))
    return run(req)


def serve() -> NoReturn:
    """O processo que baixa, do começo ao fim: roda o pedido e sai com o código, sem a finalização do Python.

    A vigia continua lendo a entrada padrão até o fim (o servidor só a fecha depois de ler o código de
    saída). Na finalização normal, o Python fecharia a entrada padrão com a vigia no meio da leitura e
    abortaria ("Fatal Python error"), e o servidor receberia um código desconhecido em vez do resultado.
    Nada se perde: este processo não escreve na saída e o yt-dlp já fechou o arquivo do áudio."""
    code = errors.exit_code(errors.FAILED)
    try:
        code = main()
    finally:
        os._exit(code)


def run_if_requested(argv: list[str] | None = None) -> None:
    """Para o app empacotado: `TrackPort.exe --preview-worker` vira este processo e não abre a janela."""
    argv = sys.argv if argv is None else argv
    if argv[1:2] == [FLAG]:
        serve()


if __name__ == "__main__":
    serve()
