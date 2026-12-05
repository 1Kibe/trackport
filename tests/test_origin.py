"""Origem da música e do áudio: tags próprias, ids validados e nada do link colado."""

from __future__ import annotations

import pytest
from mutagen.id3 import ID3, TXXX

from trackport import identity, origin, tagger
from trackport.models import Track
from trackport.sources import deezer, spotify, youtube

VID = "dQw4w9WgXcQ"
SPID = "4uLU6hMCjMI75M1A2tKUQC"


def tags_with(**frames) -> ID3:
    tags = ID3()
    for desc, value in frames.items():
        tags.add(TXXX(encoding=3, desc=desc, text=value))
    return tags


def test_track_origin_fields_start_empty_and_do_not_change_identity():
    t = Track("T", ["A"])
    assert t.source == "" and t.source_id == ""
    a = Track("T", ["A"], spotify_id="x", source="spotify", source_id="x")
    assert identity._track_codes(a) == identity._track_codes(Track("T", ["A"], spotify_id="x"))


def test_each_source_fills_service_and_id():
    items = [{"title": "T", "subtitle": "A", "duration": 1000, "uri": f"spotify:track:{SPID}"}]
    col = spotify.parse_embed(
        '<script id="__NEXT_DATA__" type="application/json">'
        + '{"props":{"entity":{"name":"L","type":"playlist","trackList":'
        + str(items).replace("'", '"')
        + "}}}</script>"
    )
    t = col.tracks[0]
    assert (t.source, t.source_id, t.spotify_id) == ("spotify", SPID, SPID)

    dz = deezer._track({"id": 3135556, "title": "T", "artist": {"name": "A"}})
    assert (dz.source, dz.source_id) == ("deezer", "3135556") and dz.isrc == ""


def test_youtube_playlist_entries_carry_the_video(monkeypatch):
    import yt_dlp

    class FakeYDL:
        def __init__(self, opts):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            return {"title": "L", "entries": [{"id": VID, "title": "T", "uploader": "A"}]}

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    t = youtube.fetch("https://music.youtube.com/playlist?list=PLx").tracks[0]
    assert (t.source, t.source_id, t.video_id) == ("youtube", VID, VID)


@pytest.mark.parametrize(
    ("service", "sid", "ok"),
    [
        ("spotify", SPID, True),
        ("spotify", "abc/../x", False),
        ("spotify", "", False),
        ("deezer", "3135556", True),
        ("deezer", "12a", False),
        ("youtube", VID, True),
        ("youtube", "short", False),
        ("youtube", VID + "&pt=1", False),
        ("tidal", "123", False),
    ],
)
def test_ids_are_validated(service, sid, ok):
    assert origin.valid(service, sid) is ok
    assert (origin.song_url(service, sid) is not None) is ok


def test_urls_are_built_only_from_validated_ids():
    assert origin.song_url("spotify", SPID) == f"https://open.spotify.com/track/{SPID}"
    assert origin.song_url("deezer", "3135556") == "https://www.deezer.com/track/3135556"
    assert origin.song_url("youtube", VID) == f"https://music.youtube.com/watch?v={VID}"
    assert origin.audio_url(VID) == f"https://music.youtube.com/watch?v={VID}"
    assert origin.audio_url("../x") is None


def test_origin_roundtrip_in_tags_separate_from_identity():
    tags = ID3()
    t = Track("T", ["A"], spotify_id=SPID, source="spotify", source_id=SPID)
    origin.write_origin(tags, t)
    assert (
        str(tags[f"TXXX:{origin.ORIGIN_TAG}"]) == "spotify"
        and str(tags[f"TXXX:{origin.ORIGIN_ID_TAG}"]) == SPID
    )
    assert not any(k.startswith("TXXX:TRACKPORT_SPOTIFY") for k in tags)  # a identidade é outra tag
    assert origin.read_origin(tags) == {
        "service": "spotify",
        "id": SPID,
        "url": f"https://open.spotify.com/track/{SPID}",
    }


