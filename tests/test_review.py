"""Pendências de escolha: arquivo na biblioteca, posição na playlist e fila de escolhas."""

from __future__ import annotations

import json
import os
import threading
import time

import pytest

from trackport import downloader, library, matcher, review
from trackport.models import Track


def cand(vid="aaaaaaaaaaa", **kw):
    base = dict(
        video_id=vid, title="Opção", channel="Canal", duration=100, official=False, verdict="review", diff=1
    )
    return matcher.Candidate(**{**base, "reasons": ["channel"], **kw})


def track(title="Faixa", artist="Art", duration=100, **kw):
    return Track(title, [artist], album="Álbum", duration=duration, **kw)


def wait(pred, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.01)
    return False


# ───────────── identidade ─────────────


def test_key_prefers_source_code_and_otherwise_normalized_text():
    a = track("Hello, World!", "Art", 100, spotify_id="sp1")
    b = track("Outro", "Outra", 5, spotify_id="sp1")
    assert review.track_key(a) == review.track_key(b)
    assert review.track_key(track("Olá Mundo", "ÁRTISTA", 100)) == review.track_key(
        track("ola  mundo!", "artista", 100)
    )
    assert review.track_key(track(duration=100)) != review.track_key(track(duration=101))
    assert review.track_key(track(isrc="X1")) == review.track_key(track("Z", "W", 5, isrc="x1"))
    key = review.track_key(track())
    assert len(key) == 16 and set(key) <= set("0123456789abcdef")


# ───────────── arquivo ─────────────


def test_add_is_one_entry_per_track_even_in_several_playlists_and_reopening(tmp_path):
    t = track(spotify_id="sp1")
    first = review.add(tmp_path, t, "Lista A", "Art - Faixa", [cand("aaaaaaaaaaa")])
    again = review.add(tmp_path, t, "Lista A", "Art - Faixa", [cand("bbbbbbbbbbb")])
    other = review.add(tmp_path, t, "Lista B", "Art - Faixa [2]", [cand("bbbbbbbbbbb")])
    assert first == again == other == review.track_key(t)
    [entry] = review.entries(tmp_path)
    assert entry["playlists"] == ["Lista A", "Lista B"]
    assert entry["slots"] == {"Lista A": "Art - Faixa", "Lista B": "Art - Faixa [2]"}
    assert [o["video_id"] for o in entry["options"]] == ["bbbbbbbbbbb"]  # a busca mais recente
    assert entry["track"]["title"] == "Faixa" and entry["track"]["album"] == "Álbum"
    assert (tmp_path / review.FILE).is_file()
    assert review.track_of(entry) == t


def test_pending_follows_the_music_folder(tmp_path):
    review.add(tmp_path / "um", track(), "L", "n", [cand()])
    assert review.entries(tmp_path / "dois") == []
    assert len(review.entries(tmp_path / "um")) == 1


def test_corrupt_file_is_kept_aside_and_not_overwritten_blindly(tmp_path):
    path = tmp_path / review.FILE
    path.write_text("{isto não é json", encoding="utf-8")
    assert review.entries(tmp_path) == []
    copies = list(tmp_path.glob(".trackport-review.corrupt-*"))
    assert len(copies) == 1 and copies[0].read_text(encoding="utf-8") == "{isto não é json"
    review.add(tmp_path, track(), "L", "n", [cand()])
    assert len(review.entries(tmp_path)) == 1
    assert copies[0].read_text(encoding="utf-8") == "{isto não é json"


def test_wrong_shape_is_corrupt_too_and_bad_entries_are_skipped(tmp_path):
    (tmp_path / review.FILE).write_text("[1, 2]", encoding="utf-8")
    assert review.entries(tmp_path) == []
    assert len(list(tmp_path.glob(".trackport-review.corrupt-*"))) == 1
    review.add(tmp_path, track(), "L", "n", [cand()])
    data = json.loads((tmp_path / review.FILE).read_text(encoding="utf-8"))
    data["items"]["zzzz"] = {"lixo": True}
    data["items"]["yyyy"] = "texto"
    (tmp_path / review.FILE).write_text(json.dumps(data), encoding="utf-8")
    assert [e["id"] for e in review.entries(tmp_path)] == [review.track_key(track())]


def test_symlink_is_not_followed(tmp_path):
    outside = tmp_path / "fora.json"
    outside.write_text(json.dumps({"version": 1, "items": {"x": {}}, "choices": {}}), encoding="utf-8")
    lib = tmp_path / "lib"
    lib.mkdir()
    try:
        (lib / review.FILE).symlink_to(outside)
    except OSError:
        pytest.skip("sem permissão para criar link simbólico")
    assert review.entries(lib) == []
    review.add(lib, track(), "L", "n", [cand()])
    assert not (lib / review.FILE).is_symlink()
    assert json.loads(outside.read_text(encoding="utf-8"))["items"] == {"x": {}}  # o alvo não mudou


