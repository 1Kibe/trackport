from __future__ import annotations

import json
import subprocess
import threading
import time
from pathlib import Path

import pytest
import requests
from fastapi.testclient import TestClient
from mutagen.id3 import ID3

import fakes
from test_library import SAME_ORIGIN, client, mp3
from trackport import downloader, library, loudness, lyrics, matcher, userdata
from trackport.jobs import JobManager
from trackport.models import Track
from trackport.web import app as web

EBUR128_OUTPUT = """
[Parsed_ebur128_0 @ 000001] t: 9.9  TARGET:-23 LUFS    M: -20.1 S: -19.8     I: -19.5 LUFS       LRA:   3.0 LU
[Parsed_ebur128_0 @ 000001] Summary:

  Integrated loudness:
    I:         -12.5 LUFS
    Threshold: -22.6 LUFS

  Loudness range:
    LRA:         5.2 LU
    Threshold: -32.7 LUFS
    LRA low:   -16.1 LUFS
    LRA high:  -10.9 LUFS

  True peak:
    Peak:       -1.0 dBFS
"""


def song_ids(c) -> dict[str, str]:
    return {s["file"]: s["id"] for s in c.get("/api/library").json()["songs"]}


def lib_dir(m):
    return library.all_songs_dir(m.out_root)


# ───────────── volume ─────────────


def test_parse_summary_uses_final_summary():
    gain, peak = loudness.parse_summary(EBUR128_OUTPUT)
    assert gain == pytest.approx(-5.5) and peak == pytest.approx(10 ** (-1 / 20))
    assert loudness.parse_summary("nada") is None
    assert loudness.parse_summary(EBUR128_OUTPUT.replace("-1.0 dBFS", "-inf dBFS")) is None


def test_measure_runs_ffmpeg_without_shell(monkeypatch, tmp_path):
    seen = {}

    def run(cmd, **kw):
        seen["cmd"], seen["kw"] = cmd, kw
        return subprocess.CompletedProcess(cmd, 0, "", EBUR128_OUTPUT)

    monkeypatch.setattr(loudness.subprocess, "run", run)
    assert loudness.measure(tmp_path / "a.mp3")[0] == pytest.approx(-5.5)
    assert seen["cmd"][0] == "ffmpeg" and "ebur128=peak=true" in seen["cmd"]
    assert not seen["kw"].get("shell") and seen["kw"]["timeout"] == loudness.TIMEOUT


def test_measure_fails_quietly(monkeypatch, tmp_path):
    def boom(cmd, **kw):
        raise subprocess.TimeoutExpired(cmd, 1)

    monkeypatch.setattr(loudness.subprocess, "run", boom)
    assert loudness.measure(tmp_path / "a.mp3") is None
    monkeypatch.setattr(
        loudness.subprocess, "run", lambda cmd, **kw: subprocess.CompletedProcess(cmd, 1, "", EBUR128_OUTPUT)
    )
    assert loudness.measure(tmp_path / "a.mp3") is None


def test_gain_round_trip_keeps_hardlinks(tmp_path):
    song = mp3(tmp_path / "lib" / "A - B.mp3", "B", "A")
    link = library.place(song, tmp_path / "pl")
    loudness.write_gain(song, -6.5, 0.987654)
    tags = ID3(song)
    assert str(tags["TXXX:REPLAYGAIN_TRACK_GAIN"]) == "-6.50 dB"
    assert str(tags["TXXX:REPLAYGAIN_TRACK_PEAK"]) == "0.987654"
    assert str(tags["TIT2"]) == "B"  # as outras tags continuam
    read = library.read_song(link)  # o link físico enxerga a mesma alteração
    assert (read.gain, read.peak) == (pytest.approx(-6.5), pytest.approx(0.987654))
    assert library.read_song(mp3(tmp_path / "x.mp3", "t", "a")).gain is None


def test_library_cache_sees_new_gain(tmp_path):
    c, m = client(tmp_path)
    song = mp3(lib_dir(m) / "A - B.mp3", "B", "A")
    assert c.get("/api/library").json()["songs"][0]["gain"] is None
    loudness.write_gain(song, -3.0, 0.5)
    assert c.get("/api/library").json()["songs"][0]["gain"] == pytest.approx(-3.0)


