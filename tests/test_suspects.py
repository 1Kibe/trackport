"""Músicas já baixadas cuja duração difere da origem: `suspects` na conferência e a confirmação."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from mutagen.id3 import ID3

from test_swap import NEW_AUDIO, write_song
from trackport import downloader, library, loudness, matcher, review, userdata
from trackport.jobs import JobManager
from trackport.library import Song
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
LINK = "https://open.spotify.com/playlist/x"


class Setup:
    def __init__(self, tmp_path, monkeypatch):
        self.root = tmp_path / "musicas"
        self.lib = library.all_songs_dir(self.root)
        self.folder = self.root / "Lista"
        self.file_seconds: dict[str, int] = {}
        self.tracks: list[Track] = []
        real = library.read_song

        def read_song(path):
            song = real(path)
            return Song(**{**song.__dict__, "duration": self.file_seconds.get(path.name, 0)})

        monkeypatch.setattr(library, "read_song", read_song)
        self.manager = JobManager(
            self.root,
            resolver=lambda link, api: Collection("Lista", list(self.tracks)),
            download=lambda *a, **k: (downloader.FAILED, "x"),
            fetch_audio=lambda *a: (None, {}),
        )
        self.client = TestClient(
            web.create_app(
                self.manager,
                allowed_hosts=["testserver"],
                static_dir=None,
                resolver=lambda link, api, **kw: Collection("Lista", list(self.tracks)),
            )
        )

    def song(self, title: str, file_seconds: int, source_seconds: int, **kw) -> Track:
        """Uma música já baixada (na biblioteca e na playlist) e a faixa da lista que a espera."""
        t = Track(title, ["Art"], duration=source_seconds, **kw)
        name = f"{downloader.file_name(t)}.mp3"
        write_song(self.lib / name, title=title)
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / name).hardlink_to(self.lib / name)
        self.file_seconds[name] = file_seconds
        self.tracks.append(t)
        return t

    def check(self):
        r = self.client.post("/api/playlists/check", json={"link": LINK}, headers=SAME_ORIGIN)
        assert r.status_code == 200, r.text
        return r.json()

    def ids(self):
        return {s["file"]: s["id"] for s in self.client.get("/api/library").json()["songs"]}


@pytest.fixture
def s(tmp_path, monkeypatch):
    setup = Setup(tmp_path, monkeypatch)
    yield setup
    setup.manager.close()


def test_suspects_are_the_downloaded_songs_more_than_three_seconds_off(s):
    s.song("Longe", 250, 200)
    s.song("Quase", 203, 200)  # 3 s: ainda vale
    s.song("Curta", 190, 200)
    s.song("SemOrigem", 250, 0)  # sem a duração da origem: nada a comparar
    s.song("SemArquivo", 0, 200)  # sem a duração do áudio: nada a comparar
    body = s.check()
    ids = s.ids()
    assert body["suspects"] == [
        {
            "song_id": ids["Art - Longe.mp3"],
            "title": "Longe",
            "artist": "Art",
            "source_duration": 200,
            "file_duration": 250,
        },
        {
            "song_id": ids["Art - Curta.mp3"],
            "title": "Curta",
            "artist": "Art",
            "source_duration": 200,
            "file_duration": 190,
        },
    ]
    assert str(s.root) not in str(body)


def test_new_pending_and_missing_songs_are_not_suspects_and_a_new_folder_has_none(s):
    s.tracks.append(Track("Nova", ["Art"], duration=100))  # ainda não baixada
    assert s.check()["suspects"] == []


def test_suspects_are_the_largest_differences_first_and_at_most_fifty(s):
    for i in range(55):
        s.song(f"M{i:02d}", 300 + i, 200)
    suspects = s.check()["suspects"]
    assert len(suspects) == 50
    assert [x["file_duration"] for x in suspects] == list(range(354, 304, -1))


def test_a_song_the_person_already_chose_or_swapped_is_not_suspect(s):
    chosen = s.song("Escolhida", 250, 200)
    swapped = s.song("Trocada", 250, 200)
    review.set_choice(s.root, chosen, "aaaaaaaaaaa")
    path = s.lib / f"{downloader.file_name(swapped)}.mp3"
    tags = ID3(path)
    from trackport import origin

    origin.write_audio(tags, origin.AudioInfo("bbbbbbbbbbb", "t", "c", 200, False, True))
    tags.save(path)
    s.song("Outra", 250, 200)
    assert [x["title"] for x in s.check()["suspects"]] == ["Outra"]


def confirm(s, song_id):
    return s.client.post(f"/api/library/song/{song_id}/audio/confirm", headers=SAME_ORIGIN)


def test_confirming_stops_the_warning_until_the_file_changes(s):
    s.song("Longe", 250, 200)
    s.song("Outra", 260, 200)
    ids = s.ids()
    first = s.check()["suspects"]
    assert {x["title"] for x in first} == {"Longe", "Outra"}
    r = confirm(s, ids["Art - Longe.mp3"])
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert [x["title"] for x in s.check()["suspects"]] == ["Outra"]
    # mexer só nas tags (ReplayGain, correção de título) não é mudar o áudio: a confirmação vale
    path = s.lib / "Art - Longe.mp3"
    loudness.write_gain(path, -3.0, 0.5)
    tags = ID3(path)
    from mutagen.id3 import TIT2

    tags.add(TIT2(encoding=3, text="Título corrigido"))
    tags.save(path)
    assert [x["title"] for x in s.check()["suspects"]] == ["Outra"]
    # o áudio mudou (outra troca, outro arquivo no lugar): volta a avisar
    write_song(path, audio=NEW_AUDIO, title="Longe")
    assert {x["title"] for x in s.check()["suspects"]} == {"Longe", "Outra"}


def test_confirmation_is_never_a_swap(s):
    s.song("Longe", 250, 200)
    before = (s.lib / "Art - Longe.mp3").read_bytes()
    confirm(s, s.ids()["Art - Longe.mp3"])
    assert (s.lib / "Art - Longe.mp3").read_bytes() == before and s.manager.review.items() == []


def test_confirm_only_for_songs_of_the_index_and_with_the_usual_protection(s):
    s.song("Longe", 250, 200)
    sid = s.ids()["Art - Longe.mp3"]
    for bad in ("0123456789abcdef", "zz", "..%2Fx"):
        assert s.client.post(f"/api/library/song/{bad}/audio/confirm", headers=SAME_ORIGIN).status_code == 404
    other = s.client.post(f"/api/library/song/{sid}/audio/confirm", headers={"origin": "http://evil.example"})
    assert other.status_code == 403
    assert userdata.audio_confirmed(s.root) == {}


def test_the_source_duration_for_the_swap_options_comes_from_the_server_not_the_client(s, monkeypatch):
    s.song("Longe", 250, 200)
    path = s.lib / "Art - Longe.mp3"
    tags = ID3(path)
    tags.delall("TXXX:TRACKPORT_DURATION")  # arquivo de antes: sem a duração da origem nas tags
    tags.save(path)
    sid = s.ids()["Art - Longe.mp3"]
    seen = []
    monkeypatch.setattr(matcher, "find", lambda t, **kw: (seen.append(t.duration), matcher.Result())[1])
    s.client.get(f"/api/library/song/{sid}/audio")
    assert seen == [0]  # ainda não conferida: usa 0
    s.check()
    r = s.client.get(f"/api/library/song/{sid}/audio?duration=1&source_duration=2")
    assert seen[-1] == 200 and r.json()["song"]["source_duration"] == 200  # a lida pelo servidor
    r = s.client.post(
        f"/api/library/song/{sid}/audio/search", json={"query": "x", "duration": 5}, headers=SAME_ORIGIN
    )
    assert r.status_code in (200, 502)
