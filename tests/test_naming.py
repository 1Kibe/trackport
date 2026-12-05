"""Identidade das gravações, escolha de nomes, trava por música e publicação sem sobrescrever."""

from __future__ import annotations

import os
import threading
import time
import unicodedata
from pathlib import Path

import pytest
from mutagen.id3 import ID3

from test_duplicates import ARTIST, WAIT, join, movement, old_mp3, spawn, track
from trackport import downloader, identity, library, naming, songlock, tagger
from trackport.models import Collection, Track
from trackport.utils import publish_new, safe_name


def tagged(path: Path, t: Track) -> Path:
    """MP3 novo: título, artista e as tags de identidade."""
    old_mp3(path, t.title, t.artist)
    tags = ID3(path)
    identity.write_identity(tags, t)
    tags.save(path)
    return path


# ───────────── tags de identidade ─────────────


def test_tag_mp3_writes_identity(tmp_path, monkeypatch):
    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    path = tmp_path / "a.mp3"
    path.write_bytes(b"x")
    tagger.tag_mp3(path, track(sid="sp1", dur=200, isrc="BR1", vid="yt1"))
    tags = ID3(path)
    got = {d: str(tags[f"TXXX:{d}"]) for d in (identity.SPOTIFY_TAG, identity.ISRC_TAG, identity.VIDEO_TAG)}
    assert got == {"TRACKPORT_SPOTIFY": "sp1", "TRACKPORT_ISRC": "BR1", "TRACKPORT_VIDEO": "yt1"}
    assert str(tags["TXXX:TRACKPORT_DURATION"]) == "200"
    tagger.tag_mp3(path, track())  # sem códigos nem duração: nenhuma tag vazia
    assert not [k for k in ID3(path) if k.startswith("TXXX:TRACKPORT")]


# ───────────── same_recording ─────────────


def test_same_recording_rules(tmp_path):
    path = tagged(tmp_path / "a.mp3", track(sid="s1", dur=252, isrc="I1"))
    same = identity.same_recording
    assert same(path, track(sid="s1", dur=999))  # código igual: mesma, mesmo com durações enormes
    assert same(path, track(sid="s2", dur=252, isrc="I1"))  # outro id do Spotify, mesmo ISRC
    assert same(path, track(sid="s2", dur=257))  # sem código igual, até 5 s de diferença
    assert not same(path, track(sid="s2", dur=258))  # mais de 5 s: outra gravação
    assert same(path, track(sid="s2"))  # duração desconhecida: não dá para provar que é outra
    assert not same(path, track("Outro", sid="s2", dur=252))  # título inteiro diferente
    assert not same(path, track(artist="Outra Pessoa", sid="s2", dur=252))
    assert same(path, Track("t", ["a"], duration=252))  # caixa não conta


def test_codes_alone_that_differ_prove_nothing(tmp_path):
    path = tagged(tmp_path / "a.mp3", track(sid="single", dur=252, isrc="I1"))
    assert identity.same_recording(path, track(sid="album", dur=253, isrc="I2"))


def test_same_recording_old_files(tmp_path):
    t = track(sid="s1", dur=252)
    assert identity.same_recording(old_mp3(tmp_path / "a.mp3"), t)  # sem nenhuma tag
    assert identity.same_recording(old_mp3(tmp_path / "b.mp3", "T", "A"), t)  # só título e artista
    (tmp_path / "c.mp3").write_bytes(b"ID3\x04\x00\x00\x00\x00\x00\x10lixo")  # tags ilegíveis
    assert identity.same_recording(tmp_path / "c.mp3", t)
    assert not identity.same_recording(old_mp3(tmp_path / "d.mp3", "Outro", "A"), t)
    assert not identity.same_recording(tmp_path / "falta.mp3", t)


def test_same_recording_ignores_symlinks(tmp_path):
    real = old_mp3(tmp_path / "real.mp3", "T", "A")
    link = tmp_path / "link.mp3"
    try:
        link.symlink_to(real)
    except OSError:
        pytest.skip("sem permissão para links simbólicos")
    assert not identity.same_recording(link, track())