def test_download_applies_gain_and_survives_failure(tmp_path, monkeypatch):
    import yt_dlp

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def download(self, urls):  # o MP3 sai na pasta temporária que o outtmpl aponta
            base = self.opts["outtmpl"].removesuffix(".%(ext)s")
            mp3(Path(base + ".mp3"), "X", "Y")

    monkeypatch.setattr(matcher, "find", fakes.sure())
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.setattr(downloader.tagger, "tag_mp3", lambda path, t, audio=None, thumb="": None)
    monkeypatch.setattr(loudness, "measure", lambda path: (-4.0, 0.8))
    t = Track("X", ["Y"])
    assert downloader.download(t, tmp_path, "0") == (downloader.OK, "Y - X")
    assert library.read_song(tmp_path / "Y - X.mp3").gain == pytest.approx(-4.0)

    (tmp_path / "Y - X.mp3").unlink()

    def explode(path):
        raise RuntimeError("ffmpeg quebrou")

    monkeypatch.setattr(loudness, "measure", explode)
    assert downloader.download(t, tmp_path, "0") == (downloader.OK, "Y - X")


def test_analyze_missing_skips_files_with_gain(tmp_path, monkeypatch):
    a = mp3(tmp_path / "TrackPort" / library.ALL_SONGS / "a.mp3", "a", "x")
    b = mp3(tmp_path / "TrackPort" / library.ALL_SONGS / "b.mp3", "b", "x")
    loudness.write_gain(b, -1.0, 0.1)
    measured, progress = [], []
    monkeypatch.setattr(loudness, "measure", lambda p: measured.append(p.name) or (-2.0, 0.3))
    n = loudness.analyze_missing([a, b], lambda d, t: progress.append((d, t)))
    assert n == 1 and measured == ["a.mp3"] and progress[-1] == (1, 1)
    assert library.read_song(a).gain == pytest.approx(-2.0)


def test_loudness_endpoint_local_only(tmp_path, monkeypatch):
    c, m = client(tmp_path)
    mp3(lib_dir(m) / "A - B.mp3", "B", "A")
    monkeypatch.setattr(loudness, "measure", lambda p: (-2.0, 0.3))
    monkeypatch.setattr(web.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    events = []
    m.subscribe(lambda event, data: events.append((event, data)))
    assert c.get("/api/library/loudness").json() == {"running": False, "done": 0, "total": 0}
    assert c.post("/api/library/loudness", headers=SAME_ORIGIN).status_code == 202
    deadline = time.time() + 5
    while c.get("/api/library/loudness").json()["running"] and time.time() < deadline:
        time.sleep(0.02)
    assert c.get("/api/library/loudness").json() == {"running": False, "done": 1, "total": 1}
    assert c.get("/api/library").json()["songs"][0]["gain"] == pytest.approx(-2.0)
    assert any(e == "loudness" and d["done"] == 1 for e, d in events)


def test_loudness_endpoint_refuses_remote_and_concurrent(tmp_path, monkeypatch):
    c, m = client(tmp_path)
    forwarded = {**SAME_ORIGIN, "X-Forwarded-For": "1.2.3.4"}
    assert c.post("/api/library/loudness", headers=forwarded).status_code == 403
    remote, _ = client(tmp_path / "r", local=False)
    assert remote.post("/api/library/loudness", headers=SAME_ORIGIN).status_code == 403
    mp3(lib_dir(m) / "A - B.mp3", "B", "A")
    gate = threading.Event()
    monkeypatch.setattr(loudness, "measure", lambda p: gate.wait(5) and (-2.0, 0.3))
    monkeypatch.setattr(web.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    assert c.post("/api/library/loudness", headers=SAME_ORIGIN).status_code == 202
    assert c.post("/api/library/loudness", headers=SAME_ORIGIN).status_code == 409
    gate.set()
    deadline = time.time() + 5
    while c.get("/api/library/loudness").json()["running"] and time.time() < deadline:
        time.sleep(0.02)


# ───────────── letras ─────────────


def test_parse_lrc():
    text = "[ar:Artista]\n[ti:Titulo]\n[00:20.50] segunda\n[00:05.00][01:00.00]refrão\n[00:10]\n\nsolta"
    lines = lyrics.parse_lrc(text)
    assert [(x["time"], x["text"]) for x in lines] == [
        (5.0, "refrão"),
        (10.0, ""),
        (20.5, "segunda"),
        (60.0, "refrão"),
    ]
    assert lyrics.parse_lrc("[ar:X]\nsó texto\noutra") == [
        {"time": None, "text": "só texto"},
        {"time": None, "text": "outra"},
    ]


class Resp:
    def __init__(self, status=200, data=None):
        self.status_code, self._data = status, data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))

    def json(self):
        return self._data


