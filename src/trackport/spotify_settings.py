"""Credenciais da Spotify Web API e login do usuário, configuráveis pela interface.

As credenciais salvas pela interface ficam num arquivo do usuário, ao lado do token
(``~/.cache/trackport/spotify_app.json`` ou ``$TRACKPORT_CACHE``), legível só pelo dono. Elas
valem mais que as variáveis de ambiente (``SPOTIFY_CLIENT_ID`` / ``SPOTIFY_CLIENT_SECRET``, que
podem vir do arquivo ``.env``), e a linha de comando também usa.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import threading
from collections.abc import Callable, Mapping
from pathlib import Path

from trackport.sources.spotify_api import (
    DEFAULT_REDIRECT,
    SpotifyAPI,
    SpotifyError,
    check_credentials,
    default_cache,
    write_private_json,
)

KEY_RE = re.compile(r"[A-Za-z0-9]{16,64}")  # formato do Client ID e do Client Secret
CREDENTIALS_FILE = "spotify_app.json"
LOGIN_URL_WAIT = 5.0  # segundos esperando o servidor de retorno abrir


def mask(value: str) -> str:
    return f"{value[:4]}…{value[-4:]}" if len(value) > 8 else "…"


class SpotifySettings:
    def __init__(
        self,
        base_dir: Path | None = None,
        env: Mapping[str, str] | None = None,
        check: Callable[[str, str], None] = check_credentials,
    ) -> None:
        self.dir = Path(base_dir) if base_dir else default_cache().parent
        self.env = os.environ if env is None else env
        self._check = check
        self._lock = threading.Lock()
        self._login_thread: threading.Thread | None = None
        self._login_url = ""
        self._login_error = ""

    @property
    def credentials_file(self) -> Path:
        return self.dir / CREDENTIALS_FILE

    @property
    def token_file(self) -> Path:
        return self.dir / "spotify_token.json"

    @property
    def redirect_uri(self) -> str:
        return self.env.get("SPOTIFY_REDIRECT_URI") or DEFAULT_REDIRECT

    # ───────────── credenciais ─────────────

    def credentials(self) -> tuple[str, str, str]:
        """(client_id, client_secret, origem). Origem: "interface", "ambiente" ou ""."""
        try:
            data = json.loads(self.credentials_file.read_text(encoding="utf-8"))
            cid, sec = str(data.get("client_id", "")), str(data.get("client_secret", ""))
            if KEY_RE.fullmatch(cid):
                return cid, sec if KEY_RE.fullmatch(sec) else "", "interface"
        except (OSError, ValueError, AttributeError):
            pass
        cid = self.env.get("SPOTIFY_CLIENT_ID", "").strip()
        sec = self.env.get("SPOTIFY_CLIENT_SECRET", "").strip()
        return (cid, sec, "ambiente") if cid else ("", "", "")

    def save(self, client_id: str, client_secret: str = "") -> None:
        """Valida o formato, confere com o Spotify (quando há segredo) e grava."""
        client_id, client_secret = client_id.strip(), client_secret.strip()
        if not KEY_RE.fullmatch(client_id):
            raise ValueError("Client ID inválido: copie do painel do Spotify (letras e números)")
        if client_secret and not KEY_RE.fullmatch(client_secret):
            raise ValueError("Client Secret inválido: copie do painel do Spotify (letras e números)")
        if client_secret:
            self._check(client_id, client_secret)
        previous = self.credentials()[0]
        write_private_json(self.credentials_file, {"client_id": client_id, "client_secret": client_secret})
        if previous and previous != client_id:
            self.logout()  # a sessão era de outro app

    def clear(self) -> None:
        """Apaga as credenciais salvas pela interface e a sessão do usuário."""
        with contextlib.suppress(FileNotFoundError):
            self.credentials_file.unlink()
        self.logout()

    # ───────────── sessão do usuário (PKCE) ─────────────

    def logged_in(self) -> bool:
        try:
            return bool(json.loads(self.token_file.read_text(encoding="utf-8")).get("refresh_token"))
        except (OSError, ValueError, AttributeError):
            return False

    def logout(self) -> None:
        with contextlib.suppress(FileNotFoundError):
            self.token_file.unlink()

    def login_pending(self) -> bool:
        with self._lock:
            return bool(self._login_thread and self._login_thread.is_alive())

    def start_login(self, on_done: Callable[[], None] = lambda: None) -> str:
        """Abre o servidor de retorno e devolve a URL de autorização do Spotify. O login termina
        numa thread quando o usuário autoriza (ou em 5 minutos, se ele não voltar)."""
        with self._lock:
            if self._login_thread and self._login_thread.is_alive() and self._login_url:
                return self._login_url
            api = self.build(user_auth=True)
            if not api:
                raise ValueError("Salve o Client ID antes de entrar com o Spotify")
            ready = threading.Event()
            self._login_url, self._login_error = "", ""

            def got_url(url: str) -> None:
                self._login_url = url
                ready.set()

            def run() -> None:
                try:
                    api.login(on_url=got_url)
                except (SpotifyError, OSError) as e:
                    self._login_error = (
                        "a porta do retorno do login está ocupada" if isinstance(e, OSError) else str(e)
                    )
                finally:
                    ready.set()
                    on_done()

            self._login_thread = threading.Thread(target=run, name="spotify-login", daemon=True)
            self._login_thread.start()
        ready.wait(LOGIN_URL_WAIT)
        if not self._login_url:
            raise SpotifyError(self._login_error or "não consegui abrir o login do Spotify")
        return self._login_url

    # ───────────── uso ─────────────

    def build(self, *, user_auth: bool | None = None, open_browser: bool = False, interactive: bool = False):
        """Cliente da API com o que estiver configurado, ou None (usa a página pública).
        user_auth=None: usa a sessão do usuário se houver login salvo."""
        cid, sec, _ = self.credentials()
        if not cid:
            return None
        user = self.logged_in() if user_auth is None else user_auth
        if not user and not sec:
            return None
        return SpotifyAPI(
            cid,
            sec or None,
            user_auth=user,
            redirect_uri=self.redirect_uri,
            cache_path=self.token_file,
            open_browser=open_browser,
            bind_host=self.env.get("SPOTIFY_CALLBACK_HOST") or "127.0.0.1",
            interactive=interactive,
        )

    def status(self) -> dict:
        cid, sec, source = self.credentials()
        return {
            "configured": bool(cid and (sec or self.logged_in())),
            "source": source,
            "client_id": mask(cid) if cid else "",
            "has_secret": bool(sec),
            "logged_in": self.logged_in(),
            "login_pending": self.login_pending(),
            "login_error": self._login_error,
            "redirect_uri": self.redirect_uri,
        }