def test_same_track():
    st = identity.same_track
    assert st(track(sid="a", dur=100), track(sid="a", dur=999))
    assert st(track(sid="a", dur=100), track(sid="b", dur=104))
    assert not st(track(sid="a", dur=100), track(sid="b", dur=106))
    assert st(track(dur=100), track(dur=0))
    assert not st(track("X"), track("Y"))


# ───────────── nomes ─────────────


def test_short_names_are_the_ones_from_before():
    assert naming.base_name(track("Clair de lune", "Debussy")) == "Debussy - Clair de lune"
    assert downloader.file_name(Track("a/b", ["x:y"])) == safe_name("x:y - a/b") == "x_y - a_b"
    assert naming.base_name(Track("T", ["A", "B"])) == "A, B - T"


def test_long_names_end_with_a_code_inside_the_limit():
    a, b = movement("I. Allegro"), movement("II. Adagio")
    na, nb = naming.base_name(a), naming.base_name(b)
    assert na != nb and len(na) <= 120 and len(nb) <= 120
    assert na.endswith("]") and na[:90] == nb[:90]
    assert naming.base_name(a) == na  # estável
    assert naming.legacy_name(a) == naming.legacy_name(b) == safe_name(f"{a.artist} - {a.title}")


def test_alternative_names_stay_inside_the_limit_and_are_safe():
    t = movement("I. Allegro")
    t.duration = 252
    for name in naming._options(t).names:
        assert len(name) <= 120 and name == safe_name(name)
    assert naming._options(track("T", dur=252)).names[1] == "A - T (4m12s)"
    assert naming._options(track("T", dur=305)).names[1] == "A - T (5m05s)"


def test_choose_name_free_existing_and_other_recording(tmp_path):
    lib = tmp_path / "lib"
    lib.mkdir()
    r1, r2 = track(sid="a", dur=252), track(sid="b", dur=330)
    assert naming.choose_name(lib, r1) == ("A - T", False)
    tagged(lib / "A - T.mp3", r1)
    assert naming.choose_name(lib, r1) == ("A - T", True)
    assert naming.choose_name(lib, r2) == ("A - T (5m30s)", False)
    tagged(lib / "A - T (5m30s).mp3", r2)
    assert naming.choose_name(lib, r2) == ("A - T (5m30s)", True)
    tagged(lib / "A - T (8m20s).mp3", track(sid="d", dur=480))  # o nome com a duração também é de outra
    assert naming.choose_name(lib, track(sid="c", dur=500)) == (
        naming._options(track(sid="c", dur=500)).names[2],
        False,
    )
    assert naming.choose_name(lib, track(sid="c", dur=500))[0].startswith("A - T [")


def exact_names(monkeypatch) -> None:
    """Um disco que diferencia maiúsculas e acentos (como o do Linux), mesmo no Windows e no macOS."""

    def lexists(path):
        folder, name = os.path.split(os.fspath(path))
        return os.path.isdir(folder) and name in os.listdir(folder)

    monkeypatch.setattr(os.path, "lexists", lexists)


NFD = unicodedata.normalize("NFD", "Zé - Café")  # como o macOS pode gravar


@pytest.mark.parametrize("exact", [False, True], ids=["disco do sistema", "disco que diferencia"])
@pytest.mark.parametrize("stored", ["Zé - Café", "ZÉ - CAFÉ", NFD], ids=["igual", "maiúsculas", "NFD"])
def test_choose_name_is_case_and_unicode_insensitive(tmp_path, monkeypatch, stored, exact):
    if exact:
        exact_names(monkeypatch)
    lib = tmp_path / "lib"
    tagged(lib / f"{stored}.mp3", track("Café", "Zé"))
    for wanted in (track("Café", "Zé"), track("CAFÉ", "ZÉ")):
        name, exists = naming.choose_name(lib, wanted)
        assert exists and (lib / f"{name}.mp3").is_file()
        if exact:  # o nome é o que está no disco: quem abrir o arquivo com ele precisa achá-lo
            assert name == stored
    assert naming.name_key("Zé - Café") == naming.name_key(NFD)


