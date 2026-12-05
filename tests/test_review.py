"""Pendências de escolha: arquivo na biblioteca, posição na playlist e fila de escolhas."""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

import pytest
import yt_dlp
from mutagen.id3 import ID3

from trackport import downloader, library, loudness, matcher, review, tagger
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


def test_invalid_utf8_is_corrupt_and_does_not_stop_the_app(tmp_path):
    path = tmp_path / review.FILE
    path.write_bytes(b'{"items": {"\xff\xfe": 1}}')
    assert review.entries(tmp_path) == [] and review.choices(tmp_path) == {}
    [copy] = tmp_path.glob(".trackport-review.corrupt-*")
    assert copy.read_bytes() == b'{"items": {"\xff\xfe": 1}}'
    review.add(tmp_path, track(), "L", "n", [cand()])
    assert len(review.entries(tmp_path)) == 1


@pytest.mark.parametrize(
    "change",
    [
        lambda e: e.pop("id"),
        lambda e: e.update(id="outro"),
        lambda e: e["track"].update(artists="Art"),
        lambda e: e["track"].update(artists=[1]),
        lambda e: e["track"].pop("artists"),
        lambda e: e["track"].update(duration="100"),
        lambda e: e["track"].update(duration=True),
        lambda e: e["track"].update(duration=10**400),
        lambda e: e["track"].update(duration=float("inf")),
        lambda e: e["track"].update(track_no=-(10**400)),
        lambda e: e["track"].update(album=None),
        lambda e: e["track"].update(track_no="1"),
        lambda e: e.update(playlists=[1]),
        lambda e: e.update(slots=["L"]),
        lambda e: e.update(options=["texto"]),
    ],
)
def test_entries_with_wrong_fields_are_skipped_and_kept_in_a_backup(tmp_path, change):
    path = tmp_path / review.FILE
    good, bad = track(), track(title="Estragada")
    review.add(tmp_path, good, "L", "n", [cand()])
    review.add(tmp_path, bad, "L", "m", [cand()])
    data = json.loads(path.read_text(encoding="utf-8"))
    change(data["items"][review.track_key(bad)])
    path.write_text(json.dumps(data), encoding="utf-8")
    assert [e["id"] for e in review.entries(tmp_path)] == [review.track_key(good)]
    review.add(tmp_path, track(title="Nova"), "L", "o", [cand()])  # gravar guarda antes uma cópia do arquivo
    [copy] = tmp_path.glob(".trackport-review.backup-*")
    assert json.loads(copy.read_text(encoding="utf-8")) == data


@pytest.mark.parametrize(
    ("url", "kept"),
    [
        ("https://cdn-images.dzcdn.net/images/cover/x/1000x1000.jpg", True),
        ("https://i.scdn.co/image/ab67616d0000b273", True),
        ("https://image-cdn-ak.spotifycdn.com/image/x", True),
        ("https://lh3.googleusercontent.com/x=w544", True),
        ("https://i.ytimg.com/vi/x/hq.jpg", True),
        ("http://i.scdn.co/image/x", False),
        ("https://i.scdn.co.exemplo.com/x", False),
        ("https://falsoscdn.co/x", False),
        ("https://i.scdn.co@127.0.0.1/x", False),
        ("https://i.scdn.co:8443/x", False),
        ("http://127.0.0.1:8765/api/health", False),
        ("http://192.168.0.1/", False),
        ("file:///etc/passwd", False),
        ("https://[::1]/x", False),
        ("https://[i.scdn.co/x", False),
        (12, False),
    ],
)
def test_cover_address_from_the_file_only_reaches_known_cover_servers(tmp_path, url, kept):
    path = tmp_path / review.FILE
    pid = review.add(tmp_path, track(), "L", "n", [cand()])
    data = json.loads(path.read_text(encoding="utf-8"))
    data["items"][pid]["track"]["cover_url"] = url
    path.write_text(json.dumps(data), encoding="utf-8")
    [entry] = review.entries(tmp_path)  # a pendência continua; só o endereço da capa sai
    assert entry["track"]["cover_url"] == (url if kept else "")
    assert review.track_of(entry).cover_url == (url if kept else "")