def lyrics_setup(tmp_path, monkeypatch, router):
    c, m = client(tmp_path)
    mp3(lib_dir(m) / "Art - Faixa.mp3", "Faixa", "Art")
    sid = song_ids(c)["Art - Faixa.mp3"]
    calls = []

    def get(url, **kw):
        calls.append((url, kw))
        return router(url, kw)

    monkeypatch.setattr(lyrics.requests, "get", get)
    return c, m, sid, calls


def test_lyrics_found_by_get_is_saved(tmp_path, monkeypatch):
    c, m, sid, calls = lyrics_setup(
        tmp_path, monkeypatch, lambda u, kw: Resp(data={"syncedLyrics": "[00:01.00] oi\n[00:02.00] tchau"})
    )
    body = c.get(f"/api/library/lyrics/{sid}").json()
    assert body == {
        "synced": True,
        "instrumental": False,
        "source": "lrclib",
        "origin": "lrclib",
        "other": None,  # sem o id do vídeo nas tags, não há outra fonte
        "lines": [{"time": 1.0, "text": "oi"}, {"time": 2.0, "text": "tchau"}],
    }
    url, kw = calls[0]
    assert url == lyrics.GET_URL and kw["timeout"] == 8
    assert kw["params"]["artist_name"] == "Art" and kw["params"]["track_name"] == "Faixa"
    assert kw["headers"]["User-Agent"].startswith("TrackPort/")
    assert (
        (lib_dir(m) / "Art - Faixa.lrc")
        .read_text(encoding="utf-8")
        .startswith("[trackport:lrclib]\n[00:01.00]")
    )
    c.get(f"/api/library/lyrics/{sid}")
    assert len(calls) == 1  # a segunda vem da memória


def test_lyrics_found_by_search_prefers_first_when_no_duration_match(tmp_path, monkeypatch):
    def router(url, kw):
        if url == lyrics.GET_URL:
            return Resp(404)
        assert url == lyrics.SEARCH_URL and "duration" not in kw["params"]
        return Resp(
            data=[{"duration": 500, "plainLyrics": "primeira"}, {"duration": 600, "plainLyrics": "outra"}]
        )

    c, _m, sid, calls = lyrics_setup(tmp_path, monkeypatch, router)
    body = c.get(f"/api/library/lyrics/{sid}").json()
    assert body["synced"] is False and body["lines"] == [{"time": None, "text": "primeira"}]
    assert [u for u, _ in calls] == [lyrics.GET_URL, lyrics.SEARCH_URL]


def test_lyrics_not_found_is_remembered(tmp_path, monkeypatch):
    def router(url, kw):
        return Resp(404) if url == lyrics.GET_URL else Resp(data=[])

    c, _m, sid, calls = lyrics_setup(tmp_path, monkeypatch, router)
    r = c.get(f"/api/library/lyrics/{sid}")
    assert r.status_code == 404 and r.json() == {"detail": "Letra não encontrada"}
    n = len(calls)
    assert c.get(f"/api/library/lyrics/{sid}").status_code == 404 and len(calls) == n


def test_lyrics_network_error_is_502_and_not_cached(tmp_path, monkeypatch):
    def down(url, kw):
        raise requests.ConnectionError("sem rede")

    c, _m, sid, _calls = lyrics_setup(tmp_path, monkeypatch, down)
    assert c.get(f"/api/library/lyrics/{sid}").status_code == 502
    monkeypatch.setattr(lyrics.requests, "get", lambda url, **kw: Resp(data={"plainLyrics": "oi"}))
    assert c.get(f"/api/library/lyrics/{sid}").status_code == 200