def test_the_exact_name_wins_and_names_of_other_recordings_stay_apart(tmp_path, monkeypatch):
    exact_names(monkeypatch)
    lib = tmp_path / "lib"
    tagged(lib / "ZÉ - CAFÉ.mp3", track("Café", "Zé", sid="outra", dur=300))
    wanted = track("Café", "Zé", sid="esta", dur=100)
    assert naming.choose_name(lib, wanted) == (
        "Zé - Café (1m40s)",
        False,
    )  # não disputa o nome com outra gravação
    listed = [*os.listdir(lib), "Zé - Café.mp3"]  # no Linux, os dois nomes podem existir juntos
    monkeypatch.setattr(os.path, "lexists", lambda p: os.path.basename(p) in listed)
    monkeypatch.setattr(
        identity, "recording_match", lambda p, *a, **k: identity.STRONG if p.stem == "Zé - Café" else 0
    )
    assert naming.choose_name(lib, wanted) == ("Zé - Café", True)


def test_only_real_mp3_names_count_as_the_same_name(tmp_path, monkeypatch):
    exact_names(monkeypatch)
    lib = tmp_path / "lib"
    tagged(lib / "ZÉ - CAFÉ.MP3", track("Café", "Zé"))  # o resto do programa só lê ".mp3"
    (lib / "ZÉ - CAFÉ.mp3.part").write_bytes(b"x")
    assert naming.choose_name(lib, track("Café", "Zé")) == ("Zé - Café", False)


@pytest.mark.parametrize("stored", ["ZÉ - CAFÉ", NFD], ids=["maiúsculas", "NFD"])
@pytest.mark.parametrize("place", ["biblioteca", "playlist antiga"])
def test_fetch_and_compare_agree_and_nothing_is_downloaded_again(tmp_path, monkeypatch, stored, place):
    exact_names(monkeypatch)
    lib, pl = library.all_songs_dir(tmp_path), library.playlist_dir(tmp_path, "Lista")
    t = track("Café", "Zé")
    tagged((lib if place == "biblioteca" else pl) / f"{stored}.mp3", t)

    def download(t, out, bitrate, name=None, **kw):
        final = out / f"{name or downloader.file_name(t)}.mp3"
        assert os.path.lexists(final), "baixaria de novo a mesma música"
        return downloader.SKIPPED, final.stem

    for _ in range(2):
        assert library.fetch(download, t, tmp_path, pl, "0") == (downloader.SKIPPED, stored)
        assert os.listdir(lib) == os.listdir(pl) == [f"{stored}.mp3"]
        diff = library.compare(pl, Collection("Lista", [t]))
        assert (diff["added"], diff["removed"], diff["kept"]) == ([], [], 1)


def test_a_list_reads_each_folder_once_for_names_it_does_not_find(tmp_path, monkeypatch):
    lib = tmp_path / "lib"
    tagged(lib / "A - Outra.mp3", track("Outra"))
    reads: list[str] = []
    real = os.scandir

    def scandir(path):
        reads.append(str(path))
        return real(path)

    monkeypatch.setattr(os, "scandir", scandir)
    naming.plan_names([track(f"Faixa {i}", dur=100 + i) for i in range(50)], lib)
    assert reads.count(str(lib)) == 1


def test_choose_name_finds_old_playlist_files(tmp_path):
    lib, pl = tmp_path / "lib", tmp_path / "pl"
    old_mp3(pl / "A - T.mp3", "T", "A")
    assert naming.choose_name(lib, track(dur=100), pl) == ("A - T", True)


def test_plan_names_separates_and_repeats():
    r1, r2 = track(sid="a", dur=100), track(sid="b", dur=200)
    names = naming.plan_names([r1, r2, r1, r2], Path("nada"))
    assert names == ["A - T", "A - T (3m20s)", "A - T", "A - T (3m20s)"]
    assert naming.plan_names([r2, r1], Path("nada")) == [
        "A - T",
        "A - T (1m40s)",
    ]  # sem disco, a ordem decide


def test_plan_names_is_stable_whatever_the_order(tmp_path):
    lib = tmp_path / "lib"
    r1, r2, r3 = track(sid="a", dur=100), track(sid="b", dur=200), track(sid="c", dur=300)
    first = naming.plan_names([r1, r2, r3], lib)
    for t, name in zip([r1, r2, r3], first, strict=True):
        tagged(lib / f"{name}.mp3", t)
    for order in ([r1, r2, r3], [r3, r2, r1], [r2, r3, r1]):
        got = dict(zip((t.spotify_id for t in order), naming.plan_names(order, lib), strict=True))
        assert got == dict(zip(("a", "b", "c"), first, strict=True))