def test_saved_choice_with_an_invalid_video_is_ignored(tmp_path):
    t = track()
    review.set_choice(tmp_path, t, "aaaaaaaaaaa")
    path = tmp_path / review.FILE
    data = json.loads(path.read_text(encoding="utf-8"))
    key = review.track_key(t)
    for bad in ("aaaaaaaaaaa&list=x", "../../x", "aaaaaaaaaaa\n", "", 5):
        data["choices"][key]["video_id"] = bad
        path.write_text(json.dumps(data), encoding="utf-8")
        assert review.choice(tmp_path, t) is None and review.choices(tmp_path) == {}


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


def test_full_pending_list_refuses_new_ones_and_keeps_the_old(tmp_path, monkeypatch):
    monkeypatch.setattr(review, "MAX_PENDING", 3)
    for i in range(3):
        review.add(tmp_path, track(f"T{i}", duration=100 + i), "L", f"n{i}", [cand()])
    with pytest.raises(review.StoreFull):
        review.add(tmp_path, track("T3", duration=103), "L", "n3", [cand()])
    assert [e["track"]["title"] for e in review.entries(tmp_path)] == ["T0", "T1", "T2"]
    review.add(tmp_path, track("T1", duration=101), "Outra", "n1", [cand()])  # já existente: continua valendo
    assert review.get(tmp_path, review.track_key(track("T1", duration=101)))["playlists"] == ["L", "Outra"]


def test_choices_drop_the_oldest(tmp_path, monkeypatch):
    monkeypatch.setattr(review, "MAX_CHOICES", 2)
    for i in range(5):
        review.set_choice(tmp_path, track(f"T{i}", duration=100 + i), "aaaaaaaaaaa")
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
        self.before_progress: threading.Event | None = None  # segura o download antes do 1º progresso
        self.reached = threading.Event()
        self.fail = False
        self.events: list[tuple[str, dict]] = []
        self.queue = review.ReviewQueue(
            lambda: self.root, lambda: "0", self.download, lambda e, d: self.events.append((e, d))
        )

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        assert not t.video_id  # a escolha nunca vira código de identidade da gravação
        self.calls.append((t.audio_id, t.title))
        self.reached.set()
        while self.before_progress is not None and not self.before_progress.is_set():
            if should_cancel():
                raise downloader.Cancelled
            time.sleep(0.01)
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
    # o progresso chega depois de o download começar: espera a condição, não só a chamada
    assert wait(lambda: [(i["state"], i["progress"]) for i in env.queue.items()] == [("downloading", 0.5)])
    env.gate.set()
    assert env.queue.wait_idle(5)
    assert env.calls == [("aaaaaaaaaaa", "Faixa")]


def test_cancel_queued_does_not_cancel_one_that_already_holds_the_slot_and_locks(env):
    """Entre pegar a vaga e a trava e o primeiro progresso, o item já está baixando: cancelar as da fila
    não vale para ele."""
    a = env.playlist("Lista A")
    env.before_progress = threading.Event()
    pid = env.pend()
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.reached.wait(5)  # dentro do download, antes de qualquer progresso
    assert env.queue.cancel_queued() == 0
    env.before_progress.set()
    assert env.queue.wait_idle(5)
    assert env.calls == [("aaaaaaaaaaa", "Faixa")]
    assert review.entries(env.root) == [] and (a / "Art - Faixa.mp3").is_file()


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
    full = [d for e, d in env.events if e == "review"]
    assert full and {e for e, _ in env.events} <= {"review", "review_progress"}
    assert full[-1]["items"] == [] and full[-1]["trimmed"] == 0
    assert len(env.events) < 10


