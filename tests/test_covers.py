from __future__ import annotations

from unittest import mock

import requests

from conftest import FakeResponse
from trackport import tagger, ytmusic
from trackport.models import Track

SP_300 = "https://img/image/ab67616d00001e02abc"
SP_640 = "https://img/image/ab67616d0000b273abc"


def test_spotify_cover_via_oembed_falls_back_to_300(fake_get):
    calls = fake_get(
        {
            "https://open.spotify.com/oembed": FakeResponse({"thumbnail_url": SP_300}),
            SP_640: requests.HTTPError("404"),
            SP_300: FakeResponse(content=b"jpg"),
        }
    )
    assert tagger.fetch_cover(Track("A", ["X"], spotify_id="AAA")) == b"jpg"
    assert [u for u, _ in calls] == ["https://open.spotify.com/oembed", SP_640, SP_300]
    assert calls[0][1]["params"]["url"] == "https://open.spotify.com/track/AAA"


def test_cover_url_wins_over_oembed(fake_get):
    calls = fake_get({"https://deezer/cover.jpg": FakeResponse(content=b"dz")})
    assert (
        tagger.fetch_cover(Track("A", ["X"], cover_url="https://deezer/cover.jpg", spotify_id="AAA")) == b"dz"
    )
    assert len(calls) == 1


def song(thumbs):
    return mock.Mock(get_song=lambda vid: {"videoDetails": {"thumbnail": {"thumbnails": thumbs}}})


def test_youtube_square_album_cover(monkeypatch, fake_get):
    big = "https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj"
    fake_get({big: FakeResponse(content=b"square")})
    monkeypatch.setattr(
        ytmusic,
        "client",
        lambda: song(
            [
                {
                    "url": "https://yt3.googleusercontent.com/abc=w120-h120-l90-rj",
                    "width": 120,
                    "height": 120,
                },
                {
                    "url": "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
                    "width": 544,
                    "height": 544,
                },
            ]
        ),
    )
    t = Track("Watson", ["Petite Meller"], cover_url="https://i.ytimg.com/vi/x/maxres.jpg", video_id="x")
    assert tagger.fetch_cover(t) == b"square"


def test_youtube_music_video_keeps_thumbnail(monkeypatch, fake_get):
    fake_get({"https://i.ytimg.com/vi/x/maxres.jpg": FakeResponse(content=b"thumb")})
    monkeypatch.setattr(
        ytmusic,
        "client",
        lambda: song(
            [
                {"url": "https://i.ytimg.com/vi/x/hq720.jpg", "width": 853, "height": 480},
            ]
        ),
    )
    t = Track("Clipe", ["X"], cover_url="https://i.ytimg.com/vi/x/maxres.jpg", video_id="x")
    assert tagger.fetch_cover(t) == b"thumb"


def test_no_cover(no_network):
    assert tagger.fetch_cover(Track("A", ["X"])) is None
