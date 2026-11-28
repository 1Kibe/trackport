"""Testes offline do cliente da Spotify API (HTTP simulado + callback PKCE real em localhost)."""
import json, sys, tempfile, threading, time, urllib.parse, urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import playlist_dl as p
import spotify_api as s


class Resp:
    def __init__(self, data, status=200, headers=None):
        self._d, self.status_code, self.headers = data, status, headers or {}
        self.text = json.dumps(data)
    def json(self): return self._d


def track(n, name, dur=200000, album=None):
    t = {"type": "track", "name": name, "duration_ms": dur, "track_number": n,
         "artists": [{"name": "Art A"}, {"name": "Art B"}], "external_ids": {"isrc": f"BR{n:03}"}}
    if album: t["album"] = album
    return t

ALB = {"name": "Disco", "images": [{"url": "small", "width": 64}, {"url": "big", "width": 640}]}


class FakeHTTP:
    """Simula accounts + api.spotify.com."""
    def __init__(self, new_items_endpoint=True):
        self.calls, self.new = [], new_items_endpoint
        self.tokens = 0
        self.rate_limited = False
    def post(self, url, data=None, headers=None, timeout=None):
        self.calls.append(("POST", url, data, headers))
        self.tokens += 1
        return Resp({"access_token": f"tok{self.tokens}", "expires_in": 3600,
                     **({"refresh_token": "ref"} if data.get("grant_type") == "authorization_code" else {})})
    def get(self, url, params=None, timeout=None, headers=None):
        self.calls.append(("GET", url, params, headers))
        api = s.API
        if url == f"{api}/playlists/PL" : return Resp({"name": "Minha PL"})
        if url == f"{api}/playlists/PL/items":
            if not self.new: return Resp({"error": "nf"}, 404)
            if not self.rate_limited:
                self.rate_limited = True
                return Resp({}, 429, {"Retry-After": "0"})
            return Resp({"items": [{"item": track(1, "Um", album=ALB)}, {"item": None},
                                   {"item": {"type": "episode", "name": "podcast"}}],
                         "next": f"{api}/playlists/PL/items?offset=3"})
        if url == f"{api}/playlists/PL/items?offset=3":
            return Resp({"items": [{"item": track(2, "Dois", album=ALB)}], "next": None})
        if url == f"{api}/playlists/PL/tracks":
            return Resp({"items": [{"track": track(1, "Velho", album=ALB)}], "next": None})
        if url == f"{api}/albums/AL":
            return Resp({**ALB, "tracks": {"items": [track(1, "Faixa1")], "next": f"{api}/albums/AL/p2"}})
        if url == f"{api}/albums/AL/p2":
            return Resp({"items": [track(2, "Faixa2")], "next": None})
        if url == f"{api}/me/tracks":
            return Resp({"items": [{"track": track(7, "Curtida", album=ALB)}], "next": None})
        if url == f"{api}/tracks/TR":
            return Resp(track(5, "Solo", album=ALB))
        return Resp({"error": url}, 404)


tmp = Path(tempfile.mkdtemp())

# 1) modo app: client credentials, endpoint /items, paginação, 429, filtra episódio/None
http = FakeHTTP()
api = s.SpotifyAPI("cid", "sec", session=http, cache_path=tmp / "t.json")
col = p.resolve("https://open.spotify.com/intl-pt/playlist/PL?si=x", api)
assert col.name == "Minha PL" and [t.title for t in col.tracks] == ["Um", "Dois"], col
t0 = col.tracks[0]
assert t0.artists == ["Art A", "Art B"] and t0.album == "Disco" and t0.cover_url == "big"
assert t0.isrc == "BR001" and t0.duration == 200 and t0.track_no == 1
post = [c for c in http.calls if c[0] == "POST"]
assert len(post) == 1 and post[0][2]["grant_type"] == "client_credentials" and post[0][3]["Authorization"].startswith("Basic ")
print("app: playlist + paginação + 429 ok")

# 2) fallback pro endpoint antigo /tracks
api2 = s.SpotifyAPI("cid", "sec", session=FakeHTTP(new_items_endpoint=False), cache_path=tmp / "t2.json")
assert [t.title for t in p.resolve("https://open.spotify.com/playlist/PL", api2).tracks] == ["Velho"]
print("fallback /tracks ok")

