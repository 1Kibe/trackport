"""Excluir playlist: o que vai para a Lixeira e o que fica, a conferência na hora de confirmar, as travas e a
marca de exclusão. Nenhum teste usa a Lixeira de verdade nem a biblioteca real: a Lixeira é uma pasta
temporária e o sistema é simulado."""

from __future__ import annotations

import json
import os
import shutil
import threading
import time
import unicodedata
from pathlib import Path

import pytest
from mutagen.id3 import ID3, TIT2, TPE1, TXXX

from test_trash import FakeBin, FakeSystem
from trackport import deletion, downloader, identity, library, review, songlock, swap, trash, userdata
from trackport.models import Track

AUDIO = b"\xff\xfb\x90\x64" + b"\x00" * 400


class Lab:
    """Biblioteca temporária: "Todas as músicas", a playlist a excluir e as outras."""

    def __init__(self, tmp_path: Path) -> None:
        self.root = tmp_path / "TrackPort"
        self.lib = library.all_songs_dir(self.root)
        self.lib.mkdir(parents=True)
        self.bin = FakeBin(tmp_path / "lixeira")
        self.marks = deletion.Marks()

    def song(self, name: str, *, audio: bytes = AUDIO, code: str = "", artist: str = "Art") -> Path:
        """Uma música em "Todas as músicas" (`name` sem .mp3)."""
        path = self.lib / f"{name}.mp3"
        write(path, audio, code, artist)
        return path

    def playlist(self, name: str, *songs: str, copies: bool = False) -> Path:
        folder = self.root / name
        folder.mkdir(parents=True, exist_ok=True)
        for s in songs:
            src = self.lib / f"{s}.mp3"
            (shutil.copy2 if copies else os.link)(src, folder / src.name)
        (folder / f"{name}.m3u8").write_text(
            "#EXTM3U\n" + "\n".join(f"{s}.mp3" for s in songs), encoding="utf-8"
        )
        library.write_meta(folder, source="", name=name, files=list(songs), failed=[], truncated=False)
        return folder

    def trash(self, send=None) -> trash.Trash:
        return trash.Trash(self.root, send=send or self.bin.move, system=FakeSystem())

    def plan(self, folder: Path) -> dict:
        return deletion.plan(self.root, folder)

    def delete(self, folder: Path, mode: str, stamp: str | None = None, **kw) -> dict:
        stamp = stamp if stamp is not None else self.plan(folder)["stamp"]
        kw.setdefault("bin", self.trash())
        kw.setdefault("marks", self.marks)
        return deletion.delete(self.root, folder, mode, stamp, **kw)

    def binned(self) -> list[str]:
        """Nomes do que está na Lixeira (pastas e arquivos de primeiro nível)."""
        if not self.bin.folder.exists():
            return []
        return sorted(p.name.split("-", 1)[1] for p in self.bin.folder.iterdir())


def write(path: Path, audio: bytes = AUDIO, code: str = "", artist: str = "Art") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(audio)
    tags = ID3()
    tags.add(TIT2(encoding=3, text=path.stem))
    tags.add(TPE1(encoding=3, text=[artist]))
    if code:
        tags.add(TXXX(encoding=3, desc=identity.SPOTIFY_TAG, text=code))
    tags.save(path)
    return path


@pytest.fixture
def lab(tmp_path):
    return Lab(tmp_path)


def names(items: list[dict]) -> list[str]:
    return sorted(i["name"] for i in items)


def stays(plan: dict) -> dict[str, str]:
    return {i["name"]: i["reason"] for i in plan["with_songs"]["stay"]}


# ───────────── o que a janela mostra ─────────────


