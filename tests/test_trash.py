"""Lixeira com garantia: nada é apagado de vez. Antes de mandar para a Lixeira, cada arquivo ganha um link
físico de segurança; depois, se o sistema apagou algo de vez, o arquivo volta pelo link.

Nenhum teste usa a Lixeira de verdade: a Lixeira é uma pasta temporária, e o "sistema" é simulado."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

import pytest

from trackport import trash

DATA = b"MUSICA-" * 300


class Crash(BaseException):
    """O TrackPort fechou no meio (nada depois disso roda)."""


class FakeBin:
    """Lixeira de mentira: move o item para uma pasta (o mesmo arquivo, como a de verdade)."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.calls: list[str] = []

    def move(self, path: str) -> None:
        self.calls.append(path)
        self.folder.mkdir(parents=True, exist_ok=True)
        os.rename(path, self.folder / f"{len(self.calls)}-{Path(path).name}")


class FakeSystem:
    def __init__(self, kind: str = "posix", volume: trash.Volume | Exception | None = None) -> None:
        self.kind = kind
        self._volume = volume if volume is not None else trash.Volume("NTFS", 10**12, False)

    def volume(self, path: Path) -> trash.Volume:
        if isinstance(self._volume, Exception):
            raise self._volume
        return self._volume


@pytest.fixture
def lab(tmp_path):
    root = tmp_path / "TrackPort"
    root.mkdir()
    return root, FakeBin(tmp_path / "lixeira")


def song(path: Path, data: bytes = DATA) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def playlist(root: Path, name: str = "Minha playlist") -> Path:
    folder = root / name
    song(folder / "A - Um.mp3")
    song(folder / "B - Dois.mp3", b"OUTRA-" * 200)
    song(folder / "sub" / "capa.jpg", b"JPG" * 50)
    (folder / f"{name}.m3u8").write_text("#EXTM3U\nA - Um.mp3\n", encoding="utf-8")
    return folder


def leftovers(root: Path) -> list[str]:
    safety = root / trash.SAFETY_DIR
    if not safety.exists():
        return []
    return sorted(str(p.relative_to(safety)) for p in safety.rglob("*"))


def files(folder: Path) -> dict[str, bytes]:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def make(root: Path, send, system=None) -> trash.Trash:
    return trash.Trash(root, send=send, system=system or FakeSystem())


# ───────────── mandar para a Lixeira ─────────────


@pytest.mark.parametrize("kind", ["posix", "windows"])
def test_file_goes_to_the_trash_and_no_safety_link_is_left(lab, kind):
    root, bin_ = lab
    path = song(root / "Todas as músicas" / "A - Um.mp3")
    make(root, bin_.move, FakeSystem(kind)).send(path)
    assert not path.exists()
    assert [p.read_bytes() for p in bin_.folder.iterdir()] == [DATA]
    assert leftovers(root) == []


def test_a_folder_goes_whole_as_one_item(lab):
    root, bin_ = lab
    folder = playlist(root)
    before = files(folder)
    make(root, bin_.move).send(folder)
    assert bin_.calls == [str(folder)]
    assert not folder.exists()
    moved = next(bin_.folder.iterdir())
    assert files(moved) == before
    assert leftovers(root) == []


def test_a_file_with_other_hard_links_is_not_taken_for_deleted(lab):
    root, bin_ = lab
    lib = song(root / "Todas as músicas" / "A - Um.mp3")
    folder = root / "Lista"
    folder.mkdir()
    os.link(lib, folder / "A - Um.mp3")
    make(root, bin_.move).send(folder)
    assert lib.read_bytes() == DATA and os.stat(lib).st_nlink == 2  # a da biblioteca e a da Lixeira
    assert leftovers(root) == []


def test_permanent_delete_of_a_file_is_caught_and_the_file_comes_back(lab):
    root, _ = lab
    path = song(root / "Todas as músicas" / "A - Um.mp3")
    with pytest.raises(trash.TrashError) as e:
        make(root, os.remove).send(path)
    assert e.value.code == trash.DELETED
    assert e.value.restored == 1 and e.value.kept == 0
    assert path.read_bytes() == DATA
    assert leftovers(root) == []