def test_limits_drop_the_oldest(tmp_path, monkeypatch):
    monkeypatch.setattr(review, "MAX_PENDING", 3)
    monkeypatch.setattr(review, "MAX_CHOICES", 2)
    for i in range(5):
        review.add(tmp_path, track(f"T{i}", duration=100 + i), "L", f"n{i}", [cand()])
        review.set_choice(tmp_path, track(f"T{i}", duration=100 + i), "aaaaaaaaaaa")
    assert [e["track"]["title"] for e in review.entries(tmp_path)] == ["T2", "T3", "T4"]
    assert review.choice(tmp_path, track("T2", duration=102)) is None
    assert review.choice(tmp_path, track("T4", duration=104)) == "aaaaaaaaaaa"


def test_choice_roundtrip_and_remove(tmp_path):
    t = track()
    assert review.choice(tmp_path, t) is None
    review.set_choice(tmp_path, t, "abcdefghijk")
    assert review.choice(tmp_path, t) == "abcdefghijk"
    review.add(tmp_path, t, "L", "n", [cand()])
    assert review.remove(tmp_path, review.track_key(t)) is True
    assert review.remove(tmp_path, review.track_key(t)) is False
    assert review.choice(tmp_path, t) == "abcdefghijk"  # sair da lista não esquece a escolha


# ───────────── posição na playlist ─────────────


def playlist(tmp_path, order, present, listed=None):
    """Pasta de playlist com os MP3 `present`, a lista com `listed` (padrão: os presentes) e `order`."""
    folder = tmp_path / "Lista"
    folder.mkdir(exist_ok=True)
    for n in present:
        (folder / f"{n}.mp3").write_bytes(b"x")
    listed = present if listed is None else listed
    library.write_playlist(folder, listed)
    library.write_meta(
        folder, source="s", name="Lista", files=list(listed), failed=[], truncated=False, order=order
    )
    return folder


def listed(folder):
    return [
        line for line in (folder / "Lista.m3u8").read_text(encoding="utf-8").splitlines() if line[0] != "#"
    ]


def test_write_meta_keeps_order(tmp_path):
    folder = playlist(tmp_path, ["a", "b", "c"], ["a"])
    assert library.read_meta(folder)["order"] == ["a", "b", "c"]


