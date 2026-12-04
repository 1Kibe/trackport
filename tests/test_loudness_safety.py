"""Analisar volume: a tag nunca é gravada no arquivo no lugar. Vai numa cópia, conferida, e entra pela
troca segura de `swap` (links físicos das playlists, gravação no disco), com a trava da música."""

from __future__ import annotations

import errno
import logging
import os
import shutil
import threading

import pytest
from mutagen.id3 import APIC, ID3, TDRC, TIT2, TPE1, TextFrame

from test_swap import NAME, NEW_AUDIO, Lib, mp3_audio, write_song
from trackport import library, loudness, songlock, swap

GAINS = (loudness.GAIN_TAG, loudness.PEAK_TAG)


@pytest.fixture(params=["links", "copies"])
def lib(request, tmp_path, monkeypatch):
    """Biblioteca com a música em três lugares, áudio MP3 de verdade e sem ReplayGain."""
    box = Lib(tmp_path, monkeypatch, links=request.param == "links")
    write_song(box.lib / NAME, audio=mp3_audio(0x11))  # grava no mesmo arquivo: os links continuam
    strip_gain(box.lib / NAME)
    for path in box.song_paths()[1:]:
        if request.param == "copies":
            shutil.copyfile(box.lib / NAME, path)
    box.originals = {p: p.read_bytes() for p in box.song_paths()}
    return box


def strip_gain(path):
    tags = ID3(path)
    for desc in GAINS:
        tags.delall(f"TXXX:{desc}")
    tags.save(path, v2_version=3)


def run(lib, **kw):
    return loudness.apply_to_library(lib.lib / NAME, **kw)


def frames(path):
    tags = ID3(path)
    return {k: tags[k].pprint() for k in tags if k.split(":")[-1] not in GAINS}


def test_gain_goes_to_every_copy_and_keeps_links_tags_and_cover(lib):
    before_frames, before_audio = frames(lib.lib / NAME), lib.audio_of(lib.lib / NAME)
    assert run(lib)
    for path in lib.song_paths():
        assert loudness.read_gain(ID3(path))[0] == pytest.approx(-2.0), path
        assert frames(path) == before_frames and "APIC:Cover" in ID3(path)
        assert lib.audio_of(path) == before_audio
    if lib.links:  # a troca refaz o nome de cada cópia, mas todas continuam sendo o mesmo arquivo
        assert all(os.path.samefile(lib.lib / NAME, p) for p in lib.song_paths())
    assert lib.stray() == [] and lib.backups() == []
    assert (lib.lib / "Art - Song.lrc").exists()


def add_year(path):
    tags = ID3(path)
    tags.add(TDRC(encoding=3, text=["2020"]))
    tags.update_to_v23()
    tags.save(path, v2_version=3)


def add_date_v24(path):
    tags = ID3(path)
    tags.add(TDRC(encoding=3, text=["2020-05-17"]))
    tags.save(path, v2_version=4)


def add_artists_v24(path):
    tags = ID3(path)
    tags.add(TPE1(encoding=3, text=["Artista 1", "Artista 2"]))
    tags.save(path, v2_version=4)


def add_id3v1(path):
    with open(path, "ab") as f:
        f.write(b"TAG" + b"titulo antigo".ljust(125, b"\0"))


def values(path):
    """Todas as tags, menos o ganho, com os dados completos (capa inclusive)."""
    found = {}
    for key, frame in ID3(path).items():
        if key.split(":")[-1] in GAINS:
            continue
        data = {k: v for k, v in vars(frame).items() if k != "encoding"}
        if isinstance(frame, TextFrame):  # o v2.3 junta vários valores com ", "
            data["text"] = ", ".join(str(t) for t in data["text"])
        found[key] = data
    return found


