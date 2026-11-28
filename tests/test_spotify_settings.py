from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from test_jobs import collection, fake_download
from trackport.jobs import JobManager
from trackport.sources import spotify_api
from trackport.sources.spotify_api import SpotifyAPI, SpotifyError
from trackport.spotify_settings import SpotifySettings
from trackport.web import app as web

CID = "a" * 32
SECRET = "b" * 32
SAME_ORIGIN = {"origin": "http://testserver"}


def settings(tmp_path, env=None, check=None):
    return SpotifySettings(tmp_path, env=env or {}, check=check or (lambda cid, sec: None))


def fake_login(self, on_url=None):
    """Faz o papel do Spotify: entrega a URL e grava um token com refresh."""
    on_url("https://accounts.spotify.com/authorize?client_id=x")
    tok = {"access_token": "t", "refresh_token": "r", "expires_at": 9e12}
    self._save(tok)
    return tok


def test_save_validates_and_checks_with_spotify(tmp_path):
    checked = []
    s = settings(tmp_path, check=lambda cid, sec: checked.append((cid, sec)))
    with pytest.raises(ValueError):
        s.save("curto")
    with pytest.raises(ValueError):
        s.save(CID, "com espaço e símbolos!")
    s.save(f"  {CID} ", SECRET)
    assert checked == [(CID, SECRET)]
    assert s.credentials() == (CID, SECRET, "interface")
    assert json.loads(s.credentials_file.read_text()) == {"client_id": CID, "client_secret": SECRET}


def test_rejected_credentials_are_not_saved(tmp_path):
    def reject(cid, sec):
        raise SpotifyError("o Spotify recusou o Client ID ou o Client Secret")

    s = settings(tmp_path, check=reject)
    with pytest.raises(SpotifyError):
        s.save(CID, SECRET)
    assert not s.credentials_file.exists()


def test_interface_wins_over_environment(tmp_path):
    env = {"SPOTIFY_CLIENT_ID": "c" * 32, "SPOTIFY_CLIENT_SECRET": "d" * 32}
    s = settings(tmp_path, env=env)
    assert s.credentials() == ("c" * 32, "d" * 32, "ambiente")
    s.save(CID, SECRET)
    assert s.credentials()[2] == "interface"
    s.clear()
    assert s.credentials()[2] == "ambiente"


def test_build_modes(tmp_path):
    s = settings(tmp_path)
    assert s.build() is None
    s.save(CID)  # só o Client ID: serve para login, não para o modo app
    assert s.build() is None
    s.save(CID, SECRET)
    api = s.build()
    assert isinstance(api, SpotifyAPI) and not api.user_auth and not api.interactive
    s.token_file.write_text(json.dumps({"refresh_token": "r"}))
    assert s.build().user_auth
    assert not s.build(user_auth=False).user_auth  # exposto à rede: só o app, nunca a sessão salva


def test_new_client_id_drops_old_session(tmp_path):
    s = settings(tmp_path)
    s.save(CID, SECRET)
    s.token_file.write_text(json.dumps({"refresh_token": "r"}))
    s.save("e" * 32, SECRET)
    assert not s.logged_in()


def test_status_never_exposes_secret(tmp_path):
    s = settings(tmp_path)
    s.save(CID, SECRET)
    st = s.status()
    assert st["configured"] and st["has_secret"] and st["source"] == "interface"
    assert st["client_id"] == "aaaa…aaaa"
    assert SECRET not in json.dumps(st) and CID not in json.dumps(st)


def test_login_flow(tmp_path, monkeypatch):
    monkeypatch.setattr(SpotifyAPI, "login", fake_login)
    s = settings(tmp_path)
    with pytest.raises(ValueError):
        s.start_login()
    s.save(CID)
    done = []
    url = s.start_login(on_done=lambda: done.append(True))
    assert url.startswith("https://accounts.spotify.com/authorize?")
    s._login_thread.join(5)
    assert done and s.logged_in() and s.build().user_auth
    s.logout()
    assert not s.logged_in()


