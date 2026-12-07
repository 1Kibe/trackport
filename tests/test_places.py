"""A biblioteca do Android na pasta Música: as anotações (.json) e os temporários ficam na área do app,
e na pasta só entram `.mp3`, `.m3u8`, `.lrc` e `.m4a`. No computador, nada muda no disco."""

from __future__ import annotations

import errno
import os
import sys
import time
import types
from pathlib import Path

import pytest

import fakes
import music_folder
from test_jobs import collection
from test_library import mp3
from test_web_android import AUTH, WITH_COOKIE, make_client
from trackport import (
    android,
    downloader,
    library,
    listjob,
    loudness,
    matcher,
    places,
    review,
    tagger,
    userdata,
)
from trackport.jobs import JobManager
from trackport.models import Track
from trackport.utils import SIBLING_PREFIX, is_sibling_name, publish_new

ALLOWED = music_folder.ALLOWED


class Phone:
    """A pasta Música imitada (`root`), a área do app (`state`, `work`) e os avisos ao índice."""

    def __init__(self, base: Path) -> None:
        self.root = base / "Music" / "TrackPort"
        self.state = base / "app" / "state"
        self.work = base / "app" / "work"
        self.root.mkdir(parents=True)
        self.notified: list[str] = []

    def files_in_root(self) -> list[Path]:
        return [p for p in self.root.rglob("*") if p.is_file()]


@pytest.fixture
def phone(tmp_path):
    p = Phone(tmp_path)
    places.configure(p.root, p.state, p.work, on_change=lambda paths: p.notified.extend(paths))
    music_folder.mark(p.root)
    try:
        yield p
    finally:
        music_folder.mark(None)
        places.reset()


@pytest.fixture(autouse=True)
def clean_places():
    yield
    places.reset()


def only_allowed(phone: Phone) -> None:
    bad = [p.name for p in phone.files_in_root() if not p.name.lower().endswith(ALLOWED)]
    assert bad == [], f"arquivos que a pasta Música recusaria: {bad}"


# ───────────── a imitação da pasta Música ─────────────


def test_the_fake_music_folder_refuses_what_the_phone_refuses(phone):
    with pytest.raises(PermissionError) as e:
        (phone.root / "a.json").write_text("{}")
    assert e.value.errno == errno.EPERM
    with pytest.raises(PermissionError):
        os.close(os.open(phone.root / ".x.tmp", os.O_CREAT | os.O_WRONLY))
    (phone.root / "a.mp3").write_bytes(b"x")
    (phone.root / ".tmp-dir").mkdir()
    with pytest.raises(PermissionError) as e:
        os.link(phone.root / "a.mp3", phone.root / "b.mp3")
    assert e.value.errno == errno.EACCES
    outside = phone.root.parent.parent / "fora.mp3"
    outside.write_bytes(b"y")
    with pytest.raises(OSError) as e:
        os.replace(outside, phone.root / "c.mp3")
    assert e.value.errno == errno.EXDEV
    os.replace(phone.root / "a.mp3", phone.root / ".tmp-dir" / "a.mp3")  # dentro da raiz passa


# ───────────── places ─────────────


def test_without_registration_everything_is_identity(tmp_path):
    p = tmp_path / "lib" / "L" / ".trackport.json"
    assert places.control(p) == p and places.work_for(tmp_path / "lib") == tmp_path / "lib"
    places.changed(p)  # não faz nada, nem erra
    assert places.work_dirs(tmp_path) == []


def test_control_maps_inside_the_root_only(phone):
    assert places.control(phone.root / ".trackport-review.json") == phone.state / ".trackport-review.json"
    assert places.control(phone.root / "L" / ".trackport.json") == phone.state / "L" / ".trackport.json"
    other = phone.root.parent / "outra" / ".trackport.json"
    assert places.control(other) == other
    assert not (phone.state / "L").exists()  # só cria com create=True
    places.control(phone.root / "L" / ".trackport.json", create=True)
    assert (phone.state / "L").is_dir()
    assert places.work_for(phone.root / "Todas as músicas") == phone.work and phone.work.is_dir()


def test_changed_reports_only_paths_in_the_root_and_survives_errors(phone, caplog):
    places.changed(
        phone.root / "a.mp3", phone.root / "a.mp3", phone.state / "x.json", phone.root.parent / "b"
    )
    assert phone.notified == [str(phone.root / "a.mp3")]

    def boom(paths):
        raise RuntimeError("sem Kotlin")

    places.configure(phone.root, phone.state, phone.work, on_change=boom)
    places.changed(phone.root / "a.mp3")  # só registra no log


# ───────────── android.start ─────────────


