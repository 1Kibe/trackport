"""
Cliente mínimo da Spotify Web API (só `requests`, sem spotipy).

Dois modos:
  * app (client credentials): playlists públicas, álbuns e faixas, sem limite
    de 100 faixas e com álbum, nº da faixa e ISRC. Precisa de
    SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET.
  * usuário (Authorization Code + PKCE): tudo do modo app, mais playlists
    privadas e "Músicas Curtidas". Precisa só de SPOTIFY_CLIENT_ID.
    O token fica em cache e é renovado sozinho.

Nos dois modos, o Spotify exige Premium na conta dona do app (modo de desenvolvimento).

Crie o app em https://developer.spotify.com/dashboard e cadastre a Redirect URI
(padrão: http://127.0.0.1:8888/callback — o Spotify não aceita "localhost").
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import secrets
import socketserver
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import requests

API = "https://api.spotify.com/v1"
ACCOUNTS = "https://accounts.spotify.com"
SCOPES = "playlist-read-private playlist-read-collaborative user-library-read"
DEFAULT_REDIRECT = "http://127.0.0.1:8888/callback"


EXPIRED = "a sessão do Spotify expirou: entre de novo em Configurações"
BAD_CREDENTIALS = "o Spotify recusou o Client ID ou o Client Secret"
NEEDS_PREMIUM = (
    "o Spotify bloqueou o seu app: a conta dona dele no painel de desenvolvedor precisa ter Spotify Premium "
    "(depois de assinar, a liberação pode levar algumas horas)"
)


class SpotifyError(RuntimeError):
    """Erro com uma mensagem pronta para mostrar: nunca leva o corpo da resposta do Spotify.
    status: código HTTP quando a Web API recusou a leitura; None nos outros erros."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class _CallbackServer(HTTPServer):
    """HTTPServer sem o socket.getfqdn() do server_bind: essa consulta de DNS reverso
    pode levar vários segundos no macOS e atrasa a abertura do login."""

    def server_bind(self):
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name, self.server_port = str(host), port


def default_cache() -> Path:
    base = os.environ.get("TRACKPORT_CACHE") or (Path.home() / ".cache" / "trackport")
    return Path(base) / "spotify_token.json"


