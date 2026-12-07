"""Ponto de entrada do app Android: a casca Kotlin (Chaquopy) chama `start` para subir o servidor."""

from __future__ import annotations

import os
import socket
import threading
import time
import urllib.request
from pathlib import Path

__all__ = ["start"]

# O Android só deixa executar o que está em nativeLibraryDir, com nome lib<x>.so
EXECUTABLES = ("ffmpeg", "qjs")
READY_TIMEOUT = 15.0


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


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(port: int, token: str) -> None:
    """Espera /api/health responder 200. O token vai só no cabeçalho, nunca na URL nem nas mensagens."""
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/health", headers={"X-TrackPort-Token": token}
    )
    deadline = time.monotonic() + READY_TIMEOUT
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(request, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(0.1)
    raise RuntimeError("o servidor do TrackPort não subiu")


def _notify_media_index(paths: list[str]) -> None:
    """Avisa o índice de músicas do Android (MediaScannerConnection, do lado Kotlin) dos arquivos que
    mudaram. O Chaquopy converte a lista de str em String[]."""
    from java import jclass  # só existe dentro do Chaquopy

    jclass("app.trackport.MediaIndex").scan([str(p) for p in paths])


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
    port = _free_port()
    prepared = prepare(out=Path(music_dir), port=port, android=True, token=token, data_dir=Path(data_dir))
    threading.Thread(
        target=uvicorn.run,
        args=(prepared.app,),
        kwargs={"host": "127.0.0.1", "port": prepared.port, "log_level": "warning"},
        name="trackport-server",
        daemon=True,
    ).start()
    _wait_ready(prepared.port, token)
    return prepared.port