def test_plan_names_untagged_old_file_is_shared_and_stable(tmp_path):
    lib = tmp_path / "lib"
    old_mp3(lib / "A - T.mp3", "T", "A")  # de antes: não diz de qual gravação é, vale para todas
    r1, r2 = track(sid="a", dur=100), track(sid="b", dur=200)
    assert naming.plan_names([r1, r2], lib) == ["A - T", "A - T"]
    assert naming.plan_names([r2, r1], lib) == ["A - T", "A - T"]
    assert [naming.choose_name(lib, t)[0] for t in (r1, r2)] == ["A - T", "A - T"]
    tagged(lib / "A - T (3m20s).mp3", r2)  # uma gravação nova, com identidade, ganha o seu arquivo
    assert naming.plan_names([r2, r1], lib) == ["A - T (3m20s)", "A - T"]


def test_edited_tags_do_not_make_another_recording(tmp_path):
    path = old_mp3(tmp_path / "A - T.mp3", "Corrigido", "Outro")
    assert identity.recording_match(path, track()) == identity.WEAK
    assert identity.recording_match(path, track(), check_text=True) == identity.NONE


def test_plan_names_skips_names_taken_by_symlinks_and_folders(tmp_path):
    lib = tmp_path / "lib"
    (lib / "A - T.mp3").mkdir(parents=True)  # nome ocupado por uma pasta
    assert naming.choose_name(lib, track(dur=100)) == ("A - T (1m40s)", False)


def test_long_names_old_cut_file_only_for_its_song(tmp_path):
    lib = tmp_path / "lib"
    a, b = movement("I. Allegro"), movement("II. Adagio")
    cut = naming.legacy_name(a)
    old_mp3(lib / f"{cut}.mp3", a.title, a.artist)
    assert naming.choose_name(lib, a) == (cut, True)
    name, exists = naming.choose_name(lib, b)
    assert not exists and name != cut and name == naming.base_name(b)
    assert naming.plan_names([a, b], lib) == [cut, naming.base_name(b)]
    assert naming.plan_names([b, a], lib) == [naming.base_name(b), cut]
    assert ARTIST in name


# ───────────── compare ─────────────


def test_compare_with_same_name_recordings_and_repeats(tmp_path):
    r1, r2, other = track(sid="a", dur=100), track(sid="b", dur=200), track("U", "B", sid="c", dur=50)
    col = Collection("L", [r1, r2, r1, other])
    pl = library.playlist_dir(tmp_path, "L")
    lib = library.all_songs_dir(tmp_path)
    tagged(lib / "A - T.mp3", r1)
    tagged(lib / "B - U.mp3", other)
    library.place(lib / "A - T.mp3", pl)
    library.place(lib / "B - U.mp3", pl)
    diff = library.compare(pl, col)
    assert [t.spotify_id for t in diff["added"]] == ["b"] and diff["retry"] == []
    assert diff["removed"] == [] and diff["kept"] == 2
    (pl / ".trackport.json").write_text(
        '{"failed": [{"file": "A - T (3m20s)", "title": "T", "artist": "A"}]}', encoding="utf-8"
    )
    diff = library.compare(pl, col)
    assert [t.spotify_id for t in diff["retry"]] == ["b"] and diff["added"] == []
    # a playlist guarda um arquivo que a lista não tem mais
    old_mp3(pl / "Sobrou.mp3")
    assert library.compare(pl, col)["removed"] == ["Sobrou"]
    assert library.compare(pl, Collection("L", col.tracks, truncated=True))["removed"] == []


def test_compare_missing_folder(tmp_path):
    col = Collection("L", [track(sid="a")])
    diff = library.compare(tmp_path / "L", col)
    assert diff["exists"] is False and len(diff["added"]) == 1 and diff["kept"] == 0


# ───────────── trava por música ─────────────


