"""Letras de duas fontes: o YouTube Music (pelo id do vídeo) primeiro e a LRCLIB de reserva. Sem internet:
o cliente do YouTube Music e o `requests.get` da LRCLIB são trocados por versões de mentira."""

from __future__ import annotations

import pytest
import requests
from ytmusicapi.models.lyrics import LyricLine

from trackport import lyrics, ytmusic
from trackport.library import Song

VID = "abcdefghijk"


def song() -> Song:
    return Song(
        id="s1",
        file="Art - Faixa.mp3",
        title="Faixa",
        artist="Art",
        album="",
        duration=200,
        size=0,
        added=0.0,
        has_cover=False,
    )


class FakeYT:
    """O cliente do ytmusicapi: `found` é o que `get_lyrics` devolve; `browse` vazio é vídeo sem letra."""

    def __init__(self, found=None, *, browse="MPLYt_1", fail: Exception | None = None, watch=None):
        self.found, self.browse, self.fail, self.watch = found, browse, fail, watch
        self.calls: list[str] = []

    def get_watch_playlist(self, videoId=None, limit=25, **kw):
        self.calls.append(videoId)
        if self.fail:
            raise self.fail
        if self.watch is not None:
            return self.watch
        return {"lyrics": self.browse} if self.browse else {"lyrics": None}

    def get_lyrics(self, browseId, timestamps=False):
        assert browseId == self.browse and timestamps is True
        return self.found


def timed(*pairs: tuple[int, str]) -> dict:
    lines = [LyricLine(text=t, start_time=ms, end_time=ms + 1000, id=i) for i, (ms, t) in enumerate(pairs)]
    return {"lyrics": lines, "source": "Source: Musixmatch", "hasTimestamps": True}


def plain(text: str) -> dict:
    return {"lyrics": text, "source": "Source: LyricFind", "hasTimestamps": False}


class Resp:
    def __init__(self, status=200, data=None):
        self.status_code, self._data = status, data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))

    def json(self):
        return self._data


def lrclib_synced(url, kw):
    return Resp(data={"syncedLyrics": "[00:01.00]da lrclib"})


def lrclib_plain(url, kw):
    return Resp(data={"plainLyrics": "texto da lrclib"})


def lrclib_none(url, kw):
    return Resp(404) if url == lyrics.GET_URL else Resp(data=[])


def lrclib_down(url, kw):
    raise requests.ConnectionError("fora do ar")


def use(monkeypatch, yt: FakeYT | None = None, lrclib=None) -> list[str]:
    """Troca as duas fontes. Sem `yt` ou sem `lrclib`, chamar essa fonte falha o teste."""

    def client():
        if yt is None:
            pytest.fail("o YouTube Music não devia ser chamado")
        return yt

    calls: list[str] = []

    def get(url, **kw):
        calls.append(url)
        if lrclib is None:
            pytest.fail("a LRCLIB não devia ser chamada")
        return lrclib(url, kw)

    monkeypatch.setattr(ytmusic, "client", client)
    monkeypatch.setattr(lyrics.requests, "get", get)
    return calls


# ───────────── conversão e etiqueta ─────────────


def test_to_lrc_formats_times_and_blanks_notes():
    assert (
        lyrics.to_lrc([(0, "♪"), (61230, "Oi"), (59999, " Quase ")])
        == "[00:00.00]\n[01:01.23]Oi\n[01:00.00]Quase"
    )


def test_read_origin():
    assert lyrics.read_origin("[trackport:lrclib]\n[00:01.00]a") == "lrclib"
    assert lyrics.read_origin("[trackport:youtube_music]\n[00:01.00]a") == "youtube_music"
    assert lyrics.read_origin("[trackport:outra]\n[00:01.00]a") is None
    assert lyrics.read_origin("[00:01.00]a") is None


def test_parse_lrc_ignores_origin_tag():
    assert lyrics.parse_lrc("[trackport:lrclib]\n[00:01.00]a") == [{"time": 1.0, "text": "a"}]


# ───────────── ordem das fontes ─────────────


def test_youtube_first_when_video_id(tmp_path, monkeypatch):
    yt = FakeYT(timed((1000, "Primeira"), (2500, "Segunda")))
    use(monkeypatch, yt=yt)
    lrc = tmp_path / "Art - Faixa.lrc"
    found = lyrics.LyricsStore().get(song(), lrc, VID)
    assert yt.calls == [VID]
    assert found.origin == "youtube_music" and found.source == "youtube_music" and found.synced
    assert [line["text"] for line in found.lines] == ["Primeira", "Segunda"]
    assert (
        lrc.read_text(encoding="utf-8") == "[trackport:youtube_music]\n[00:01.00]Primeira\n[00:02.50]Segunda"
    )