def test_permanent_delete_of_a_folder_brings_back_every_file(lab):
    root, _ = lab
    folder = playlist(root)
    before = files(folder)
    with pytest.raises(trash.TrashError) as e:
        make(root, shutil.rmtree).send(folder)
    assert e.value.code == trash.DELETED and e.value.restored == len(before)
    assert files(folder) == before
    assert leftovers(root) == []


def test_permanent_delete_is_caught_even_with_other_links(lab):
    root, _ = lab
    lib = song(root / "Todas as músicas" / "A - Um.mp3")
    folder = root / "Lista"
    folder.mkdir()
    os.link(lib, folder / "A - Um.mp3")
    with pytest.raises(trash.TrashError) as e:
        make(root, shutil.rmtree).send(folder)
    assert e.value.code == trash.DELETED and e.value.restored == 1
    assert os.path.samefile(folder / "A - Um.mp3", lib)


def test_trash_refusing_changes_nothing(lab):
    root, _ = lab
    folder = playlist(root)
    before = files(folder)

    def refuse(path):
        raise OSError("em uso")

    with pytest.raises(trash.TrashError) as e:
        make(root, refuse).send(folder)
    assert e.value.code == trash.FAILED
    assert files(folder) == before
    assert leftovers(root) == []


def test_a_folder_that_went_only_in_part_is_reported_without_deleting_anything(lab):
    root, bin_ = lab
    folder = playlist(root)

    def half(path):
        bin_.folder.mkdir(parents=True, exist_ok=True)
        os.rename(Path(path) / "A - Um.mp3", bin_.folder / "A - Um.mp3")
        raise OSError("parou no meio")

    with pytest.raises(trash.TrashError) as e:
        make(root, half).send(folder)
    assert e.value.code == trash.PARTIAL
    assert (bin_.folder / "A - Um.mp3").read_bytes() == DATA
    assert (folder / "B - Dois.mp3").exists()
    assert leftovers(root) == []


def test_restore_never_writes_over_a_new_file(lab):
    root, _ = lab
    path = song(root / "Todas as músicas" / "A - Um.mp3")

    def delete_and_replace(p):
        os.remove(p)
        Path(p).write_bytes(b"NOVO")

    with pytest.raises(trash.TrashError) as e:
        make(root, delete_and_replace).send(path)
    assert e.value.code == trash.DELETED and e.value.restored == 0 and e.value.kept == 1
    assert path.read_bytes() == b"NOVO"
    kept = [p for p in (root / trash.SAFETY_DIR).rglob("*") if p.is_file() and p.read_bytes() == DATA]
    assert len(kept) == 1  # o único exemplar continua guardado


def test_a_file_that_still_exists_elsewhere_is_not_counted_as_kept(lab):
    # apagado de vez e com o lugar ocupado, mas o mesmo arquivo continua em outra pasta: nada fica guardado
    root, _ = lab
    path = song(root / "Lista" / "A - Um.mp3")
    os.link(path, root / "A - Um.mp3")

    def delete_and_replace(p):
        os.remove(p)
        Path(p).write_bytes(b"NOVO")

    with pytest.raises(trash.TrashError) as e:
        make(root, delete_and_replace).send(path)
    assert e.value.code == trash.DELETED and e.value.restored == 0 and e.value.kept == 0
    assert (root / "A - Um.mp3").read_bytes() == DATA
    assert leftovers(root) == []


def test_safety_link_failure_refuses_before_trying(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)

    def no_link(src, dst):
        raise OSError("sem links neste disco")

    monkeypatch.setattr(trash, "_link", no_link)
    with pytest.raises(trash.TrashError) as e:
        make(root, bin_.move).send(folder)
    assert e.value.code == trash.NO_SAFETY
    assert bin_.calls == []
    assert folder.exists() and leftovers(root) == []


# ───────────── recusas antes de tentar ─────────────


