"""Pasta das prévias: própria, fora da biblioteca, com limite total, e que só apaga o que criou."""

from __future__ import annotations

import errno
import os
import stat
import subprocess
import textwrap
from pathlib import Path

import pytest

from trackport.preview import errors, fetch
from trackport.preview import folder as fmod
from trackport.preview.folder import PreviewFolder
from trackport.web import filelock

KB = 1000


def small(base: Path, **kw) -> PreviewFolder:
    """Pasta com limites pequenos: 100 KB no total e 41 KB reservados por prévia em andamento."""
    kw.setdefault("max_total", 100 * KB)
    kw.setdefault("reserve", 41 * KB)
    kw.setdefault("free_space", lambda path: 10**12)
    f = PreviewFolder(base, **kw)
    f.open()
    return f


def make_junction(target: Path, link: Path) -> None:
    import _winapi

    _winapi.CreateJunction(str(target), str(link))


def make_dir_link(target: Path, link: Path, monkeypatch) -> None:
    """Link para uma pasta: junção no Windows, link simbólico nos outros. Se o sistema não deixar criar,
    a pasta é real e a conferência de links passa a dizer que ela é um link (simulado)."""
    try:
        if os.name == "nt":
            make_junction(target, link)
        else:
            link.symlink_to(target, target_is_directory=True)
        return
    except (OSError, ImportError):
        pass
    link.mkdir()
    real = fmod._is_reparse
    ino = os.lstat(link).st_ino

    def fake(st):
        return st.st_ino == ino or real(st)

    monkeypatch.setattr(fmod, "_is_reparse", fake)


def make_file_link(target: Path, link: Path) -> None:
    try:
        link.symlink_to(target)
    except OSError:
        pytest.skip("o sistema não deixa criar links simbólicos de arquivo")


def crash(f: PreviewFolder) -> None:
    """O programa fechou sem limpar: o sistema solta a trava do dono."""
    filelock.release(f._lock_fd)
    f._lock_fd = None


# ───────────── abrir ─────────────


def test_open_creates_a_private_folder_with_an_owner(tmp_path):
    base = tmp_path / "Prévias çã ü"
    f = small(base)
    assert f.owner_dir.parent == base and f.owner_dir.is_dir()
    assert fmod.OWNER.fullmatch(f.owner_dir.name)
    assert (base / f"{f.owner_dir.name}.trava").is_file()
    if os.name != "nt":
        assert stat.S_IMODE(os.stat(base).st_mode) == 0o700
        assert stat.S_IMODE(os.stat(f.owner_dir).st_mode) == 0o700
    f.close()


def test_sandbox_path_can_never_be_created(tmp_path):
    f = small(tmp_path / "p")
    with pytest.raises(OSError):
        os.makedirs(f.sandbox)
    assert not os.path.exists(f.sandbox)
    f.close()


@pytest.mark.parametrize("where", ["inside", "same", "contains"])
def test_refuses_a_folder_that_overlaps_the_library_or_the_project(tmp_path, where):
    library = tmp_path / "Músicas"
    library.mkdir()
    base = {"inside": library / "previas", "same": library, "contains": tmp_path}[where]
    f = PreviewFolder(base, avoid=lambda: [library])
    with pytest.raises(errors.PreviewError) as e:
        f.open()
    assert e.value.code == errors.FAILED
    assert not (library / "previas").exists()


def test_never_inside_the_program_itself(tmp_path):
    package = Path(fmod.__file__).resolve().parents[1]
    with pytest.raises(errors.PreviewError):
        PreviewFolder(package / "previas").open()
    assert not (package / "previas").exists()


def test_refuses_a_base_folder_that_is_a_link(tmp_path, monkeypatch):
    target = tmp_path / "alvo"
    target.mkdir()
    make_dir_link(target, tmp_path / "previas", monkeypatch)
    with pytest.raises(errors.PreviewError):
        small(tmp_path / "previas")
    assert list(target.iterdir()) == []


