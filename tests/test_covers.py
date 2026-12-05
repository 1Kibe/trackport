from __future__ import annotations

from unittest import mock

import pytest
import requests

from conftest import FakeResponse
from trackport import net, origin, tagger, ytmusic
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


# ───────────── a capa do próprio áudio, quando a música não tem outra ─────────────

SC_ART = "https://i1.sndcdn.com/artworks-WHY9XJRGZKbHdxhR-8f0FMQ-original.png"
SC_500 = "https://i1.sndcdn.com/artworks-WHY9XJRGZKbHdxhR-8f0FMQ-t500x500.jpg"
JPG = b"\xff\xd8\xff\xe0" + b"0" * 16
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 16


def sc_audio() -> origin.AudioInfo:
    return origin.AudioInfo("tv-fm/teku-ising", chosen=True)


def test_soundcloud_artwork_asks_for_500_px_then_the_given_image():
    assert tagger.soundcloud_artwork(SC_ART) == [SC_500, SC_ART]
    assert tagger.soundcloud_artwork(SC_500) == [SC_500]


@pytest.mark.parametrize(
    "url",
    [
        "",
        "http://i1.sndcdn.com/artworks-abc-original.jpg",  # sem https
        "https://i1.sndcdn.com/avatars-abc-original.jpg",  # foto do perfil, não capa da faixa
        "https://evil.example/artworks-abc-original.jpg",
        "https://i1.sndcdn.com.evil.example/artworks-abc-original.jpg",
        "https://i1.sndcdn.com:8443/artworks-abc-original.jpg",
        "https://user@i1.sndcdn.com/artworks-abc-original.jpg",
        "https://i1.sndcdn.com/artworks-abc-original.jpg?x=1",
        "https://i1.sndcdn.com/artworks-abc-original.jpg#x",
        "https://i1.sndcdn.com/../artworks-abc-original.jpg",
        "https://i1.sndcdn.com/artworks-abc-original.svg",
    ],
)
def test_soundcloud_artwork_refuses_anything_else(url):
    assert tagger.soundcloud_artwork(url) == []


def test_song_without_cover_gets_the_soundcloud_artwork_of_its_audio(fake_get):
    calls = fake_get({SC_500: FakeResponse(content=JPG)})
    assert tagger.fetch_cover(Track("TEKU-ISING", ["TV-FM"]), sc_audio(), SC_ART) == JPG
    assert [u for u, _ in calls] == [SC_500]
    kw = calls[0][1]  # com limites: só o sndcdn.com, tamanho e tempo
    assert kw["hosts"] == {"i1.sndcdn.com"} and kw["max_bytes"] == tagger.ART_MAX_BYTES and kw["deadline"]


def test_soundcloud_artwork_falls_back_to_the_given_image_and_needs_a_real_image(fake_get):
    calls = fake_get({SC_500: requests.HTTPError("404"), SC_ART: FakeResponse(content=PNG)})
    assert tagger.fetch_cover(Track("A", ["X"]), sc_audio(), SC_ART) == PNG
    assert [u for u, _ in calls] == [SC_500, SC_ART]
    fake_get({SC_500: FakeResponse(content=b"<html>"), SC_ART: net.ResponseTooLarge("grande")})
    assert tagger.fetch_cover(Track("A", ["X"]), sc_audio(), SC_ART) is None


def test_the_cover_of_the_song_wins_over_the_one_of_the_audio(fake_get):
    calls = fake_get({"https://deezer/cover.jpg": FakeResponse(content=b"dz")})
    t = Track("A", ["X"], cover_url="https://deezer/cover.jpg")
    assert tagger.fetch_cover(t, sc_audio(), SC_ART) == b"dz"
    assert len(calls) == 1


def test_soundcloud_audio_without_artwork_has_no_cover(no_network):
    assert tagger.fetch_cover(Track("A", ["X"]), sc_audio(), "") is None
    avatar = "https://i1.sndcdn.com/avatars-abc-original.jpg"
    assert tagger.fetch_cover(Track("A", ["X"]), sc_audio(), avatar) is None


def test_song_without_cover_gets_the_album_cover_of_its_youtube_music_audio(monkeypatch, fake_get):
    big = "https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj"
    fake_get({big: FakeResponse(content=b"square")})
    asked = []

    def client():
        return mock.Mock(
            get_song=lambda vid: (
                asked.append(vid)
                or {
                    "videoDetails": {
                        "thumbnail": {
                            "thumbnails": [
                                {
                                    "url": "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj",
                                    "width": 544,
                                    "height": 544,
                                }
                            ]
                        }
                    }
                }
            )
        )

    monkeypatch.setattr(ytmusic, "client", client)
    audio = origin.AudioInfo("dQw4w9WgXcQ", chosen=True)
    # a miniatura do vídeo (16:9) não vira capa: só a quadrada do álbum
    assert (
        tagger.fetch_cover(Track("A", ["X"]), audio, "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg")
        == b"square"
    )
    assert asked == ["dQw4w9WgXcQ"]


def test_youtube_audio_of_the_youtube_origin_is_not_looked_up_twice(monkeypatch, no_network):
    asked = []
    monkeypatch.setattr(ytmusic, "cover", lambda vid: asked.append(vid) or "")
    t = Track("A", ["X"], video_id="dQw4w9WgXcQ")
    assert tagger.fetch_cover(t, origin.AudioInfo("dQw4w9WgXcQ"), "") is None
    assert asked == ["dQw4w9WgXcQ"]


def test_tag_mp3_writes_the_soundcloud_artwork(tmp_path, fake_get):
    from mutagen.id3 import ID3

    fake_get({SC_500: FakeResponse(content=JPG)})
    mp3 = tmp_path / "a.mp3"
    mp3.write_bytes(b"")
    tagger.tag_mp3(mp3, Track("TEKU-ISING", ["TV-FM"]), sc_audio(), thumb=SC_ART)
    pic = ID3(mp3).getall("APIC")[0]
    assert pic.data == JPG and pic.mime == "image/jpeg"