def test_lyrics_prefers_existing_lrc_file(tmp_path, monkeypatch):
    c, m, sid, calls = lyrics_setup(tmp_path, monkeypatch, lambda u, kw: pytest.fail("sem rede"))
    (lib_dir(m) / "Art - Faixa.lrc").write_text("[00:03.00]do arquivo", encoding="utf-8")
    body = c.get(f"/api/library/lyrics/{sid}").json()
    assert body["source"] == "arquivo" and body["lines"] == [{"time": 3.0, "text": "do arquivo"}]
    assert calls == []


def saver_client(tmp_path, monkeypatch, router):
    """Como o servidor de verdade: com as letras guardadas em segundo plano (a rodada é chamada no teste)."""
    m = JobManager(tmp_path / "musicas", resolver=lambda link: None, download=lambda *a, **k: None)
    app = web.create_app(m, allowed_hosts=["testserver"], static_dir=None, save_lyrics=True)
    c = TestClient(app)
    calls = []

    def get(url, **kw):
        calls.append((url, kw))
        return router(url, kw)

    monkeypatch.setattr(lyrics.requests, "get", get)
    app.state.lyrics_saver.pause = 0
    return c, m, app.state.lyrics_saver, calls


def test_downloaded_songs_get_lyrics_for_offline(tmp_path, monkeypatch):
    _c, m, saver, calls = saver_client(
        tmp_path, monkeypatch, lambda u, kw: Resp(data={"syncedLyrics": "[00:01.00] oi"})
    )
    mp3(lib_dir(m) / "Art - Faixa.mp3", "Faixa", "Art")
    mp3(lib_dir(m) / "Art - Outra.mp3", "Outra", "Art")
    (lib_dir(m) / "Art - Outra.lrc").write_text("[00:02.00]já tinha", encoding="utf-8")
    assert saver.sweep() == 1
    assert (lib_dir(m) / "Art - Faixa.lrc").read_text(encoding="utf-8").startswith("[trackport:lrclib]")
    assert (lib_dir(m) / "Art - Outra.lrc").read_text(encoding="utf-8") == "[00:02.00]já tinha"
    assert [kw["params"]["track_name"] for _u, kw in calls] == ["Faixa"]

    # sem internet, a letra continua lá
    def down(url, **kw):
        raise requests.ConnectionError("sem rede")

    monkeypatch.setattr(lyrics.requests, "get", down)
    assert saver.sweep() == 0  # nada mais a buscar
    again, _m = client(tmp_path)  # o app aberto de novo, sem nada na memória
    sid = song_ids(again)["Art - Faixa.mp3"]
    body = again.get(f"/api/library/lyrics/{sid}").json()
    assert body["source"] == "arquivo" and body["lines"] == [{"time": 1.0, "text": "oi"}]


def test_lyrics_saver_waits_when_offline(tmp_path, monkeypatch):
    def down(url, kw):
        raise requests.ConnectionError("sem rede")

    _c, m, saver, calls = saver_client(tmp_path, monkeypatch, down)
    mp3(lib_dir(m) / "Art - Faixa.mp3", "Faixa", "Art")
    assert saver.sweep() == 0 and calls
    assert not (lib_dir(m) / "Art - Faixa.lrc").exists()
    # a internet voltou: a rodada seguinte guarda
    monkeypatch.setattr(lyrics.requests, "get", lambda url, **kw: Resp(data={"plainLyrics": "oi"}))
    assert saver.sweep() == 1 and (lib_dir(m) / "Art - Faixa.lrc").is_file()


def test_lyrics_saver_remembers_the_songs_no_source_has(tmp_path, monkeypatch):
    """A anotação das músicas sem letra vale para as rodadas e as aberturas seguintes: sem ela, o app
    perguntaria de novo por todas cada vez que abre."""
    _c, m, saver, calls = saver_client(
        tmp_path, monkeypatch, lambda u, kw: Resp(404) if u.endswith("/get") else Resp(data=[])
    )
    mp3(lib_dir(m) / "Art - Faixa.mp3", "Faixa", "Art")
    for _ in range(3):
        assert saver.sweep() == 0
        assert len(json.loads(saver._store.read_text(encoding="utf-8"))) == 1
    asked = len(calls)
    _c, _m, again, calls = saver_client(tmp_path, monkeypatch, lambda u, kw: Resp(404))
    assert asked and again.sweep() == 0 and calls == []