def test_invalid_origin_is_not_written_and_not_read():
    tags = ID3()
    origin.write_origin(tags, Track("T", ["A"], source="spotify", source_id="a b"))
    assert origin.read_origin(tags) is None and not tags.getall("TXXX")
    hostile = tags_with(**{origin.ORIGIN_TAG: "youtube", origin.ORIGIN_ID_TAG: "javascript:alert(1)"})
    assert origin.read_origin(hostile) is None
    assert origin.read_origin(ID3()) is None  # arquivo antigo: não registrada, nunca adivinhada


def test_old_identity_tags_never_become_an_origin():
    tags = tags_with(TRACKPORT_SPOTIFY=SPID, TRACKPORT_VIDEO=VID)
    assert origin.read_origin(tags) is None and origin.read_audio(tags) is None


def test_audio_roundtrip_limits_text_and_cleans_control_characters():
    tags = ID3()
    audio = origin.AudioInfo(VID, "T\x00ítulo " + "x" * 500, "Canal\n\tX", 201, True, False)
    origin.write_audio(tags, audio)
    read = origin.read_audio(tags)
    assert read["video_id"] == VID and read["duration"] == 201
    assert read["artist_channel"] is True and read["chosen"] is False
    assert "\x00" not in read["title"] and len(read["title"]) <= origin.MAX_TEXT
    assert read["channel"] == "Canal X" and read["url"] == f"https://music.youtube.com/watch?v={VID}"
    assert read["service"] == "youtube_music"


SC_PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"


def test_soundcloud_audio_roundtrip_records_the_service():
    tags = ID3()
    origin.write_audio(tags, origin.AudioInfo(SC_PATH, "TEKU-ISING", "TV-FM", 173, True, False))
    assert str(tags[f"TXXX:{origin.AUDIO_SERVICE_TAG}"]) == "soundcloud"
    assert str(tags[f"TXXX:{origin.AUDIO_VIDEO_TAG}"]) == SC_PATH
    read = origin.read_audio(tags)
    assert read["service"] == "soundcloud" and read["video_id"] == SC_PATH
    assert read["url"] == f"https://soundcloud.com/{SC_PATH}" and read["channel"] == "TV-FM"
    assert "TXXX:TRACKPORT_VIDEO" not in tags  # o áudio do SoundCloud nunca é código de identidade
    # o YouTube depois do SoundCloud: o serviço gravado acompanha
    origin.write_audio(tags, origin.AudioInfo(VID, "T", "C", 1, False, True))
    assert origin.read_audio(tags)["service"] == "youtube_music"


def test_old_audio_tags_without_the_service_are_youtube_music():
    old = tags_with(
        **{origin.AUDIO_VIDEO_TAG: VID, origin.AUDIO_TITLE_TAG: "t", origin.AUDIO_CHANNEL_TAG: "c"}
    )
    read = origin.read_audio(old)
    assert read["service"] == "youtube_music" and read["url"] == f"https://music.youtube.com/watch?v={VID}"


@pytest.mark.parametrize(
    ("service", "video"),
    [
        ("", SC_PATH),  # sem serviço vale o YouTube Music, e o caminho não é dele
        ("youtube_music", SC_PATH),
        ("soundcloud", VID),
        ("tidal", VID),
        ("soundcloud", "tv-fm/sets"),
        ("soundcloud", f"https://soundcloud.com/{SC_PATH}"),
    ],
)
def test_edited_audio_tags_whose_service_does_not_match_are_not_used(service, video):
    frames = {origin.AUDIO_VIDEO_TAG: video}
    if service:
        frames[origin.AUDIO_SERVICE_TAG] = service
    assert origin.read_audio(tags_with(**frames)) is None


def test_audio_with_a_bad_video_id_is_not_stored_or_returned():
    tags = ID3()
    origin.write_audio(tags, origin.AudioInfo("../etc", "T", "C", 1, False, False))
    assert origin.read_audio(tags) is None
    hostile = tags_with(**{origin.AUDIO_VIDEO_TAG: "abc&x=1", origin.AUDIO_TITLE_TAG: "t"})
    assert origin.read_audio(hostile) is None