def test_non_interactive_api_does_not_open_login(tmp_path):
    api = SpotifyAPI(CID, None, user_auth=True, cache_path=tmp_path / "t.json", interactive=False)
    with pytest.raises(SpotifyError, match="entre de novo"):
        api.token()


def test_check_credentials_reports_rejection():
    class Resp:
        status_code = 400

    class Session:
        def post(self, *a, **k):
            return Resp()

    with pytest.raises(SpotifyError, match="recusou"):
        spotify_api.check_credentials(CID, SECRET, session=Session())


# ───────────── API local ─────────────


def client(tmp_path, *, local=True, spotify=True):
    m = JobManager(tmp_path / "out", resolver=lambda link, api: collection(), download=fake_download)
    s = settings(tmp_path / "cfg") if spotify else None
    app = web.create_app(m, allowed_hosts=["testserver"], local=local, static_dir=None, spotify=s)
    return TestClient(app), m, s


def test_api_save_and_clear_credentials(tmp_path):
    c, m, _ = client(tmp_path)
    assert c.get("/api/spotify").json()["configured"] is False
    r = c.put(
        "/api/spotify/credentials", json={"client_id": CID, "client_secret": SECRET}, headers=SAME_ORIGIN
    )
    assert r.status_code == 200 and r.json()["configured"] and SECRET not in r.text
    assert m.spotify_api is not None
    assert c.get("/api/settings").json()["spotify"]["api"] is True
    assert c.put("/api/spotify/credentials", json={"client_id": "x"}).status_code == 400
    r = c.delete("/api/spotify/credentials", headers=SAME_ORIGIN)
    assert r.status_code == 200 and not r.json()["configured"] and m.spotify_api is None


def test_api_login(tmp_path, monkeypatch):
    monkeypatch.setattr(SpotifyAPI, "login", fake_login)
    c, m, s = client(tmp_path)
    assert c.post("/api/spotify/login").status_code == 400  # sem Client ID
    c.put("/api/spotify/credentials", json={"client_id": CID})
    r = c.post("/api/spotify/login")
    assert r.status_code == 200 and r.json()["url"].startswith("https://accounts.spotify.com/authorize?")
    s._login_thread.join(5)
    assert c.get("/api/spotify").json()["logged_in"] and m.spotify_api.user_auth
    assert c.delete("/api/spotify/login").json()["logged_in"] is False


def test_api_spotify_writes_only_locally(tmp_path):
    c, _, s = client(tmp_path, local=False)
    assert c.get("/api/spotify").status_code == 200
    assert (
        c.put("/api/spotify/credentials", json={"client_id": CID, "client_secret": SECRET}).status_code == 403
    )
    assert c.post("/api/spotify/login").status_code == 403
    assert c.delete("/api/spotify/credentials").status_code == 403
    assert not s.credentials_file.exists()


def test_api_spotify_cross_origin_refused(tmp_path):
    c, _, s = client(tmp_path)
    r = c.put(
        "/api/spotify/credentials",
        json={"client_id": CID, "client_secret": SECRET},
        headers={"origin": "http://evil.example"},
    )
    assert r.status_code == 403 and not s.credentials_file.exists()


@pytest.mark.parametrize("header", ["x-forwarded-for", "forwarded", "x-real-ip"])
def test_api_spotify_refuses_writes_through_proxy(tmp_path, header):
    """Atrás de um proxy reverso no mesmo computador, o servidor se vê local, mas quem chama não."""
    c, _, s = client(tmp_path)
    r = c.put("/api/spotify/credentials", json={"client_id": CID}, headers={header: "203.0.113.7"})
    assert r.status_code == 403 and not s.credentials_file.exists()


def test_exposed_server_is_not_local():
    from trackport.web.server import is_exposed

    assert not is_exposed("127.0.0.1", [])
    assert is_exposed("0.0.0.0", ["casa.local"])
    assert is_exposed("127.0.0.1", ["trackport.exemplo.com"])  # proxy reverso na mesma máquina


def test_api_spotify_disabled(tmp_path):
    c, _, _ = client(tmp_path, spotify=False)
    assert c.get("/api/spotify").status_code == 503