def test_relative_base_is_a_programming_error():
    with pytest.raises(ValueError):
        PreviewFolder(Path("previas"))


# ───────────── reserva e limite total ─────────────


def test_each_preview_in_progress_reserves_its_maximum(tmp_path):
    f = small(tmp_path / "p")
    a = f.new_slot()
    b = f.new_slot()
    assert a.name != b.name and a.audio.parent == f.owner_dir
    assert f.usage() == 82 * KB
    with pytest.raises(errors.PreviewError) as e:
        f.new_slot()  # 123 KB passaria de 100 KB
    assert e.value.code == errors.NO_SPACE
    a.audio.write_bytes(b"x" * 5 * KB)
    f.release_reserve(a)  # conferida: conta o tamanho de verdade
    assert f.usage() == 46 * KB
    f.new_slot()
    f.close()


def test_partial_files_count_even_past_the_reserve(tmp_path):
    f = small(tmp_path / "p")
    a = f.new_slot()
    a.audio.write_bytes(b"x" * 50 * KB)  # parcial maior que a reserva
    assert f.usage() == 50 * KB
    f.close()


def test_two_folders_share_the_same_total(tmp_path):
    one, two = small(tmp_path / "p"), small(tmp_path / "p")
    one.new_slot()
    two.new_slot()
    with pytest.raises(errors.PreviewError):
        one.new_slot()
    with pytest.raises(errors.PreviewError):
        two.new_slot()
    one.close()
    two.close()


def test_unknown_files_in_an_owner_folder_also_count(tmp_path):
    f = small(tmp_path / "p")
    (f.owner_dir / "outro.bin").write_bytes(b"x" * 70 * KB)
    with pytest.raises(errors.PreviewError):
        f.new_slot()
    f.close()
    assert (f.owner_dir / "outro.bin").exists()  # não é dele: fica


def test_disk_almost_full_is_no_space(tmp_path):
    f = small(tmp_path / "p", free_space=lambda path: 40 * KB)
    with pytest.raises(errors.PreviewError) as e:
        f.new_slot()
    assert e.value.code == errors.NO_SPACE
    assert list(f.owner_dir.iterdir()) == []
    f.close()


def test_disk_full_while_reserving_is_no_space(tmp_path, monkeypatch):
    f = small(tmp_path / "p")

    def full(path):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(fmod, "_create_empty", full)
    with pytest.raises(errors.PreviewError) as e:
        f.new_slot()
    assert e.value.code == errors.NO_SPACE
    f.close()


def test_busy_global_lock_never_hangs(tmp_path):
    f = small(tmp_path / "p", lock_wait=0.05)
    other = filelock.open_lock(tmp_path / "p" / fmod.GLOBAL_LOCK)
    assert filelock.try_lock(other)
    try:
        with pytest.raises(errors.PreviewError) as e:
            f.new_slot()
        assert e.value.code == errors.FAILED
    finally:
        filelock.release(other)
    f.new_slot()
    f.close()


# ───────────── apagar ─────────────


def test_remove_deletes_only_the_exact_files_of_the_slot(tmp_path):
    f = small(tmp_path / "p")
    a, b = f.new_slot(), f.new_slot()
    a.audio.write_bytes(b"a")
    b.audio.write_bytes(b"b")
    assert f.remove(a)
    assert not a.audio.exists() and not a.reserve.exists()
    assert b.audio.exists() and b.reserve.exists()
    f.close()


@pytest.mark.parametrize("suffix", [".ytdl", ".part", ".temp"])
def test_remove_deletes_the_extra_files_ytdlp_derives_from_the_slot(tmp_path, suffix):
    f = small(tmp_path / "p")
    a = f.new_slot()
    extra = a.folder / (a.audio.name + suffix)
    extra.write_bytes(b"x")
    assert f.remove(a)
    assert not extra.exists()
    f.close()


