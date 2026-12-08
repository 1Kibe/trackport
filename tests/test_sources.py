from __future__ import annotations

from typing import ClassVar

import pytest

from conftest import FakeResponse, next_data_html
from trackport.sources import deezer, resolve, spotify, youtube


def embed(kind: str) -> dict:
    return {
        "props": {
            "pageProps": {
                "state": {
                    "data": {
                        "entity": {
                            "type": kind,
                            "name": "Minha Lista",
                            "coverArt": {
                                "sources": [
                                    {"url": "https://i/64", "width": 64},
                                    {"url": "https://i/640", "width": 640},
                                ]
                            },
                            "trackList": [
                                {
                                    "uri": "spotify:track:AAA",
                                    "title": "Evidências",
                                    "subtitle": "Chitãozinho & Xororó",
                                    "duration": 281000,
                                },
                                {
                                    "uri": "spotify:track:BBB",
                                    "title": "Song B",
                                    "subtitle": "Ana, Bia",
                                    "duration": 200500,
                                },
                            ],
                        }
                    }
                }
            }
        }
    }


def test_spotify_embed_playlist():
    c = spotify.parse_embed(next_data_html(embed("playlist")))
    assert c.name == "Minha Lista" and len(c.tracks) == 2
    assert c.tracks[0].duration == 281 and c.tracks[1].artists == ["Ana", "Bia"]
    # numa playlist a capa da entity é o mosaico da playlist: não vai pras faixas
    assert c.tracks[0].cover_url == "" and c.tracks[0].spotify_id == "AAA"
    assert c.tracks[0].album == "" and c.tracks[0].track_no is None


def test_spotify_embed_album_uses_album_cover():
    c = spotify.parse_embed(next_data_html(embed("album")))
    assert c.tracks[0].cover_url == "https://i/640" and c.tracks[0].album == "Minha Lista"
    assert c.tracks[1].track_no == 2


def test_spotify_embed_without_next_data():
    with pytest.raises(RuntimeError, match="__NEXT_DATA__"):
        spotify.parse_embed("<html></html>")


def test_deezer_pagination(fake_get):
    fake_get(
        {
            "https://api.deezer.com/playlist/1": FakeResponse(
                {
                    "title": "DZ",
                    "tracks": {
                        "data": [
                            {
                                "title": "A",
                                "duration": 100,
                                "artist": {"name": "X"},
                                "album": {"title": "Al", "cover_xl": "c"},
                            }
                        ],
                        "next": "https://api.deezer.com/playlist/1/tracks?index=1",
                    },
                }
            ),
            "https://api.deezer.com/playlist/1/tracks?index=1": FakeResponse(
                {
                    "data": [
                        {"title": "B", "duration": 120, "artist": {"name": "Y"}, "album": {"title": "Bl"}}
                    ],
                }
            ),
        }
    )
    c = resolve("https://www.deezer.com/br/playlist/1")
    assert c.name == "DZ" and [t.title for t in c.tracks] == ["A", "B"]
    assert c.tracks[0].album == "Al" and c.tracks[0].cover_url == "c"


def _dz(i):
    return {"id": i, "title": f"F{i}", "duration": 60, "artist": {"name": "X"}}


def test_deezer_playlist_over_400_pages_the_rest(fake_get):
    """A API embute 400 faixas sem `next`: o resto vem de /playlist/ID/tracks, sem repetir faixas."""
    calls = fake_get(
        {
            "https://api.deezer.com/playlist/9": FakeResponse(
                {"title": "Grande", "nb_tracks": 450, "tracks": {"data": [_dz(i) for i in range(400)]}}
            ),
            "https://api.deezer.com/playlist/9/tracks?index=400&limit=100": FakeResponse(
                {
                    "data": [_dz(i) for i in range(399, 450)],  # a 399 repete: some
                    "next": "https://api.deezer.com/playlist/9/tracks?index=500&limit=100",
                }
            ),
            "https://api.deezer.com/playlist/9/tracks?index=500&limit=100": FakeResponse({"data": []}),
        }
    )
    c = resolve("https://www.deezer.com/playlist/9")
    assert [t.title for t in c.tracks] == [f"F{i}" for i in range(450)]
    assert all(u.startswith("https://api.deezer.com/") for u, _ in calls)


