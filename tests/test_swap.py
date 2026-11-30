"""Troca de áudio: a ordem dos passos, as falhas em cada um (com links físicos e com cópias separadas), a
recuperação na abertura e as travas. Nenhum teste usa a Lixeira nem a rede."""

from __future__ import annotations

import os
import shutil
import threading
import time
from pathlib import Path

import pytest
from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1, TXXX, USLT

from trackport import downloader, identity, library, loudness, origin, songlock, swap

NAME = "Art - Song.mp3"
OLD_AUDIO = b"OLD-AUDIO-" * 50
NEW_AUDIO = b"NEW-AUDIO-" * 60
VID = "dQw4w9WgXcQ"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def write_song(path: Path, audio: bytes = OLD_AUDIO, title: str = "Song") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(audio)
    tags = ID3()
    tags.add(TIT2(encoding=3, text=title))
    tags.add(TPE1(encoding=3, text=["Art"]))
    tags.add(TALB(encoding=3, text="Álbum"))
    tags.add(APIC(encoding=3, mime="image/png", type=3, desc="Cover", data=PNG))
    tags.add(USLT(encoding=3, lang="eng", desc="", text="la la la"))
    for desc, value in (
        (identity.SPOTIFY_TAG, "sp1"),
        (identity.DURATION_TAG, "200"),
        (origin.ORIGIN_TAG, "spotify"),
        (origin.ORIGIN_ID_TAG, "4uLU6hMCjMI75M1A2tKUQC"),
        (loudness.GAIN_TAG, "-9.00 dB"),
        (loudness.PEAK_TAG, "0.900000"),
        (origin.AUDIO_VIDEO_TAG, "aaaaaaaaaaa"),
        (origin.AUDIO_CHOSEN_TAG, "0"),
    ):
        tags.add(TXXX(encoding=3, desc=desc, text=value))
    tags.save(path)
    return path


class Lib:
    """Biblioteca com a mesma música em "Todas as músicas" e em duas playlists."""

    def __init__(self, tmp_path: Path, monkeypatch, links: bool = True, playlists=("A", "B")):
        self.root = tmp_path / "TrackPort"
        self.lib = library.all_songs_dir(self.root)
        self.links = links
        if not links:
            monkeypatch.setattr(swap, "_link", self._no_link)
        write_song(self.lib / NAME)
        self.folders = {}
        for p in playlists:
            folder = self.root / p
            folder.mkdir(parents=True)
            if links:
                os.link(self.lib / NAME, folder / NAME)
            else:
                shutil.copy2(self.lib / NAME, folder / NAME)
            self.folders[p] = folder
        (self.lib / "Art - Song.lrc").write_text("[00:01.00]la\n", encoding="utf-8")
        self.originals = {p: p.read_bytes() for p in self.song_paths()}
        monkeypatch.setattr(loudness, "measure", lambda path: (-2.0, 0.5))

    @staticmethod
    def _no_link(src, dst):
        raise OSError("sem links físicos neste disco")

    def song_paths(self) -> list[Path]:
        return [self.lib / NAME, *(f / NAME for f in self.folders.values())]

    def fetch(self, audio: bytes = NEW_AUDIO, calls: list | None = None):
        def fetch_audio(track, vid, work, bitrate, notify, cancelled):
            if calls is not None:
                calls.append((track.audio_id, vid))
            notify(downloader.DOWNLOADING, 0.5, None)
            out = work / "audio.mp3"
            out.write_bytes(audio)
            return out, {"title": "Vídeo novo", "channel": "Art", "duration": 201}

        return fetch_audio

    def swap(self, fetch=None, **kw):
        return swap.run(self.root, NAME, VID, fetch or self.fetch(), "0", **kw)

    @staticmethod
    def audio_of(path: Path) -> bytes:
        return path.read_bytes()[ID3(path).size :]

    def assert_untouched(self):
        for path, content in self.originals.items():
            assert path.read_bytes() == content, path

    def stray(self) -> list[str]:
        """Arquivos temporários da troca que sobraram em qualquer pasta."""
        found = []
        for p in self.root.rglob("*"):
            if p.is_file() and p.name.startswith((swap.STAGE_PREFIX, swap.UNDO_PREFIX)):
                found.append(str(p.relative_to(self.root)))
            if p.is_dir() and p.name.startswith(downloader.TMP_PREFIX):
                found.append(str(p.relative_to(self.root)))
        return found

    def final_names(self) -> dict[str, set[str]]:
        return {
            d.name: {p.name for p in d.iterdir() if not p.name.startswith(".")}
            for d in [self.lib, *self.folders.values()]
        }

    def backups(self) -> list[Path]:
        return sorted(self.root.glob(f"{swap.BACKUP_PREFIX}*"))