def test_no_video_id_skips_youtube(tmp_path, monkeypatch):
    use(monkeypatch, lrclib=lrclib_synced)
    lrc = tmp_path / "Art - Faixa.lrc"
    found = lyrics.LyricsStore().get(song(), lrc)
    assert found.origin == "lrclib" and found.lines == [{"time": 1.0, "text": "da lrclib"}]
    assert lrc.read_text(encoding="utf-8") == "[trackport:lrclib]\n[00:01.00]da lrclib"


def test_youtube_plain_loses_to_lrclib_synced(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(plain("só texto")), lrclib=lrclib_synced)
    lrc = tmp_path / "Art - Faixa.lrc"
    found = lyrics.LyricsStore().get(song(), lrc, VID)
    assert found.origin == "lrclib" and found.synced
    assert lrc.read_text(encoding="utf-8").startswith("[trackport:lrclib]\n")


def test_youtube_plain_kept_when_lrclib_has_nothing(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(plain("linha um\nlinha dois")), lrclib=lrclib_none)
    lrc = tmp_path / "Art - Faixa.lrc"
    found = lyrics.LyricsStore().get(song(), lrc, VID)
    assert found.origin == "youtube_music" and not found.synced
    assert [line["text"] for line in found.lines] == ["linha um", "linha dois"]
    assert lrc.read_text(encoding="utf-8") == "[trackport:youtube_music]\nlinha um\nlinha dois"


def test_youtube_error_falls_back_to_lrclib(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(fail=RuntimeError("mudou o formato")), lrclib=lrclib_synced)
    found = lyrics.LyricsStore().get(song(), tmp_path / "Art - Faixa.lrc", VID)
    assert found.origin == "lrclib"


def test_both_fail_raises_and_is_not_cached(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(fail=RuntimeError("fora")), lrclib=lrclib_down)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    with pytest.raises(lyrics.SourceError):
        store.get(song(), lrc, VID)
    use(monkeypatch, yt=FakeYT(timed((1000, "Voltou"))))
    assert store.get(song(), lrc, VID).lines == [{"time": 1.0, "text": "Voltou"}]


def test_one_fails_other_has_nothing_raises(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(browse=""), lrclib=lrclib_down)
    with pytest.raises(lyrics.SourceError):
        lyrics.LyricsStore().get(song(), tmp_path / "Art - Faixa.lrc", VID)


def test_youtube_only_notes_is_not_lyrics(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(timed((0, "♪"), (5000, "♪"))), lrclib=lrclib_none)
    lrc = tmp_path / "Art - Faixa.lrc"
    assert lyrics.LyricsStore().get(song(), lrc, VID) is None
    assert not lrc.exists()


def test_missing_lyrics_key_is_none(tmp_path, monkeypatch):
    calls = use(monkeypatch, yt=FakeYT(watch={}), lrclib=lrclib_synced)
    found = lyrics.LyricsStore().get(song(), tmp_path / "Art - Faixa.lrc", VID)
    assert found.origin == "lrclib" and calls == [lyrics.GET_URL]


def test_get_lyrics_none_counts_as_nothing(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(None), lrclib=lrclib_synced)
    assert lyrics.LyricsStore().get(song(), tmp_path / "Art - Faixa.lrc", VID).origin == "lrclib"


def test_invalid_video_id_is_never_sent(tmp_path, monkeypatch):
    use(monkeypatch, lrclib=lrclib_synced)
    found = lyrics.LyricsStore().get(song(), tmp_path / "Art - Faixa.lrc", "../../x")
    assert found.origin == "lrclib"


def test_file_keeps_its_origin(tmp_path, monkeypatch):
    use(monkeypatch)
    lrc = tmp_path / "Art - Faixa.lrc"
    lrc.write_text("[trackport:youtube_music]\n[00:01.00]salva", encoding="utf-8")
    found = lyrics.LyricsStore().get(song(), lrc, VID)
    assert found.source == "arquivo" and found.origin == "youtube_music"
    lrc.write_text("[00:01.00]antiga", encoding="utf-8")
    assert lyrics.LyricsStore().get(song(), lrc, VID).origin is None


# ───────────── outra fonte e troca ─────────────


def test_other_rules(tmp_path, monkeypatch):
    use(monkeypatch)
    store = lyrics.LyricsStore()
    yt_found = lyrics.Lyrics([], True, False, "arquivo", "youtube_music")
    lr_found = lyrics.Lyrics([], True, False, "arquivo", "lrclib")
    old = lyrics.Lyrics([], True, False, "arquivo", None)
    assert store.other("s1", yt_found, VID) == "lrclib"
    assert store.other("s1", yt_found, None) == "lrclib"
    assert store.other("s1", lr_found, VID) == "youtube_music"
    assert store.other("s1", lr_found, None) is None
    assert store.other("s1", old, VID) == "youtube_music"
    assert store.other("s1", old, None) is None