# 3) álbum (faixas sem album → herda do álbum) e faixa
col = p.resolve("https://open.spotify.com/album/AL", api)
assert [t.title for t in col.tracks] == ["Faixa1", "Faixa2"] and all(t.album == "Disco" and t.cover_url == "big" for t in col.tracks)
assert p.resolve("https://open.spotify.com/track/TR", api).tracks[0].title == "Solo"
print("álbum + faixa ok")

# 4) curtidas sem login → erro claro; sem api → erro claro
for a in (api, None):
    try:
        p.resolve("https://open.spotify.com/collection/tracks", a); raise AssertionError("devia falhar")
    except (s.SpotifyError, ValueError) as e:
        assert "login" in str(e)
print("curtidas exigem login ok")

# 5) from_env
with mock.patch.dict("os.environ", {"SPOTIFY_CLIENT_ID": "", "SPOTIFY_CLIENT_SECRET": ""}, clear=False):
    assert s.SpotifyAPI.from_env() is None
with mock.patch.dict("os.environ", {"SPOTIFY_CLIENT_ID": "x", "SPOTIFY_CLIENT_SECRET": ""}):
    assert s.SpotifyAPI.from_env() is None and s.SpotifyAPI.from_env(user_auth=True) is not None
print("from_env ok")

# 6) login PKCE de verdade: servidor de callback local + "navegador" simulado
http3 = FakeHTTP()
port = 18888
api3 = s.SpotifyAPI("cid", None, user_auth=True, redirect_uri=f"http://127.0.0.1:{port}/callback",
                    cache_path=tmp / "u.json", open_browser=False, session=http3)
def fake_browser():
    # espera o link ser impresso e "autoriza"
    for _ in range(50):
        time.sleep(0.1)
        if printed:
            q = urllib.parse.parse_qs(urllib.parse.urlparse(printed[0]).query)
            assert q["code_challenge_method"] == ["S256"] and "user-library-read" in q["scope"][0]
            urllib.request.urlopen(f"http://127.0.0.1:{port}/callback?code=ABC&state={q['state'][0]}").read()
            return
printed = []
real_print = print
def cap(*a, **k):
    for x in a:
        if isinstance(x, str) and "accounts.spotify.com/authorize" in x:
            printed.append(x.split("\n")[-2] if "\n" in x else x)
    real_print(*a, **k)
th = threading.Thread(target=fake_browser); th.start()
with mock.patch("builtins.print", cap):
    col = p.resolve("liked", api3)
th.join()
assert col.name == "Músicas Curtidas" and col.tracks[0].title == "Curtida"
tok_post = [c for c in http3.calls if c[0] == "POST"][0]
assert tok_post[2]["grant_type"] == "authorization_code" and tok_post[2]["code"] == "ABC"
assert tok_post[2]["client_id"] == "cid" and "code_verifier" in tok_post[2] and not tok_post[3]
cached = json.loads((tmp / "u.json").read_text())
assert cached["refresh_token"] == "ref"
print("login PKCE + cache ok")

# 7) token vencido no cache → refresh sem abrir navegador
cached["expires_at"] = 0; (tmp / "u.json").write_text(json.dumps(cached))
http4 = FakeHTTP()
api4 = s.SpotifyAPI("cid", None, user_auth=True, cache_path=tmp / "u.json", open_browser=False, session=http4)
p.resolve("https://open.spotify.com/collection/tracks", api4)
rp = [c for c in http4.calls if c[0] == "POST"][0]
assert rp[2]["grant_type"] == "refresh_token" and rp[2]["refresh_token"] == "ref"
assert json.loads((tmp / "u.json").read_text())["refresh_token"] == "ref"
print("refresh ok")

# 8) load_dotenv não sobrescreve env existente
envf = tmp / ".env"; envf.write_text("# c\nPDL_A='1'\nPDL_B=2\n")
with mock.patch.dict("os.environ", {"PDL_B": "keep"}):
    import os
    p.load_dotenv(envf); assert os.environ["PDL_A"] == "1" and os.environ["PDL_B"] == "keep"
print("load_dotenv ok")
print("ALL OK")