@pytest.fixture(params=["links", "copies"])
def lib(request, tmp_path, monkeypatch):
    return Lib(tmp_path, monkeypatch, links=request.param == "links")


# ───────────── o caminho feliz ─────────────


def test_swap_replaces_every_copy_and_keeps_everything_else(lib):
    calls: list = []
    names_before = lib.final_names()
    res = lib.swap(lib.fetch(calls=calls))
    assert calls == [(VID, VID)]
    for path in lib.song_paths():
        assert lib.audio_of(path) == NEW_AUDIO, path
    if lib.links:
        assert os.path.samefile(lib.lib / NAME, lib.folders["A"] / NAME)  # continua link físico
    assert res.playlists == ["A", "B"] and res.kept == []
    assert lib.final_names() == names_before  # nomes, .lrc e o resto: nada novo, nada a menos
    assert (lib.lib / "Art - Song.lrc").read_text(encoding="utf-8") == "[00:01.00]la\n"
    tags = ID3(lib.lib / NAME)
    assert str(tags["TIT2"]) == "Song" and str(tags["TALB"]) == "Álbum" and tags.getall("APIC")[0].data == PNG
    assert tags.getall("USLT")[0].text == "la la la"
    assert str(tags[f"TXXX:{identity.SPOTIFY_TAG}"]) == "sp1" and origin.read_origin(tags)["id"]
    audio = origin.read_audio(tags)
    assert audio["video_id"] == VID and audio["title"] == "Vídeo novo" and audio["chosen"] is True
    assert audio["duration"] == 201 and audio["artist_channel"] is True
    assert "TXXX:TRACKPORT_VIDEO" not in tags  # o áudio escolhido nunca vira identidade
    assert lib.stray() == []


def test_old_replaygain_is_removed_and_the_new_one_measured(lib, monkeypatch):
    lib.swap()
    assert loudness.read_gain(ID3(lib.lib / NAME)) == (pytest.approx(-2.0), pytest.approx(0.5))
    # sem ffmpeg: a faixa fica sem ganho, e o antigo nunca volta
    monkeypatch.setattr(loudness, "measure", lambda path: None)
    for p in lib.song_paths():
        p.unlink()
    write_song(lib.lib / NAME)
    for folder in lib.folders.values():
        shutil.copy2(lib.lib / NAME, folder / NAME)
    lib.swap()
    assert loudness.read_gain(ID3(lib.lib / NAME)) == (None, None)


def test_trash_gets_the_old_audio_when_it_works(lib, monkeypatch):
    sent: list[tuple[Path, bytes]] = []
    monkeypatch.setattr(swap, "send_to_trash", lambda p: sent.append((p, (p / NAME).read_bytes())))
    res = lib.swap()
    assert res.backup_kept is False and res.message == ""
    [(backup, content)] = sent
    assert backup.name.startswith(swap.BACKUP_PREFIX) and content == lib.originals[lib.lib / NAME]


def test_without_a_recycle_bin_the_backup_stays_and_the_user_is_told(lib):
    res = lib.swap()  # a Lixeira está desligada: a função padrão recusa
    assert res.backup_kept is True and "guardado" in res.message and res.backup.startswith(swap.BACKUP_PREFIX)
    [backup] = lib.backups()
    assert backup.name == res.backup and (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]
    assert str(lib.root) not in res.message