def test_switch_replaces_file_and_remembers_empty(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_synced)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    first = store.get(song(), lrc, VID)
    assert first.origin == "youtube_music" and store.other("s1", first, VID) == "lrclib"
    swapped = store.switch(song(), lrc, "lrclib", VID)
    assert (
        swapped.origin == "lrclib"
        and lrc.read_text(encoding="utf-8") == "[trackport:lrclib]\n[00:01.00]da lrclib"
    )
    assert store.get(song(), lrc, VID) is swapped  # a memória passa a ser a letra nova
    back = store.switch(song(), lrc, "youtube_music", VID)
    assert back.origin == "youtube_music" and "Do YouTube" in lrc.read_text(encoding="utf-8")


def test_switch_not_found_keeps_file(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_none)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    first = store.get(song(), lrc, VID)
    before = lrc.read_bytes()
    assert store.switch(song(), lrc, "lrclib", VID) is None
    assert lrc.read_bytes() == before
    assert store.other("s1", first, VID) is None  # a LRCLIB já disse que não tem


def test_switch_error_raises_and_keeps_file(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_down)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    first = store.get(song(), lrc, VID)
    before = lrc.read_bytes()
    with pytest.raises(lyrics.SourceError):
        store.switch(song(), lrc, "lrclib", VID)
    assert lrc.read_bytes() == before and store.other("s1", first, VID) == "lrclib"


def test_switch_to_youtube_without_id_is_none(tmp_path, monkeypatch):
    use(monkeypatch)
    assert lyrics.LyricsStore().switch(song(), tmp_path / "Art - Faixa.lrc", "youtube_music", None) is None


# ───────────── API ─────────────


def api_setup(tmp_path, monkeypatch, *, video: bool = True, yt: FakeYT | None = None, lrclib=None):
    from mutagen.id3 import ID3

    from test_library import client, mp3
    from test_player_extras import lib_dir, song_ids
    from trackport import origin

    c, m = client(tmp_path)
    path = mp3(lib_dir(m) / "Art - Faixa.mp3", "Faixa", "Art")
    if video:
        tags = ID3(path)
        origin.write_audio(tags, origin.AudioInfo(VID))
        tags.save(path)
    use(monkeypatch, yt=yt, lrclib=lrclib)
    return c, lib_dir(m) / "Art - Faixa.lrc", song_ids(c)["Art - Faixa.mp3"]


def test_api_lyrics_reports_origin_and_other(tmp_path, monkeypatch):
    c, _lrc, sid = api_setup(tmp_path, monkeypatch, yt=FakeYT(timed((1000, "Oi"))))
    body = c.get(f"/api/library/lyrics/{sid}").json()
    assert body == {
        "synced": True,
        "instrumental": False,
        "source": "youtube_music",
        "origin": "youtube_music",
        "other": "lrclib",
        "lines": [{"time": 1.0, "text": "Oi"}],
    }


def test_api_switch_replaces_file_and_toggles(tmp_path, monkeypatch):
    c, lrc, sid = api_setup(
        tmp_path, monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_synced
    )
    c.get(f"/api/library/lyrics/{sid}")
    r = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "lrclib"})
    assert r.status_code == 200
    assert r.json()["origin"] == "lrclib" and r.json()["other"] == "youtube_music"
    assert r.json()["lines"] == [{"time": 1.0, "text": "da lrclib"}]
    assert lrc.read_text(encoding="utf-8").startswith("[trackport:lrclib]\n")
    assert c.get(f"/api/library/lyrics/{sid}").json()["origin"] == "lrclib"
    back = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "youtube_music"}).json()
    assert back["origin"] == "youtube_music" and back["lines"] == [{"time": 1.0, "text": "Do YouTube"}]


def test_api_switch_not_found_keeps_file(tmp_path, monkeypatch):
    c, lrc, sid = api_setup(tmp_path, monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_none)
    c.get(f"/api/library/lyrics/{sid}")
    before = lrc.read_bytes()
    r = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "lrclib"})
    assert r.status_code == 404 and r.json() == {"detail": "Esta fonte não tem a letra."}
    assert lrc.read_bytes() == before
    assert c.get(f"/api/library/lyrics/{sid}").json()["other"] is None


def test_api_switch_network_error_is_502(tmp_path, monkeypatch):
    c, lrc, sid = api_setup(tmp_path, monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))), lrclib=lrclib_down)
    c.get(f"/api/library/lyrics/{sid}")
    before = lrc.read_bytes()
    r = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "lrclib"})
    assert r.status_code == 502 and lrc.read_bytes() == before