def test_deezer_complete_playlist_does_not_page_again(fake_get):
    calls = fake_get(
        {
            "https://api.deezer.com/playlist/9": FakeResponse(
                {"title": "Ok", "nb_tracks": 2, "tracks": {"data": [_dz(1), _dz(2)]}}
            )
        }
    )
    assert len(resolve("https://www.deezer.com/playlist/9").tracks) == 2
    assert len(calls) == 1


def test_deezer_error(fake_get):
    fake_get({"https://api.deezer.com/album/9": FakeResponse({"error": {"message": "no data"}})})
    with pytest.raises(ValueError, match="privada ou não existir"):
        deezer.fetch("album", "9")


@pytest.mark.parametrize(
    ("regex", "link", "groups"),
    [
        (
            spotify.LINK_RE,
            "https://open.spotify.com/intl-pt/playlist/37i9dQZF1DX?si=x",
            ("playlist", "37i9dQZF1DX"),
        ),
        (
            spotify.LINK_RE,
            "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy",
            ("album", "4aawyAB9vmqN3uQ7FjRGTy"),
        ),
        (deezer.LINK_RE, "https://www.deezer.com/br/playlist/5207214368", ("playlist", "5207214368")),
        (deezer.LINK_RE, "https://www.deezer.com/track/4179195042", ("track", "4179195042")),
    ],
)
def test_link_regex(regex, link, groups):
    assert regex.search(link).groups() == groups


@pytest.mark.parametrize(
    "link",
    [
        "https://music.youtube.com/playlist?list=PLx",
        "https://www.youtube.com/watch?v=abc",
        "https://m.youtube.com/watch?v=abc&list=PLx",
        "https://youtu.be/abc",
        "https://youtu.be/abc?si=x",
        "https://www.youtube.com/shorts/abc",
        "https://music.youtube.com/browse/MPREb_abc",
    ],
)
def test_youtube_link(link):
    assert youtube.is_link(link)


@pytest.mark.parametrize(
    "link",
    [
        "https://www.deezer.com/x?a=youtu.be/abc",  # o texto de um link do YouTube dentro de outra URL
        "https://www.youtube.com/redirect?q=http://127.0.0.1:8765/&x=youtu.be/abc",
        "https://www.youtube.com/@canal",
        "https://www.youtube.com/playlist",  # sem a lista
        "https://youtu.be/",
        "ftp://www.youtube.com/watch?v=abc",
        "https://youtube.com.evil.example/watch?v=abc",
    ],
)
def test_youtube_link_needs_youtube_host_and_path(link):
    assert not youtube.is_link(link)


@pytest.mark.parametrize(
    "link",
    [
        "https://www.deezer.com/x?a=youtu.be/abc",
        "https://www.youtube.com/redirect?q=http://127.0.0.1:8765/&x=youtu.be/abc",
    ],
)
def test_youtube_text_hidden_in_another_url_never_reaches_yt_dlp(fake_ydl, link):
    # SSRF: com o extrator genérico, o yt-dlp buscaria a URL e seguiria redirecionamentos
    with pytest.raises(ValueError):
        resolve(link)
    assert fake_ydl.opts == {}


def test_youtube_lists_only_with_youtube_extractors(fake_ydl):
    resolve("https://www.youtube.com/playlist?list=PLabc")
    assert fake_ydl.opts["allowed_extractors"] == youtube.EXTRACTORS


def test_youtube_extractor_allowlist_leaves_out_generic():
    import yt_dlp

    with yt_dlp.YoutubeDL({"allowed_extractors": youtube.EXTRACTORS, "quiet": True}) as ydl:
        names = set(ydl._ies)
    assert "Generic" not in names
    assert {"Youtube", "YoutubeTab", "YoutubeYtBe"} <= names


@pytest.mark.parametrize("link", ["liked", "spotify:liked", "https://open.spotify.com/collection/tracks"])
def test_liked_regex(link):
    assert spotify.LIKED_RE.search(link)