def test_recycle_bin_failure_keeps_the_backup_and_never_undoes_the_swap(lib, monkeypatch):
    def broken(path):
        raise OSError("lixeira quebrada")

    monkeypatch.setattr(swap, "send_to_trash", broken)
    res = lib.swap()
    assert res.backup_kept is True
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    [backup] = lib.backups()
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]


def test_same_name_but_different_file_is_left_alone_and_listed(lib):
    other = lib.root / "C"
    write_song(other / NAME, audio=b"OUTRA GRAVACAO " * 20, title="Outra")
    kept_bytes = (other / NAME).read_bytes()
    res = lib.swap()
    assert (other / NAME).read_bytes() == kept_bytes
    assert res.kept == [{"playlist": "C", "reason": "different"}] and "C" not in res.playlists
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())


def test_symlinks_are_never_followed(lib, tmp_path):
    outside = tmp_path / "fora.mp3"
    outside.write_bytes(b"FORA")
    d = lib.root / "D"
    d.mkdir()
    try:
        (d / NAME).symlink_to(outside)
    except (OSError, NotImplementedError):
        pytest.skip("sem permissão para criar link simbólico")
    res = lib.swap()
    assert outside.read_bytes() == b"FORA" and (d / NAME).is_symlink()
    assert res.kept == [{"playlist": "D", "reason": "symlink"}]
    assert not list(d.glob(".trackport-*"))


def test_favorites_history_playlist_order_and_lrc_do_not_change(lib):
    from trackport import userdata

    userdata.set_favorite(lib.root, NAME, True)
    userdata.record_play(lib.root, NAME)
    library.write_playlist(lib.folders["A"], ["Outra", "Art - Song"])
    m3u = (lib.folders["A"] / "A.m3u8").read_text(encoding="utf-8")
    lib.swap()
    assert userdata.favorites(lib.root) == [NAME] and userdata.stats(lib.root)["plays"][NAME]["count"] == 1
    assert (lib.folders["A"] / "A.m3u8").read_text(encoding="utf-8") == m3u


# ───────────── falhas em cada passo ─────────────


def settled(lib):
    lib.assert_untouched()
    assert lib.stray() == []
    assert all(n.endswith((".mp3", ".lrc", ".m3u8")) for names in lib.final_names().values() for n in names)


def test_download_failure_changes_nothing(lib):
    def no_audio(track, vid, work, bitrate, notify, cancelled):
        return None, {}

    with pytest.raises(swap.SwapError) as e:
        lib.swap(no_audio)
    assert e.value.code == "download_failed"
    settled(lib)
    assert lib.backups() == []

    def boom(track, vid, work, bitrate, notify, cancelled):
        (work / "audio.mp3").write_bytes(b"meio")
        raise RuntimeError("rede caiu em C:\\segredo")

    with pytest.raises(swap.SwapError) as e:
        lib.swap(boom)
    assert e.value.code == "download_failed" and "segredo" not in e.value.message
    settled(lib)


def test_cancel_after_the_download_changes_nothing(lib):
    flag = {"stop": False}

    def fetch(track, vid, work, bitrate, notify, cancelled):
        flag["stop"] = True
        (work / "audio.mp3").write_bytes(NEW_AUDIO)
        return work / "audio.mp3", {}

    with pytest.raises(downloader.Cancelled):
        lib.swap(fetch, should_cancel=lambda: flag["stop"])
    settled(lib)
    assert lib.backups() == []


def test_tags_failure_changes_nothing(lib, monkeypatch):
    def broken(*a, **kw):
        raise OSError("sem espaço")

    monkeypatch.setattr(swap, "_prepare", broken)
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code == "tags_failed"
    settled(lib)
    assert lib.backups() == []