def test_remove_deletes_the_pieces_of_a_cut_hls_download(tmp_path):
    # o SoundCloud vem em pedaços (HLS): o yt-dlp grava `<nome>-FragN` até juntar tudo
    f = small(tmp_path / "p")
    a, b = f.new_slot(), f.new_slot()
    pieces = [a.folder / f"{a.audio.name}-Frag{n}" for n in (1, 2, 30)]
    pieces.append(a.folder / f"{a.audio.name}-Frag3.part")
    for p in pieces:
        p.write_bytes(b"x")
    others = [
        a.folder / f"{b.audio.name}-Frag1",
        a.folder / f"{a.audio.name}-Fragx",
        a.folder / "outro-Frag1",
    ]
    for p in others:
        p.write_bytes(b"x")
    assert f.remove(a)
    assert not any(p.exists() for p in pieces)
    assert all(p.exists() for p in others)  # o que não é desta prévia fica
    f.close()


def test_close_removes_the_owner_even_with_ytdlp_leftovers(tmp_path):
    f = small(tmp_path / "p")
    a = f.new_slot()
    for suffix in (".ytdl", ".part", ".temp", "-Frag1", "-Frag2.part"):
        (a.folder / (a.audio.name + suffix)).write_bytes(b"x")
    owner = f.owner_dir
    assert f.close()
    assert not owner.exists()


def test_other_names_next_to_the_slot_are_still_kept(tmp_path):
    f = small(tmp_path / "p")
    a = f.new_slot()
    other = a.folder / (a.audio.name + ".outra")
    other.write_bytes(b"x")
    assert f.remove(a)
    assert other.exists() and not f.close()
    other.unlink()
    assert f.close()


def test_remove_does_not_follow_a_link_in_place_of_the_audio(tmp_path):
    outside = tmp_path / "fora.mp3"
    outside.write_bytes(b"importante")
    f = small(tmp_path / "p")
    a = f.new_slot()
    make_file_link(outside, a.audio)
    assert not f.remove(a)  # o link não é dele: fica, e o alvo também
    assert outside.read_bytes() == b"importante"
    assert a.audio.is_symlink()
    a.audio.unlink()
    f.close()


def test_file_in_use_is_kept_and_removed_on_a_later_try(tmp_path, monkeypatch):
    f = small(tmp_path / "p")
    a = f.new_slot()
    a.audio.write_bytes(b"a")
    real = os.unlink

    def busy(path, *args, **kw):
        if Path(path) == a.audio:
            raise PermissionError(errno.EACCES, "em uso")
        return real(path, *args, **kw)

    monkeypatch.setattr(fmod.os, "unlink", busy)
    assert not f.remove(a)
    assert a.audio.exists()
    monkeypatch.setattr(fmod.os, "unlink", real)
    assert f.remove(a)
    f.close()


@pytest.mark.skipif(os.name != "nt", reason="só o Windows impede apagar um arquivo aberto")
def test_windows_open_handle_keeps_the_file_until_closed(tmp_path):
    f = small(tmp_path / "p")
    a = f.new_slot()
    a.audio.write_bytes(b"a")
    with open(a.audio, "rb"):
        assert not f.remove(a)
    assert f.remove(a)
    f.close()


def test_close_removes_everything_it_created(tmp_path):
    base = tmp_path / "p"
    f = small(base)
    a = f.new_slot()
    a.audio.write_bytes(b"a")
    f.close()
    assert sorted(p.name for p in base.iterdir()) == [fmod.GLOBAL_LOCK]


# ───────────── sobras de outro TrackPort ─────────────


def test_a_live_owner_is_never_cleaned_by_another(tmp_path):
    base = tmp_path / "p"
    alive = small(base)
    a = alive.new_slot()
    a.audio.write_bytes(b"tocando")
    other = small(base)
    other.clean_leftovers()
    assert a.audio.read_bytes() == b"tocando"
    other.close()
    assert a.audio.exists()
    alive.close()