@pytest.mark.parametrize("change", [add_year, add_date_v24, add_artists_v24, add_id3v1])
def test_gain_is_written_whatever_tags_the_song_has(lib, change):
    song = lib.lib / NAME
    change(song)  # nos links, muda o mesmo arquivo
    if not lib.links:
        for path in lib.song_paths()[1:]:
            shutil.copyfile(song, path)
    before = values(song)
    assert run(lib)
    for path in lib.song_paths():
        assert loudness.has_gain(path), path
        assert values(path) == before
    assert lib.stray() == [] and lib.backups() == []


def test_gain_is_written_in_a_song_without_tags(lib):
    song = lib.lib / NAME
    ID3(song).delete(song)
    if not lib.links:
        for path in lib.song_paths()[1:]:
            shutil.copyfile(song, path)
    audio = song.read_bytes()
    assert run(lib)
    for path in lib.song_paths():
        assert loudness.has_gain(path), path
        assert path.read_bytes()[ID3(path).size :] == audio


def change_cover(path):
    tags = ID3(path)
    cover = tags.getall("APIC")[0]
    cover.data = cover.data[:-1] + bytes([cover.data[-1] ^ 0xFF])  # outra imagem, do mesmo tamanho
    tags.save(path, v2_version=3)


def drop_title(path):
    tags = ID3(path)
    tags.delall("TIT2")
    tags.save(path, v2_version=3)


def add_another_cover(path):
    tags = ID3(path)
    tags.add(APIC(encoding=3, mime="image/png", type=4, desc="Outra", data=b"x"))
    tags.save(path, v2_version=3)


def change_audio(path):
    data = bytearray(path.read_bytes())
    data[-200] ^= 0xFF
    path.write_bytes(bytes(data))


def cut_audio(path):
    path.write_bytes(path.read_bytes()[:-50])


DAMAGES = [change_cover, drop_title, add_another_cover, change_audio, cut_audio, strip_gain]


@pytest.mark.parametrize("damage", DAMAGES)
def test_a_copy_that_changed_anything_else_is_refused(lib, tmp_path, damage):
    song, copy = lib.lib / NAME, tmp_path / "copia.mp3"
    shutil.copyfile(song, copy)
    loudness.write_gain(copy, -2.0, 0.5)
    assert loudness._only_gain_changed(song, copy)
    damage(copy)
    assert not loudness._only_gain_changed(song, copy)


def test_failure_while_writing_tags_keeps_original_bytes(lib, monkeypatch):
    real = loudness.write_gain

    def half_written(path, gain, peak):
        real(path, gain, peak)
        with open(path, "r+b") as f:  # estraga o arquivo que recebe a tag, e então falha
            f.truncate(30)
        raise OSError(errno.EIO, "queda no meio da gravação")

    monkeypatch.setattr(loudness, "write_gain", half_written)
    assert not run(lib)
    lib.assert_untouched()
    assert lib.stray() == [] and lib.backups() == []


@pytest.mark.parametrize("fail_on", [1, 2, 3])
def test_disk_full_or_replace_failure_keeps_every_copy(lib, monkeypatch, fail_on):
    real, calls = swap._replace, []

    def flaky(src, dst):
        calls.append(dst)
        if len(calls) == fail_on:
            raise OSError(errno.ENOSPC, "disco cheio")
        real(src, dst)

    monkeypatch.setattr(swap, "_replace", flaky)
    assert not run(lib)
    lib.assert_untouched()
    assert lib.stray() == [] and lib.backups() == []


def test_audio_swap_during_measurement_never_gets_the_old_volume(lib, monkeypatch):
    state = {"first": True}

    def measure(path):
        if state["first"]:  # a troca de áudio acontece no meio da medição, sem trava nossa
            state["first"] = False
            monkeypatch.setattr(loudness, "measure", lambda p: None)  # o áudio novo fica sem ganho
            lib.swap()
            return -7.0, 0.1  # o número é do áudio antigo
        return None

    monkeypatch.setattr(loudness, "measure", measure)
    assert not run(lib)
    for path in lib.song_paths():
        assert lib.audio_of(path) == NEW_AUDIO, path  # o áudio novo ficou, sem o volume antigo
        assert loudness.read_gain(ID3(path))[0] is None, path
    assert lib.stray() == []