def write_private_json(path: Path, data: dict) -> None:
    """Grava já com permissão 600 (só o dono lê), sem janela em que o arquivo fique aberto, e sem
    seguir symlink (em POSIX). No Windows, quem protege é a pasta do perfil do usuário."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink():
        raise OSError(f"{path} é um link simbólico; apague-o antes de salvar")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f)
    with contextlib.suppress(OSError):  # arquivo antigo criado com outra permissão
        os.chmod(path, 0o600)


def check_credentials(client_id: str, client_secret: str, session: requests.Session | None = None) -> None:
    """Confere com o Spotify se o Client ID e o Client Secret valem (pede um token de app)."""
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    r = (session or requests).post(
        f"{ACCOUNTS}/api/token",
        data={"grant_type": "client_credentials"},
        headers={"Authorization": f"Basic {basic}"},
        timeout=20,
    )
    if r.status_code != 200:
        raise SpotifyError(BAD_CREDENTIALS)


class SpotifyAPI:
    def __init__(
        self,
        client_id: str,
        client_secret: str | None = None,
        *,
        user_auth: bool = False,
        redirect_uri: str = DEFAULT_REDIRECT,
        cache_path: Path | None = None,
        open_browser: bool = True,
        bind_host: str = "127.0.0.1",
        session: requests.Session | None = None,
        interactive: bool = True,
    ):
        if not client_id:
            raise SpotifyError("SPOTIFY_CLIENT_ID não definido")
        if not user_auth and not client_secret:
            raise SpotifyError("modo app precisa de SPOTIFY_CLIENT_SECRET (ou use --spotify-login)")
        self.client_id = client_id
        self.client_secret = client_secret
        self.user_auth = user_auth
        self.redirect_uri = redirect_uri
        self.cache_path = cache_path or default_cache()
        self.open_browser = open_browser
        self.bind_host = bind_host
        self.http = session or requests.Session()
        # False no servidor da interface: sem sessão válida, avisa em vez de abrir o login e travar
        self.interactive = interactive
        self._tok: dict | None = None

    @classmethod
    def from_env(cls, *, user_auth: bool = False, **kw) -> SpotifyAPI | None:
        cid = os.environ.get("SPOTIFY_CLIENT_ID", "").strip()
        sec = os.environ.get("SPOTIFY_CLIENT_SECRET", "").strip() or None
        if not cid or (not user_auth and not sec):
            return None
        kw.setdefault("redirect_uri", os.environ.get("SPOTIFY_REDIRECT_URI") or DEFAULT_REDIRECT)
        kw.setdefault("bind_host", os.environ.get("SPOTIFY_CALLBACK_HOST") or "127.0.0.1")
        return cls(cid, sec, user_auth=user_auth, **kw)

    # ───────────── tokens ─────────────

    def _token_post(self, data: dict) -> dict:
        headers = {}
        if self.client_secret:
            basic = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode()
            headers["Authorization"] = f"Basic {basic}"
        else:
            data = {**data, "client_id": self.client_id}
        r = self.http.post(f"{ACCOUNTS}/api/token", data=data, headers=headers, timeout=20)
        if r.status_code != 200:
            if "invalid_grant" in r.text:
                raise SpotifyError(EXPIRED)
            if "invalid_client" in r.text:
                raise SpotifyError(BAD_CREDENTIALS)
            raise SpotifyError(f"o Spotify não liberou o acesso (erro {r.status_code})")
        tok = r.json()
        tok["expires_at"] = time.time() + int(tok.get("expires_in", 3600)) - 60
        return tok

    def _save(self, tok: dict) -> None:
        write_private_json(self.cache_path, tok)

    def _load(self) -> dict | None:
        try:
            return json.loads(self.cache_path.read_text())
        except (OSError, ValueError):
            return None

    def token(self) -> str:
        if self._tok and self._tok["expires_at"] > time.time():
            return self._tok["access_token"]
        if not self.user_auth:
            self._tok = self._token_post({"grant_type": "client_credentials"})
            return self._tok["access_token"]
        tok = self._tok or self._load()
        if tok and tok.get("expires_at", 0) > time.time():
            self._tok = tok
        elif tok and tok.get("refresh_token"):
            new = self._token_post({"grant_type": "refresh_token", "refresh_token": tok["refresh_token"]})
            new.setdefault("refresh_token", tok["refresh_token"])
            self._tok = new
            self._save(new)
        elif not self.interactive:
            raise SpotifyError(EXPIRED)
        else:
            self._tok = self.login()
        return self._tok["access_token"]

    def login(self, on_url=None) -> dict:
        """Authorization Code + PKCE. Abre o navegador (ou entrega a URL para on_url, no caso da
        interface) e espera o callback."""
        verifier = secrets.token_urlsafe(64)[:128]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        state = secrets.token_urlsafe(16)
        url = f"{ACCOUNTS}/authorize?" + urllib.parse.urlencode(
            {
                "client_id": self.client_id,
                "response_type": "code",
                "redirect_uri": self.redirect_uri,
                "scope": SCOPES,
                "state": state,
                "code_challenge_method": "S256",
                "code_challenge": challenge,
            }
        )
        code = self._wait_for_code(url, state, on_url=on_url)
        tok = self._token_post(
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": self.redirect_uri,
                "code_verifier": verifier,
            }
        )
        self._save(tok)
        return tok

    def _wait_for_code(self, url: str, state: str, timeout: int = 300, on_url=None) -> str:
        parsed = urllib.parse.urlparse(self.redirect_uri)
        result: dict = {}

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                if urllib.parse.urlparse(self.path).path != parsed.path:
                    self.send_response(404)
                    self.end_headers()
                    return
                got = {k: v[0] for k, v in q.items()}
                # só vale o retorno com o state deste login: qualquer página aberta no navegador
                # consegue chamar esta porta, e um "?error=x" sem state não pode derrubar o login
                valid = got.get("state") == state and ("code" in got or "error" in got)
                if valid:
                    result.update(got)
                ok = valid and "code" in got
                self.send_response(200 if ok else 400)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    (
                        "<h2>Pronto! Pode fechar esta aba.</h2>"
                        if ok
                        else "<h2>Falhou. Volte ao TrackPort e tente de novo.</h2>"
                    ).encode()
                )

            def log_message(self, *a):
                pass

        srv = _CallbackServer((self.bind_host, parsed.port or 80), Handler)
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        if on_url:
            on_url(url)
        else:
            print("\nAbra este link para autorizar o Spotify:\n" + url + "\n")
            if self.open_browser:
                webbrowser.open(url)
        t0 = time.time()
        try:
            while "code" not in result and "error" not in result and time.time() - t0 < timeout:
                time.sleep(0.3)
        finally:
            srv.shutdown()
        if result.get("error"):
            raise SpotifyError(f"autorização negada: {result['error']}")
        if result.get("state") != state or "code" not in result:
            raise SpotifyError("não recebi o código de autorização a tempo")
        return result["code"]

    # ───────────── requisições ─────────────

    def _refused(self, r: requests.Response) -> SpotifyError:
        """O motivo da recusa, em português. O corpo só serve para reconhecer a falta de Premium."""
        status = r.status_code
        if status == 403 and "premium" in r.text.lower():
            message = NEEDS_PREMIUM
        elif status == 401:
            message = EXPIRED if self.user_auth else BAD_CREDENTIALS
        elif status == 403:
            message = (
                "o Spotify recusou o acesso: confira se a sua conta tem acesso a essa lista e se está em "
                "User Management, no painel do app"
            )
        elif status == 404:
            message = "o Spotify não encontrou essa lista, ou a sua conta não tem acesso a ela"
        else:
            message = f"o Spotify respondeu com erro ({status})"
        return SpotifyError(message, status)

    def get(self, path_or_url: str, params: dict | None = None) -> dict:
        url = path_or_url if path_or_url.startswith("http") else f"{API}{path_or_url}"
        for attempt in range(5):
            r = self.http.get(
                url, params=params, timeout=20, headers={"Authorization": f"Bearer {self.token()}"}
            )
            if r.status_code == 429:  # rate limit
                time.sleep(min(int(r.headers.get("Retry-After", "2")), 30))
                continue
            if r.status_code == 401 and attempt == 0:  # token expirou no meio
                self._tok = None
                continue
            if r.status_code >= 400:
                raise self._refused(r)
            return r.json()
        raise SpotifyError("o Spotify pediu para esperar (muitos pedidos): tente de novo daqui a pouco")

    def paginate(self, path: str, params: dict | None = None):
        page = self.get(path, params)
        while True:
            yield from page.get("items", [])
            if not page.get("next"):
                return
            page = self.get(page["next"])

    # ───────────── coleções ─────────────

    def playlist(self, pid: str) -> tuple[str, list[dict]]:
        meta = self.get(f"/playlists/{pid}", {"fields": "name"})
        params = {"limit": 50, "additional_types": "track"}
        try:  # endpoint novo
            items = list(self.paginate(f"/playlists/{pid}/items", params))
        except SpotifyError as e:
            if e.status not in (403, 404):
                raise
            items = list(self.paginate(f"/playlists/{pid}/tracks", params))  # endpoint antigo
        tracks = [it.get("item") or it.get("track") for it in items]
        return meta.get("name", "Spotify"), [t for t in tracks if t and t.get("type", "track") == "track"]

    def album(self, aid: str) -> tuple[str, list[dict], dict]:
        alb = self.get(f"/albums/{aid}")
        tracks = list(alb.get("tracks", {}).get("items", []))
        nxt = alb.get("tracks", {}).get("next")
        while nxt:
            page = self.get(nxt)
            tracks += page.get("items", [])
            nxt = page.get("next")
        return alb.get("name", "Spotify"), tracks, alb

    def track(self, tid: str) -> dict:
        return self.get(f"/tracks/{tid}")

    def liked(self) -> tuple[str, list[dict]]:
        if not self.user_auth:
            raise SpotifyError("Músicas Curtidas precisam de login: use --spotify-login")
        return "Músicas Curtidas", [
            it["track"] for it in self.paginate("/me/tracks", {"limit": 50}) if it.get("track")
        ]
