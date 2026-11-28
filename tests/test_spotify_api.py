"""Cliente da Spotify Web API com HTTP simulado + fluxo PKCE real com callback em localhost."""

from __future__ import annotations

import json
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from unittest import mock

import pytest

from trackport.sources import resolve
from trackport.sources import spotify_api as s


class Resp:
    def __init__(self, data, status=200, headers=None):
        self._d, self.status_code, self.headers = data, status, headers or {}
        self.text = json.dumps(data)

    def json(self):
        return self._d


def track(n, name, dur=200000, album=None):
    t = {
        "type": "track",
        "name": name,
        "duration_ms": dur,
        "track_number": n,
        "artists": [{"name": "Art A"}, {"name": "Art B"}],
        "external_ids": {"isrc": f"BR{n:03}"},
    }
    if album:
        t["album"] = album
    return t


ALB = {"name": "Disco", "images": [{"url": "small", "width": 64}, {"url": "big", "width": 640}]}
API = s.API


class FakeHTTP:
    """Simula accounts.spotify.com e api.spotify.com."""

    def __init__(self, new_items_endpoint=True):
        self.calls, self.new, self.tokens, self.rate_limited = [], new_items_endpoint, 0, False

    def post(self, url, data=None, headers=None, timeout=None):
        self.calls.append(("POST", url, data, headers))
        self.tokens += 1
        extra = {"refresh_token": "ref"} if data.get("grant_type") == "authorization_code" else {}
        return Resp({"access_token": f"tok{self.tokens}", "expires_in": 3600, **extra})

    def get(self, url, params=None, timeout=None, headers=None):
        self.calls.append(("GET", url, params, headers))
        routes = {
            f"{API}/playlists/PL": lambda: Resp({"name": "Minha PL"}),
            f"{API}/playlists/PL/items": self._items,
            f"{API}/playlists/PL/items?offset=3": lambda: Resp(
                {"items": [{"item": track(2, "Dois", album=ALB)}], "next": None}
            ),
            f"{API}/playlists/PL/tracks": lambda: Resp(
                {"items": [{"track": track(1, "Velho", album=ALB)}], "next": None}
            ),
            f"{API}/albums/AL": lambda: Resp(
                {**ALB, "tracks": {"items": [track(1, "Faixa1")], "next": f"{API}/albums/AL/p2"}}
            ),
            f"{API}/albums/AL/p2": lambda: Resp({"items": [track(2, "Faixa2")], "next": None}),
            f"{API}/me/tracks": lambda: Resp(
                {"items": [{"track": track(7, "Curtida", album=ALB)}], "next": None}
            ),
            f"{API}/tracks/TR": lambda: Resp(track(5, "Solo", album=ALB)),
        }
        return routes.get(url, lambda: Resp({"error": url}, 404))()

    def _items(self):
        if not self.new:
            return Resp({"error": "nf"}, 404)
        if not self.rate_limited:
            self.rate_limited = True
            return Resp({}, 429, {"Retry-After": "0"})
        return Resp(
            {
                "items": [
                    {"item": track(1, "Um", album=ALB)},
                    {"item": None},
                    {"item": {"type": "episode", "name": "podcast"}},
                ],
                "next": f"{API}/playlists/PL/items?offset=3",
            }
        )


@pytest.fixture
def app_api(tmp_path):
    http = FakeHTTP()
    return s.SpotifyAPI("cid", "sec", session=http, cache_path=tmp_path / "t.json"), http


def test_app_mode_playlist_pagination_and_rate_limit(app_api):
    api, http = app_api
    col = resolve("https://open.spotify.com/intl-pt/playlist/PL?si=x", api)
    assert col.name == "Minha PL" and [t.title for t in col.tracks] == ["Um", "Dois"]  # sem episódio/None
    t0 = col.tracks[0]
    assert t0.artists == ["Art A", "Art B"] and t0.album == "Disco" and t0.cover_url == "big"
    assert t0.isrc == "BR001" and t0.duration == 200 and t0.track_no == 1
    posts = [c for c in http.calls if c[0] == "POST"]
    assert len(posts) == 1 and posts[0][2]["grant_type"] == "client_credentials"
    assert posts[0][3]["Authorization"].startswith("Basic ")


def test_falls_back_to_old_tracks_endpoint(tmp_path):
    api = s.SpotifyAPI(
        "cid", "sec", session=FakeHTTP(new_items_endpoint=False), cache_path=tmp_path / "t.json"
    )
    assert [t.title for t in resolve("https://open.spotify.com/playlist/PL", api).tracks] == ["Velho"]


def test_album_and_track(app_api):
    api, _ = app_api
    col = resolve("https://open.spotify.com/album/AL", api)
    assert [t.title for t in col.tracks] == ["Faixa1", "Faixa2"]
    assert all(t.album == "Disco" and t.cover_url == "big" for t in col.tracks)  # herdam do álbum
    assert resolve("https://open.spotify.com/track/TR", api).tracks[0].title == "Solo"


