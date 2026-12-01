"""Cache de músicas lidas (título, artistas, duração) por id: tolerante e sem o texto colado."""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import pytest

from spotify_fakes import Clock, Ctl, FakeSpotify, make_reader
from trackport.models import Track
from trackport.sources.spotify_cache import FILE_NAME, MAX_ENTRIES, MAX_FILE_BYTES, TrackCache


def sid(n: int) -> str:
    return f"{n:022d}"


def track(n: int = 1) -> Track:
    return Track(f"Título {n}", [f"Artista {n}", "Outro"], duration=100 + n, spotify_id=sid(n))


def cache_file(folder: Path) -> Path:
    return folder / FILE_NAME


def test_roundtrip_in_another_instance(tmp_path):
    a = TrackCache(cache_file(tmp_path))
    a.put(sid(1), track(1))
    a.flush()
    got = TrackCache(cache_file(tmp_path)).get(sid(1))
    assert got is not None
    assert (got.title, got.artists, got.duration, got.spotify_id) == (
        "Título 1",
        ["Artista 1", "Outro"],
        101,
        sid(1),
    )
    assert got.album == "" and got.cover_url == ""
    assert TrackCache(cache_file(tmp_path)).get(sid(2)) is None


def test_file_holds_only_title_artists_and_duration(tmp_path):
    cache = TrackCache(cache_file(tmp_path))
    cache.put(sid(1), track(1))
    cache.flush()
    data = json.loads(cache_file(tmp_path).read_text("utf-8"))
    assert set(data) == {"version", "tracks"}
    assert data["tracks"] == {sid(1): {"t": "Título 1", "a": ["Artista 1", "Outro"], "d": 101}}


def test_writes_every_25_puts_and_on_flush(tmp_path):
    cache = TrackCache(cache_file(tmp_path))
    for n in range(24):
        cache.put(sid(n), track(n))
    assert not cache_file(tmp_path).exists()
    cache.put(sid(24), track(24))
    assert len(json.loads(cache_file(tmp_path).read_text("utf-8"))["tracks"]) == 25
    cache.put(sid(99), track(99))
    cache.flush()
    assert sid(99) in json.loads(cache_file(tmp_path).read_text("utf-8"))["tracks"]
    mtime = cache_file(tmp_path).stat().st_mtime_ns
    cache.flush()  # nada mudou: não grava de novo
    assert cache_file(tmp_path).stat().st_mtime_ns == mtime


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"isto nao e json",
        b"\xff\xfe\x00",
        b"[]",
        b'"texto"',
        b"null",
        b'{"tracks": []}',
        b'{"tracks": "x", "version": 1}',
        b'{"version": 1, "tracks": {"abc": {"t": "x", "a": ["y"], "d": 1}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": 5}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": 5, "a": ["y"], "d": 1}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "x", "a": "y", "d": 1}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "x", "a": [1], "d": 1}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "x", "a": ["y"], "d": "1"}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "x", "a": ["y"], "d": true}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "x", "a": ["y"], "d": -3}}}',
        b'{"version": 1, "tracks": {"' + sid(1).encode() + b'": {"t": "", "a": ["y"], "d": 1}}}',
    ],
)
def test_corrupt_or_wrong_types_are_ignored_and_replaced(tmp_path, content):
    cache_file(tmp_path).write_bytes(content)
    cache = TrackCache(cache_file(tmp_path))
    assert cache.get(sid(1)) is None
    cache.put(sid(2), track(2))
    cache.flush()
    data = json.loads(cache_file(tmp_path).read_text("utf-8"))
    assert list(data["tracks"]) == [sid(2)]


def test_valid_entries_survive_next_to_invalid_ones(tmp_path):
    good = {"t": "Bom", "a": ["Eu"], "d": 10}
    bad = {"t": 5}
    cache_file(tmp_path).write_text(
        json.dumps({"version": 1, "tracks": {sid(1): good, sid(2): bad, "curto": good}}), "utf-8"
    )
    cache = TrackCache(cache_file(tmp_path))
    assert cache.get(sid(1)).title == "Bom"
    assert cache.get(sid(2)) is None and cache.get("curto") is None