def test_leftovers_of_a_closed_program_are_cleaned_on_the_next_open(tmp_path):
    base = tmp_path / "p"
    dead = small(base)
    a = dead.new_slot()
    a.audio.write_bytes(b"x" * 30 * KB)  # parcial
    crash(dead)
    nxt = small(base)
    assert not dead.owner_dir.exists()
    assert not (base / f"{dead.owner_dir.name}.trava").exists()
    assert nxt.usage() == 0
    nxt.close()


def test_leftover_cleaning_only_takes_exact_names_and_keeps_the_rest(tmp_path, monkeypatch):
    base = tmp_path / "p"
    outside = tmp_path / "fora"
    outside.mkdir()
    (outside / ("a" * 32 + ".audio")).write_bytes(b"de fora")
    dead = small(base)
    a = dead.new_slot()
    a.audio.write_bytes(b"x")
    (dead.owner_dir / "nota.txt").write_text("de outra pessoa", encoding="utf-8")
    make_dir_link(outside, dead.owner_dir / ("b" * 32 + ".audio"), monkeypatch)
    crash(dead)
    small(base).close()
    assert not a.audio.exists()  # nome exato: sai
    assert (dead.owner_dir / "nota.txt").exists()  # não é dele: fica, e a pasta também
    assert (outside / ("a" * 32 + ".audio")).read_bytes() == b"de fora"
    assert (base / f"{dead.owner_dir.name}.trava").exists()  # a trava fica até a pasta sair


def test_an_owner_folder_that_became_a_link_is_never_followed(tmp_path, monkeypatch):
    base = tmp_path / "p"
    outside = tmp_path / "fora"
    outside.mkdir()
    victim = outside / ("c" * 32 + ".audio")
    victim.write_bytes(b"de fora")
    dead = small(base)
    crash(dead)
    os.rmdir(dead.owner_dir)
    make_dir_link(outside, dead.owner_dir, monkeypatch)
    small(base).close()
    assert victim.read_bytes() == b"de fora"


def test_leftovers_are_counted_until_cleaned_and_the_limit_cleans_them(tmp_path):
    base = tmp_path / "p"
    dead = small(base)
    a = dead.new_slot()
    a.audio.write_bytes(b"x" * 90 * KB)
    crash(dead)
    f = PreviewFolder(base, max_total=100 * KB, reserve=41 * KB, free_space=lambda p: 10**12)
    f._clean_on_open = False
    f.open()
    assert f.usage() == 90 * KB
    f.new_slot()  # sem espaço: limpa as sobras do programa fechado e tenta de novo
    assert not a.audio.exists()
    f.close()


def test_program_killed_in_the_middle_leaves_nothing_after_the_next_open(tmp_path):
    base = tmp_path / "Prévias"
    script = textwrap.dedent(
        """
        import sys
        from pathlib import Path
        from trackport.preview.folder import PreviewFolder
        f = PreviewFolder(Path(sys.argv[1]), free_space=lambda p: 10**12)
        f.open()
        slot = f.new_slot()
        slot.audio.write_bytes(b"x" * 1000)
        print("pronto", flush=True)
        sys.stdin.read()
        """
    )
    src = Path(fmod.__file__).resolve().parents[2]
    # o Python de verdade, sem o iniciador da venv do Windows no meio: matar o processo é matar quem segura
    # a trava
    python, extra = fetch._python()
    env = {**os.environ, **extra, "PYTHONPATH": os.pathsep.join([str(src), os.environ.get("PYTHONPATH", "")])}
    proc = subprocess.Popen(
        [python, "-c", script, str(base)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        env=env,
    )
    try:
        assert proc.stdout.readline().strip() == b"pronto"
        owners = [p for p in base.iterdir() if fmod.OWNER.fullmatch(p.name)]
        assert len(owners) == 1 and any(owners[0].iterdir())
        proc.kill()
        proc.wait(timeout=30)
    finally:
        proc.stdin.close()
        proc.stdout.close()
    small(base).close()
    assert sorted(p.name for p in base.iterdir()) == [fmod.GLOBAL_LOCK]