@pytest.mark.parametrize("with_api", [True, False])
def test_liked_requires_login(app_api, with_api):
    api = app_api[0] if with_api else None
    with pytest.raises((s.SpotifyError, ValueError), match="login"):
        resolve("https://open.spotify.com/collection/tracks", api)


def test_from_env():
    with mock.patch.dict("os.environ", {"SPOTIFY_CLIENT_ID": "", "SPOTIFY_CLIENT_SECRET": ""}):
        assert s.SpotifyAPI.from_env() is None
    with mock.patch.dict("os.environ", {"SPOTIFY_CLIENT_ID": "x", "SPOTIFY_CLIENT_SECRET": ""}):
        assert s.SpotifyAPI.from_env() is None  # modo app sem secret
        assert s.SpotifyAPI.from_env(user_auth=True) is not None  # PKCE não precisa de secret


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_pkce_login_with_real_callback_then_refresh(tmp_path):
    port = free_port()
    http = FakeHTTP()
    api = s.SpotifyAPI(
        "cid",
        None,
        user_auth=True,
        redirect_uri=f"http://127.0.0.1:{port}/callback",
        cache_path=tmp_path / "u.json",
        open_browser=False,
        session=http,
    )
    printed: list[str] = []
    real_print = print

    def capture(*a, **k):
        for x in a:
            if isinstance(x, str) and "accounts.spotify.com/authorize" in x:
                printed.append(next(line for line in x.splitlines() if "authorize" in line))
        real_print(*a, **k)

    def browser():  # espera o link aparecer (até 30 s em máquina lenta) e "autoriza"
        for _ in range(600):
            time.sleep(0.05)
            if printed:
                q = urllib.parse.parse_qs(urllib.parse.urlparse(printed[0]).query)
                assert q["code_challenge_method"] == ["S256"] and "user-library-read" in q["scope"][0]
                urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/callback?code=ABC&state={q['state'][0]}"
                ).read()
                return

    th = threading.Thread(target=browser)
    th.start()
    with mock.patch("builtins.print", capture):
        col = resolve("liked", api)
    th.join()
    assert col.name == "Músicas Curtidas" and col.tracks[0].title == "Curtida"

    post = next(c for c in http.calls if c[0] == "POST")
    assert post[2]["grant_type"] == "authorization_code" and post[2]["code"] == "ABC"
    assert post[2]["client_id"] == "cid" and "code_verifier" in post[2] and not post[3]  # sem secret
    cached = json.loads((tmp_path / "u.json").read_text())
    assert cached["refresh_token"] == "ref"

    # token vencido no cache: renova pelo refresh, sem abrir navegador
    cached["expires_at"] = 0
    (tmp_path / "u.json").write_text(json.dumps(cached))
    http2 = FakeHTTP()
    api2 = s.SpotifyAPI(
        "cid", None, user_auth=True, cache_path=tmp_path / "u.json", open_browser=False, session=http2
    )
    resolve("https://open.spotify.com/collection/tracks", api2)
    refresh = next(c for c in http2.calls if c[0] == "POST")
    assert refresh[2]["grant_type"] == "refresh_token" and refresh[2]["refresh_token"] == "ref"
    assert json.loads((tmp_path / "u.json").read_text())["refresh_token"] == "ref"


@pytest.mark.skipif(sys.platform == "win32", reason="permissões POSIX")
def test_token_file_is_private(tmp_path):
    api = s.SpotifyAPI("cid", None, user_auth=True, cache_path=tmp_path / "sub" / "t.json")
    api._save({"access_token": "x"})
    assert (tmp_path / "sub" / "t.json").stat().st_mode & 0o777 == 0o600
    assert json.loads((tmp_path / "sub" / "t.json").read_text()) == {"access_token": "x"}


def test_default_cache_env(monkeypatch, tmp_path):
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path))
    assert s.default_cache() == tmp_path / "spotify_token.json"


def test_login_ignores_callback_without_state(tmp_path):
    """Uma página qualquer pode chamar a porta do retorno: sem o state certo, nada muda."""
    port = free_port()
    api = s.SpotifyAPI("cid", None, user_auth=True, redirect_uri=f"http://127.0.0.1:{port}/callback")
    codes: list[int] = []

    def visit(url: str) -> None:
        try:
            codes.append(urllib.request.urlopen(url).status)
        except urllib.error.HTTPError as e:
            codes.append(e.code)

    def on_url(_auth_url: str) -> None:
        def browser():
            visit(f"http://127.0.0.1:{port}/callback?error=access_denied")  # forjado, sem state
            visit(f"http://127.0.0.1:{port}/callback?code=EVIL&state=errado")
            visit(f"http://127.0.0.1:{port}/callback?code=OK&state=S1")

        threading.Thread(target=browser).start()

    assert (
        api._wait_for_code("https://accounts.spotify.com/authorize?x", "S1", timeout=10, on_url=on_url)
        == "OK"
    )
    assert codes == [400, 400, 200]