def test_plan_counts_songs_and_other_files_and_shows_no_path(lab):
    lab.song("A - Um")
    lab.song("B - Dois")
    folder = lab.playlist("Minha", "A - Um", "B - Dois")
    (folder / "capa.jpg").write_bytes(b"jpg")
    (folder / "notas" / "x.txt").parent.mkdir()
    (folder / "notas" / "x.txt").write_text("x", encoding="utf-8")
    plan = lab.plan(folder)
    assert plan["name"] == "Minha"
    assert (plan["songs"], plan["others"], plan["to_library"], plan["different"]) == (2, 2, 0, 0)
    text = json.dumps(plan, ensure_ascii=False)
    assert str(lab.root) not in text and str(lab.root.parent) not in text
    assert plan["stamp"]


def test_song_only_in_the_playlist_is_counted_to_go_to_all_songs(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    write(folder / "Só - Aqui.mp3")
    plan = lab.plan(folder)
    assert plan["to_library"] == 1


def test_option_two_keeps_favorites_and_songs_of_other_playlists(lab):
    for n in ("A - Só aqui", "B - Em outra", "C - Favorita"):
        lab.song(n)
    folder = lab.playlist("Minha", "A - Só aqui", "B - Em outra", "C - Favorita")
    lab.playlist("Outra", "B - Em outra")
    userdata.set_favorite(lab.root, "C - Favorita.mp3", True)
    plan = lab.plan(folder)
    assert plan["with_songs"]["available"] is True
    assert names(plan["with_songs"]["go"]) == ["A - Só aqui"]
    assert stays(plan) == {"B - Em outra": deletion.OTHER_PLAYLIST, "C - Favorita": deletion.FAVORITE}


def test_same_song_by_name_without_case_or_accent_form(lab):
    lab.song("A - Canção")
    folder = lab.playlist("Minha", "A - Canção")
    other = lab.root / "Outra"
    other.mkdir()
    shutil.copy2(lab.lib / "A - Canção.mp3", other / unicodedata.normalize("NFD", "a - CANÇÃO.mp3"))
    assert stays(lab.plan(folder)) == {"A - Canção": deletion.OTHER_PLAYLIST}


def test_same_song_by_copy_in_another_playlist(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    lab.playlist("Outra", "A - Um", copies=True)
    assert stays(lab.plan(folder)) == {"A - Um": deletion.OTHER_PLAYLIST}


def test_same_song_by_hard_link_with_another_name(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    other = lab.root / "Outra"
    other.mkdir()
    os.link(lab.lib / "A - Um.mp3", other / "Outro nome.mp3")
    assert stays(lab.plan(folder)) == {"A - Um": deletion.OTHER_PLAYLIST}


def test_same_song_by_identity_code_with_another_name(lab):
    lab.song("A - Um", code="sp1")
    folder = lab.playlist("Minha", "A - Um")
    write(lab.root / "Outra" / "Artista - Um (ao vivo).mp3", b"\xff\xfb" + b"\x01" * 300, code="SP1")
    assert stays(lab.plan(folder)) == {"A - Um": deletion.OTHER_PLAYLIST}


def test_different_code_in_another_playlist_does_not_keep(lab):
    lab.song("A - Um", code="sp1")
    folder = lab.playlist("Minha", "A - Um")
    write(lab.root / "Outra" / "Outra música.mp3", code="sp2")
    assert names(lab.plan(folder)["with_songs"]["go"]) == ["A - Um"]


def test_different_audio_in_all_songs_stays_and_the_playlist_copy_goes_with_the_folder(lab):
    lab.song("A - Um", audio=AUDIO + b"versao-da-biblioteca")
    folder = lab.root / "Minha"
    write(folder / "A - Um.mp3", AUDIO + b"versao-da-playlist")
    plan = lab.plan(folder)
    assert plan["different"] == 1 and plan["to_library"] == 0
    assert stays(plan) == {"A - Um": deletion.DIFFERENT_AUDIO}
    before = (lab.lib / "A - Um.mp3").read_bytes()
    lab.delete(folder, deletion.SONGS)
    assert (lab.lib / "A - Um.mp3").read_bytes() == before
    assert lab.binned() == ["Minha"]


def test_lyrics_of_songs_that_go_are_counted(lab):
    lab.song("A - Um")
    (lab.lib / "A - Um.lrc").write_text("[00:01.00]la", encoding="utf-8")
    folder = lab.playlist("Minha", "A - Um")
    assert lab.plan(folder)["with_songs"]["lyrics"] == 1


def test_option_two_is_unavailable_when_favorites_cannot_be_read(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    (lab.root / userdata.FAVORITES_FILE).write_text("{não é json", encoding="utf-8")
    plan = lab.plan(folder)
    assert plan["with_songs"]["available"] is False and plan["with_songs"]["reason"]
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.SONGS, plan["stamp"])
    assert e.value.code == deletion.SONGS_UNAVAILABLE
    assert folder.exists() and lab.binned() == []


def test_option_two_is_unavailable_when_another_playlist_cannot_be_read(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    other = lab.playlist("Outra")
    real = deletion._list_mp3s

    def listing(path):
        if Path(path) == other:
            raise PermissionError("sem acesso")
        return real(path)

    monkeypatch.setattr(deletion, "_list_mp3s", listing)
    assert lab.plan(folder)["with_songs"]["available"] is False


def test_stamp_changes_when_the_folder_changes(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    first = lab.plan(folder)["stamp"]
    assert lab.plan(folder)["stamp"] == first
    (folder / "novo.txt").write_text("x", encoding="utf-8")
    assert lab.plan(folder)["stamp"] != first


# ───────────── excluir ─────────────


def test_only_the_playlist_goes_and_songs_stay_in_all_songs(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    write(folder / "Só - Aqui.mp3", AUDIO + b"so-aqui")
    result = lab.delete(folder, deletion.PLAYLIST)
    assert not folder.exists() and lab.binned() == ["Minha"]
    assert (lab.lib / "A - Um.mp3").exists()
    assert (lab.lib / "Só - Aqui.mp3").read_bytes().endswith(b"so-aqui")  # entrou em Todas as músicas
    assert result["to_library"] == 1 and result["trashed"] == [] and result["left"] == []


def test_playlist_and_its_own_songs_go_with_their_lyrics(lab):
    for n in ("A - Só aqui", "B - Em outra"):
        lab.song(n)
    (lab.lib / "A - Só aqui.lrc").write_text("[00:01.00]la", encoding="utf-8")
    folder = lab.playlist("Minha", "A - Só aqui", "B - Em outra")
    lab.playlist("Outra", "B - Em outra")
    result = lab.delete(folder, deletion.SONGS)
    assert result["trashed"] == ["A - Só aqui"] and result["lyrics"] == 1
    assert lab.binned() == ["A - Só aqui.lrc", "A - Só aqui.mp3", "Minha"]
    assert not (lab.lib / "A - Só aqui.mp3").exists()
    assert (lab.lib / "B - Em outra.mp3").exists() and (lab.root / "Outra" / "B - Em outra.mp3").exists()


def test_kept_song_only_in_the_playlist_goes_to_all_songs_in_option_two(lab):
    folder = lab.root / "Minha"
    write(folder / "C - Favorita.mp3")
    userdata.set_favorite(lab.root, "C - Favorita.mp3", True)
    lab.delete(folder, deletion.SONGS)
    assert (lab.lib / "C - Favorita.mp3").exists()


def test_a_change_after_the_window_opened_moves_nothing(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    stamp = lab.plan(folder)["stamp"]
    lab.song("B - Nova")
    os.link(lab.lib / "B - Nova.mp3", folder / "B - Nova.mp3")
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.PLAYLIST, stamp)
    assert e.value.code == deletion.PLAN_CHANGED
    assert e.value.plan is not None and e.value.plan["songs"] == 2
    assert folder.exists() and lab.binned() == []


def test_folder_that_cannot_go_removes_nothing_and_undoes_the_new_links(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    write(folder / "Só - Aqui.mp3", AUDIO + b"so-aqui")

    def refuse(path):
        raise OSError("em uso")

    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.PLAYLIST, bin=lab.trash(refuse))
    assert e.value.code == trash.FAILED
    assert (folder / "Só - Aqui.mp3").exists() and (folder / "A - Um.mp3").exists()
    assert not (lab.lib / "Só - Aqui.mp3").exists()  # o link novo saiu: tudo como antes
    assert (lab.lib / "A - Um.mp3").exists()


def test_trash_that_cannot_guarantee_a_song_refuses_before_moving_the_folder(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    real = trash._device

    def device(path):
        return real(path) + (1 if Path(path).parent == lab.lib and Path(path).suffix == ".mp3" else 0)

    monkeypatch.setattr(trash, "_device", device)
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.SONGS)
    assert e.value.code == trash.OTHER_DISK
    assert folder.exists() and lab.binned() == []


def test_a_song_that_fails_after_the_folder_stays_and_is_listed(lab):
    for n in ("A - Um", "B - Dois"):
        lab.song(n)
    folder = lab.playlist("Minha", "A - Um", "B - Dois")

    def picky(path):
        if Path(path).name == "B - Dois.mp3":
            raise OSError("em uso")
        lab.bin.move(path)

    result = lab.delete(folder, deletion.SONGS, bin=lab.trash(picky))
    assert result["trashed"] == ["A - Um"] and result["left"] == ["B - Dois"]
    assert (lab.lib / "B - Dois.mp3").exists() and not folder.exists()


def test_permanent_delete_by_the_system_is_undone(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    before = {p.name: p.read_bytes() for p in folder.iterdir()}
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.SONGS, bin=lab.trash(shutil.rmtree))
    assert e.value.code == trash.DELETED
    assert "pasta de segurança" not in e.value.message  # tudo voltou: nada ficou guardado
    assert {p.name: p.read_bytes() for p in folder.iterdir()} == before
    assert (lab.lib / "A - Um.mp3").exists()


def test_busy_refuses_and_the_mark_always_goes_away(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    seen = []

    def busy(wide):
        seen.append((wide, lab.marks.blocks(folder), lab.marks.wide()))
        return deletion.DeleteError("busy_download", "Espere o download terminar.")

    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.SONGS, busy=busy)
    assert e.value.code == "busy_download"
    assert seen == [(True, True, True)]  # a marca já valia quando a conferência rodou
    assert not lab.marks.active() and folder.exists()


def test_mark_goes_away_after_an_unexpected_error(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    monkeypatch.setattr(deletion, "survey", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    with pytest.raises(RuntimeError):
        lab.delete(folder, deletion.PLAYLIST, stamp="x")
    assert not lab.marks.active()


def test_song_in_use_refuses_without_moving_anything(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    key = swap._lock_keys(lab.lib, swap.track_from_file(lab.lib / "A - Um.mp3"), "A - Um.mp3")[0]
    held, release = threading.Event(), threading.Event()

    def hold():
        with songlock.hold(key):
            held.set()
            release.wait(5)

    t = threading.Thread(target=hold)
    t.start()
    held.wait(5)
    try:
        with pytest.raises(deletion.DeleteError) as e:
            lab.delete(folder, deletion.PLAYLIST, lock_wait=0.3)
        assert e.value.code == deletion.IN_USE
        assert folder.exists() and lab.binned() == []
    finally:
        release.set()
        t.join(5)


def test_only_one_deletion_at_a_time(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    other = lab.playlist("Outra", "A - Um")
    inside, release = threading.Event(), threading.Event()

    def slow(path):
        inside.set()
        release.wait(5)
        lab.bin.move(path)

    t = threading.Thread(target=lambda: lab.delete(folder, deletion.PLAYLIST, bin=lab.trash(slow)))
    t.start()
    inside.wait(5)
    try:
        with pytest.raises(deletion.DeleteError) as e:
            lab.delete(other, deletion.PLAYLIST)
        assert e.value.code == deletion.BUSY_DELETING
    finally:
        release.set()
        t.join(5)
    assert not folder.exists() and other.exists()


def test_pending_choice_leaves_only_this_playlist(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    lab.playlist("Outra", "A - Um")
    both = Track("Duas", ["Art"], spotify_id="s-both")
    only = Track("Uma", ["Art"], spotify_id="s-only")
    review.add(lab.root, both, "Minha", "Art - Duas", [])
    review.add(lab.root, both, "Outra", "Art - Duas", [])
    review.add(lab.root, only, "Minha", "Art - Uma", [])
    queue = review.ReviewQueue(
        lambda: lab.root, lambda: "0", lambda *a, **k: (downloader.FAILED, "x"), lambda *a: None
    )
    try:
        result = lab.delete(folder, deletion.PLAYLIST, queue=queue)
    finally:
        queue.close()
    left = {e["id"]: e["playlists"] for e in review.entries(lab.root)}
    assert left == {review.track_key(both): ["Outra"]}
    assert sorted(result["pending_gone"]) == sorted([review.track_key(both), review.track_key(only)])


def test_restored_playlist_does_not_replace_a_different_file_in_all_songs(lab):
    lab.song("A - Um", audio=AUDIO + b"original")
    folder = lab.playlist("Minha", "A - Um")
    lab.delete(folder, deletion.SONGS)
    assert not (lab.lib / "A - Um.mp3").exists()
    write(lab.lib / "A - Um.mp3", AUDIO + b"baixada-de-novo")  # a pessoa baixou de novo, outro áudio
    for p in lab.bin.folder.iterdir():  # a pessoa restaura a playlist da Lixeira
        if p.name.endswith("-Minha"):
            os.rename(p, folder)
    library.sync(lab.root)
    assert (lab.lib / "A - Um.mp3").read_bytes().endswith(b"baixada-de-novo")
    assert (folder / "A - Um.mp3").read_bytes().endswith(b"original")


def test_folder_outside_the_library_or_a_link_is_refused(lab, tmp_path):
    outside = tmp_path / "fora"
    outside.mkdir()
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(outside, deletion.PLAYLIST, stamp="x")
    assert e.value.code == deletion.NOT_FOUND
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(lab.lib, deletion.PLAYLIST, stamp="x")
    assert e.value.code == deletion.NOT_FOUND
    assert outside.exists() and lab.lib.exists()


# ───────────── a marca de exclusão ─────────────


def test_marks_block_the_folder_and_wide_blocks_everything(tmp_path):
    marks = deletion.Marks()
    a, b = tmp_path / "A", tmp_path / "B"
    with marks.hold(a):
        assert marks.blocks(a) and marks.blocks(tmp_path / "a") and not marks.blocks(b)
        assert marks.active() and not marks.wide()
    with marks.hold(a, wide=True):
        assert marks.wide()
    assert not marks.active() and not marks.wide()


def test_waiting_for_a_wide_mark_ends_when_it_goes_away(tmp_path):
    marks = deletion.Marks()
    done = threading.Event()
    with marks.hold(tmp_path / "A", wide=True):
        t = threading.Thread(target=lambda: (marks.wait_wide(lambda: False), done.set()))
        t.start()
        time.sleep(0.2)
        assert not done.is_set()
    t.join(5)
    assert done.is_set()


def test_waiting_stops_when_cancelled(tmp_path):
    marks = deletion.Marks()
    with marks.hold(tmp_path / "A"), pytest.raises(downloader.Cancelled):
        marks.wait_folder(tmp_path / "A", lambda: True, poll=0.01)


def test_recovery_never_runs_in_the_middle_of_a_deletion(lab):
    # os links de segurança de uma exclusão em andamento não são sobras: a recuperação espera ela acabar
    lab.song("Um")
    folder = lab.playlist("Minha", "Um")
    done = threading.Event()
    seen: list[bool] = []

    def busy(wide):
        threading.Thread(target=lambda: (deletion.recover(lab.trash()), done.set()), daemon=True).start()
        seen.append(done.wait(0.3))
        return None

    lab.delete(folder, deletion.PLAYLIST, busy=busy)
    assert seen == [False]
    assert done.wait(5)


# ───────────── ao mesmo tempo que outras ações ─────────────


def test_a_busy_song_stays_in_the_other_playlist_until_the_next_update(lab):
    lab.song("A - Um")
    other = lab.playlist("Outra", "A - Um")
    key = swap._lock_keys(lab.lib, None, "A - Um.mp3")[0]
    with songlock.hold(key):
        assert library.remove_from_playlist(other, lab.root, ["A - Um"]) == 0
    assert (other / "A - Um.mp3").exists()
    assert library.remove_from_playlist(other, lab.root, ["A - Um"]) == 1
    assert not (other / "A - Um.mp3").exists() and (lab.lib / "A - Um.mp3").exists()


def test_updating_another_playlist_during_the_send_does_not_look_like_a_permanent_delete(lab):
    # a outra playlist tira a mesma música no meio do envio: o link a menos não pode parecer "apagado de vez"
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    other = lab.playlist("Outra", "A - Um")
    removed: list[int] = []

    def send(path):
        update = threading.Thread(
            target=lambda: removed.append(library.remove_from_playlist(other, lab.root, ["A - Um"]))
        )
        update.start()
        update.join(5)
        lab.bin.move(path)

    result = lab.delete(folder, deletion.PLAYLIST, bin=lab.trash(send))
    assert result["name"] == "Minha"
    assert removed == [0]
    assert not folder.exists() and lab.binned() == ["Minha"]
    assert (other / "A - Um.mp3").exists()


def test_a_song_made_favorite_during_the_deletion_stays(lab):
    for n in ("A - Um", "B - Dois"):
        lab.song(n)
    folder = lab.playlist("Minha", "A - Um", "B - Dois")

    def send(path):
        lab.bin.move(path)
        if Path(path) == folder:
            userdata.set_favorite(lab.root, "A - Um.mp3", True)

    result = lab.delete(folder, deletion.SONGS, bin=lab.trash(send))
    assert result["trashed"] == ["B - Dois"] and result["left"] == []
    assert (lab.lib / "A - Um.mp3").exists() and not (lab.lib / "B - Dois.mp3").exists()


def test_a_song_added_to_another_playlist_during_the_deletion_stays(lab):
    for n in ("A - Um", "B - Dois"):
        lab.song(n)
    folder = lab.playlist("Minha", "A - Um", "B - Dois")

    def send(path):
        lab.bin.move(path)
        if Path(path) == folder:
            lab.playlist("Nova", "B - Dois")

    result = lab.delete(folder, deletion.SONGS, bin=lab.trash(send))
    assert result["trashed"] == ["A - Um"]
    assert (lab.lib / "B - Dois.mp3").exists()


def test_nothing_more_goes_when_the_favorites_stop_being_readable_during_the_deletion(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")

    def send(path):
        lab.bin.move(path)
        if Path(path) == folder:
            (lab.root / userdata.FAVORITES_FILE).write_bytes(b"\xff\xfe nao e json")

    result = lab.delete(folder, deletion.SONGS, bin=lab.trash(send))
    assert result["trashed"] == []
    assert (lab.lib / "A - Um.mp3").exists() and not folder.exists()


def test_permanent_delete_that_could_not_fully_come_back_says_where_the_rest_is(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    (folder / "capa.jpg").write_bytes(b"capa")  # só existe aqui

    def nuke_and_take_the_place(path):
        shutil.rmtree(path)
        Path(path).mkdir()
        (Path(path) / "capa.jpg").write_bytes(b"outra")  # outro arquivo ocupa o lugar: este não volta

    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.PLAYLIST, bin=lab.trash(nuke_and_take_the_place))
    assert e.value.code == trash.DELETED
    assert "pasta de segurança" in e.value.message
    safety = lab.root / trash.SAFETY_DIR
    assert [p.read_bytes() for p in safety.rglob("0*") if p.is_file()] == [b"capa"]
    assert (folder / "capa.jpg").read_bytes() == b"outra" and (lab.lib / "A - Um.mp3").exists()


# ───────────── erros inesperados ─────────────


def test_playlists_that_cannot_be_read_after_the_folder_went_send_nothing_more(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    pending: list[str] = []
    monkeypatch.setattr(deletion, "_leave_pending", lambda root, f, queue: pending.append(f.name) or set())

    def fail(root):
        raise OSError("sem leitura")

    def send(path):
        lab.bin.move(path)
        if Path(path) == folder:
            monkeypatch.setattr(library, "playlist_dirs", fail)

    result = lab.delete(folder, deletion.SONGS, bin=lab.trash(send))
    assert result["trashed"] == [] and result["left"] == ["A - Um"]
    assert (lab.lib / "A - Um.mp3").exists() and not folder.exists()
    assert pending == ["Minha"]


def test_an_unexpected_error_on_a_song_keeps_it_and_the_next_ones(lab, monkeypatch):
    for n in ("A - Um", "B - Dois"):
        lab.song(n)
    folder = lab.playlist("Minha", "A - Um", "B - Dois")
    real = trash.Trash._check_one

    def check_one(self, item):
        if not folder.exists() and Path(item).parent == lab.lib:
            raise RuntimeError("erro do sistema")
        return real(self, item)

    monkeypatch.setattr(trash.Trash, "_check_one", check_one)
    result = lab.delete(folder, deletion.SONGS)
    assert result["trashed"] == [] and result["left"] == ["A - Um", "B - Dois"]
    assert (lab.lib / "A - Um.mp3").exists() and (lab.lib / "B - Dois.mp3").exists()
    assert not folder.exists()


def test_an_unexpected_error_before_the_folder_goes_undoes_the_new_links(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    write(folder / "Só - Aqui.mp3")
    real = trash.Trash._check_one
    seen: list[Path] = []

    def check_one(self, item):
        seen.append(Path(item))
        if seen.count(folder) == 2:  # a conferência de dentro do envio
            raise RuntimeError("erro do sistema")
        return real(self, item)

    monkeypatch.setattr(trash.Trash, "_check_one", check_one)
    with pytest.raises(deletion.DeleteError) as e:
        lab.delete(folder, deletion.PLAYLIST)
    assert e.value.code == trash.FAILED
    assert (folder / "Só - Aqui.mp3").exists() and not (lab.lib / "Só - Aqui.mp3").exists()


def test_pending_choices_that_cannot_be_read_do_not_break_the_deletion(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")

    def fail(root, name):
        raise OSError("sem leitura")

    monkeypatch.setattr(review, "in_playlist", fail)
    result = lab.delete(folder, deletion.PLAYLIST, queue=object())
    assert result["pending_gone"] == [] and not folder.exists()


def test_songs_only_in_the_playlist_are_listed_apart_from_those_leaving_all_songs(lab):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    write(folder / "Só - Aqui.mp3")
    plan = lab.plan(folder)
    assert names(plan["with_songs"]["go"]) == ["A - Um"]
    assert names(plan["with_songs"]["with_folder"]) == ["Só - Aqui"]


@pytest.mark.skipif(os.name != "nt", reason="junção só existe no Windows")
def test_a_junction_inside_the_playlist_is_not_walked_and_the_trash_refuses_it(lab):
    import _winapi

    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")
    junction = folder / "volta"
    _winapi.CreateJunction(str(folder), str(junction))
    try:
        assert lab.plan(folder)["others"] == 1
        with pytest.raises(trash.TrashError) as e:
            lab.trash().check([folder])
        assert e.value.code == trash.LINK
    finally:
        os.rmdir(junction)


def test_an_unexpected_error_after_the_folder_went_resolves_the_safety_links(lab, monkeypatch):
    lab.song("A - Um")
    folder = lab.playlist("Minha", "A - Um")

    def broken(self, *args):
        raise RuntimeError("erro inesperado")

    monkeypatch.setattr(trash.Trash, "_verify", broken)
    result = lab.delete(folder, deletion.SONGS)
    assert result["trashed"] == [] and result["left"] == ["A - Um"]
    assert lab.binned() == ["Minha"] and (lab.lib / "A - Um.mp3").exists()
    assert not (lab.root / trash.SAFETY_DIR).exists()