def test_file_edited_during_measurement_is_not_written(lib, monkeypatch):
    def measure(path):
        write_song(path, audio=mp3_audio(0x33))  # outro programa regravou o arquivo
        strip_gain(path)
        return -7.0, 0.1

    monkeypatch.setattr(loudness, "measure", measure)
    assert not run(lib)
    assert loudness.read_gain(ID3(lib.lib / NAME))[0] is None
    assert lib.stray() == []


def test_rewrite_with_same_size_and_restored_mtime_is_not_written(lib, monkeypatch):
    path = lib.lib / NAME
    before = path.stat()

    def measure(p):
        write_song(p, audio=mp3_audio(0x33))  # outro programa regravou o arquivo
        strip_gain(p)
        with open(p, "r+b") as f:  # mesmo tamanho que o original, para só o conteúdo mudar
            f.truncate(before.st_size)
        os.utime(p, ns=(before.st_atime_ns, before.st_mtime_ns))  # e a data de antes
        return -7.0, 0.1

    monkeypatch.setattr(loudness, "measure", measure)
    assert not run(lib)
    assert loudness.read_gain(ID3(path))[0] is None
    assert lib.stray() == []


def test_waits_for_song_lock_and_cancel_leaves_file_alone(lib):
    keys = swap._lock_keys(lib.lib, swap.track_from_file(lib.lib / NAME), NAME)
    ready, release = threading.Event(), threading.Event()

    def holder():
        from contextlib import ExitStack

        with ExitStack() as stack:
            for key in keys:
                stack.enter_context(songlock.hold(key))
            ready.set()
            release.wait(10)

    t = threading.Thread(target=holder)
    t.start()
    assert ready.wait(10)
    try:
        assert not run(lib, should_stop=lambda: True)  # espera a trava e desiste ao cancelar
        lib.assert_untouched()
        assert songlock.users(keys[0]) == 1  # só quem segura: a análise saiu da fila
    finally:
        release.set()
        t.join(10)
    assert run(lib)  # com a trava livre, grava
    assert loudness.read_gain(ID3(lib.lib / NAME))[0] == pytest.approx(-2.0)


def test_unmeasurable_file_is_left_alone(lib, monkeypatch):
    monkeypatch.setattr(loudness, "measure", lambda p: None)
    assert not run(lib)
    lib.assert_untouched()
    assert lib.stray() == []


def test_analysis_never_holds_lock_while_measuring(lib, monkeypatch):
    keys = swap._lock_keys(lib.lib, swap.track_from_file(lib.lib / NAME), NAME)
    seen = []
    monkeypatch.setattr(loudness, "measure", lambda p: seen.append(songlock.users(keys[0])) or (-2.0, 0.5))
    assert run(lib) and seen == [0]


def test_cancel_in_analyze_missing_stops_before_next_song(lib):
    n = loudness.analyze_missing([lib.lib / NAME], should_stop=lambda: True)
    assert n == 0
    lib.assert_untouched()


# ───────────── a data do arquivo ─────────────
# A Biblioteca usa a data de modificação do MP3 como "adicionada": analisar o volume não pode mudá-la.

OLD_ATIME = 1_577_934_245_100_000_000  # janeiro de 2020; múltiplos de 100 ns, que é o que o NTFS guarda
OLD_MTIME = 1_577_934_245_300_000_000
NEWER_TIME = 1_700_000_000_000_000_000  # novembro de 2023


def set_times(paths, atime=OLD_ATIME, mtime=OLD_MTIME):
    for path in paths:
        os.utime(path, ns=(atime, mtime))


