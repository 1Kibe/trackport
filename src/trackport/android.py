"""Ponto de entrada do app Android: a casca Kotlin (Chaquopy) chama `start` para subir o servidor."""

from __future__ import annotations

import logging
import os
import socket
import threading
import time
from collections.abc import Callable
from pathlib import Path

__all__ = ["start", "watch_downloads"]

log = logging.getLogger("trackport.android")

# O Android só deixa executar o que está em nativeLibraryDir, com nome lib<x>.so
EXECUTABLES = ("ffmpeg", "qjs")
READY_TIMEOUT = 15.0
DOWNLOADS_POLL = 2.0  # segundos entre as conferências de download em andamento


def link_executables(native_dir: Path, bin_dir: Path) -> dict[str, Path]:
    """Cria bin_dir/<nome> apontando para native_dir/lib<nome>.so, para cada executável que existe."""
    native_dir, bin_dir = Path(native_dir), Path(bin_dir)
    created: dict[str, Path] = {}
    for name in EXECUTABLES:
        source = native_dir / f"lib{name}.so"
        if not source.exists():
            continue
        bin_dir.mkdir(parents=True, exist_ok=True)
        link = bin_dir / name
        if link.is_symlink() or link.exists():
            link.unlink()
        os.symlink(source, link)
        created[name] = link
    return created


def _bind_loopback() -> socket.socket:
    """Prende uma porta livre em 127.0.0.1 e a mantém presa até o servidor escutar nela. Escolher a porta,
    soltá-la e só depois escutar deixaria uma brecha: outro app do celular pegaria a porta nesse meio-tempo
    e receberia a interface (e o token) no lugar do TrackPort."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", 0))
    except OSError:
        sock.close()
        raise
    return sock


def _serve(server, sockets: list[socket.socket], port: int) -> None:
    """Roda o uvicorn nos sockets já presos. port não é usado aqui: fica nos argumentos da thread porque a
    casca Kotlin lê dali a porta de um servidor que ainda está subindo (TrackPortService.leftoverServer)."""
    server.run(sockets=sockets)


def _wait_ready(server, thread: threading.Thread) -> None:
    """Espera o uvicorn avisar que já escuta. Nada sai pela rede: um pedido HTTP com o token poderia
    chegar a outro processo se algo desse errado com a porta."""
    deadline = time.monotonic() + READY_TIMEOUT
    while time.monotonic() < deadline:
        if server.started:
            return
        if not thread.is_alive():
            break
        time.sleep(0.05)
    raise RuntimeError("o servidor do TrackPort não subiu")


def _notify_media_index(paths: list[str]) -> None:
    """Avisa o índice de músicas do Android (MediaScannerConnection, do lado Kotlin) dos arquivos que
    mudaram. O Chaquopy converte a lista de str em String[]."""
    from java import jclass  # só existe dentro do Chaquopy

    jclass("app.trackport.MediaIndex").scan([str(p) for p in paths])


def _report_downloads(busy: bool) -> None:
    """Avisa a casca Kotlin (DownloadController) se há download em andamento: só então ela liga o serviço em
    primeiro plano, com o aviso fixo na barra de notificações."""
    from java import jclass  # só existe dentro do Chaquopy

    jclass("app.trackport.DownloadController").report(busy)


def watch_downloads(
    busy: Callable[[], bool],
    report: Callable[[bool], None],
    poll: float = DOWNLOADS_POLL,
    stop: threading.Event | None = None,
) -> threading.Thread:
    """Confere busy() a cada `poll` segundos e chama report() só quando o estado muda. Começa em "sem
    download", o mesmo que a casca supõe ao abrir. Uma falha de busy() ou de report() não para a conferência:
    o relato que falhou sai de novo na volta seguinte."""
    stop = stop or threading.Event()

    def run() -> None:
        last = False
        while not stop.is_set():
            try:
                now = bool(busy())
                if now != last:
                    report(now)
                    last = now
            except Exception:  # a conferência não pode morrer
                log.warning("não consegui conferir os downloads", exc_info=True)
            stop.wait(poll)

    thread = threading.Thread(target=run, name="trackport-downloads", daemon=True)
    thread.start()
    return thread


def start(
    music_dir: str,
    data_dir: str,
    native_dir: str,
    cache_dir: str,
    token: str,
    version: str = "",
    state_dir: str = "",
    work_dir: str = "",
) -> int:
    """Sobe o servidor numa thread daemon e devolve a porta quando ele já responde. version: a do APK,
    porque no celular o pacote vem direto do código, sem os metadados que dariam a versão. state_dir e
    work_dir: onde ficam as anotações (.json) e os downloads em andamento, na área do app, porque a pasta
    Música só aceita arquivos de áudio, de lista e de letra; vazios (APK antigo), tudo fica em music_dir."""
    import uvicorn

    import trackport
    from trackport import places, ytdlp
    from trackport.datadir import remove_old_spotify_files
    from trackport.web.server import prepare

    if version:
        trackport.__version__ = version
    remove_old_spotify_files(Path(data_dir))  # como no computador: a integração com a API saiu
    bin_dir = Path(data_dir) / "bin"
    links = link_executables(Path(native_dir), bin_dir)
    # processos filhos (ffmpeg, runtime JS do yt-dlp) herdam o PATH e o TMPDIR
    os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
    os.environ["TMPDIR"] = cache_dir
    # quem usa a pasta de dados sem recebê-la (prévias do Ouvir, leitor da lista colada) fica na área do app
    os.environ["TRACKPORT_CACHE"] = data_dir
    ytdlp.use_quickjs(str(links["qjs"]) if "qjs" in links else None)

    if state_dir and work_dir:
        places.configure(
            root=Path(music_dir), state=Path(state_dir), work=Path(work_dir), on_change=_notify_media_index
        )
    sock = _bind_loopback()
    port = sock.getsockname()[1]
    try:
        # port=0: a porta de verdade é a do socket preso acima, que vai direto para o uvicorn
        prepared = prepare(out=Path(music_dir), port=0, android=True, token=token, data_dir=Path(data_dir))
        # sem WebSocket (a interface não usa) e direto no h11: o uvicorn não carrega o que não vai usar,
        # e a abertura do app espera por esse import
        server = uvicorn.Server(uvicorn.Config(prepared.app, log_level="warning", ws="none", http="h11"))
        thread = threading.Thread(
            target=_serve,
            kwargs={"server": server, "sockets": [sock], "port": port},
            name="trackport-server",
            daemon=True,
        )
        thread.start()
    except BaseException:
        sock.close()
        raise
    try:
        _wait_ready(server, thread)
    except RuntimeError:
        if not thread.is_alive():  # ainda subindo, a casca espera por ele (ServerStart.Plan.Reuse)
            sock.close()
        raise
    watch_downloads(prepared.manager.busy, _report_downloads)
    return port
