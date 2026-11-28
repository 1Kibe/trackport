from __future__ import annotations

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


def test_deezer_error(fake_get):
    fake_get({"https://api.deezer.com/album/9": FakeResponse({"error": {"message": "no data"}})})
    with pytest.raises(RuntimeError, match="no data"):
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
        "https://youtu.be/abc",
    ],
)
def test_youtube_regex(link):
    assert youtube.LINK_RE.search(link)


@pytest.mark.parametrize("link", ["liked", "spotify:liked", "https://open.spotify.com/collection/tracks"])
def test_liked_regex(link):
    assert spotify.LIKED_RE.search(link)


def test_unknown_link(no_network):
    with pytest.raises(ValueError, match="não reconhecido"):
        resolve("https://example.com/playlist/1")