def test_unknown_link(no_network):
    with pytest.raises(ValueError, match="não reconhecido"):
        resolve("https://example.com/playlist/1")


@pytest.mark.parametrize(
    "link",
    [
        "http://10.0.0.5:8080/x?link.deezer.com/",
        "https://evil.example/?youtu.be/abc",
        "https://open.spotify.com.evil.example/playlist/x",
        "https://user:pass@open.spotify.com/playlist/x",
        "https://open.spotify.com:8443/playlist/x",
        "file:///etc/passwd",
        "ftp://www.deezer.com/playlist/1",
        "javascript:alert(1)",
    ],
)
def test_rejects_links_outside_allowlist(link, no_network):
    with pytest.raises(ValueError, match="não reconhecido"):
        resolve(link)


@pytest.mark.parametrize(
    "link",
    [
        "liked",
        "https://open.spotify.com/playlist/x",
        "https://www.deezer.com/br/playlist/1",
        "https://music.youtube.com/playlist?list=PLx",
        "https://youtu.be/abc",
    ],
)
def test_accepts_known_links(link):
    from trackport.sources import validate_link

    assert validate_link(f"  {link} ") == link


class Head:
    def __init__(self, location=None):
        self.headers = {"location": location} if location else {}
        self.is_redirect = bool(location)


def test_deezer_short_link_follows_allowed_redirects(monkeypatch, fake_get):
    hops = {
        "https://link.deezer.com/s/abc": Head("https://www.deezer.com/track/42?utm=1"),
        "https://www.deezer.com/track/42?utm=1": Head(),
    }
    monkeypatch.setattr("trackport.net.requests.head", lambda url, **kw: hops[url])
    fake_get(
        {
            "https://api.deezer.com/track/42": FakeResponse(
                {"title": "Som", "duration": 60, "artist": {"name": "X"}}
            )
        }
    )
    assert resolve("https://link.deezer.com/s/abc").tracks[0].title == "Som"


def test_deezer_short_link_redirect_to_internal_host_is_blocked(monkeypatch):
    seen = []

    def head(url, **kw):
        seen.append(url)
        return Head("http://192.168.0.1/admin")

    monkeypatch.setattr("trackport.net.requests.head", head)
    with pytest.raises(ValueError, match="não permitido"):
        resolve("https://link.deezer.com/s/abc")
    assert seen == ["https://link.deezer.com/s/abc"]  # nunca chegou a acessar o endereço interno


def test_spotify_short_link_follows_redirect_to_open_spotify(monkeypatch, fake_get):
    hops = {
        "https://spotify.link/abc": Head("https://open.spotify.com/playlist/xyz?si=1"),
        "https://open.spotify.com/playlist/xyz?si=1": Head(),
    }
    monkeypatch.setattr("trackport.net.requests.head", lambda url, **kw: hops[url])
    calls = fake_get({"https://open.spotify.com/embed/playlist/xyz": spotify_page()})
    assert resolve("https://spotify.link/abc").name
    assert [u for u, _ in calls] == ["https://open.spotify.com/embed/playlist/xyz"]


def spotify_page():
    entity = {
        "type": "playlist",
        "name": "Lista",
        "trackList": [{"title": "A", "subtitle": "X", "uri": "spotify:track:1"}],
    }
    page = FakeResponse()
    page.text = next_data_html({"props": {"pageProps": {"state": {"data": {"entity": entity}}}}})
    return page


def test_spotify_short_link_to_other_site_expires(monkeypatch):
    hops = {
        "https://spotify.link/abc": Head("https://www.deezer.com/track/1"),
        "https://www.deezer.com/track/1": Head(),
    }
    monkeypatch.setattr("trackport.net.requests.head", lambda url, **kw: hops[url])
    with pytest.raises(ValueError, match="link curto do Spotify expirou"):
        resolve("https://spotify.link/abc")


def test_spotify_short_link_to_home_page_expires(monkeypatch):
    # link curto inválido: o spotify.link manda para a página inicial (conferido ao vivo)
    hops = {
        "https://spotify.link/abc": Head("https://open.spotify.com/"),
        "https://open.spotify.com/": Head(),
    }
    monkeypatch.setattr("trackport.net.requests.head", lambda url, **kw: hops[url])
    with pytest.raises(ValueError, match="link curto do Spotify expirou"):
        resolve("https://spotify.link/abc")