def test_write_audio_replaces_only_the_audio_part():
    tags = ID3()
    origin.write_origin(tags, Track("T", ["A"], source="deezer", source_id="55"))
    origin.write_audio(tags, origin.AudioInfo(VID, "um", "c", 1, False, False))
    origin.write_audio(tags, origin.AudioInfo("aaaaaaaaaaa", "dois", "", 0, False, True))
    assert origin.read_audio(tags)["video_id"] == "aaaaaaaaaaa" and origin.read_audio(tags)["chosen"] is True
    assert origin.read_origin(tags)["id"] == "55"
    origin.write_audio(tags, None)
    assert origin.read_audio(tags) is None and origin.read_origin(tags) is not None


def test_tag_mp3_writes_origin_and_audio_but_keeps_identity_codes(tmp_path, monkeypatch):
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    mp3 = tmp_path / "a.mp3"
    mp3.write_bytes(b"")
    t = Track("T", ["A"], duration=100, source="youtube", source_id=VID, video_id=VID)
    audio = origin.AudioInfo(VID, "Vídeo", "Canal", 99, False, False)
    tagger.tag_mp3(mp3, t, audio)
    tags = ID3(mp3)
    assert str(tags["TXXX:TRACKPORT_VIDEO"]) == VID  # a origem YouTube segue como identidade
    assert origin.read_origin(tags)["service"] == "youtube"
    assert origin.read_audio(tags)["channel"] == "Canal"
    # o áudio escolhido de outra faixa nunca vira código de identidade
    other = Track("T2", ["A"], duration=100, audio_id=VID)
    mp3b = tmp_path / "b.mp3"
    mp3b.write_bytes(b"")
    tagger.tag_mp3(mp3b, other, origin.AudioInfo(VID, "V", "C", 1, False, True))
    assert "TXXX:TRACKPORT_VIDEO" not in ID3(mp3b)
    assert origin.read_audio(ID3(mp3b))["chosen"] is True and origin.read_origin(ID3(mp3b)) is None


# ───────────── o download grava o áudio realmente baixado ─────────────


def fake_convert(info: dict | None = None):
    def convert(t, vid, work, bitrate, notify, cancelled):
        mp3 = work / "audio.mp3"
        mp3.write_bytes(b"")
        return mp3, dict(info or {})

    return convert


@pytest.fixture
def offline(monkeypatch):
    from trackport import loudness

    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)


def run_download(tmp_path, monkeypatch, t, cand, info=None):
    from trackport import downloader, matcher

    monkeypatch.setattr(matcher, "find", lambda track: matcher.Result(cand, [cand] if cand else []))
    monkeypatch.setattr(downloader, "_convert", fake_convert(info))
    status, name = downloader.download(t, tmp_path, "0")
    assert status == downloader.OK
    return ID3(tmp_path / f"{name}.mp3")


def test_automatic_pick_records_the_found_video_and_never_the_identity(tmp_path, monkeypatch, offline):
    from trackport import matcher

    cand = matcher.Candidate(VID, "Título do vídeo", "Artista - Topic", 201, True, "sure", 1, [])
    t = Track("T", ["Artista"], duration=200, spotify_id=SPID, source="spotify", source_id=SPID)
    tags = run_download(
        tmp_path, monkeypatch, t, cand, {"title": "Real", "channel": "Artista - Topic", "duration": 202}
    )
    audio = origin.read_audio(tags)
    assert audio["video_id"] == VID and audio["title"] == "Real" and audio["duration"] == 202
    assert (
        audio["channel"] == "Artista - Topic" and audio["artist_channel"] is True and audio["chosen"] is False
    )
    assert "TXXX:TRACKPORT_VIDEO" not in tags and str(tags["TXXX:TRACKPORT_SPOTIFY"]) == SPID
    assert origin.read_origin(tags)["service"] == "spotify"


def test_audio_info_falls_back_to_the_candidate_when_the_downloader_gives_nothing(
    tmp_path, monkeypatch, offline
):
    from trackport import matcher

    cand = matcher.Candidate(VID, "Do resultado", "Outro Canal", 150, False, "sure", 0, ["channel"])
    audio = origin.read_audio(
        run_download(tmp_path, monkeypatch, Track("T", ["Artista"], duration=150), cand)
    )
    assert (audio["title"], audio["channel"], audio["duration"]) == ("Do resultado", "Outro Canal", 150)
    assert audio["artist_channel"] is False