def refused(root: Path, item: Path, system, code: str, bin_: FakeBin) -> None:
    before = files(item) if item.is_dir() else {item.name: item.read_bytes()}
    t = make(root, bin_.move, system)
    for call in (t.check, t.send):
        with pytest.raises(trash.TrashError) as e:
            call([item]) if call == t.check else call(item)
        assert e.value.code == code
    assert bin_.calls == []
    assert (files(item) if item.is_dir() else {item.name: item.read_bytes()}) == before
    assert leftovers(root) == []


def test_unsupported_system_is_refused(lab):
    root, bin_ = lab
    refused(root, playlist(root), FakeSystem("unsupported"), trash.UNSUPPORTED, bin_)


def test_windows_disk_that_is_not_ntfs_is_refused(lab):
    root, bin_ = lab
    system = FakeSystem("windows", trash.Volume("exFAT", 10**12, False))
    refused(root, playlist(root), system, trash.UNSUPPORTED, bin_)


def test_windows_trash_that_deletes_for_good_is_refused(lab):
    root, bin_ = lab
    system = FakeSystem("windows", trash.Volume("NTFS", 10**12, True))
    refused(root, playlist(root), system, trash.NUKE, bin_)


def test_windows_item_bigger_than_the_trash_is_refused(lab):
    root, bin_ = lab
    system = FakeSystem("windows", trash.Volume("NTFS", len(DATA), False))  # metade da Lixeira: pouco
    refused(root, playlist(root), system, trash.TOO_BIG, bin_)


def test_windows_trash_that_cannot_be_read_is_refused(lab):
    root, bin_ = lab
    system = FakeSystem("windows", trash.TrashError(trash.UNSUPPORTED))
    refused(root, playlist(root), system, trash.UNSUPPORTED, bin_)


def test_windows_long_path_is_refused(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)
    longest = max(len(os.path.abspath(p)) for p in [folder, *folder.rglob("*")])
    monkeypatch.setattr(trash, "MAX_PATH", longest)  # o caminho mais longo chega ao limite: recusa
    refused(root, folder, FakeSystem("windows"), trash.PATH_TOO_LONG, bin_)


def test_windows_path_one_below_the_limit_is_fine(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)
    longest = max(len(os.path.abspath(p)) for p in [folder, *folder.rglob("*")])
    monkeypatch.setattr(trash, "MAX_PATH", longest + 1)
    monkeypatch.setattr(trash, "BIN_PREFIX", 0)
    make(root, bin_.move, FakeSystem("windows")).send(folder)
    assert not folder.exists()


def test_windows_path_too_long_inside_the_trash_is_refused(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)
    longest = max(len(os.path.abspath(p)) for p in [folder, *folder.rglob("*")])
    monkeypatch.setattr(trash, "MAX_PATH", longest + 1)
    monkeypatch.setattr(trash, "BIN_PREFIX", longest)  # dentro da Lixeira o caminho fica maior
    refused(root, folder, FakeSystem("windows"), trash.PATH_TOO_LONG, bin_)


def test_posix_does_not_limit_the_path(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)
    monkeypatch.setattr(trash, "MAX_PATH", 10)
    make(root, bin_.move, FakeSystem("posix")).send(folder)
    assert not folder.exists()


def test_other_disk_is_refused(lab, monkeypatch):
    root, bin_ = lab
    folder = playlist(root)
    real = trash._device

    def device(path):
        return real(path) + (1 if Path(path).name == "B - Dois.mp3" else 0)

    monkeypatch.setattr(trash, "_device", device)
    refused(root, folder, FakeSystem(), trash.OTHER_DISK, bin_)


def symlink_or_skip(link: Path, target: Path, directory: bool = False) -> None:
    try:
        os.symlink(target, link, target_is_directory=directory)
    except (OSError, NotImplementedError):
        pytest.skip("este sistema não deixa criar links simbólicos")