class Failer:
    """Troca uma função de disco da troca por uma que falha na N-ésima chamada (uma vez só)."""

    def __init__(self, monkeypatch, attr: str, nth: int, exc: Exception):
        self.real = getattr(swap, attr)
        self.calls, self.nth, self.exc = 0, nth, exc
        monkeypatch.setattr(swap, attr, self)

    def __call__(self, *a, **kw):
        self.calls += 1
        if self.calls == self.nth:
            raise self.exc
        return self.real(*a, **kw)


# o 1º _stage é o da cópia de segurança; depois, para cada cópia (2 playlists e "Todas as músicas"), o arquivo
# novo e o de desfazer: 7 chamadas
@pytest.mark.parametrize("nth", [1, 2, 3, 4, 5, 6, 7])
def test_failure_staging_the_backup_or_the_files_changes_nothing(lib, monkeypatch, nth):
    Failer(monkeypatch, "_stage", nth, OSError("disco cheio"))
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code in ("backup_failed", "failed")
    settled(lib)


def test_a_failed_backup_leaves_no_half_backup_folder(lib, monkeypatch):
    Failer(monkeypatch, "_stage", 1, OSError("disco cheio"))
    with pytest.raises(swap.SwapError):
        lib.swap()
    assert lib.backups() == []


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_failure_replacing_any_copy_undoes_every_swap_already_done(lib, monkeypatch, nth):
    Failer(monkeypatch, "_replace", nth, OSError("falhou a troca"))
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code == "failed" and "continua como estava" in e.value.message
    settled(lib)
    if lib.links:  # e os links físicos continuam ligando as cópias entre si
        assert os.path.samefile(lib.lib / NAME, lib.folders["A"] / NAME)
    [backup] = lib.backups()  # sem Lixeira a cópia de segurança fica
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]
    assert e.value.backup_kept is True


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_file_in_use_on_windows_says_so_and_changes_nothing(lib, monkeypatch, nth):
    Failer(monkeypatch, "_replace", nth, PermissionError(13, "O arquivo está sendo usado"))
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code == "in_use"
    assert e.value.message == "A música está em uso. Pare a música e tente de novo."
    settled(lib)


def test_rollback_that_also_fails_keeps_the_backup_and_says_so(lib, monkeypatch):
    real = swap._replace
    state = {"n": 0}

    def flaky(src, dst):
        state["n"] += 1
        if state["n"] >= 3:  # a última cópia ("Todas as músicas") não troca, e voltar as outras também falha
            raise PermissionError(13, "em uso")
        real(src, dst)

    monkeypatch.setattr(swap, "_replace", flaky)
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code == "rollback_failed" and e.value.backup_kept is True
    [backup] = lib.backups()
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]  # o antigo continua inteiro
    assert (lib.lib / NAME).read_bytes() == lib.originals[lib.lib / NAME]  # a última nunca foi trocada
    for folder in lib.folders.values():  # as trocadas continuam com um arquivo inteiro
        assert lib.audio_of(folder / NAME) in (OLD_AUDIO, NEW_AUDIO)
    undo = list(lib.root.rglob(f"{swap.UNDO_PREFIX}*"))
    assert undo and all(p.read_bytes() == lib.originals[lib.lib / NAME] for p in undo)  # recuperável à mão


def test_every_final_name_always_holds_a_whole_old_or_new_file(lib, monkeypatch):
    real = swap._replace
    seen = []

    def watching(src, dst):
        for p in lib.song_paths():
            seen.append(p.read_bytes() == lib.originals[p] or lib.audio_of(p) == NEW_AUDIO)
        real(src, dst)

    monkeypatch.setattr(swap, "_replace", watching)
    lib.swap()
    assert seen and all(seen)


def test_file_changed_while_the_new_audio_downloads_is_not_overwritten(lib):
    def fetch(track, vid, work, bitrate, notify, cancelled):
        tags = ID3(lib.lib / NAME)
        tags.add(TIT2(encoding=3, text="Título corrigido pela pessoa"))
        tags.save(lib.lib / NAME)  # a pessoa mexeu nas tags enquanto baixava
        (work / "audio.mp3").write_bytes(NEW_AUDIO)
        return work / "audio.mp3", {}

    with pytest.raises(swap.SwapError) as e:
        lib.swap(fetch)
    assert e.value.code == "changed"
    assert str(ID3(lib.lib / NAME)["TIT2"]) == "Título corrigido pela pessoa"
    assert lib.stray() == []


