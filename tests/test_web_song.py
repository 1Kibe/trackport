"""Detalhes da música (origem e áudio) pela API."""

from __future__ import annotations

from mutagen.id3 import ID3

from test_library import client, mp3
from trackport import library, origin

VID = "dQw4w9WgXcQ"


def lib_dir(m):
    return library.all_songs_dir(m.out_root)


def ids(c) -> dict[str, str]:
    return {s["file"]: s["id"] for s in c.get("/api/library").json()["songs"]}


def test_song_details_have_origin_and_audio_or_nothing(tmp_path):
    c, m = client(tmp_path)
    recorded = mp3(lib_dir(m) / "A - Nova.mp3", "Nova", "A")
    tags = ID3(recorded)
    origin.write_origin(
        tags,
        __import__("trackport.models", fromlist=["Track"]).Track(
            "Nova", ["A"], source="deezer", source_id="55"
        ),
    )
    origin.write_audio(tags, origin.AudioInfo(VID, "Vídeo", "Canal", 200, False, True))
    tags.save(recorded)
    mp3(lib_dir(m) / "B - Antiga.mp3", "Antiga", "B")
    by = ids(c)

    new = c.get(f"/api/library/song/{by['A - Nova.mp3']}")
    assert new.status_code == 200
    body = new.json()
    assert body["title"] == "Nova" and body["artist"] == "A" and body["id"] == by["A - Nova.mp3"]
    assert body["origin"] == {"service": "deezer", "id": "55", "url": "https://www.deezer.com/track/55"}
    assert body["audio"]["video_id"] == VID and body["audio"]["chosen"] is True
    assert body["audio"]["url"] == f"https://music.youtube.com/watch?v={VID}"
    assert str(tmp_path) not in new.text and "A - Nova.mp3" not in new.text

    old = c.get(f"/api/library/song/{by['B - Antiga.mp3']}").json()
    assert old["origin"] is None and old["audio"] is None  # não registrada, nunca adivinhada


def test_song_details_only_for_ids_in_the_index(tmp_path):
    c, m = client(tmp_path)
    mp3(lib_dir(m) / "A - B.mp3", "B", "A")
    ids(c)
    for bad in ("0123456789abcdef", "..%2F..%2Fx", "zz", "../x"):
        assert c.get(f"/api/library/song/{bad}").status_code == 404


def test_song_details_do_not_trust_hostile_tags(tmp_path):
    from mutagen.id3 import TXXX

    c, m = client(tmp_path)
    p = mp3(lib_dir(m) / "A - B.mp3", "B", "A")
    tags = ID3(p)
    for desc, value in (
        (origin.ORIGIN_TAG, "youtube"),
        (origin.ORIGIN_ID_TAG, "x&pt=1"),
        (origin.AUDIO_VIDEO_TAG, "javascript:alert(1)"),
    ):
        tags.add(TXXX(encoding=3, desc=desc, text=value))
    tags.save(p)
    body = c.get(f"/api/library/song/{ids(c)['A - B.mp3']}").json()
    assert body["origin"] is None and body["audio"] is None