def test_symlink_inside_the_folder_is_refused(lab, tmp_path):
    root, bin_ = lab
    folder = playlist(root)
    outside = song(tmp_path / "fora" / "x.mp3")
    symlink_or_skip(folder / "link.mp3", outside)
    refused(root, folder, FakeSystem(), trash.LINK, bin_)
    assert outside.read_bytes() == DATA


def test_folder_that_is_a_symlink_is_refused(lab, tmp_path):
    root, bin_ = lab
    target = playlist(tmp_path, "real")
    link = root / "Lista"
    symlink_or_skip(link, target, directory=True)
    t = make(root, bin_.move)
    with pytest.raises(trash.TrashError) as e:
        t.send(link)
    assert e.value.code == trash.LINK
    assert bin_.calls == [] and target.exists()


def test_safety_folder_that_is_a_link_is_refused(lab, tmp_path):
    root, bin_ = lab
    folder = playlist(root)
    elsewhere = tmp_path / "outra"
    elsewhere.mkdir()
    symlink_or_skip(root / trash.SAFETY_DIR, elsewhere, directory=True)
    with pytest.raises(trash.TrashError) as e:
        make(root, bin_.move).send(folder)
    assert e.value.code == trash.NO_SAFETY
    assert bin_.calls == [] and folder.exists()
    assert list(elsewhere.iterdir()) == []


def test_check_changes_nothing(lab):
    root, bin_ = lab
    folder = playlist(root)
    before = files(folder)
    make(root, bin_.move).check([folder, folder / "A - Um.mp3"])
    assert bin_.calls == [] and files(folder) == before and leftovers(root) == []


# ───────────── sobras de quem fechou no meio ─────────────


def crash_after(action):
    def send(path):
        action(path)
        raise Crash

    return send


def test_recover_drops_safety_links_of_files_still_in_the_trash(lab):
    root, bin_ = lab
    folder = playlist(root)
    with pytest.raises(Crash):
        make(root, crash_after(bin_.move)).send(folder)
    assert leftovers(root)  # o TrackPort fechou antes de conferir
    found = make(root, bin_.move).recover()
    assert (found.restored, found.kept) == (0, 0) and found.cleaned == 4
    assert leftovers(root) == []
    moved = next(bin_.folder.iterdir())
    assert files(moved)["A - Um.mp3"] == DATA


def test_recover_drops_safety_links_when_nothing_moved(lab):
    root, bin_ = lab
    folder = playlist(root)
    before = files(folder)
    with pytest.raises(Crash):
        make(root, crash_after(lambda p: None)).send(folder)
    found = make(root, bin_.move).recover()
    assert (found.restored, found.kept) == (0, 0)
    assert files(folder) == before and leftovers(root) == []


def test_recover_brings_back_what_was_deleted_for_good(lab):
    root, bin_ = lab
    folder = playlist(root)
    before = files(folder)
    with pytest.raises(Crash):
        make(root, crash_after(shutil.rmtree)).send(folder)
    found = make(root, bin_.move).recover()
    assert found.restored == len(before) and found.kept == 0
    assert files(folder) == before and leftovers(root) == []


def test_recover_keeps_what_cannot_go_back_without_writing_over(lab):
    root, bin_ = lab
    path = song(root / "Todas as músicas" / "A - Um.mp3")

    def delete_and_replace(p):
        os.remove(p)
        Path(p).write_bytes(b"NOVO")

    with pytest.raises(Crash):
        make(root, crash_after(delete_and_replace)).send(path)
    found = make(root, bin_.move).recover()
    assert found.restored == 0 and found.kept == 1
    assert path.read_bytes() == b"NOVO"
    assert any(p.is_file() and p.read_bytes() == DATA for p in (root / trash.SAFETY_DIR).rglob("*"))


def test_recover_never_writes_outside_the_library(lab, tmp_path):
    root, bin_ = lab
    path = song(root / "Todas as músicas" / "A - Um.mp3")
    with pytest.raises(Crash):
        make(root, crash_after(os.remove)).send(path)
    manifest = next((root / trash.SAFETY_DIR).rglob(trash.MANIFEST))
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data["item"] = "../fora/A - Um.mp3"
    manifest.write_text(json.dumps(data), encoding="utf-8")
    found = make(root, bin_.move).recover()
    assert found.restored == 0 and found.kept == 1
    assert not (tmp_path / "fora").exists()