def test_api_lyrics_both_sources_down_is_502(tmp_path, monkeypatch):
    c, _lrc, sid = api_setup(tmp_path, monkeypatch, yt=FakeYT(fail=RuntimeError("fora")), lrclib=lrclib_down)
    assert c.get(f"/api/library/lyrics/{sid}").status_code == 502


def test_api_switch_invalid_source_422(tmp_path, monkeypatch):
    c, _lrc, sid = api_setup(tmp_path, monkeypatch)
    for body in ({"source": "netease"}, {"source": ""}, {}):
        assert c.post(f"/api/library/lyrics/{sid}/source", json=body).status_code == 422


def test_api_switch_unknown_song_404(tmp_path, monkeypatch):
    c, _lrc, _sid = api_setup(tmp_path, monkeypatch)
    r = c.post("/api/library/lyrics/0123456789abcdef/source", json={"source": "lrclib"})
    assert r.status_code == 404
    assert c.post("/api/library/lyrics/..%2Fx/source", json={"source": "lrclib"}).status_code == 404


def test_api_lyrics_without_tags_uses_lrclib(tmp_path, monkeypatch):
    from test_library import client
    from test_player_extras import lib_dir, song_ids

    c, m = client(tmp_path)
    lib_dir(m).mkdir(parents=True, exist_ok=True)
    (lib_dir(m) / "Art - Faixa.mp3").write_bytes(b"sem tags")
    use(monkeypatch, lrclib=lrclib_synced)
    body = c.get(f"/api/library/lyrics/{song_ids(c)['Art - Faixa.mp3']}").json()
    assert body["origin"] == "lrclib" and body["other"] is None


# ───────────── revisão: confirmação no servidor, busca única por música, "♪" sem tempo ─────────────


def test_api_switch_unknown_file_needs_confirmation(tmp_path, monkeypatch):
    c, lrc, sid = api_setup(tmp_path, monkeypatch, yt=FakeYT(timed((1000, "Do YouTube"))))
    lrc.write_text("[00:01.00]feita à mão", encoding="utf-8")
    r = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "youtube_music"})
    assert r.status_code == 409 and r.json() == {"detail": "A letra salva será substituída."}
    assert lrc.read_text(encoding="utf-8") == "[00:01.00]feita à mão"
    r = c.post(f"/api/library/lyrics/{sid}/source", json={"source": "youtube_music", "replace": True})
    assert r.status_code == 200 and lrc.read_text(encoding="utf-8").startswith("[trackport:youtube_music]\n")


def test_concurrent_gets_ask_sources_once(tmp_path, monkeypatch):
    import threading
    import time

    gate = threading.Event()

    class SlowYT(FakeYT):
        def get_watch_playlist(self, videoId=None, limit=25, **kw):
            out = super().get_watch_playlist(videoId=videoId, limit=limit)
            gate.wait(5)
            return out

    yt = SlowYT(timed((1000, "Uma vez")))
    use(monkeypatch, yt=yt)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    results = []
    threads = [threading.Thread(target=lambda: results.append(store.get(song(), lrc, VID))) for _ in range(2)]
    for t in threads:
        t.start()
    time.sleep(0.3)
    gate.set()
    for t in threads:
        t.join(5)
    assert len(yt.calls) == 1 and len(results) == 2 and results[0] is results[1]


def test_switch_waits_for_running_get(tmp_path, monkeypatch):
    import threading
    import time

    gate = threading.Event()

    class SlowYT(FakeYT):
        def get_watch_playlist(self, videoId=None, limit=25, **kw):
            out = super().get_watch_playlist(videoId=videoId, limit=limit)
            gate.wait(5)
            return out

    use(monkeypatch, yt=SlowYT(timed((1000, "Do YouTube"))), lrclib=lrclib_synced)
    store = lyrics.LyricsStore()
    lrc = tmp_path / "Art - Faixa.lrc"
    getting = threading.Thread(target=lambda: store.get(song(), lrc, VID))
    getting.start()
    time.sleep(0.2)
    switching = threading.Thread(target=lambda: store.switch(song(), lrc, "lrclib", VID))
    switching.start()
    time.sleep(0.2)
    gate.set()
    getting.join(5)
    switching.join(5)
    assert lrc.read_text(encoding="utf-8").startswith("[trackport:lrclib]\n")
    assert store.get(song(), lrc, VID).origin == "lrclib"


def test_youtube_plain_only_notes_is_not_lyrics(tmp_path, monkeypatch):
    use(monkeypatch, yt=FakeYT(plain("♪\n♪ ♪")), lrclib=lrclib_none)
    lrc = tmp_path / "Art - Faixa.lrc"
    assert lyrics.LyricsStore().get(song(), lrc, VID) is None
    assert not lrc.exists()