def fake_java(monkeypatch, calls):
    java = types.ModuleType("java")

    class Index:
        @staticmethod
        def scan(paths):
            calls.append(list(paths))

    java.jclass = lambda name: Index if name == "app.trackport.MediaIndex" else None
    monkeypatch.setitem(sys.modules, "java", java)


def start_env(tmp_path, monkeypatch):
    from trackport import ytdlp

    monkeypatch.setenv("PATH", os.environ["PATH"])
    monkeypatch.setenv("TMPDIR", os.environ.get("TMPDIR", ""))
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "fora"))
    monkeypatch.setattr(ytdlp, "_quickjs_path", None)
    dirs = {n: tmp_path / n for n in ("music", "data", "native", "cache", "state", "work")}
    for d in dirs.values():
        d.mkdir()
    return dirs


def test_start_configures_places_and_notifies_kotlin(tmp_path, monkeypatch):
    dirs = start_env(tmp_path, monkeypatch)
    calls: list[list[str]] = []
    fake_java(monkeypatch, calls)
    android.start(
        str(dirs["music"]),
        str(dirs["data"]),
        str(dirs["native"]),
        str(dirs["cache"]),
        "tk",
        "1.0",
        str(dirs["state"]),
        str(dirs["work"]),
    )
    assert places.control(dirs["music"] / "L" / ".trackport.json") == dirs["state"] / "L" / ".trackport.json"
    assert places.work_for(dirs["music"]) == dirs["work"]
    places.changed(dirs["music"] / "a.mp3", dirs["music"] / "b.mp3")
    assert calls == [[str(dirs["music"] / "a.mp3"), str(dirs["music"] / "b.mp3")]]


def test_start_without_state_and_work_does_not_configure(tmp_path, monkeypatch):
    dirs = start_env(tmp_path, monkeypatch)
    android.start(str(dirs["music"]), str(dirs["data"]), str(dirs["native"]), str(dirs["cache"]), "tk")
    assert places.control(dirs["music"] / ".trackport.json") == dirs["music"] / ".trackport.json"
    assert places.work_for(dirs["music"]) == dirs["music"]


# ───────────── publicar entre discos ─────────────


def test_publish_new_across_disks_copies_and_never_overwrites(tmp_path, monkeypatch):
    real_replace, real_rename = os.replace, os.rename

    def exdev_for(src, dst, *a, **k):
        if Path(src).name in ("src.mp3", "other.mp3"):
            raise OSError(errno.EXDEV, "Invalid cross-device link")
        return real_replace(src, dst, *a, **k)

    def no_link(src, dst):
        raise PermissionError(errno.EACCES, "sem link")

    monkeypatch.setattr(os, "link", no_link)
    monkeypatch.setattr(os, "replace", exdev_for)

    def rename(src, dst, *a, **k):
        if Path(src).name in ("src.mp3", "other.mp3"):
            raise OSError(errno.EXDEV, "Invalid cross-device link")
        return real_rename(src, dst, *a, **k)

    monkeypatch.setattr(os, "rename", rename)
    src, dest = tmp_path / "src.mp3", tmp_path / "pub" / "final.mp3"
    dest.parent.mkdir()
    src.write_bytes(b"novo")
    assert publish_new(src, dest) is True and dest.read_bytes() == b"novo"
    assert [p.name for p in dest.parent.iterdir()] == ["final.mp3"]  # o irmão não sobra
    other = tmp_path / "other.mp3"
    other.write_bytes(b"outro")
    assert publish_new(other, dest) is False and dest.read_bytes() == b"novo"
    assert [p.name for p in dest.parent.iterdir()] == ["final.mp3"]


def test_publish_new_other_device_by_st_dev(tmp_path, monkeypatch):
    from trackport import utils

    monkeypatch.setattr(utils, "_other_disk", lambda s, d: True)
    src, dest = tmp_path / "src.mp3", tmp_path / "final.mp3"
    src.write_bytes(b"abc")
    assert publish_new(src, dest) is True and dest.read_bytes() == b"abc" and src.exists()
    src2 = tmp_path / "src2.mp3"
    src2.write_bytes(b"zzz")
    assert publish_new(src2, dest) is False and dest.read_bytes() == b"abc"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["final.mp3", "src.mp3", "src2.mp3"]


def test_sibling_name_format_is_exact():
    assert is_sibling_name(f"{SIBLING_PREFIX}0123456789ab.mp3")
    for bad in (
        f"{SIBLING_PREFIX}xyz.mp3",
        f"{SIBLING_PREFIX}0123456789ab",
        "música.mp3",
        f"x{SIBLING_PREFIX}0123456789ab.mp3",
    ):
        assert not is_sibling_name(bad)


# ───────────── o fluxo inteiro no modo Android ─────────────