def test_huge_file_is_not_read(tmp_path):
    with cache_file(tmp_path).open("wb") as f:
        f.truncate(MAX_FILE_BYTES + 1)
    cache = TrackCache(cache_file(tmp_path))
    assert cache.get(sid(1)) is None
    cache.put(sid(1), track(1))
    cache.flush()
    assert cache_file(tmp_path).stat().st_size < 1000


def test_long_values_are_not_trusted(tmp_path):
    cache = TrackCache(cache_file(tmp_path))
    cache.put(sid(1), Track("x" * 5000, ["a" * 5000] * 100, duration=10**12))
    cache.flush()
    got = TrackCache(cache_file(tmp_path)).get(sid(1))
    assert got is None or (len(got.title) <= 300 and len(got.artists) <= 20)


def test_limit_of_entries_drops_the_oldest(tmp_path):
    cache = TrackCache(cache_file(tmp_path), flush_every=10**9)
    for n in range(MAX_ENTRIES + 10):
        cache.put(sid(n), Track("t", ["a"], duration=1))
    cache.flush()
    data = json.loads(cache_file(tmp_path).read_text("utf-8"))["tracks"]
    assert len(data) == MAX_ENTRIES
    assert sid(0) not in data and sid(MAX_ENTRIES + 9) in data
    assert len(cache) == MAX_ENTRIES


def test_failed_reads_are_not_a_thing_the_cache_stores(tmp_path):
    cache = TrackCache(cache_file(tmp_path))
    cache.put(sid(1), Track("", [], duration=0))  # sem título: não vale guardar
    cache.flush()
    assert TrackCache(cache_file(tmp_path)).get(sid(1)) is None


def test_two_instances_do_not_lose_each_others_entries(tmp_path):
    a, b = TrackCache(cache_file(tmp_path)), TrackCache(cache_file(tmp_path))
    a.get(sid(0)), b.get(sid(0))  # os dois já leram o arquivo (vazio)
    a.put(sid(1), track(1))
    b.put(sid(2), track(2))
    a.flush()
    b.flush()
    got = TrackCache(cache_file(tmp_path))
    assert got.get(sid(1)) is not None and got.get(sid(2)) is not None