def test_item_view_has_the_documented_fields(env):
    env.playlist("Lista A")
    pid = env.pend(track("Faixa", "Art", 100, spotify_id="sp", cover_url="https://i.scdn.co/c"))
    [item] = env.queue.items()
    assert set(item) == {
        "type",
        "id",
        "title",
        "artist",
        "album",
        "duration",
        "cover_url",
        "origin",
        "playlists",
        "options",
        "state",
        "progress",
        "error",
    }
    assert item["id"] == pid and item["artist"] == "Art" and item["cover_url"] == "https://i.scdn.co/c"
    assert item["state"] == "pending" and item["progress"] == 0.0 and item["playlists"] == ["Lista A"]
    assert set(item["options"][0]) == {
        "service",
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


# ───────────── arquivo ilegível nunca é sobrescrito ─────────────


def flaky_read(monkeypatch, times=1):
    real = Path.read_bytes
    left = [times]

    def read_bytes(self, *a, **kw):
        if self.name == review.FILE and left[0] > 0:
            left[0] -= 1
            raise PermissionError("bloqueado por outro programa")
        return real(self, *a, **kw)

    monkeypatch.setattr(Path, "read_bytes", read_bytes)


def test_transient_read_error_never_overwrites_the_store(tmp_path, monkeypatch):
    t = track()
    review.add(tmp_path, t, "L", "n", [cand()])
    review.set_choice(tmp_path, t, "abcdefghijk")
    path = tmp_path / review.FILE
    original = path.read_bytes()
    flaky_read(monkeypatch)
    with pytest.raises(review.StoreError):
        review.add(tmp_path, track("Outra"), "L", "n", [cand()])
    assert path.read_bytes() == original
    flaky_read(monkeypatch)
    with pytest.raises(review.StoreError):
        review.set_choice(tmp_path, track("Outra"), "abcdefghijk")
    assert path.read_bytes() == original
    flaky_read(monkeypatch)
    assert review.entries(tmp_path) == []  # a visão só de leitura mostra vazio
    assert review.choice(tmp_path, t) == "abcdefghijk"  # o erro passou: tudo continua lá
    assert len(review.entries(tmp_path)) == 1


def test_failing_to_set_a_corrupt_file_aside_does_not_overwrite_it(tmp_path, monkeypatch):
    path = tmp_path / review.FILE
    path.write_text("{quebrado", encoding="utf-8")

    def refuse(*a, **kw):
        raise PermissionError("sem permissão")

    monkeypatch.setattr(review.os, "replace", refuse)
    with pytest.raises(review.StoreError):
        review.add(tmp_path, track(), "L", "n", [cand()])
    assert review.entries(tmp_path) == []
    assert path.read_text(encoding="utf-8") == "{quebrado"


def test_dropping_invalid_entries_keeps_a_copy_first(tmp_path):
    review.add(tmp_path, track(), "L", "n", [cand()])
    path = tmp_path / review.FILE
    data = json.loads(path.read_text(encoding="utf-8"))
    data["items"]["lixo"] = {"sem": "formato"}
    path.write_text(json.dumps(data), encoding="utf-8")
    original = path.read_bytes()
    review.add(tmp_path, track("Outra"), "L", "n", [cand()])
    [copy] = list(tmp_path.glob(".trackport-review.backup-*.json"))
    assert copy.read_bytes() == original
    assert "lixo" not in json.loads(path.read_text(encoding="utf-8"))["items"]


def test_newer_version_is_never_written(tmp_path):
    path = tmp_path / review.FILE
    path.write_text(json.dumps({"version": 2, "items": {}, "choices": {}, "novo": True}), encoding="utf-8")
    original = path.read_bytes()
    with pytest.raises(review.StoreError):
        review.add(tmp_path, track(), "L", "n", [cand()])
    with pytest.raises(review.StoreError):
        review.set_choice(tmp_path, track(), "abcdefghijk")
    assert path.read_bytes() == original and review.entries(tmp_path) == []


# ───────────── a escolha não é código de identidade ─────────────


def test_chosen_video_is_not_an_identity_code_even_for_the_same_video(tmp_path, monkeypatch):
    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def download(self, urls):
            base = self.opts["outtmpl"].replace("%%", "%").removesuffix(".%(ext)s")
            Path(base + ".mp3").write_bytes(b"MP3 " + urls[0].encode())

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    e = Env(tmp_path)
    e.queue._download = downloader.download
    e.playlist("Lista A")
    one = track("Um", spotify_id="s1")
    two = track("Dois", spotify_id="s2")
    pids = [e.pend(one), e.pend(two)]
    for pid in pids:
        assert e.queue.choose(pid, "aaaaaaaaaaa") == "queued"
    assert e.queue.wait_idle(10)
    e.queue.close()
    files = sorted(library.all_songs_dir(e.root).glob("*.mp3"))
    assert len(files) == 2  # duas músicas diferentes, mesmo vídeo escolhido
    for f in files:
        assert not ID3(f).getall("TXXX:TRACKPORT_VIDEO")
    assert review.entries(e.root) == []
    assert review.choice(e.root, one) == review.choice(e.root, two) == "aaaaaaaaaaa"


# ───────────── resolver: só OK guarda a escolha; playlist pelo nome da pasta ─────────────


def test_skipped_does_not_store_the_choice(env):
    env.playlist("Lista A")
    pid = env.pend()
    lib = library.all_songs_dir(env.root)
    lib.mkdir(parents=True, exist_ok=True)

    def kept(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        return downloader.SKIPPED, name or "Art - Faixa"

    (lib / "Art - Faixa.mp3").write_bytes(b"x")
    env.queue._download = kept
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    assert review.choice(env.root, track()) is None


def test_playlist_folder_named_like_the_library_folder_is_resolved(env):
    folder = env.root / "Todas as músicas (playlist)"
    folder.mkdir()
    pid = env.pend(playlists=("Todas as músicas (playlist)",))
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    assert (folder / "Art - Faixa.mp3").is_file()
    assert not (env.root / "Todas as músicas (playlist) (playlist)").exists()


# ───────────── trava por pasta de playlist ─────────────


def test_playlist_lock_is_reentrant_serializes_and_does_not_grow(tmp_path):
    folder = tmp_path / "Lista"
    with library.playlist_lock(folder), library.playlist_lock(folder):
        assert library.playlist_lock_users(folder) == 2
    assert library.playlist_lock_users(folder) == 0
    inside = []
    gate = threading.Event()

    def other():
        with library.playlist_lock(folder):
            inside.append("outra")

    with library.playlist_lock(folder):
        t = threading.Thread(target=other, daemon=True)
        t.start()
        assert wait(lambda: library.playlist_lock_users(folder) == 2)
        assert inside == []  # a outra thread espera
        gate.set()
    t.join(5)
    assert inside == ["outra"] and library.playlist_lock_users(folder) == 0


# ───────────── eventos: só o progresso, sem a lista inteira ─────────────


def test_progress_is_a_light_event_without_options(env):
    env.playlist("Lista A")
    env.gate = threading.Event()
    pid = env.pend()
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert wait(lambda: any(e == "review_progress" for e, _ in env.events))
    light = [d for e, d in env.events if e == "review_progress"]
    assert all(set(d) == {"type", "id", "state", "progress", "error"} for d in light)
    assert light[0]["id"] == pid and light[0]["state"] == "downloading" and light[0]["progress"] == 0.5
    full = [d for e, d in env.events if e == "review"]
    env.gate.set()
    assert env.queue.wait_idle(5)
    assert all("options" in i for d in full for i in d["items"])


# ───────────── playlist acrescentada durante o download ─────────────


def test_playlist_added_while_downloading_gets_the_song_too(env):
    a, b = env.playlist("Lista A"), env.playlist("Lista B")
    pid = env.pend()
    t = track()
    real = env.download

    def download_and_join(*args, **kw):
        # outra lista, com a mesma música, chega à pendência enquanto o download acontece
        review.add(env.root, t, "Lista B", "Art - Faixa", [cand("aaaaaaaaaaa")])
        return real(*args, **kw)

    env.queue._download = download_and_join
    env.queue.choose(pid, "aaaaaaaaaaa")
    assert env.queue.wait_idle(5)
    assert listed_in(a) == ["Art - Faixa.mp3"] and listed_in(b) == ["Art - Faixa.mp3"]
    assert (b / "Art - Faixa.mp3").is_file()
    assert review.entries(env.root) == []


def test_playlist_added_right_before_the_removal_is_handled_in_another_round(env):
    a, b = env.playlist("Lista A"), env.playlist("Lista B")
    pid = env.pend()
    t = track()
    real_remove = review.remove_if_playlists
    calls = []

    def late_join(root, item_id, playlists):
        calls.append(list(playlists))
        if len(calls) == 1:  # entre a última leitura e a retirada
            review.add(root, t, "Lista B", "Art - Faixa", [cand("aaaaaaaaaaa")])
        return real_remove(root, item_id, playlists)

    review.remove_if_playlists = late_join
    try:
        env.queue.choose(pid, "aaaaaaaaaaa")
        assert env.queue.wait_idle(5)
    finally:
        review.remove_if_playlists = real_remove
    assert calls == [["Lista A"], ["Lista A", "Lista B"]]
    assert listed_in(b) == ["Art - Faixa.mp3"] and listed_in(a) == ["Art - Faixa.mp3"]
    assert review.entries(env.root) == []


def test_remove_if_playlists_only_removes_an_unchanged_item(tmp_path):
    t = track()
    review.add(tmp_path, t, "A", "s", [cand()])
    pid = review.track_key(t)
    assert review.remove_if_playlists(tmp_path, pid, ["A", "B"]) is False
    review.add(tmp_path, t, "B", "s", [cand()])
    assert review.remove_if_playlists(tmp_path, pid, ["A"]) is False
    assert review.entries(tmp_path) != []
    assert review.remove_if_playlists(tmp_path, pid, ["A", "B"]) is True
    assert review.entries(tmp_path) == []
    assert review.remove_if_playlists(tmp_path, pid, ["A", "B"]) is False


# ───────────── SoundCloud: escolhas com o serviço, e as de antes ─────────────

SC_PATH = "tv-fm/teku-ising-shirako-takamoto-tributo"


def test_soundcloud_choice_is_saved_with_its_service(tmp_path):
    t = track()
    review.set_choice(tmp_path, t, SC_PATH)
    saved = json.loads((tmp_path / review.FILE).read_text(encoding="utf-8"))["choices"][review.track_key(t)]
    assert saved["video_id"] == SC_PATH and saved["service"] == "soundcloud"
    assert review.choice(tmp_path, t) == SC_PATH
    assert review.with_choice(t, review.choices(tmp_path)).audio_id == SC_PATH
    review.set_choice(tmp_path, t, "abcdefghijk")
    saved = json.loads((tmp_path / review.FILE).read_text(encoding="utf-8"))["choices"][review.track_key(t)]
    assert saved["service"] == "youtube_music"
    review.set_choice(tmp_path, t, "tv-fm/sets")  # não é de nenhum serviço: nada muda
    assert review.choice(tmp_path, t) == "abcdefghijk"


def test_old_choices_with_only_the_youtube_id_still_count(tmp_path):
    t = track()
    old = {
        "version": 1,
        "items": {},
        "choices": {review.track_key(t): {"video_id": "abcdefghijk", "at": 1.0}},
    }
    (tmp_path / review.FILE).write_text(json.dumps(old), encoding="utf-8")
    assert review.choice(tmp_path, t) == "abcdefghijk"
    assert review.with_choice(t, review.choices(tmp_path)).audio_id == "abcdefghijk"


@pytest.mark.parametrize(
    ("service", "video"),
    [
        (None, SC_PATH),  # sem serviço vale o YouTube Music, e o caminho não é dele
        ("youtube_music", SC_PATH),
        ("soundcloud", "abcdefghijk"),
        ("tidal", "abcdefghijk"),
        ("soundcloud", "tv-fm/sets"),
        ("soundcloud", "https://soundcloud.com/tv-fm/x"),
    ],
)
def test_saved_choice_whose_service_does_not_match_the_id_is_ignored(tmp_path, service, video):
    t = track()
    entry = {"video_id": video, "at": 1.0}
    if service is not None:
        entry["service"] = service
    data = {"version": 1, "items": {}, "choices": {review.track_key(t): entry}}
    (tmp_path / review.FILE).write_text(json.dumps(data), encoding="utf-8")
    assert review.choice(tmp_path, t) is None and review.choices(tmp_path) == {}


def test_view_says_the_service_of_each_option(tmp_path):
    t = track()
    sound = cand(SC_PATH, service="soundcloud", reasons=["artist"])
    review.add(tmp_path, t, "L", "n", [cand("abcdefghijk"), sound])
    queue = review.ReviewQueue(lambda: tmp_path, lambda: "0", lambda *a, **k: None, lambda e, d: None)
    try:
        [item] = queue.items()
    finally:
        queue.close()
    assert [(o["video_id"], o["service"]) for o in item["options"]] == [
        ("abcdefghijk", "youtube_music"),
        (SC_PATH, "soundcloud"),
    ]


def test_add_without_options_keeps_the_ones_there_were(tmp_path):
    t = track()
    review.add(tmp_path, t, "L", "n", [cand("abcdefghijk")])
    review.add(tmp_path, t, "Outra", "n", None)  # "Escolher o áudio" de uma não encontrada
    [entry] = review.entries(tmp_path)
    assert [o["video_id"] for o in entry["options"]] == ["abcdefghijk"]
    assert entry["playlists"] == ["L", "Outra"]
    fresh = track("Nova")
    review.add(tmp_path, fresh, "L", "m", None)
    assert review.get(tmp_path, review.track_key(fresh))["options"] == []


def test_failed_track_uses_the_saved_track_or_falls_back_to_title_and_artist():
    t = track(spotify_id="4uLU6hMCjMI75M1A2tKUQC", source="spotify", source_id="4uLU6hMCjMI75M1A2tKUQC")
    saved = review.saved_track(t)
    assert "audio_id" not in saved
    back = review.failed_track({"title": "x", "artist": "y", "track": saved})
    assert review.track_key(back) == review.track_key(t) and back.duration == 100
    hostile = {**saved, "cover_url": "https://evil.com/x.jpg", "audio_id": SC_PATH}
    back = review.failed_track({"track": hostile})
    assert back.cover_url == "" and back.audio_id == ""
    old = review.failed_track({"title": "Música", "artist": "A, B", "status": "not_found"})
    assert (old.title, old.artists) == ("Música", ["A", "B"])
    junk = review.failed_track({"title": "Música", "artist": "A", "track": {"title": 5}})
    assert (junk.title, junk.artists) == ("Música", ["A"])


def test_choosing_a_soundcloud_track_downloads_it_and_saves_the_choice(env):
    env.playlist("Lista A")
    pid = env.pend()
    assert env.queue.choose(pid, SC_PATH) == "queued"
    assert env.queue.wait_idle(5)
    assert env.calls == [(SC_PATH, "Faixa")]
    assert review.entries(env.root) == []
    assert review.choice(env.root, track()) == SC_PATH  # a próxima atualização não marca como não encontrada


def test_chosen_preview_keeps_the_pending_with_a_short_message(env):
    env.playlist("Lista A")
    pid = env.pend()

    def preview(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        raise downloader.PreviewOnly

    env.queue._download = preview
    env.queue.choose(pid, SC_PATH)
    assert env.queue.wait_idle(5)
    [entry] = review.entries(env.root)
    assert entry["error"] == review.MSG_PREVIEW and review.choice(env.root, track()) is None