def test_spotify_short_link_to_internal_host_is_blocked(monkeypatch):
    seen = []

    def head(url, **kw):
        seen.append(url)
        return Head("http://169.254.169.254/latest")

    monkeypatch.setattr("trackport.net.requests.head", head)
    with pytest.raises(ValueError, match="não permitido"):
        resolve("https://spotify.link/abc")
    assert seen == ["https://spotify.link/abc"]


def test_spotify_short_link_network_failure_says_expired(monkeypatch):
    import requests

    def head(url, **kw):
        raise requests.ConnectionError("x")

    monkeypatch.setattr("trackport.net.requests.head", head)
    with pytest.raises(ValueError, match="expirou ou é inválido"):
        resolve("https://spotify.link/abc")


@pytest.mark.parametrize("kind", ["playlist", "album", "track"])
def test_spotify_uri_becomes_open_spotify_link(kind):
    from trackport.sources import validate_link

    assert validate_link(f"spotify:{kind}:4uLU6hMCjMI75M1A2tKUQC") == (
        f"https://open.spotify.com/{kind}/4uLU6hMCjMI75M1A2tKUQC"
    )


def test_spotify_uri_reads_the_embed(fake_get):
    calls = fake_get({"https://open.spotify.com/embed/playlist/abc": spotify_page()})
    assert resolve("spotify:playlist:abc").tracks[0].title == "A"
    assert len(calls) == 1


def test_spotify_uri_of_artist_is_not_a_list(no_network):
    with pytest.raises(ValueError, match="Spotify não é de playlist, álbum ou faixa"):
        resolve("spotify:artist:abc")


# ───────────── favoritas e curtidas ─────────────


def test_deezer_favorites_from_profile_link(fake_get):
    calls = fake_get(
        {
            "https://api.deezer.com/user/42/tracks": FakeResponse(
                {
                    "data": [
                        {"title": "A", "duration": 100, "artist": {"name": "X"}, "album": {"title": "Al"}}
                    ],
                    "next": "https://api.deezer.com/user/42/tracks?limit=100&index=100",
                }
            ),
            "https://api.deezer.com/user/42/tracks?limit=100&index=100": FakeResponse(
                {
                    "data": [
                        {"title": "B", "duration": 90, "artist": {"name": "Y"}, "album": {"title": "Bl"}}
                    ],
                    # página seguinte fora da API do Deezer: não é seguida
                    "next": "http://127.0.0.1/user/42/tracks?index=200",
                }
            ),
        }
    )
    c = resolve("https://www.deezer.com/br/profile/42/loved")
    assert c.name == deezer.FAVORITES and [t.title for t in c.tracks] == ["A", "B"]
    assert len(calls) == 2


def test_deezer_favorites_private_profile(fake_get):
    fake_get({"https://api.deezer.com/user/7/tracks": FakeResponse({"error": {"message": "no data"}})})
    with pytest.raises(ValueError, match="perfil"):
        resolve("https://www.deezer.com/profile/7")


class FakeYDL:
    """yt_dlp.YoutubeDL de mentira: guarda as opções e devolve (ou levanta) o que foi pedido."""

    opts: ClassVar[dict] = {}
    result: ClassVar[dict | Exception] = {}

    def __init__(self, opts):
        FakeYDL.opts = opts

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def extract_info(self, url, download=False):
        if isinstance(FakeYDL.result, Exception):
            raise FakeYDL.result
        return FakeYDL.result


@pytest.fixture
def fake_ydl(monkeypatch):
    import yt_dlp

    FakeYDL.opts, FakeYDL.result = (
        {},
        {"title": "Liked music", "entries": [{"id": "v1", "title": "Música", "uploader": "Banda - Topic"}]},
    )
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    return FakeYDL