def test_recover_keeps_unknown_files(lab):
    root, bin_ = lab
    stray = song(root / trash.SAFETY_DIR / "x" / "solto.bin", b"?")
    found = make(root, bin_.move).recover()
    assert found.kept == 1 and stray.read_bytes() == b"?"


def test_recover_without_leftovers_is_quiet(lab):
    root, bin_ = lab
    found = make(root, bin_.move).recover()
    assert (found.restored, found.kept, found.cleaned) == (0, 0, 0)
    assert not (root / trash.SAFETY_DIR).exists()


# ───────────── o sistema de verdade (só leitura) ─────────────


def test_default_system_knows_this_platform():
    kind = trash.default_system().kind
    assert kind in ("windows", "posix", "unsupported")


@pytest.mark.skipif(os.name != "nt", reason="só no Windows")
def test_windows_volume_reader_never_crashes(tmp_path):
    try:
        volume = trash.windows_volume(tmp_path)
    except trash.TrashError as e:
        assert e.code in (trash.UNSUPPORTED, trash.NUKE)
    else:
        assert volume.fs


def test_volume_key_is_the_guid_of_the_registry():
    name = "\\\\?\\Volume{EBFD43E4-5A8C-4CE7-A12B-BEF88707207F}\\"  # como o Windows devolve
    assert trash._volume_key(name) == "{ebfd43e4-5a8c-4ce7-a12b-bef88707207f}"
    assert trash._volume_key("C:\\") == ""


def test_supported_says_if_the_system_has_a_trash(tmp_path):
    assert trash.Trash(tmp_path, send=FakeBin(tmp_path / "x").move, system=FakeSystem()).supported
    assert not trash.Trash(tmp_path, system=FakeSystem("unsupported")).supported


# ───────────── o mesmo arquivo com dois nomes ─────────────


def _same_file_twice(root: Path) -> Path:
    folder = root / "Lista"
    first = song(folder / "A - Um.mp3")
    os.link(first, folder / "A - Outro nome.mp3")
    return folder


def test_two_names_of_the_same_file_go_together(lab):
    root, bin_ = lab
    folder = _same_file_twice(root)
    make(root, bin_.move).send(folder)
    assert not folder.exists()
    assert leftovers(root) == []


def test_two_names_of_the_same_file_both_come_back_after_a_permanent_delete(lab):
    root, _ = lab
    folder = _same_file_twice(root)
    with pytest.raises(trash.TrashError) as e:
        make(root, shutil.rmtree).send(folder)
    assert e.value.code == trash.DELETED and (e.value.restored, e.value.kept) == (2, 0)
    assert files(folder) == {"A - Um.mp3": DATA, "A - Outro nome.mp3": DATA}
    assert os.path.samefile(folder / "A - Um.mp3", folder / "A - Outro nome.mp3")
    assert leftovers(root) == []


def test_leftover_of_two_names_of_the_same_file_puts_both_back(lab):
    root, bin_ = lab
    folder = _same_file_twice(root)

    def delete_then_close(p):
        shutil.rmtree(p)
        raise Crash

    with pytest.raises(Crash):
        make(root, delete_then_close).send(folder)
    found = make(root, bin_.move).recover()
    assert (found.restored, found.kept) == (2, 0)
    assert files(folder) == {"A - Um.mp3": DATA, "A - Outro nome.mp3": DATA}
    assert leftovers(root) == []


def test_an_unexpected_error_reading_the_disk_refuses_without_trying(lab):
    root, bin_ = lab
    path = song(root / "Lista" / "A - Um.mp3")
    with pytest.raises(trash.TrashError) as e:
        make(root, bin_.move, FakeSystem("windows", OSError("erro do sistema"))).check([path])
    assert e.value.code == trash.UNSUPPORTED
    assert path.exists() and bin_.calls == []