def test_lyrics_saver_is_off_unless_asked(tmp_path):
    c, _m = client(tmp_path)
    assert c.app.state.lyrics_saver is None


def test_lyrics_unknown_id(tmp_path):
    c, _m = client(tmp_path)
    assert c.get("/api/library/lyrics/0123456789abcdef").status_code == 404
    assert c.get("/api/library/lyrics/..%2Fx").status_code == 404


# ───────────── reproduções e favoritas ─────────────


def test_played_and_stats_persist(tmp_path):
    c, m = client(tmp_path)
    for name in ("A - Um", "B - Dois"):
        mp3(lib_dir(m) / f"{name}.mp3", name, "")
    ids = song_ids(c)
    for name in ("A - Um.mp3", "B - Dois.mp3", "B - Dois.mp3"):
        assert c.post("/api/library/played", json={"id": ids[name]}, headers=SAME_ORIGIN).status_code == 200
    assert c.post("/api/library/played", json={"id": "0" * 16}, headers=SAME_ORIGIN).status_code == 404
    expected = {
        "recent": [ids["B - Dois.mp3"], ids["A - Um.mp3"]],
        "top": [{"id": ids["B - Dois.mp3"], "count": 2}, {"id": ids["A - Um.mp3"], "count": 1}],
    }
    assert c.get("/api/library/stats").json() == expected
    assert (m.out_root / userdata.STATS_FILE).is_file()
    c2, _m2 = client(tmp_path)  # outro app e outro índice, mesma pasta
    assert c2.get("/api/library/stats").json() == expected
    (lib_dir(m) / "B - Dois.mp3").unlink()
    assert [x["id"] for x in c.get("/api/library/stats").json()["top"]] == [ids["A - Um.mp3"]]


def test_stats_recent_is_capped(tmp_path):
    for i in range(userdata.RECENT_MAX + 5):
        userdata.record_play(tmp_path, f"{i}.mp3")
    assert len(userdata.stats(tmp_path)["recent"]) == userdata.RECENT_MAX


def test_favorites_add_remove_persist(tmp_path):
    c, m = client(tmp_path)
    for name in ("A - Um", "B - Dois"):
        mp3(lib_dir(m) / f"{name}.mp3", name, "")
    ids = song_ids(c)
    a, b = ids["A - Um.mp3"], ids["B - Dois.mp3"]
    assert c.get("/api/library").json()["favorites"] == []
    assert c.put(f"/api/library/favorites/{a}", headers=SAME_ORIGIN).json() == {"favorites": [a]}
    assert c.put(f"/api/library/favorites/{b}", headers=SAME_ORIGIN).json() == {"favorites": [b, a]}
    assert c.put(f"/api/library/favorites/{a}", headers=SAME_ORIGIN).json() == {"favorites": [a, b]}
    c2, _ = client(tmp_path)
    assert c2.get("/api/library").json()["favorites"] == [a, b]
    assert c2.delete(f"/api/library/favorites/{a}", headers=SAME_ORIGIN).json() == {"favorites": [b]}
    assert c.put("/api/library/favorites/0123456789abcdef", headers=SAME_ORIGIN).status_code == 404
    assert c.delete("/api/library/favorites/0123456789abcdef", headers=SAME_ORIGIN).status_code == 404
    assert (m.out_root / userdata.FAVORITES_FILE).is_file()
    assert library.playlist_dirs(m.out_root) == []  # arquivos ocultos, nunca pastas


def test_remote_library_has_no_full_paths(tmp_path):
    c, m = client(tmp_path, local=False)
    mp3(lib_dir(m) / "A - Um.mp3", "Um", "A")
    data = c.get("/api/library").json()
    assert data["root"] == m.out_root.name and data["favorites"] == []