def test_songlock_released_on_error_and_entry_disappears():
    with pytest.raises(RuntimeError), songlock.hold("k"):
        assert songlock.users("k") == 1
        raise RuntimeError("falhou")
    assert songlock.users("k") == 0
    with songlock.hold("k"):  # pode pegar de novo
        pass
    assert songlock.users("k") == 0


def test_songlock_is_exclusive_and_waiter_can_cancel():
    inside, leave = threading.Event(), threading.Event()
    stop = threading.Event()

    def holder():
        with songlock.hold("k"):
            inside.set()
            assert leave.wait(WAIT)

    def waiter():
        with songlock.hold("k", stop.is_set, poll=0.01):
            pytest.fail("não devia entrar")

    one, _ = spawn(holder)
    assert inside.wait(WAIT)
    two, box = spawn(waiter)
    stop.set()
    join(two)
    assert isinstance(box["err"], downloader.Cancelled)
    assert songlock.users("k") == 1  # o cancelado saiu da conta
    leave.set()
    join(one)
    assert songlock.users("k") == 0


def test_songlock_next_waiter_enters_after_the_first_fails():
    inside, leave, entered = threading.Event(), threading.Event(), threading.Event()

    def failing():
        with songlock.hold("k"):
            inside.set()
            assert leave.wait(WAIT)
            raise RuntimeError("falhou")

    def second():
        with songlock.hold("k"):
            entered.set()

    one, box1 = spawn(failing)
    assert inside.wait(WAIT)
    two, _ = spawn(second)
    assert not entered.wait(0.1)
    leave.set()
    join(one), join(two)
    assert entered.is_set() and isinstance(box1["err"], RuntimeError)


def test_lock_key_differs_per_folder_and_name(tmp_path):
    a = library._lock_key(tmp_path / "a", track("T"))
    assert a == library._lock_key(tmp_path / "a", track("t"))  # nome base com outra caixa: mesma trava
    assert a != library._lock_key(tmp_path / "b", track("T"))
    assert a != library._lock_key(tmp_path / "a", track("U"))


# ───────────── publicar sem sobrescrever ─────────────


@pytest.mark.parametrize("linking", [True, False])
def test_publish_new_never_overwrites(tmp_path, monkeypatch, linking):
    if not linking:

        def no_link(src, dst):
            raise OSError("sem link físico")

        monkeypatch.setattr(os, "link", no_link)
    src, dest = tmp_path / "src.mp3", tmp_path / "final.mp3"
    src.write_bytes(b"novo")
    assert publish_new(src, dest) is True and dest.read_bytes() == b"novo"
    other = tmp_path / "other.mp3"
    other.write_bytes(b"outro")
    assert publish_new(other, dest) is False and dest.read_bytes() == b"novo"


def test_publish_new_does_not_follow_a_symlink(tmp_path):
    target = tmp_path / "alvo.mp3"
    target.write_bytes(b"alvo")
    dest = tmp_path / "final.mp3"
    try:
        dest.symlink_to(target)
    except OSError:
        pytest.skip("sem permissão para links simbólicos")
    src = tmp_path / "src.mp3"
    src.write_bytes(b"novo")
    assert publish_new(src, dest) is False and target.read_bytes() == b"alvo"


def test_place_in_copy_mode_never_shows_a_truncated_file(tmp_path, monkeypatch):
    src = old_mp3(tmp_path / "lib" / "A - T.mp3", "T", "A", audio=b"A" * 1000)
    seen: list[bool] = []
    real_copy = library.shutil.copy2

    def slow_copy(a, b, **kw):
        Path(b).write_bytes(Path(a).read_bytes()[:10])  # meio caminho
        seen.append((tmp_path / "pl" / "A - T.mp3").exists())
        return real_copy(a, b, **kw)

    def no_link(a, b):
        raise OSError("outro disco")

    monkeypatch.setattr(os, "link", no_link)
    monkeypatch.setattr(library.shutil, "copy2", slow_copy)
    dest = library.place(src, tmp_path / "pl")
    assert seen == [False] and dest.read_bytes() == src.read_bytes()
    assert [p.name for p in (tmp_path / "pl").iterdir()] == ["A - T.mp3"]  # sem sobras