def test_chosen_audio_is_marked_and_uses_what_was_really_downloaded(tmp_path, monkeypatch, offline):
    from trackport import matcher

    t = Track("T", ["Artista"], duration=200, audio_id=VID)
    direct = matcher.Candidate(VID, "T", "", 200, False, "sure", None, [])  # o matcher não sabe o canal
    tags = run_download(
        tmp_path, monkeypatch, t, direct, {"title": "Vídeo", "uploader": "Artista", "duration": 199}
    )
    audio = origin.read_audio(tags)
    assert audio["chosen"] is True and audio["channel"] == "Artista" and audio["artist_channel"] is True
    assert audio["title"] == "Vídeo" and "TXXX:TRACKPORT_VIDEO" not in tags
    # sem dados do yt-dlp, o título da faixa não é passado por título do vídeo
    (tmp_path / "x").mkdir()
    blank = origin.read_audio(run_download(tmp_path / "x", monkeypatch, t, direct))
    assert blank["title"] == "" and blank["channel"] == "" and blank["chosen"] is True


def test_youtube_origin_keeps_the_video_as_identity_and_audio_is_the_linked_video(
    tmp_path, monkeypatch, offline
):
    from trackport import matcher

    t = Track("T", ["Artista"], video_id=VID, source="youtube", source_id=VID)
    direct = matcher.Candidate(VID, "T", "", 0, False, "sure", None, [])
    tags = run_download(tmp_path, monkeypatch, t, direct, {"title": "Vídeo", "channel": "Canal"})
    assert str(tags["TXXX:TRACKPORT_VIDEO"]) == VID and origin.read_origin(tags)["service"] == "youtube"
    assert origin.read_audio(tags)["video_id"] == VID and origin.read_audio(tags)["chosen"] is False


# ───────────── pendências e escolhas levam a origem ─────────────


def test_pending_and_choice_carry_the_origin(tmp_path):
    from trackport import matcher, review

    t = Track("T", ["A"], duration=100, source="deezer", source_id="3135556")
    cand = matcher.Candidate(VID, "x", "y", 100, False, "review", 0, ["channel"])
    pid = review.add(tmp_path, t, "Lista", "A - T", [cand])
    [entry] = review.entries(tmp_path)
    assert entry["track"]["source"] == "deezer" and entry["track"]["source_id"] == "3135556"
    assert review.track_of(entry) == t
    review.set_choice(tmp_path, t, VID)
    saved = review._view(tmp_path)["choices"][pid]
    assert saved["video_id"] == VID and saved["source"] == "deezer" and saved["source_id"] == "3135556"
    assert review.choice(tmp_path, t) == VID
    view = review.ReviewQueue._view(entry, {}, {}, tmp_path)
    assert view["origin"] == {
        "service": "deezer",
        "id": "3135556",
        "url": "https://www.deezer.com/track/3135556",
    }


def test_old_pending_without_origin_loads_and_has_no_origin(tmp_path):
    from trackport import review

    review.add(tmp_path, Track("T", ["A"], duration=100), "Lista", "A - T", [])
    path = tmp_path / review.FILE
    import json

    data = json.loads(path.read_text(encoding="utf-8"))
    for e in data["items"].values():
        e["track"].pop("source")
        e["track"].pop("source_id")
    path.write_text(json.dumps(data), encoding="utf-8")
    [entry] = review.entries(tmp_path)
    assert review.track_of(entry).source == ""
    assert review.ReviewQueue._view(entry, {}, {}, tmp_path)["origin"] is None


def test_hostile_origin_in_the_review_file_is_not_echoed_as_a_link(tmp_path):
    from trackport import review

    t = Track("T", ["A"], duration=100, source="youtube", source_id="x&pt=1")
    review.add(tmp_path, t, "Lista", "A - T", [])
    [entry] = review.entries(tmp_path)
    assert review.ReviewQueue._view(entry, {}, {}, tmp_path)["origin"] is None