def test_old_folders_have_no_order_key(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    library.write_meta(folder, source="s", name="Lista", files=[], failed=[], truncated=False)
    assert "order" not in library.read_meta(folder)


def test_inserted_after_previous_neighbor_that_is_in_the_playlist(tmp_path):
    folder = playlist(tmp_path, ["a", "b", "c", "d"], ["a", "c", "d"])
    (folder / "b.mp3").write_bytes(b"x")
    library.add_to_playlist(folder, "b")
    assert listed(folder) == ["a.mp3", "b.mp3", "c.mp3", "d.mp3"]
    assert library.read_meta(folder)["files"] == ["a", "b", "c", "d"]


def test_skips_neighbors_the_person_removed(tmp_path):
    folder = playlist(tmp_path, ["a", "b", "c", "d"], ["a", "d"])  # b e c fora da pasta
    library.add_to_playlist(folder, "c")
    assert listed(folder) == ["a.mp3", "c.mp3", "d.mp3"]  # b continua fora: não é recriada


def test_without_a_previous_neighbor_goes_first_and_without_order_goes_last(tmp_path):
    folder = playlist(tmp_path, ["a", "b", "c"], ["b", "c"])
    library.add_to_playlist(folder, "a")
    assert listed(folder) == ["a.mp3", "b.mp3", "c.mp3"]
    folder = playlist(tmp_path, None, ["b", "c"])
    library.add_to_playlist(folder, "a")
    assert listed(folder) == ["b.mp3", "c.mp3", "a.mp3"]


def test_slot_name_and_existing_entry_and_failed_cleanup(tmp_path):
    folder = playlist(tmp_path, ["a", "b [2]", "c"], ["a", "c"])
    meta = library.read_meta(folder)
    meta["failed"] = [{"file": "b", "title": "t", "artist": "x"}, {"file": "z"}]
    (folder / library.META).write_text(json.dumps(meta), encoding="utf-8")
    library.add_to_playlist(folder, "b", slot="b [2]")
    assert listed(folder) == ["a.mp3", "b.mp3", "c.mp3"]
    assert library.read_meta(folder)["failed"] == [{"file": "z"}]
    library.add_to_playlist(folder, "b", slot="b [2]")  # de novo: nada muda
    assert listed(folder) == ["a.mp3", "b.mp3", "c.mp3"]


def test_playlist_without_m3u_or_meta_still_gets_the_song(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    (folder / "a.mp3").write_bytes(b"x")
    library.add_to_playlist(folder, "a")
    assert listed(folder) == ["a.mp3"] and library.read_meta(folder) == {}


# ───────────── fila ─────────────


class Env:
    """Biblioteca falsa e download falso (sem rede): cada baixada grava um MP3 de mentira."""

    def __init__(self, tmp_path):
        self.root = tmp_path / "TrackPort"
        self.root.mkdir()
        self.calls: list[tuple[str, str]] = []
        self.gate: threading.Event | None = None
        self.fail = False
        self.events: list[tuple[str, dict]] = []
        self.queue = review.ReviewQueue(
            lambda: self.root, lambda: "0", self.download, lambda e, d: self.events.append((e, d))
        )

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        self.calls.append((t.video_id, t.title))
        on_progress(downloader.DOWNLOADING, 0.5, 10.0)
        while self.gate is not None and not self.gate.is_set():
            if should_cancel():
                raise downloader.Cancelled
            time.sleep(0.01)
        if self.fail:
            return downloader.FAILED, name or "x"
        name = name or downloader.file_name(t)
        (outdir / f"{name}.mp3").write_bytes(b"mp3 " + t.video_id.encode())
        return downloader.OK, name

    def playlist(self, name, present=()):
        folder = library.playlist_dir(self.root, name)
        folder.mkdir(parents=True, exist_ok=True)
        for n in present:
            (folder / f"{n}.mp3").write_bytes(b"x")
        return folder

    def pend(self, t=None, playlists=("Lista A",)):
        t = t or track()
        for p in playlists:
            review.add(self.root, t, p, downloader.file_name(t), [cand("aaaaaaaaaaa"), cand("bbbbbbbbbbb")])
        return review.track_key(t)


@pytest.fixture
def env(tmp_path):
    e = Env(tmp_path)
    yield e
    e.queue.close()


def test_choose_downloads_once_into_library_and_every_existing_playlist(env):
    a, b = env.playlist("Lista A"), env.playlist("Lista B")
    pid = env.pend(playlists=("Lista A", "Lista B", "Apagada"))  # "Apagada" não existe mais
    assert env.queue.choose(pid, "bbbbbbbbbbb") == "queued"
    assert env.queue.wait_idle(5)
    name = "Art - Faixa"
    assert (library.all_songs_dir(env.root) / f"{name}.mp3").is_file()
    assert (a / f"{name}.mp3").is_file() and (b / f"{name}.mp3").is_file()
    assert not (env.root / "Apagada").exists()
    assert listed_in(a) == [f"{name}.mp3"] and listed_in(b) == [f"{name}.mp3"]
    assert env.calls == [("bbbbbbbbbbb", "Faixa")]  # baixou uma vez, com o vídeo escolhido
    assert review.entries(env.root) == []  # só sai depois de tudo certo
    assert review.choice(env.root, track()) == "bbbbbbbbbbb"
    assert os.path.samefile(a / f"{name}.mp3", b / f"{name}.mp3")  # link físico, ou cópia igual


def listed_in(folder):
    m3u = folder / f"{folder.name}.m3u8"
    return [x for x in m3u.read_text(encoding="utf-8").splitlines() if x and x[0] != "#"]


def test_resolve_puts_the_song_in_its_original_position(env):
    a = env.playlist("Lista A", ["Art - Um", "Art - Tres"])
    library.write_playlist(a, ["Art - Um", "Art - Tres"])
    library.write_meta(
        a,
        source="s",
        name="Lista A",
        files=["Art - Um", "Art - Tres"],
        failed=[],
        truncated=False,
        order=["Art - Um", "Art - Faixa", "Art - Tres"],
    )
    pid = env.pend()
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    assert listed_in(a) == ["Art - Um.mp3", "Art - Faixa.mp3", "Art - Tres.mp3"]


def test_same_choice_in_progress_does_not_download_twice_and_another_is_a_conflict(env):
    env.playlist("Lista A")
    env.gate = threading.Event()
    pid = env.pend()
    assert env.queue.choose(pid, "aaaaaaaaaaa") == "queued"
    assert wait(lambda: env.calls)
    assert env.queue.choose(pid, "aaaaaaaaaaa") == "already"
    with pytest.raises(review.Conflict):
        env.queue.choose(pid, "bbbbbbbbbbb")
    [item] = env.queue.items()
    assert item["state"] == "downloading" and item["progress"] == pytest.approx(0.5)
    env.gate.set()
    assert env.queue.wait_idle(5)
    assert env.calls == [("aaaaaaaaaaa", "Faixa")]


def test_one_choice_at_a_time_in_order(env):
    env.playlist("Lista A")
    env.gate = threading.Event()
    first = env.pend(track("Um"))
    second = env.pend(track("Dois"))
    env.queue.choose(first, "aaaaaaaaaaa")
    env.queue.choose(second, "bbbbbbbbbbb")
    assert wait(lambda: env.calls)
    states = {i["id"]: i["state"] for i in env.queue.items()}
    assert states == {first: "downloading", second: "queued"}
    assert len(env.calls) == 1
    env.gate.set()
    assert env.queue.wait_idle(5)
    assert [c[1] for c in env.calls] == ["Um", "Dois"]


def test_failure_keeps_the_pending_with_a_short_error_and_can_try_again(env):
    a = env.playlist("Lista A")
    pid = env.pend()
    env.fail = True
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    [item] = env.queue.items()
    assert item["state"] == "error" and item["error"] and "Traceback" not in item["error"]
    assert str(env.root) not in item["error"]
    assert not list(a.glob("*.mp3"))
    env.fail = False
    assert env.queue.choose(pid, "bbbbbbbbbbb") == "queued"  # pode escolher outro
    assert env.queue.wait_idle(5)
    assert review.entries(env.root) == [] and (a / "Art - Faixa.mp3").is_file()


def test_exception_in_download_is_an_error_without_internals(env):
    env.playlist("Lista A")
    pid = env.pend()

    def boom(*a, **kw):
        raise RuntimeError(f"falhou em {env.root}")

    env.queue._download = boom
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    [item] = env.queue.items()
    assert (
        item["state"] == "error"
        and str(env.root) not in item["error"]
        and "RuntimeError" not in item["error"]
    )


def test_discard_pending_and_queued_but_not_the_one_downloading(env):
    env.playlist("Lista A")
    env.gate = threading.Event()
    one, two = env.pend(track("Um")), env.pend(track("Dois"))
    env.queue.choose(one, "aaaaaaaaaaa")
    assert wait(lambda: env.calls)
    env.queue.choose(two, "aaaaaaaaaaa")
    with pytest.raises(review.Conflict):
        env.queue.discard(one)
    assert env.queue.discard(two) is True  # na fila: sai sem baixar
    env.gate.set()
    assert env.queue.wait_idle(5)
    assert [c[1] for c in env.calls] == ["Um"]
    assert env.queue.discard(two) is False
    third = env.pend(track("Tres"))
    assert env.queue.discard(third) is True
    assert not any((library.all_songs_dir(env.root)).glob("*Tres*"))


def test_unknown_id_is_unknown(env):
    with pytest.raises(review.Unknown):
        env.queue.choose("0123456789abcdef", "aaaaaaaaaaa")


def test_close_stops_the_worker_without_losing_the_pending(env):
    env.playlist("Lista A")
    env.gate = threading.Event()  # nunca abre
    pid = env.pend()
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert wait(lambda: env.calls)
    start = time.time()
    env.queue.close()
    assert time.time() - start < 5
    assert [e["id"] for e in review.entries(env.root)] == [pid]
    assert not list(library.all_songs_dir(env.root).glob("*.mp3"))
    [item] = env.queue.items()
    assert item["state"] == "pending" and item["error"] == ""


def test_events_are_coalesced_and_carry_the_list(env):
    env.playlist("Lista A")
    pid = env.pend()
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    env.queue.close()  # termina o que estiver agendado
    assert env.events and all(e == "review" for e, _ in env.events)
    assert env.events[-1][1] == {"items": []}
    assert len(env.events) < 10


def test_item_view_has_the_documented_fields(env):
    env.playlist("Lista A")
    pid = env.pend(track("Faixa", "Art", 100, spotify_id="sp", cover_url="https://c"))
    [item] = env.queue.items()
    assert set(item) == {
        "id",
        "title",
        "artist",
        "album",
        "duration",
        "cover_url",
        "playlists",
        "options",
        "state",
        "progress",
        "error",
    }
    assert item["id"] == pid and item["artist"] == "Art" and item["cover_url"] == "https://c"
    assert item["state"] == "pending" and item["progress"] == 0.0 and item["playlists"] == ["Lista A"]
    assert set(item["options"][0]) == {
        "video_id",
        "title",
        "channel",
        "duration",
        "diff",
        "official",
        "verdict",
        "reasons",
    }


def test_lookup_helpers(env):
    pid = env.pend()
    assert env.queue.track(pid) == track()
    assert env.queue.track("0123456789abcdef") is None