def test_place_race_keeps_the_first_copy(tmp_path, monkeypatch):
    src = old_mp3(tmp_path / "lib" / "A - T.mp3", "T", "A", audio=b"A" * 100)
    dest_dir = tmp_path / "pl"
    real_copy = library.shutil.copy2

    def copy_then_someone_wins(a, b, **kw):
        real_copy(a, b, **kw)
        (dest_dir / "A - T.mp3").write_bytes(b"DE-OUTRA-THREAD")

    def no_link(a, b):
        raise OSError("outro disco")

    monkeypatch.setattr(os, "link", no_link)
    monkeypatch.setattr(library.shutil, "copy2", copy_then_someone_wins)
    library.place(src, dest_dir)
    assert (dest_dir / "A - T.mp3").read_bytes() == b"DE-OUTRA-THREAD"
    assert [p.name for p in dest_dir.iterdir()] == ["A - T.mp3"]


# ───────────── pastas temporárias ─────────────


def age(path: Path, seconds: float) -> None:
    old = time.time() - seconds
    os.utime(path, (old, old))


def test_clean_stale_removes_only_old_real_temp_folders(tmp_path):
    old = tmp_path / f"{downloader.TMP_PREFIX}abc123"
    fresh = tmp_path / f"{downloader.TMP_PREFIX}def456"
    other_name = tmp_path / "Minha pasta"
    near = tmp_path / f"{downloader.TMP_PREFIX[:-1]}x"
    as_file = tmp_path / f"{downloader.TMP_PREFIX}arquivo"
    for p in (old, fresh, other_name, near):
        p.mkdir()
        (p / "audio.webm").write_bytes(b"x")
        age(p, 3 * 24 * 3600 if p is not fresh else 60)
    as_file.write_bytes(b"x")
    age(as_file, 3 * 24 * 3600)
    assert downloader.clean_stale(tmp_path) == 1
    assert not old.exists() and fresh.exists() and other_name.exists() and near.exists()
    assert as_file.exists()  # só pasta de verdade
    assert downloader.clean_stale(tmp_path / "não existe") == 0


def test_clean_stale_never_follows_a_symlink(tmp_path):
    outside = tmp_path / "fora"
    outside.mkdir()
    (outside / "importante.mp3").write_bytes(b"x")
    lib = tmp_path / "lib"
    lib.mkdir()
    link = lib / f"{downloader.TMP_PREFIX}link"
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("sem permissão para links simbólicos")
    age(outside, 3 * 24 * 3600)
    assert downloader.clean_stale(lib) == 0
    downloader.remove_tmp(link)
    assert (outside / "importante.mp3").exists() and link.is_symlink()


def test_remove_tmp_refuses_other_names(tmp_path):
    keep = tmp_path / "Todas as músicas"
    keep.mkdir()
    (keep / "a.mp3").write_bytes(b"x")
    downloader.remove_tmp(keep)
    assert (keep / "a.mp3").exists()
    own = tmp_path / f"{downloader.TMP_PREFIX}ok_12"
    own.mkdir()
    downloader.remove_tmp(own)
    assert not own.exists()


def test_library_cleanup_temp_runs_on_all_songs(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    stale = lib / f"{downloader.TMP_PREFIX}zzz"
    stale.mkdir(parents=True)
    age(stale, 3 * 24 * 3600)
    assert library.cleanup_temp(tmp_path) == 1 and not stale.exists()


def test_publish_new_posix_without_links(tmp_path, monkeypatch):
    """No macOS e no Linux sem link físico, confere o nome e só então troca."""
    import types

    from trackport import utils

    def no_link(src, dst):
        raise OSError("sem link físico")

    fake_os = types.SimpleNamespace(
        name="posix", link=no_link, path=os.path, replace=os.replace, rename=os.rename
    )
    monkeypatch.setattr(utils, "os", fake_os)
    src, dest = tmp_path / "src.mp3", tmp_path / "final.mp3"
    src.write_bytes(b"novo")
    assert publish_new(src, dest) is True and dest.read_bytes() == b"novo"
    other = tmp_path / "other.mp3"
    other.write_bytes(b"outro")
    assert publish_new(other, dest) is False and dest.read_bytes() == b"novo"