@pytest.mark.parametrize(
    "link",
    [
        "https://music.youtube.com/playlist?list=LM",
        "https://www.youtube.com/playlist?list=LL",
        "https://music.youtube.com/watch?v=abc&list=LM",
    ],
)
def test_youtube_liked_asks_for_an_unlisted_playlist(fake_ydl, link):
    with pytest.raises(ValueError, match='playlist "Não listada"'):
        resolve(link)
    assert fake_ydl.opts == {}  # nem chegou a chamar o yt-dlp


def test_youtube_public_playlist_never_reads_the_browser_session(fake_ydl):
    fake_ydl.result = {"title": "Pública", "entries": [{"id": "v1", "title": "Música", "uploader": "B"}]}
    assert resolve("https://music.youtube.com/playlist?list=PLabc").name == "Pública"
    assert "cookiesfrombrowser" not in fake_ydl.opts


def test_youtube_other_errors_pass_through(fake_ydl):
    fake_ydl.result = RuntimeError("rede caiu")
    with pytest.raises(RuntimeError, match="rede caiu"):
        resolve("https://www.youtube.com/playlist?list=PLabc")


REMOVIDOS = {
    "title": "Com removidos",
    "entries": [
        {"id": "ok1", "title": "Música boa", "uploader": "Banda"},
        {"id": "sem1", "title": None, "duration": None},
        {"id": "sem2"},
        {"id": "del", "title": "[Deleted video]"},
        {"id": "priv", "title": "[Private video]"},
        {"id": "ok2", "track": "Faixa", "title": "Faixa (clipe)", "uploader": "Outro"},
    ],
}


def test_youtube_skips_removed_and_private_videos(fake_ydl):
    fake_ydl.result = REMOVIDOS
    c = youtube.fetch("https://www.youtube.com/playlist?list=PLabc")
    assert [t.video_id for t in c.tracks] == ["ok1", "ok2"]
    assert all(isinstance(t.title, str) and t.title for t in c.tracks)


def test_youtube_all_unavailable_still_says_no_tracks(fake_ydl):
    fake_ydl.result = {
        "title": "Tudo removido",
        "entries": [{"id": "a", "title": None}, {"id": "b", "title": "[Deleted video]"}],
    }
    with pytest.raises(ValueError, match="Não encontrei nenhuma faixa"):
        resolve("https://www.youtube.com/playlist?list=PLabc")


def test_youtube_shorts_is_the_single_video(fake_ydl, monkeypatch):
    fake_ydl.result = {"id": "abcdefghijk", "title": "Curto", "uploader": "Canal"}
    seen = []
    monkeypatch.setattr(
        fake_ydl, "extract_info", lambda self, url, download=False: seen.append(url) or fake_ydl.result
    )
    c = resolve("https://www.youtube.com/shorts/abcdefghijk?feature=share")
    assert seen == ["https://www.youtube.com/watch?v=abcdefghijk"]
    assert [t.title for t in c.tracks] == ["Curto"]


def test_youtube_music_album_page_goes_to_yt_dlp(fake_ydl):
    """music.youtube.com/browse/MPREb_...: o yt-dlp resolve a página do álbum como playlist."""
    fake_ydl.result = {
        "title": "Album - Disco",
        "entries": [{"id": "a1", "title": "Faixa 1", "uploader": "Banda"}],
    }
    c = resolve("https://music.youtube.com/browse/MPREb_gTAcphH99wE")
    assert c.name == "Album - Disco" and len(c.tracks) == 1


@pytest.mark.parametrize(
    "link",
    [
        "https://www.youtube.com/@canal",
        "https://www.youtube.com/channel/UCabc",
        "https://music.youtube.com/channel/UCabc",
        "https://www.youtube.com/",
    ],
)
def test_youtube_channels_say_what_is_accepted(link, no_network):
    with pytest.raises(ValueError, match="YouTube não é de playlist, álbum ou faixa"):
        resolve(link)


@pytest.mark.parametrize(
    ("link", "platform"),
    [
        ("https://open.spotify.com/artist/abc", "Spotify"),
        ("https://open.spotify.com/show/abc", "Spotify"),
        ("https://open.spotify.com/episode/abc", "Spotify"),
        ("https://www.deezer.com/artist/27", "Deezer"),
    ],
)
def test_other_pages_of_accepted_sites_say_what_is_accepted(link, platform, no_network):
    with pytest.raises(ValueError, match=f"{platform} não é de playlist, álbum ou faixa"):
        resolve(link)