# ───────────── o programa para no meio e recupera ─────────────


class Crash(BaseException):
    """O processo morreu (não é um erro tratável)."""


def test_crash_in_the_middle_leaves_every_name_whole_and_the_backup_recoverable(lib, monkeypatch):
    real = swap._replace
    n = {"i": 0}

    def dying(src, dst):
        n["i"] += 1
        if n["i"] == 2:
            raise Crash
        real(src, dst)

    monkeypatch.setattr(swap, "_replace", dying)
    with pytest.raises(Crash):
        lib.swap()
    for p in lib.song_paths():
        assert lib.audio_of(p) in (OLD_AUDIO, NEW_AUDIO), p  # nenhum nome ficou pela metade
    [backup] = lib.backups()
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]
    before = {p: p.read_bytes() for p in lib.song_paths()}
    assert swap.recover(lib.root) == []  # nada sumiu: nada é mexido
    assert {p: p.read_bytes() for p in lib.song_paths()} == before and lib.backups() == [backup]


def test_recover_restores_an_original_that_is_missing_and_never_deletes_the_backup(lib):
    lib.swap()
    [backup] = lib.backups()
    (lib.lib / NAME).unlink()
    assert swap.recover(lib.root) == [NAME]
    assert (lib.lib / NAME).read_bytes() == lib.originals[lib.lib / NAME]  # o antigo, byte a byte
    assert (backup / NAME).exists() and (backup / swap.MANIFEST).exists()
    assert swap.recover(lib.root) == []  # já existe: nunca sobrescreve
    assert not list(lib.lib.glob(f"{swap.UNDO_PREFIX}*"))


def test_recover_never_overwrites_an_existing_file(lib):
    lib.swap()
    current = (lib.lib / NAME).read_bytes()
    assert swap.recover(lib.root) == [] and (lib.lib / NAME).read_bytes() == current


def test_recover_only_restores_when_the_backup_is_clearly_the_original(lib):
    lib.swap()
    [backup] = lib.backups()
    (lib.lib / NAME).unlink()
    good = (backup / NAME).read_bytes()
    (backup / NAME).write_bytes(b"adulterado")  # não é mais o que o registro diz
    assert swap.recover(lib.root) == [] and not (lib.lib / NAME).exists()
    (backup / NAME).write_bytes(good)
    manifest = (backup / swap.MANIFEST).read_text(encoding="utf-8")
    (backup / swap.MANIFEST).write_text("não é json", encoding="utf-8")
    assert swap.recover(lib.root) == []
    (backup / swap.MANIFEST).write_text('{"name": "../fora.mp3", "size": 1, "sha256": "x"}', encoding="utf-8")
    assert swap.recover(lib.root) == [] and not (lib.root / "fora.mp3").exists()
    (backup / swap.MANIFEST).write_text(manifest, encoding="utf-8")
    assert swap.recover(lib.root) == [NAME]  # com tudo certo, volta


def test_backups_never_match_the_temp_folder_cleanup(lib):
    lib.swap()
    [backup] = lib.backups()
    assert not downloader.is_tmp_name(backup.name)
    old = time.time() - 10 * 24 * 3600
    os.utime(backup, (old, old))
    assert downloader.clean_stale(lib.lib, older_than=0) == 0
    assert downloader.clean_stale(lib.root, older_than=0) == 0
    downloader.remove_tmp(backup)  # nem o apagador direto de temporários toca nela
    assert backup.is_dir() and (backup / NAME).exists() and library.cleanup_temp(lib.root) == 0


def test_backup_folders_are_not_playlists_or_songs(lib):
    lib.swap()
    assert [p.name for p in library.playlist_dirs(lib.root)] == ["A", "B"]
    data = library.LibraryIndex().scan(lib.root)
    assert [s["file"] for s in data["songs"]] == [NAME]


