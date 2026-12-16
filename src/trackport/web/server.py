"""Sobe a API local e abre a interface no navegador."""

from __future__ import annotations

import ipaddress
import socket
import sys
import threading
from dataclasses import dataclass
from pathlib import Path

from trackport.web import opener

LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]"]


def is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def pick_port(host: str, preferred: int) -> int:
    """A porta pedida, ou uma livre se ela estiver ocupada."""
    family = socket.AF_INET6 if ":" in host.strip("[]") else socket.AF_INET
    for port in (preferred, 0):
        with socket.socket(family, socket.SOCK_STREAM) as s:
            try:
                s.bind((host.strip("[]"), port))
            except OSError:
                continue
            return s.getsockname()[1]
    raise OSError(f"nenhuma porta livre em {host}")


def is_exposed(host: str, allow_hosts: list[str] | None) -> bool:
    """True se gente de fora deste computador alcança o servidor: escutando na rede, ou com
    --allow-host (que só faz sentido para quem chega pela rede ou por um proxy reverso). Exposto,
    o TrackPort não abre pastas, não deixa mudar as configurações e não usa a sessão salva."""
    return not is_loopback(host) or bool(allow_hosts)


def allowed_hosts_for(host: str, extra: list[str]) -> list[str]:
    """Nomes aceitos no cabeçalho Host. Nunca "*": aceitar qualquer nome deixaria uma página
    maliciosa usar a API por DNS rebinding."""
    if is_loopback(host):
        return LOOPBACK_HOSTS + extra
    if host in ("0.0.0.0", "::"):  # rede inteira: o endereço real depende de como acessam
        if not extra:
            raise ValueError(
                f"--host {host} expõe o TrackPort na rede: informe por qual nome ou IP ele será acessado "
                "com --allow-host (ex.: --allow-host 192.168.0.10 --allow-host servidor.local)."
            )
        return [*extra, *LOOPBACK_HOSTS]
    return [host, *LOOPBACK_HOSTS, *extra]


@dataclass
class Prepared:
    """Servidor montado, ainda sem escutar: o terminal roda com uvicorn.run, a janela numa thread."""

    app: object
    manager: object
    host: str
    port: int
    url: str
    local: bool
    hosts: list[str]


def prepare(
    *,
    out: Path,
    out_locked: bool = False,
    folders=None,
    host: str = "127.0.0.1",
    port: int = 8765,
    bitrate: str = "0",
    workers: int | None = None,
    allow_hosts: list[str] | None = None,
    android: bool = False,
    token: str | None = None,
    data_dir: Path | None = None,
) -> Prepared:
    """Monta a API e a interface. ValueError se o --host pedir um --allow-host que faltou, ou se o
    modo Android vier sem token. android: app do celular (token obrigatório, playlists pelo .m3u8);
    data_dir: pasta das configurações (pasta de saída) quando elas não vêm prontas."""
    from trackport import library, swap
    from trackport.jobs import JobManager
    from trackport.slots import default_workers
    from trackport.uiprefs import UiPrefs
    from trackport.web.app import create_app
    from trackport.web.build import ensure_built

    local = not is_exposed(host, allow_hosts)
    hosts = allowed_hosts_for(host, allow_hosts or [])
    if data_dir is not None:
        from trackport.folders import FolderSettings

        folders = folders if folders is not None else FolderSettings(data_dir)
    if not ensure_built():
        print("  Interface não compilada: instale o Node.js 20+ ou rode `npm ci && npm run build` em web/.")
    port = pick_port(host, port)
    manager = JobManager(
        out,
        bitrate=bitrate,
        workers=workers if workers is not None else 4 if android else default_workers(),
        playlist_copies=not android,  # no Android não há link físico: a playlist fica no .m3u8
    )
    app = create_app(
        manager,
        allowed_hosts=hosts,
        local=local,
        folders=folders,
        out_locked=out_locked,
        token=token,
        android=android,
        ui_prefs=UiPrefs(data_dir),  # ao lado do settings.json
        save_lyrics=True,  # letra das músicas baixadas guardada para tocar sem internet
    )

    def sync_library() -> None:
        swap.ensure_recovered(out)  # antes, desfaz uma troca de áudio interrompida
        # pastas de playlist de antes da biblioteca: as faixas ganham link em "Todas as músicas"
        library.sync(out)

    threading.Thread(target=sync_library, name="library-sync", daemon=True).start()
    shown = "127.0.0.1" if is_loopback(host) else host
    return Prepared(app, manager, host, port, f"http://{shown}:{port}", local, hosts)


def announce_update() -> None:
    """Versão nova? Avisa no terminal, sem atrasar a abertura: a consulta ao GitHub corre por fora."""
    import trackport
    from trackport import notice
    from trackport.uiprefs import UiPrefs

    if not notice.wanted(UiPrefs().load()):
        return
    version = trackport.__version__
    threading.Thread(
        target=notice.announce, args=(notice.Checker(version), version), name="update-notice", daemon=True
    ).start()


def serve(*, open_browser: bool = True, **options) -> int:
    import uvicorn

    try:
        p = prepare(**options)
    except ValueError as e:
        print(f"Erro: {e}", file=sys.stderr)
        return 2
    print(f"\n  TrackPort rodando em {p.url}")
    print(f"  Músicas em {Path(options['out']).resolve()}")
    if not p.local:
        print("  Atenção: a interface está acessível de fora. Use HTTPS (proxy reverso) fora de casa.")
        print(f"  Endereços aceitos: {', '.join(p.hosts)}")
        print("  Assim, as configurações pela interface ficam desligadas.")
    print("  Ctrl+C para sair.\n")
    announce_update()
    if open_browser:
        threading.Timer(0.8, opener.open_page, args=(p.url,)).start()
    uvicorn.run(p.app, host=p.host.strip("[]"), port=p.port, log_level="warning")
    return 0