def test_concurrent_writers_leave_a_valid_file_with_everything(tmp_path):
    caches = [TrackCache(cache_file(tmp_path), flush_every=3) for _ in range(4)]

    def work(i: int) -> None:
        for n in range(40):
            caches[i].put(sid(i * 100 + n), track(i * 100 + n))
        caches[i].flush()

    threads = [threading.Thread(target=work, args=(i,)) for i in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert not any(t.is_alive() for t in threads)
    data = json.loads(cache_file(tmp_path).read_text("utf-8"))["tracks"]
    assert len(data) == 160
    assert [p.name for p in tmp_path.iterdir()] == [FILE_NAME]  # sem sobra de temporário


def test_unwritable_folder_does_not_raise(tmp_path):
    blocker = tmp_path / "arquivo"
    blocker.write_text("não é pasta")
    cache = TrackCache(blocker / FILE_NAME)
    cache.put(sid(1), track(1))
    cache.flush()
    assert cache.get(sid(1)) is not None  # continua valendo na memória


@pytest.mark.skipif(os.name == "nt", reason="symlink pede privilégio no Windows")
def test_symlink_is_never_followed(tmp_path):
    target = tmp_path / "alvo.json"
    target.write_text("{}")
    link = tmp_path / FILE_NAME
    link.symlink_to(target)
    cache = TrackCache(link)
    cache.put(sid(1), track(1))
    cache.flush()
    assert target.read_text() == "{}"


# ───────────── valores que não cabem em UTF-8, JSON fundo demais e versão desconhecida ─────────────

SURROGATE_TITLE = "Música \ud83d solta"  # um surrogate sem par não vira UTF-8


def read_list(cache: TrackCache, *numbers: int):
    clock = Clock()
    fake = FakeSpotify(clock)
    fake.tracks = {sid(1): Track(SURROGATE_TITLE, ["Artista"], duration=10, spotify_id=sid(1))}
    return make_reader(cache, fake, clock).read([sid(n) for n in numbers], Ctl())


def test_lone_surrogate_in_a_title_never_breaks_a_list_nor_the_next_one(tmp_path):
    cache = TrackCache(cache_file(tmp_path), flush_every=1)
    for _ in range(2):  # a primeira e a segunda lista do mesmo processo
        result = read_list(cache, 1, 2)
        assert not result.unread and not result.cancelled
        assert result.tracks[sid(1)].title == SURROGATE_TITLE  # a música chega à lista, mesmo fora do cache
        assert sid(2) in result.tracks
    assert cache.get(sid(1)) is None
    data = json.loads(cache_file(tmp_path).read_text("utf-8"))
    assert list(data["tracks"]) == [sid(2)]


def test_surrogate_title_is_refused_by_the_cache(tmp_path):
    cache = TrackCache(cache_file(tmp_path))
    cache.put(sid(1), Track(SURROGATE_TITLE, ["A"], duration=1, spotify_id=sid(1)))
    cache.put(sid(2), Track("Título", ["A\udc80"], duration=1, spotify_id=sid(2)))
    assert len(cache) == 0


def test_save_survives_a_value_that_cannot_be_encoded(tmp_path, monkeypatch):
    cache = TrackCache(cache_file(tmp_path))
    cache.put(sid(1), track(1))

    def boom(*a, **k):
        raise ValueError("não serializa")

    monkeypatch.setattr(json, "dump", boom)
    cache.flush()  # a última proteção: não levanta, e o arquivo (nem um temporário) fica
    assert not list(tmp_path.iterdir())


def test_file_already_holding_a_surrogate_is_replaced_and_the_reading_finishes(tmp_path):
    one, three = sid(1), sid(3)
    # o escape \ud83d (texto ASCII) dentro do JSON vira um surrogate solto ao ler
    raw = (
        r'{"version": 1, "tracks": {"%s": {"t": "x\ud83d", "a": ["y"], "d": 1}, '
        r'"%s": {"t": "Bom", "a": ["y"], "d": 1}}}'
    )
    cache_file(tmp_path).write_bytes((raw % (one, three)).encode("ascii"))
    cache = TrackCache(cache_file(tmp_path), flush_every=1)
    result = read_list(cache, 1, 2, 3)
    assert not result.unread and set(result.tracks) == {sid(1), sid(2), sid(3)}
    saved = cache_file(tmp_path).read_text("utf-8")
    assert r"\ud83d" not in saved
    data = json.loads(saved)  # o arquivo ruim foi trocado por um que se lê
    assert set(data["tracks"]) == {sid(2), sid(3)}


def test_deeply_nested_json_is_ignored_and_replaced(tmp_path):
    cache_file(tmp_path).write_bytes(b"[" * 100_000)
    cache = TrackCache(cache_file(tmp_path), flush_every=1)
    result = read_list(cache, 2)
    assert set(result.tracks) == {sid(2)}
    assert list(json.loads(cache_file(tmp_path).read_text("utf-8"))["tracks"]) == [sid(2)]


def test_file_of_an_unknown_version_is_ignored_and_replaced(tmp_path):
    for version in (99, 0, "1", None):
        data = {"version": version, "tracks": {sid(1): {"t": "x", "a": ["y"], "d": 1}}}
        cache_file(tmp_path).write_text(json.dumps(data), "utf-8")
        cache = TrackCache(cache_file(tmp_path))
        assert cache.get(sid(1)) is None
        cache.put(sid(2), track(2))
        cache.flush()
        saved = json.loads(cache_file(tmp_path).read_text("utf-8"))
        assert saved["version"] == 1 and list(saved["tracks"]) == [sid(2)]