# ───────────── trava e concorrência ─────────────


def test_two_swaps_of_the_same_song_run_one_at_a_time(lib):
    active, peak = [0], [0]
    guard = threading.Lock()

    def fetch_for(audio):
        def fetch(track, vid, work, bitrate, notify, cancelled):
            with guard:
                active[0] += 1
                peak[0] = max(peak[0], active[0])
            time.sleep(0.1)
            (work / "audio.mp3").write_bytes(audio)
            with guard:
                active[0] -= 1
            return work / "audio.mp3", {}

        return fetch

    results, errors = [], []

    def go(audio):
        try:
            results.append(lib.swap(fetch_for(audio)))
        except Exception as e:
            errors.append(e)

    first, second = b"PRIMEIRO-" * 40, b"SEGUNDO--" * 40
    threads = [threading.Thread(target=go, args=(a,)) for a in (first, second)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(20)
    assert not errors and len(results) == 2 and peak[0] == 1
    final = {lib.audio_of(p) for p in lib.song_paths()}
    assert len(final) == 1 and final <= {first, second}
    assert len(lib.backups()) == 2 and lib.stray() == []


def test_a_swap_waits_for_a_job_that_is_fetching_the_same_song(lib):
    track = swap.track_from_file(lib.lib / NAME)
    key = library.lock_key(lib.lib, track)
    entered, release, done = threading.Event(), threading.Event(), threading.Event()

    def job():
        with songlock.hold(key):  # é o que library.fetch faz durante o download
            entered.set()
            release.wait(10)

    holder = threading.Thread(target=job)
    holder.start()
    assert entered.wait(5)

    def run_swap():
        lib.swap()
        done.set()

    t = threading.Thread(target=run_swap)
    t.start()
    assert not done.wait(0.5)  # espera o job: não troca nada enquanto ele baixa
    lib.assert_untouched()
    release.set()
    holder.join(5)
    assert done.wait(10)
    t.join(5)
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())


def test_waiting_for_the_lock_can_be_cancelled(lib):
    track = swap.track_from_file(lib.lib / NAME)
    key = library.lock_key(lib.lib, track)
    with songlock.hold(key), pytest.raises(downloader.Cancelled):
        swap.run(lib.root, NAME, VID, lib.fetch(), "0", should_cancel=lambda: True)
    lib.assert_untouched()


def test_swap_touches_only_folders_of_the_library(lib, tmp_path):
    outside = tmp_path / "Fora"
    write_song(outside / NAME, audio=OLD_AUDIO)
    before = (outside / NAME).read_bytes()
    lib.swap()
    assert (outside / NAME).read_bytes() == before


# ───────────── a faixa vem das tags ─────────────


def test_track_comes_from_the_tags_with_the_source_duration_or_zero(tmp_path):
    path = write_song(tmp_path / NAME)
    t = swap.track_from_file(path)
    assert (t.title, t.artists, t.album, t.duration) == ("Song", ["Art"], "Álbum", 200)
    assert (t.spotify_id, t.source, t.source_id) == ("sp1", "spotify", "4uLU6hMCjMI75M1A2tKUQC")
    tags = ID3(path)
    tags.delall(f"TXXX:{identity.DURATION_TAG}")
    tags.save(path)
    assert swap.track_from_file(path).duration == 0  # a duração do áudio nunca serve de referência
    bare = tmp_path / "Fulano - Sem tags.mp3"
    bare.write_bytes(b"x")
    t = swap.track_from_file(bare)
    assert (t.artists, t.title, t.duration) == (["Fulano"], "Sem tags", 0)


def test_swap_rejects_names_that_are_not_songs_of_the_library(lib):
    for name in ("../x.mp3", "x.txt", ".trackport-x.mp3", "nao existe.mp3", "a/b.mp3"):
        with pytest.raises(swap.SwapError) as e:
            swap.run(lib.root, name, VID, lib.fetch(), "0")
        assert e.value.code == "not_found"
    lib.assert_untouched()
