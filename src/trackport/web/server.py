"""Sobe a API local e abre a interface no navegador."""

from __future__ import annotations

import contextlib
import hmac
import ipaddress
import json
import socket
import sys
import threading
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from trackport.web import instance, opener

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


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # o TrackPort nunca redireciona essas rotas
        return None


def _local_opener() -> urllib.request.OpenerDirector:
    """Pedidos a este computador, sem passar por proxy (HTTP_PROXY não vale para 127.0.0.1) e sem
    seguir redirecionamento para outro lugar."""
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def running_trackport(host: str, port: int) -> str | None:
    """Endereço de um TrackPort que já responde nesta porta, neste computador; None se não houver.

    Abrir o TrackPort de novo (o ícone, outro terminal) não sobe um segundo servidor numa porta
    aleatória: o atalho do navegador e a janela ficam presos à porta, e dois servidores mexeriam nas
    mesmas pastas ao mesmo tempo. Só vale o servidor que prova ser o TrackPort desta pessoa
    (instance.py): outro programa na porta, mesmo imitando o /api/health, não toma o lugar do app."""
    if not is_loopback(host):
        return None
    proof = instance.challenge_for(port)
    if proof is None:  # nenhum TrackPort desta pessoa gravou segredo para esta porta
        return None
    challenge, expected = proof
    url = f"http://127.0.0.1:{port}"
    try:
        with _local_opener().open(f"{url}/api/health?prova={challenge}", timeout=2) as r:
            body = json.loads(r.read(64_000))
    except (OSError, ValueError):
        return None
    got = body.get("prova") if isinstance(body, dict) else None
    return url if isinstance(got, str) and hmac.compare_digest(got, expected) else None


def bring_to_front(url: str) -> bool:
    """Pede ao TrackPort aberto em `url` que traga a janela dele para a frente. False: ele roda no
    navegador (ou é de uma versão sem esse pedido), e quem chamou abre o navegador nele."""
    if sys.platform == "win32":
        import ctypes

        # quem foi aberto pela pessoa pode passar a vez: sem isso, o Windows só pisca a janela na barra
        with contextlib.suppress(Exception):
            ctypes.windll.user32.AllowSetForegroundWindow(-1)  # ASFW_ANY
    request = urllib.request.Request(f"{url}/api/window/front", data=b"", method="POST")
    try:
        with _local_opener().open(request, timeout=3) as r:
            body = json.loads(r.read(4096))
    except (OSError, ValueError):
        return False
    return isinstance(body, dict) and body.get("window") is True


def reuse_running(url: str, *, open_browser: bool) -> None:
    """Outra abertura do TrackPort encontrou este já rodando: traz a janela ou abre o navegador nele."""
    print(f"\n  O TrackPort já está aberto em {url}")
    if bring_to_front(url):
        print("  A janela dele veio para a frente.\n")
    elif open_browser:
        print("  Abrindo no navegador.\n")
        opener.open_page(url)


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
    instance: instance.Instance | None = None

    def close(self) -> None:
        """O servidor parou: o segredo da porta sai junto."""
        if self.instance is not None:
            self.instance.close()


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
    window_front: Callable[[], bool] | None = None,
) -> Prepared:
    """Monta a API e a interface. ValueError se o --host pedir um --allow-host que faltou, ou se o
    modo Android vier sem token. android: app do celular (token obrigatório, playlists pelo .m3u8);
    data_dir: pasta das configurações (pasta de saída) quando elas não vêm prontas. window_front: traz a
    janela do app para a frente (outra abertura pediu); None fora da janela."""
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
    proof = None
    if local and not android:  # a outra abertura do TrackPort reconhece este pela prova
        try:
            proof = instance.Instance(port)
        except OSError as e:
            print(f"  Sem a prova de instância ({e.__class__.__name__}): abrir de novo sobe outra cópia.")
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
        window_front=window_front,
        instance=proof,
    )

    def sync_library() -> None:
        swap.ensure_recovered(out)  # antes, desfaz uma troca de áudio interrompida
        # pastas de playlist de antes da biblioteca: as faixas ganham link em "Todas as músicas"
        library.sync(out)

    threading.Thread(target=sync_library, name="library-sync", daemon=True).start()
    shown = "127.0.0.1" if is_loopback(host) else host
    return Prepared(app, manager, host, port, f"http://{shown}:{port}", local, hosts, proof)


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

    if not options.get("allow_hosts"):
        running = running_trackport(options.get("host", "127.0.0.1"), options.get("port", 8765))
        if running:
            reuse_running(running, open_browser=open_browser)
            return 0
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
    try:
        uvicorn.run(p.app, host=p.host.strip("[]"), port=p.port, log_level="warning")
    finally:
        p.close()
    return 0