@pytest.fixture
def offline(monkeypatch):
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    monkeypatch.setattr(matcher, "find", fakes.sure())

    def convert(t, vid, work, bitrate, notify, cancelled):
        out = work / "audio.mp3"
        out.write_bytes(b"")
        return out, {}

    monkeypatch.setattr(downloader, "_convert", convert)


def run_job(phone: Phone, n: int = 2) -> tuple[JobManager, dict]:
    m = JobManager(
        phone.root,
        resolver=lambda link: collection(n),
        cover=lambda s: "",
        playlist_copies=False,
        workers=1,
    )
    job = m.create("https://open.spotify.com/playlist/x")
    assert m.wait(job.id, 10)
    return m, m.snapshot(job.id)


def test_full_flow_on_the_music_folder(phone, offline):
    _m, snap = run_job(phone)
    assert snap["status"] == "done" and [t["status"] for t in snap["tracks"]] == ["done", "done"]
    only_allowed(phone)
    lib = library.all_songs_dir(phone.root)
    assert sorted(p.name for p in lib.glob("*.mp3")) == ["Art - Faixa 0.mp3", "Art - Faixa 1.mp3"]
    assert (phone.root / "Minha Lista" / "Minha Lista.m3u8").is_file()
    meta = phone.state / "Minha Lista" / ".trackport.json"
    assert meta.is_file() and library.read_meta(phone.root / "Minha Lista")["files"]
    assert not (phone.root / "Minha Lista" / ".trackport.json").exists()
    assert phone.work.is_dir() and list(phone.work.iterdir()) == []  # o temporário saiu
    assert not [p for p in lib.iterdir() if p.name.startswith(".")]
    assert str(lib / "Art - Faixa 0.mp3") in phone.notified
    assert any(n.endswith("Minha Lista.m3u8") for n in phone.notified)


def test_user_data_review_and_lyrics_on_the_music_folder(phone, offline, monkeypatch):
    from trackport import lyrics

    userdata.record_play(phone.root, "Art - Faixa 0")
    userdata.set_favorite(phone.root, "Art - Faixa 0", True)
    userdata.confirm_audio(phone.root, "Art - Faixa 0", "sig")
    assert userdata.favorites(phone.root) == ["Art - Faixa 0"]
    assert userdata.stats(phone.root)["plays"]["Art - Faixa 0"]["count"] == 1
    assert userdata.audio_confirmed(phone.root) == {"Art - Faixa 0": "sig"}
    for name in (".trackport-stats.json", ".trackport-favorites.json", ".trackport-audio-ok.json"):
        assert (phone.state / name).is_file()

    t = Track("Faixa", ["Art"], duration=100)
    pid = review.add(phone.root, t, "Lista", "Art - Faixa", None)
    assert [e["track"]["title"] for e in review.entries(phone.root)] == ["Faixa"] and review.get(
        phone.root, pid
    )
    assert (phone.state / review.FILE).is_file()
    (phone.state / review.FILE).write_bytes(b"{ nada")  # corrompido: vai para uma cópia, também no app
    assert review.entries(phone.root) == []
    assert list(phone.state.glob(".trackport-review.corrupt-*.json"))

    song = mp3(library.all_songs_dir(phone.root) / "Art - Faixa.mp3", "Faixa", "Art")
    store = lyrics.LyricsStore()
    monkeypatch.setattr(lyrics, "_fetch", lambda s: {"syncedLyrics": "[00:01.00] oi\n[00:02.00] tchau"})
    found = store.get(library.read_song(song), song.with_suffix(".lrc"))
    assert found is not None and song.with_suffix(".lrc").is_file()
    only_allowed(phone)


def test_damaged_meta_copy_goes_to_state(phone):
    folder = phone.root / "Lista"
    folder.mkdir()
    state_meta = places.control(folder / library.META, create=True)
    state_meta.write_bytes(b"{ quebrado")
    current = library.load_meta(folder)
    assert current.damaged == b"{ quebrado"
    library.write_meta(
        folder, source="x", name="Lista", files=[], failed=[], truncated=False, current=current
    )
    assert list((phone.state / "Lista").glob(f"{library.DAMAGED}*.json"))
    assert library.read_meta(folder)["name"] == "Lista"
    only_allowed(phone)


def test_remove_from_playlist_and_m3u8_changes_are_notified(phone, offline):
    run_job(phone)
    folder = phone.root / "Minha Lista"
    phone.notified.clear()
    assert listjob.remove_names(folder, phone.root, ["Art - Faixa 0"]).count == 1
    only_allowed(phone)
    assert "Art - Faixa 0.mp3" not in (folder / "Minha Lista.m3u8").read_text(encoding="utf-8")
    assert any(n.endswith("Minha Lista.m3u8") for n in phone.notified)
    listjob.remove_names(folder, phone.root, ["Art - Faixa 1"])
    assert not (folder / "Minha Lista.m3u8").exists()  # sem músicas, a lista sai