def test_analysis_keeps_the_file_date_in_every_copy(lib):
    set_times(lib.song_paths())
    assert run(lib)
    for path in lib.song_paths():
        assert loudness.has_gain(path), path
        assert path.stat().st_mtime_ns == OLD_MTIME, path
    if lib.links:  # as entradas das playlists continuam sendo o mesmo arquivo, com a mesma data
        assert all(os.path.samefile(lib.lib / NAME, p) for p in lib.song_paths())
    assert lib.stray() == [] and lib.backups() == []


def test_analysis_puts_back_the_access_and_modification_dates_together(lib, monkeypatch):
    set_times(lib.song_paths())
    calls, real = [], os.utime

    def spy(path, *args, **kw):
        calls.append(kw.get("ns"))
        return real(path, *args, **kw)

    monkeypatch.setattr(os, "utime", spy)
    assert run(lib)
    assert calls and set(calls) == {(OLD_ATIME, OLD_MTIME)}


@pytest.mark.parametrize(
    "error",
    [
        OSError(errno.EPERM, "sem permissão"),
        OverflowError("data fora do limite"),
        ValueError("data inválida"),
    ],
    ids=["OSError", "OverflowError", "ValueError"],
)
def test_failing_to_put_the_date_back_only_warns(lib, monkeypatch, caplog, error):
    set_times(lib.song_paths())

    def refuse(*args, **kw):
        raise error

    before_audio = {p: lib.audio_of(p) for p in lib.song_paths()}
    monkeypatch.setattr(os, "utime", refuse)
    with caplog.at_level(logging.WARNING, logger="trackport"):
        assert run(lib)  # o volume foi gravado: só a data não voltou
    assert any(r.levelno == logging.WARNING for r in caplog.records)
    for path in lib.song_paths():
        assert loudness.read_gain(ID3(path))[0] == pytest.approx(-2.0), path
        assert lib.audio_of(path) == before_audio[path], path
    if lib.links:
        assert all(os.path.samefile(lib.lib / NAME, p) for p in lib.song_paths())
    assert lib.stray() == [] and lib.backups() == []


def test_library_keeps_the_added_order_and_shows_the_new_volume(lib):
    other = write_song(lib.lib / "Other - Song.mp3", audio=mp3_audio(0x44), title="Other")
    set_times(lib.song_paths())  # a analisada é a mais antiga
    os.utime(other, ns=(NEWER_TIME, NEWER_TIME))
    index = library.LibraryIndex()
    first = index.scan(lib.root)
    assert [s["file"] for s in first["songs"]] == ["Other - Song.mp3", NAME]
    assert next(s for s in first["songs"] if s["file"] == NAME)["gain"] is None
    assert run(lib)
    data = index.scan(lib.root)  # o mesmo índice, com o cache da primeira leitura
    assert [s["file"] for s in data["songs"]] == ["Other - Song.mp3", NAME]
    song = next(s for s in data["songs"] if s["file"] == NAME)
    assert song["added"] == pytest.approx(OLD_MTIME / 1e9, abs=1e-3)
    assert song["gain"] == pytest.approx(-2.0)  # mesma data e talvez o mesmo tamanho: o cache não vale


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="sem ffmpeg")
def test_real_ffmpeg_measurement_end_to_end(tmp_path, monkeypatch):
    import subprocess

    box = Lib(tmp_path, monkeypatch)
    monkeypatch.undo()  # volta o `measure` de verdade
    tone = box.lib / "tom.mp3"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", str(tone)],
        check=True,
        timeout=60,
    )
    shutil.copyfile(tone, box.lib / NAME)  # no mesmo arquivo: os links continuam
    tone.unlink()
    tags = ID3()
    tags.add(TIT2(encoding=3, text="Song"))  # a capa falsa dos outros testes confundiria o ffmpeg
    tags.save(box.lib / NAME, v2_version=3)
    assert loudness.analyze_missing([box.lib / NAME]) == 1
    assert loudness.read_gain(ID3(box.lib / NAME))[0] is not None
    assert all(os.path.samefile(box.lib / NAME, p) for p in box.song_paths())
    assert box.stray() == []