def test_unknown_site_lists_the_accepted_platforms(no_network):
    with pytest.raises(ValueError, match=r"não reconhecido.*Spotify, .*Deezer, .*YouTube"):
        resolve("https://example.com/playlist/1")


def test_youtube_download_error_becomes_a_clear_message(fake_ydl):
    from yt_dlp.utils import DownloadError

    fake_ydl.result = DownloadError("ERROR: [youtube:tab] PLx: HTTP Error 400: Bad Request")
    with pytest.raises(ValueError, match=r"pode ser privada ou ter sido apagada.*Não listada"):
        resolve("https://www.youtube.com/playlist?list=PLx")


def test_youtube_network_failure_is_not_blamed_on_the_link(fake_ydl):
    from yt_dlp.utils import DownloadError

    fake_ydl.result = DownloadError("ERROR: Unable to download webpage: <urlopen error timed out>")
    with pytest.raises(DownloadError):
        resolve("https://www.youtube.com/playlist?list=PLx")


def test_deezer_missing_playlist_says_private_or_missing(fake_get):
    fake_get(
        {
            "https://api.deezer.com/playlist/9": FakeResponse(
                {"error": {"type": "DataException", "message": "no data"}}
            )
        }
    )
    with pytest.raises(ValueError, match="privada ou não existir"):
        resolve("https://www.deezer.com/playlist/9")


def test_deezer_other_api_errors_stay_internal(fake_get):
    fake_get(
        {"https://api.deezer.com/playlist/9": FakeResponse({"error": {"message": "Quota limit exceeded"}})}
    )
    with pytest.raises(RuntimeError, match="Quota"):
        resolve("https://www.deezer.com/playlist/9")


def test_deezer_dead_short_link_says_expired(monkeypatch):
    hops = {
        "https://link.deezer.com/s/dead": Head("https://www.deezer.com/deezer-links-404"),
        "https://www.deezer.com/deezer-links-404": Head(),
    }
    monkeypatch.setattr("trackport.net.requests.head", lambda url, **kw: hops[url])
    with pytest.raises(ValueError, match="link curto do Deezer expirou ou é inválido"):
        resolve("https://link.deezer.com/s/dead")


def test_spotify_private_playlist_says_why(fake_get):
    html = next_data_html({"props": {"pageProps": {"status": 404, "title": "Spotify"}}})
    page = FakeResponse()
    page.text = html
    fake_get({"https://open.spotify.com/embed/playlist/abc": page})
    with pytest.raises(ValueError, match="parece estar privada"):
        resolve("https://open.spotify.com/playlist/abc?si=1&pt=2")


LIKED_MESSAGE = "As Músicas Curtidas são privadas. Cole a lista das suas músicas para baixar."


@pytest.mark.parametrize(
    "link",
    [
        "liked",
        "spotify:liked",
        "https://open.spotify.com/collection/tracks",
        "https://open.spotify.com/intl-pt/collection/tracks",
    ],
)
def test_spotify_liked_is_private_and_never_requested(link, no_network):
    with pytest.raises(ValueError) as e:
        resolve(link)
    assert str(e.value) == LIKED_MESSAGE


def test_spotify_private_playlist_message_is_exact(fake_get):
    page = FakeResponse()
    page.text = next_data_html({"props": {"pageProps": {"status": 404, "title": "Spotify"}}})
    fake_get({"https://open.spotify.com/embed/playlist/abc": page})
    with pytest.raises(ValueError) as e:
        resolve("https://open.spotify.com/playlist/abc")
    assert str(e.value) == (
        "Sua playlist parece estar privada. Deixe a playlist pública até o download terminar; "
        "depois, pode voltar para privada."
    )


def test_empty_list_is_an_error(fake_get):
    fake_get({"https://api.deezer.com/playlist/5": FakeResponse({"title": "Vazia", "tracks": {"data": []}})})
    with pytest.raises(ValueError, match="nenhuma faixa"):
        resolve("https://www.deezer.com/playlist/5")