def test_cleanup_temp_removes_old_leftovers_in_work_and_siblings(phone):
    lib = library.all_songs_dir(phone.root)
    lib.mkdir()
    phone.work.mkdir(parents=True)
    old = time.time() - 3 * 24 * 3600
    stale_dir = phone.work / f"{downloader.TMP_PREFIX}abc123"
    stale_dir.mkdir()
    fresh_dir = phone.work / f"{downloader.TMP_PREFIX}fresh1"
    fresh_dir.mkdir()
    stale = lib / f"{SIBLING_PREFIX}0123456789ab.mp3"
    stale.write_bytes(b"x")
    fresh = lib / f"{SIBLING_PREFIX}ba9876543210.mp3"
    fresh.write_bytes(b"x")
    other = lib / ".trackport-novo-meu.mp3"  # nome fora do formato: nunca tocado
    other.write_bytes(b"x")
    keep = lib / "Art - T.mp3"
    keep.write_bytes(b"x")
    for p in (stale_dir, stale, other, keep):
        os.utime(p, (old, old))
    assert library.cleanup_temp(phone.root) == 2
    assert not stale_dir.exists() and not stale.exists()
    assert fresh_dir.exists() and fresh.exists() and other.exists() and keep.exists()


def test_failed_publication_leaves_no_sibling(phone, monkeypatch):
    work = phone.work
    work.mkdir(parents=True)
    src = work / "audio.mp3"
    src.write_bytes(b"x" * 100)
    dest = phone.root / "Art - T.mp3"
    dest.write_bytes(b"ja existe")
    assert publish_new(src, dest) is False
    assert dest.read_bytes() == b"ja existe"
    assert [p.name for p in phone.root.iterdir()] == ["Art - T.mp3"]


# ───────────── troca de áudio e análise de volume: recusadas ─────────────


def snapshot(root: Path) -> list[str]:
    return sorted(str(p.relative_to(root)) for p in root.rglob("*"))


def test_android_refuses_swap_and_loudness_before_creating_anything(tmp_path, monkeypatch):
    c, m = make_client(tmp_path)
    root = Path(m.out_root)
    song = mp3(library.all_songs_dir(root) / "Art - T.mp3", "T", "Art")
    sid = next(s["id"] for s in c.get("/api/library", headers=WITH_COOKIE).json()["songs"])
    before = snapshot(tmp_path)
    monkeypatch.setattr(matcher, "find", lambda t: pytest.fail("não devia buscar"))
    body = {"video_id": "aaaaaaaaaaa"}
    calls = [
        c.get(f"/api/library/song/{sid}/audio", headers=AUTH),
        c.post(f"/api/library/song/{sid}/audio/search", json={"query": "x"}, headers=AUTH),
        c.post(
            f"/api/library/song/{sid}/audio/link", json={"link": "https://youtu.be/aaaaaaaaaaa"}, headers=AUTH
        ),
        c.post(f"/api/library/song/{sid}/audio/choose", json=body, headers=AUTH),
        c.post("/api/library/loudness", headers=AUTH),
    ]
    for r in calls:
        assert r.status_code == 409 and r.json()["code"] == "android_unsupported", r.request.url
        assert "Android" in r.json()["detail"]
    assert snapshot(tmp_path) == before and song.exists()
    assert not m.review.items()


def test_android_still_lets_a_pending_song_be_chosen(tmp_path):
    c, m = make_client(tmp_path)
    t = Track("Faixa", ["Art"], duration=100)
    pid = review.add(Path(m.out_root), t, "Lista", "Art - Faixa", None)
    r = c.post(f"/api/review/{pid}/choose", json={"video_id": "aaaaaaaaaaa"}, headers=AUTH)
    assert r.status_code == 202, r.text  # a pendência baixa, não troca
    m.review.wait_idle(5)


def test_desktop_swap_and_loudness_are_not_refused(tmp_path):
    c, m = make_client(tmp_path, android=False, token=None)
    mp3(library.all_songs_dir(Path(m.out_root)) / "Art - T.mp3", "T", "Art")
    sid = next(s["id"] for s in c.get("/api/library").json()["songs"])
    r = c.post(f"/api/library/song/{sid}/audio/choose", json={"video_id": "bbbbbbbbbbb"})
    assert r.json().get("code") != "android_unsupported"
    r = c.post("/api/library/loudness")
    assert r.status_code != 409 or r.json().get("code") != "android_unsupported"
    m.review.wait_idle(5)
