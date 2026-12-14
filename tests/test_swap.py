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

from trackport import downloader, identity, library, loudness, matcher, origin, songlock, swap, tagger

NAME = "Art - Song.mp3"
OLD_AUDIO = b"OLD-AUDIO-" * 50


def mp3_audio(fill: int, frames: int = 80) -> bytes:
    """Quadros MP3 válidos (MPEG-1 Layer III, 128 kbps, 44,1 kHz); 80 quadros são cerca de 2 segundos."""
    return (b"\xff\xfb\x90\x64" + b"\x00" * 32 + bytes([fill]) * 381) * frames


NEW_AUDIO = mp3_audio(0x22)
NEW_SECONDS = 2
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
            return out, {"title": "Vídeo novo", "channel": "Art", "duration": NEW_SECONDS}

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
        parent = self.root / swap.BACKUP_DIR
        return sorted(parent.iterdir()) if parent.is_dir() else []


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
    assert res.backup_kept is False and lib.backups() == []  # o antigo foi conferido e apagado
    assert (lib.lib / "Art - Song.lrc").read_text(encoding="utf-8") == "[00:01.00]la\n"
    tags = ID3(lib.lib / NAME)
    assert str(tags["TIT2"]) == "Song" and str(tags["TALB"]) == "Álbum" and tags.getall("APIC")[0].data == PNG
    assert tags.getall("USLT")[0].text == "la la la"
    assert str(tags[f"TXXX:{identity.SPOTIFY_TAG}"]) == "sp1" and origin.read_origin(tags)["id"]
    audio = origin.read_audio(tags)
    assert audio["video_id"] == VID and audio["title"] == "Vídeo novo" and audio["chosen"] is True
    assert audio["duration"] == NEW_SECONDS and audio["artist_channel"] is True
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


def test_soundcloud_preview_only_changes_nothing_and_says_so(lib):
    def preview(track, vid, work, bitrate, notify, cancelled):
        (work / "audio.mp3").write_bytes(b"trinta segundos")
        raise downloader.PreviewOnly

    with pytest.raises(swap.SwapError) as e:
        swap.run(lib.root, NAME, "tv-fm/teku-ising", preview, "0")
    assert e.value.code == "preview_only" and "30 s" in e.value.message
    settled(lib)
    assert lib.backups() == []


def test_swap_to_a_soundcloud_track_records_its_service(lib):
    calls = []
    swap.run(lib.root, NAME, "tv-fm/teku-ising", lib.fetch(calls=calls), "0")
    assert calls == [("tv-fm/teku-ising", "tv-fm/teku-ising")]  # a escolha vai em `audio_id`
    audio = origin.read_audio(ID3(lib.lib / NAME))
    assert audio["service"] == "soundcloud" and audio["video_id"] == "tv-fm/teku-ising" and audio["chosen"]


def _without_cover(lib) -> None:
    for path in lib.song_paths():
        tags = ID3(path)
        tags.delall("APIC")
        tags.save(path)


def test_song_without_cover_gets_the_cover_of_the_new_audio(lib, monkeypatch):
    _without_cover(lib)
    asked = []

    def cover(track, audio, thumb):
        asked.append((audio.video_id, thumb))
        return PNG

    monkeypatch.setattr(tagger, "fetch_cover", cover)
    art = "https://i1.sndcdn.com/artworks-abc-original.jpg"

    def fetch(track, vid, work, bitrate, notify, cancelled):
        (work / "audio.mp3").write_bytes(NEW_AUDIO)
        return work / "audio.mp3", {"title": "Faixa", "duration": NEW_SECONDS, "thumbnail": art}

    swap.run(lib.root, NAME, "tv-fm/teku-ising", fetch, "0")
    assert asked == [("tv-fm/teku-ising", art)]
    for path in lib.song_paths():
        pic = ID3(path).getall("APIC")[0]
        assert pic.data == PNG and pic.mime == "image/png", path


def test_song_with_cover_keeps_it_and_is_not_looked_up(lib, monkeypatch):
    monkeypatch.setattr(tagger, "fetch_cover", lambda *a: pytest.fail("não devia buscar capa"))
    lib.swap()
    assert ID3(lib.lib / NAME).getall("APIC")[0].data == PNG


def test_cover_failure_does_not_stop_the_swap(lib, monkeypatch):
    _without_cover(lib)

    def boom(*a):
        raise RuntimeError("sem rede")

    monkeypatch.setattr(tagger, "fetch_cover", boom)
    lib.swap()
    for path in lib.song_paths():
        assert lib.audio_of(path) == NEW_AUDIO and ID3(path).getall("APIC") == [], path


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
    assert lib.backups() == [] and e.value.backup_kept is False  # a volta foi conferida: o antigo sai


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
    """O processo morreu (não é um erro tratável: nenhuma volta roda)."""


def crash_after(lib, monkeypatch, nth: int) -> Path:
    """Faz a troca morrer logo depois do `nth`-ésimo `os.replace` e devolve a subpasta do áudio antigo."""
    real = swap._replace
    n = {"i": 0}

    def dying(src, dst):
        real(src, dst)
        n["i"] += 1
        if n["i"] == nth:
            raise Crash

    monkeypatch.setattr(swap, "_replace", dying)
    with pytest.raises(Crash):
        lib.swap()
    monkeypatch.setattr(swap, "_replace", real)
    [backup] = lib.backups()
    return backup


def swap_keeping_backup(lib, monkeypatch, **kw):
    """Uma troca que dá certo mas não apaga o áudio antigo (para testar o que a recuperação faz com ele)."""
    real = swap._cleanup
    monkeypatch.setattr(swap, "_cleanup", lambda *a: False)
    try:
        res = lib.swap(**kw)
    finally:
        monkeypatch.setattr(swap, "_cleanup", real)
    [backup] = lib.backups()
    return res, backup


def manifest_of(backup: Path) -> dict:
    import json

    return json.loads((backup / swap.MANIFEST).read_text(encoding="utf-8"))


def write_manifest(backup: Path, **changes) -> None:
    import json

    data = {**manifest_of(backup), **changes}
    (backup / swap.MANIFEST).write_text(json.dumps(data), encoding="utf-8")


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_crash_after_each_replace_is_rolled_back_or_proved_finished_at_startup(lib, monkeypatch, nth):
    backup = crash_after(lib, monkeypatch, nth)
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]  # o original continua guardado
    assert manifest_of(backup)["state"] == "swapping"
    for p in lib.song_paths():
        assert lib.audio_of(p) in (OLD_AUDIO, NEW_AUDIO), p  # nenhum nome ficou pela metade
    first = swap.recover(lib.root)
    snapshot = {p: p.read_bytes() for p in lib.song_paths()}
    if nth < 3:  # parou no meio: tudo volta ao antigo, byte a byte
        assert len(first) == nth and snapshot == lib.originals
    else:  # as três trocadas: a troca tinha terminado, só faltou a marca
        assert first == [] and all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    assert lib.stray() == []  # só os `.part` desta troca, e só depois de recuperar
    assert lib.backups() == [] and not (lib.root / swap.BACKUP_DIR).exists()  # tudo conferido: apagada
    assert swap.recover(lib.root) == []  # de novo: nada muda
    assert {p: p.read_bytes() for p in lib.song_paths()} == snapshot
    res = lib.swap()  # uma nova troca depois da recuperação atualiza todas as cópias
    assert res.kept == [] and all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())


def test_the_first_swap_after_opening_recovers_before_doing_anything(lib, monkeypatch):
    crash_after(lib, monkeypatch, 1)
    monkeypatch.setattr(swap, "_recovered", set())  # processo novo
    order = []
    real = swap.recover

    def watching(root):
        order.append("recover")
        return real(root)

    monkeypatch.setattr(swap, "recover", watching)
    res = lib.swap()
    assert order == ["recover"] and res.kept == []
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())


def test_recovery_takes_the_song_lock(lib, monkeypatch):
    crash_after(lib, monkeypatch, 1)
    key = library.lock_key(lib.lib, swap.track_from_file(lib.lib / NAME))
    done = threading.Event()
    with songlock.hold(key):
        t = threading.Thread(target=lambda: (swap.recover(lib.root), done.set()))
        t.start()
        assert not done.wait(0.5)
        assert lib.audio_of(lib.folders["A"] / NAME) == NEW_AUDIO  # ainda esperando
    assert done.wait(10)
    t.join(5)
    assert lib.audio_of(lib.folders["A"] / NAME) == OLD_AUDIO


@pytest.mark.parametrize("state", ["created", "swapped", "rolled_back"])
def test_a_deleted_song_never_comes_back_for_finished_or_untouched_swaps(lib, monkeypatch, state):
    _, backup = swap_keeping_backup(lib, monkeypatch)
    write_manifest(backup, state=state)
    (backup / swap.DONE_MARK).unlink(missing_ok=True)
    for p in lib.song_paths():
        p.unlink()
    assert swap.recover(lib.root) == []
    assert not any(p.exists() for p in lib.song_paths())
    assert (backup / NAME).exists()  # sem os arquivos, nada é conferido nem apagado


def test_a_deleted_song_never_comes_back_when_the_completion_writes_fail(lib, monkeypatch):
    real = swap._durable_write

    def no_mark(path, text):
        if path.name == swap.DONE_MARK:
            raise OSError("sem espaço")
        real(path, text)

    monkeypatch.setattr(swap, "_set_state", lambda backup, state: False)
    monkeypatch.setattr(swap, "_durable_write", no_mark)
    res = lib.swap()
    [backup] = lib.backups()
    assert res.backup_kept is True and manifest_of(backup)["state"] == "swapping"
    assert not (backup / swap.DONE_MARK).exists()  # nem a marca nem o estado: só resta a prova pelo conteúdo
    monkeypatch.undo()
    monkeypatch.setattr(loudness, "measure", lambda path: (-2.0, 0.5))
    for p in lib.song_paths():
        p.unlink()
    assert swap.recover(lib.root) == [] and not any(p.exists() for p in lib.song_paths())
    assert (backup / NAME).exists()


def test_a_finished_swap_whose_marks_failed_is_proved_finished_by_the_hashes(lib, monkeypatch):
    real = swap._durable_write

    def no_mark(path, text):
        if path.name == swap.DONE_MARK:
            raise OSError("sem espaço")
        real(path, text)

    monkeypatch.setattr(swap, "_set_state", lambda backup, state: False)
    monkeypatch.setattr(swap, "_durable_write", no_mark)
    lib.swap()
    monkeypatch.undo()
    monkeypatch.setattr(loudness, "measure", lambda path: (-2.0, 0.5))
    assert swap.recover(lib.root) == []  # todas têm o áudio novo: terminou, nada é desfeito
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    assert lib.backups() == []  # e a limpeza que faltava foi feita


def test_deleting_a_song_after_a_finished_swap_never_brings_anything_back(lib):
    lib.swap()
    for p in lib.song_paths():
        p.unlink()
    assert swap.recover(lib.root) == [] and lib.backups() == []
    assert not any(p.exists() for p in lib.song_paths())


def test_user_changes_after_the_crash_are_respected(lib, monkeypatch):
    backup = crash_after(lib, monkeypatch, 2)  # A e B com o áudio novo; "Todas as músicas" com o antigo
    a, b = lib.folders["A"] / NAME, lib.folders["B"] / NAME
    a.write_bytes(b"A PESSOA EDITOU ISTO")
    b.unlink()  # a pessoa apagou a cópia da playlist B
    assert swap.recover(lib.root) == []
    assert a.read_bytes() == b"A PESSOA EDITOU ISTO" and not b.exists()  # nada tocado, nada recriado
    assert (lib.lib / NAME).read_bytes() == lib.originals[lib.lib / NAME]
    assert manifest_of(backup)["state"] == "rolled_back" and (backup / NAME).exists()  # há dúvida: guarda


def test_a_symlink_where_a_copy_was_is_never_followed(lib, monkeypatch, tmp_path):
    crash_after(lib, monkeypatch, 2)
    a = lib.folders["A"] / NAME
    target = tmp_path / "alvo.mp3"
    target.write_bytes(a.read_bytes())  # o mesmo áudio novo, mas do outro lado de um link
    a.unlink()
    try:
        a.symlink_to(target)
    except (OSError, NotImplementedError):
        pytest.skip("sem permissão para criar link simbólico")
    swap.recover(lib.root)
    assert a.is_symlink() and lib.audio_of(target) == NEW_AUDIO
    assert len(lib.backups()) == 1  # um alvo é link: o áudio antigo fica guardado


def test_a_replace_that_fails_during_recovery_works_the_next_time(lib, monkeypatch):
    backup = crash_after(lib, monkeypatch, 2)

    def in_use(src, dst):
        raise PermissionError(13, "em uso")

    real = swap._replace
    monkeypatch.setattr(swap, "_replace", in_use)
    assert swap.recover(lib.root) == []  # não derruba nada
    assert manifest_of(backup)["state"] == "swapping" and lib.audio_of(lib.folders["A"] / NAME) == NEW_AUDIO
    assert lib.stray() != []  # os `.part` ainda podem ser úteis: ficam
    monkeypatch.setattr(swap, "_replace", real)
    assert len(swap.recover(lib.root)) == 2
    assert {p: p.read_bytes() for p in lib.song_paths()} == lib.originals
    assert lib.stray() == [] and lib.backups() == []


def test_rollback_failed_is_recovered_by_the_same_rule(lib, monkeypatch):
    real = swap._replace
    state = {"n": 0}

    def flaky(src, dst):
        state["n"] += 1
        if state["n"] >= 3:
            raise PermissionError(13, "em uso")
        real(src, dst)

    monkeypatch.setattr(swap, "_replace", flaky)
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code == "rollback_failed"
    monkeypatch.setattr(swap, "_replace", real)
    [backup] = lib.backups()
    assert manifest_of(backup)["state"] == "rollback_failed"
    assert len(swap.recover(lib.root)) == 2
    assert {p: p.read_bytes() for p in lib.song_paths()} == lib.originals
    assert lib.stray() == [] and lib.backups() == []


def test_manifest_that_cannot_be_written_before_the_first_replace_changes_nothing(lib, monkeypatch):
    for nth in (1, 2):  # 1: ao guardar o antigo; 2: o registro completo, logo antes de trocar
        with monkeypatch.context() as m:
            Failer(m, "_write_manifest", nth, OSError("disco cheio"))
            with pytest.raises(swap.SwapError):
                lib.swap()
        settled(lib)


@pytest.mark.parametrize(
    "tamper",
    [
        {"targets": ["../vitima", "Todas as músicas"]},
        {"targets": ["A/../../vitima"]},
        {"targets": ["C:vitima"]},
        {"targets": ["/tmp/vitima"]},
        {"targets": ["a\\b"]},
        {"targets": [".trackport-audios-antigos"]},
        {"name": "../vitima.mp3"},
        {"name": "x/y.mp3"},
        {"name": "C:\\x.mp3"},
        {"stamp": "../../x"},
        {"sha256": "zz"},
        {"new_sha256": "abc"},
        {"version": 99},
        {"targets": []},
        {"state": ["swapping"]},
    ],
)
def test_a_tampered_manifest_never_reaches_outside_the_library(lib, monkeypatch, tmp_path, tamper):
    backup = crash_after(lib, monkeypatch, 1)
    victim = tmp_path / "vitima"
    victim.mkdir()
    (victim / NAME).write_bytes((lib.folders["A"] / NAME).read_bytes())
    before = (victim / NAME).read_bytes()
    write_manifest(backup, **tamper)
    swap.recover(lib.root)
    assert (victim / NAME).read_bytes() == before and not (tmp_path / "vitima.mp3").exists()
    assert lib.audio_of(lib.folders["A"] / NAME) == NEW_AUDIO  # um manifesto suspeito não desfaz nada
    assert (backup / NAME).exists()  # e não apaga nada


def test_a_backup_that_is_not_the_original_is_ignored(lib, monkeypatch):
    backup = crash_after(lib, monkeypatch, 1)
    (backup / NAME).write_bytes(b"adulterado")  # não é mais o original do registro
    assert swap.recover(lib.root) == [] and lib.audio_of(lib.folders["A"] / NAME) == NEW_AUDIO
    assert (backup / NAME).read_bytes() == b"adulterado"


def test_a_target_folder_that_is_a_symlink_is_not_followed(lib, monkeypatch, tmp_path):
    crash_after(lib, monkeypatch, 1)
    real = tmp_path / "outra"
    real.mkdir()
    shutil.copy2(lib.folders["A"] / NAME, real / NAME)
    shutil.rmtree(lib.folders["A"])
    try:
        lib.folders["A"].symlink_to(real, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("sem permissão para criar link simbólico")
    swap.recover(lib.root)
    assert lib.audio_of(real / NAME) == NEW_AUDIO  # a pasta de fora não foi tocada


# ───────────── apagar o áudio antigo depois de conferir (W6) ─────────────


def test_a_normal_swap_leaves_no_backup_and_no_empty_parent_folder(lib):
    res = lib.swap()
    assert res.backup_kept is False and res.message == "" and res.backup == ""
    assert lib.backups() == [] and not (lib.root / swap.BACKUP_DIR).exists()
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths()) and lib.stray() == []


def test_the_backup_is_deleted_in_the_documented_order(lib, monkeypatch):
    seen = []
    real_unlink, real_rmdir = swap._unlink, swap._rmdir
    monkeypatch.setattr(swap, "_unlink", lambda p: (seen.append(("unlink", p.name)), real_unlink(p))[1])
    monkeypatch.setattr(swap, "_rmdir", lambda p: (seen.append(("rmdir", p.name)), real_rmdir(p))[1])
    lib.swap()
    kinds = [k for k, _ in seen]
    assert [n for k, n in seen if k == "unlink"] == [NAME, swap.MANIFEST, swap.DONE_MARK]
    assert kinds == ["unlink", "unlink", "unlink", "rmdir", "rmdir"]
    assert seen[-1][1] == swap.BACKUP_DIR


def break_condition(lib, backup, which: str, monkeypatch):
    targets = [lib.lib / NAME, *(f / NAME for f in lib.folders.values())]
    if which == "no_mark":
        (backup / swap.DONE_MARK).unlink()
        write_manifest(backup, state="swapping")
    elif which == "target_missing":
        targets[1].unlink()
    elif which == "target_other_content":
        targets[1].write_bytes(b"OUTRA COISA")
    elif which == "target_old_content":
        targets[0].unlink()
        shutil.copy2(backup / NAME, targets[0])
    elif which == "target_symlink":
        outside = backup.parent.parent / "fora.mp3"
        outside.write_bytes(targets[1].read_bytes())
        targets[1].unlink()
        try:
            targets[1].symlink_to(outside)
        except (OSError, NotImplementedError):
            pytest.skip("sem permissão para criar link simbólico")
    elif which == "same_inode":
        monkeypatch.setattr(swap.os.path, "samefile", lambda a, b: True)
    elif which == "backup_other_content":
        (backup / NAME).write_bytes(b"adulterado")
    elif which == "equal_hashes":
        write_manifest(backup, new_sha256=manifest_of(backup)["sha256"])
    elif which == "unexpected_file":
        (backup / "extra.txt").write_text("não é meu", encoding="utf-8")
    elif which == "unexpected_dir":
        (backup / "pasta").mkdir()
    elif which == "backup_is_symlink":
        data = (backup / NAME).read_bytes()
        (backup / NAME).unlink()
        elsewhere = backup.parent.parent / "copia.mp3"
        elsewhere.write_bytes(data)
        try:
            (backup / NAME).symlink_to(elsewhere)
        except (OSError, NotImplementedError):
            pytest.skip("sem permissão para criar link simbólico")


@pytest.mark.parametrize(
    "which",
    [
        "no_mark",
        "target_missing",
        "target_other_content",
        "target_old_content",
        "target_symlink",
        "same_inode",
        "backup_other_content",
        "equal_hashes",
        "unexpected_file",
        "unexpected_dir",
        "backup_is_symlink",
    ],
)
def test_any_failing_condition_keeps_the_old_audio(lib, monkeypatch, which):
    _, backup = swap_keeping_backup(lib, monkeypatch)
    break_condition(lib, backup, which, monkeypatch)
    before = sorted(p.name for p in backup.iterdir())
    assert swap._cleanup(lib.root, backup, "new") is False
    assert backup.is_dir() and sorted(p.name for p in backup.iterdir()) == before


def test_a_backup_in_use_is_kept_without_touching_the_swap_and_goes_at_the_next_startup(lib, monkeypatch):
    def busy(path):
        raise PermissionError(13, "em uso")

    with monkeypatch.context() as m:
        m.setattr(swap, "_unlink", busy)
        res = lib.swap()
    assert res.backup_kept is True and res.message  # a troca vale
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    [backup] = lib.backups()
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]
    assert swap.recover(lib.root) == [] and lib.backups() == []  # na próxima abertura, sai


@pytest.mark.parametrize("step", [1, 2, 3, 4, 5])
@pytest.mark.parametrize("kind", ["error", "crash"])
def test_error_or_hard_stop_at_each_deletion_step_is_finished_by_recovery(lib, monkeypatch, step, kind):
    names = {"u": swap._unlink, "r": swap._rmdir}
    count = {"i": 0}

    def fail(real):
        def wrapper(path):
            count["i"] += 1
            if count["i"] == step:
                raise (OSError("falhou") if kind == "error" else Crash())
            real(path)

        return wrapper

    with monkeypatch.context() as m:
        m.setattr(swap, "_unlink", fail(names["u"]))
        m.setattr(swap, "_rmdir", fail(names["r"]))
        if kind == "crash":
            with pytest.raises(Crash):
                lib.swap()
        else:
            res = lib.swap()
            assert res.backup_kept is (step <= 4)  # só o `rmdir` da pasta pai (passo 5) não deixa nada
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())  # a troca nunca é desfeita
    for _ in range(2):  # a recuperação termina a limpeza, e rodar de novo não muda nada
        assert swap.recover(lib.root) == []
        assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    assert not (lib.root / swap.BACKUP_DIR).exists()
    assert lib.stray() == []


def test_leftover_files_are_removed_only_when_nothing_unexpected_is_there(lib, monkeypatch):
    count = {"i": 0}
    real = swap._unlink

    def stop_after_the_mp3(path):
        count["i"] += 1
        if count["i"] == 2:
            raise Crash
        real(path)

    with monkeypatch.context() as m:
        m.setattr(swap, "_unlink", stop_after_the_mp3)
        with pytest.raises(Crash):
            lib.swap()
    [backup] = lib.backups()
    assert not (backup / NAME).exists() and (backup / swap.MANIFEST).exists()  # o MP3 saiu primeiro
    (backup / "extra.txt").write_text("não é meu", encoding="utf-8")
    assert (
        swap.recover(lib.root) == [] and (backup / swap.MANIFEST).exists() and (backup / "extra.txt").exists()
    )
    (backup / "extra.txt").unlink()
    swap.recover(lib.root)
    assert lib.backups() == []


def test_a_swap_changed_after_the_mark_keeps_the_old_audio_at_startup(lib, monkeypatch):
    _, backup = swap_keeping_backup(lib, monkeypatch)
    tags = ID3(lib.lib / NAME)  # só tags editadas depois: o conteúdo do arquivo não é mais o da troca
    tags.add(TIT2(encoding=3, text="Título corrigido"))
    tags.save(lib.lib / NAME)
    assert swap.recover(lib.root) == [] and (backup / NAME).exists()


def test_a_verified_rollback_deletes_the_backup_but_never_the_last_old_copy(lib, monkeypatch):
    Failer(monkeypatch, "_replace", 3, OSError("falhou a troca"))
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.backup_kept is False and lib.backups() == []
    assert {p: p.read_bytes() for p in lib.song_paths()} == lib.originals
    if lib.links:  # com link físico, o nome do backup era o mesmo arquivo dos alvos: eles continuam inteiros
        assert os.path.samefile(lib.lib / NAME, lib.folders["A"] / NAME)


def test_a_rollback_with_a_missing_target_keeps_the_old_audio(lib, monkeypatch):
    crash_after(lib, monkeypatch, 2)
    (lib.lib / NAME).unlink()  # a única cópia do áudio antigo fora do backup some
    swap.recover(lib.root)
    [backup] = lib.backups()
    assert (backup / NAME).read_bytes() == lib.originals[lib.lib / NAME]  # nunca apaga o último nome


def test_files_that_are_not_copies_of_the_swap_stay_byte_identical(lib):
    other = lib.root / "C"
    write_song(other / NAME, audio=b"OUTRA GRAVACAO " * 20, title="Outra")
    before = (other / NAME).read_bytes()
    res = lib.swap()
    assert res.kept == [{"playlist": "C", "reason": "different"}] and (other / NAME).read_bytes() == before
    assert lib.backups() == []


# ───────────── a pasta única dos áudios antigos ─────────────


def test_every_old_audio_lives_in_one_folder_with_one_subfolder_per_swap(lib, monkeypatch):
    import re

    swap_keeping_backup(lib, monkeypatch)
    swap_keeping_backup_again = lib.swap  # a segunda troca também não apaga
    real = swap._cleanup
    monkeypatch.setattr(swap, "_cleanup", lambda *a: False)
    swap_keeping_backup_again(lib.fetch(mp3_audio(0x55)))
    monkeypatch.setattr(swap, "_cleanup", real)
    parent = lib.root / swap.BACKUP_DIR
    subs = sorted(parent.iterdir())
    assert len(subs) == 2 and parent.name == ".trackport-audios-antigos"
    assert not list(lib.root.glob(".trackport-old-*"))
    for sub in subs:
        assert re.fullmatch(r"\d{8}-\d{6}-[0-9a-f]{6}", sub.name)
        assert sorted(p.name for p in sub.iterdir()) == sorted([NAME, swap.MANIFEST, swap.DONE_MARK])
    m = manifest_of(subs[0])
    assert m["targets"] == ["A", "B", "Todas as músicas"] and m["name"] == NAME and m["state"] == "swapped"
    assert str(lib.root) not in str(m)  # nada de caminho absoluto
    assert m["sha256"] != m["new_sha256"] and len(m["stamp"]) == 8


def test_a_parent_that_is_a_symlink_or_a_file_aborts_before_anything_changes(lib, tmp_path):
    calls = []
    other = tmp_path / "outro"
    other.mkdir()
    parent = lib.root / swap.BACKUP_DIR
    try:
        parent.symlink_to(other, target_is_directory=True)
        linked = True
    except (OSError, NotImplementedError):
        linked = False
    if linked:
        with pytest.raises(swap.SwapError) as e:
            lib.swap(lib.fetch(calls=calls))
        assert e.value.code == "backup_failed" and calls == []  # nem baixou
        settled(lib)
        assert list(other.iterdir()) == []
        parent.unlink()
    parent.write_bytes(b"sou um arquivo")
    with pytest.raises(swap.SwapError) as e:
        lib.swap(lib.fetch(calls=calls))
    assert e.value.code == "backup_failed" and calls == []
    settled(lib)


def test_the_old_audios_folder_is_never_a_playlist_music_or_temp(lib, monkeypatch):
    _, backup = swap_keeping_backup(lib, monkeypatch)
    parent = lib.root / swap.BACKUP_DIR
    assert [p.name for p in library.playlist_dirs(lib.root)] == ["A", "B"]
    data = library.LibraryIndex().scan(lib.root)
    assert [s["file"] for s in data["songs"]] == [NAME] and [p["name"] for p in data["playlists"]] == [
        "A",
        "B",
    ]
    assert library.sync(lib.root) == 0 and (backup / NAME).exists()
    old = time.time() - 10 * 24 * 3600
    os.utime(parent, (old, old))
    assert not downloader.is_tmp_name(parent.name)
    assert downloader.clean_stale(lib.lib, older_than=0) == 0
    assert downloader.clean_stale(lib.root, older_than=0) == 0
    assert library.cleanup_temp(lib.root) == 0 and (backup / NAME).exists()


def test_v24_tags_survive_the_swap(lib):
    from mutagen.id3 import ID3 as Id3
    from mutagen.id3 import SYLT, TDRC, TIPL

    path = lib.lib / NAME
    tags = Id3(path)
    tags.add(TDRC(encoding=3, text="2020-05-17"))
    tags.add(TPE1(encoding=3, text=["Art", "Outro"]))
    tags.add(TIPL(encoding=3, people=[["producer", "Alguém"]]))
    tags.add(SYLT(encoding=3, lang="eng", format=2, type=1, desc="", text=[("la", 1000), ("lo", 2000)]))
    tags.add(TXXX(encoding=3, desc="MEU_CAMPO", text="valor"))
    tags.save(path, v2_version=4)
    for folder in lib.folders.values():
        (folder / NAME).unlink()
        if lib.links:
            os.link(path, folder / NAME)
        else:
            shutil.copy2(path, folder / NAME)
    assert Id3(path, translate=False).version == (2, 4, 0)
    lib.swap()
    new = Id3(lib.lib / NAME, translate=False)  # como está gravado, sem a conversão de volta
    assert new.version == (2, 3, 0)
    assert str(new["TYER"]) == "2020" and new.get("TDRC") is None
    assert "Art" in str(new["TPE1"]) and "Outro" in str(new["TPE1"])
    assert new.getall("IPLS")  # TIPL virou IPLS (v2.3) em vez de se perder
    assert new.getall("APIC")[0].data == PNG and new.getall("USLT")[0].text == "la la la"
    assert new.getall("SYLT")[0].text == [("la", 1000), ("lo", 2000)]
    assert str(new["TXXX:MEU_CAMPO"]) == "valor"


# ───────────── o áudio novo está inteiro e em disco antes de o antigo sair ─────────────


@pytest.mark.parametrize(
    ("audio", "seconds"),
    [
        (mp3_audio(0x22), 30),  # o vídeo tem 30 s e o MP3 saiu com 2 s
        (b"isto nao e um mp3" * 40, NEW_SECONDS),
        (b"isto nao e um mp3" * 40, None),  # sem a duração do vídeo, o MP3 ainda precisa abrir
    ],
)
def test_incomplete_or_unreadable_audio_never_replaces_the_song(lib, audio, seconds):
    def fetch(track, vid, work, bitrate, notify, cancelled):
        (work / "audio.mp3").write_bytes(audio)
        return work / "audio.mp3", {"duration": seconds}

    with pytest.raises(swap.SwapError) as e:
        lib.swap(fetch)
    assert e.value.code == "incomplete" and not e.value.backup_kept
    settled(lib)
    assert lib.backups() == []


@pytest.mark.parametrize("seconds", [None, 0, "x", float("nan"), 1, 2, 5])
def test_complete_audio_is_accepted_with_a_close_or_unknown_video_duration(lib, seconds):
    def fetch(track, vid, work, bitrate, notify, cancelled):
        (work / "audio.mp3").write_bytes(NEW_AUDIO)
        return work / "audio.mp3", {"duration": seconds}

    lib.swap(fetch)
    assert all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())


def test_new_audio_and_folders_reach_the_disk_before_the_old_audio_goes(lib, monkeypatch):
    events: list[tuple[str, Path]] = []
    for step in ("_sync_file", "_sync_dir", "_replace", "_unlink", "_hash"):
        real = getattr(swap, step)

        def spy(path, *rest, _step=step, _real=real):
            events.append((_step, Path(rest[0]) if _step == "_replace" else Path(path)))
            return _real(path, *rest)

        monkeypatch.setattr(swap, step, spy)
    lib.swap()
    steps = [s for s, _ in events]
    first_replace = steps.index("_replace")
    last_replace = len(steps) - 1 - steps[::-1].index("_replace")
    deleted = next(i for i, (s, p) in enumerate(events) if s == "_unlink" and p.name == NAME)
    assert any(s == "_sync_file" and p.name == "audio.mp3" for s, p in events[:first_replace])
    if not lib.links:  # cópias completas: cada uma também vai para o disco antes da primeira troca
        staged = [p for s, p in events[:first_replace] if s == "_sync_file" and swap.STAGE_PREFIX in p.name]
        assert len(staged) == len(lib.song_paths())
    synced = {p for s, p in events[last_replace:deleted] if s == "_sync_dir"}
    assert {p.parent for p in lib.song_paths()} <= synced
    # a conferência de cada cópia é a última coisa antes de apagar
    last_sync = max(i for i, (s, _) in enumerate(events[:deleted]) if s == "_sync_dir")
    checked = {p for s, p in events[last_sync:deleted] if s == "_hash"}
    assert set(lib.song_paths()) <= checked


def test_new_audio_that_cannot_reach_the_disk_changes_nothing(lib, monkeypatch):
    def broken(path):
        raise OSError("erro de gravação")

    monkeypatch.setattr(swap, "_sync_file", broken)
    with pytest.raises(swap.SwapError) as e:
        lib.swap()
    assert e.value.code in ("failed", "backup_failed")
    settled(lib)


def test_folders_that_cannot_reach_the_disk_keep_the_old_audio(lib, monkeypatch):
    def broken(path):
        raise OSError("erro de gravação")

    monkeypatch.setattr(swap, "_sync_dir", broken)
    res = lib.swap()
    assert res.backup_kept and all(lib.audio_of(p) == NEW_AUDIO for p in lib.song_paths())
    [backup] = lib.backups()
    assert lib.audio_of(backup / NAME) == OLD_AUDIO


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

    first, second = mp3_audio(0x33), mp3_audio(0x44)
    threads = [threading.Thread(target=go, args=(a,)) for a in (first, second)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(20)
    assert not errors and len(results) == 2 and peak[0] == 1
    final = {lib.audio_of(p) for p in lib.song_paths()}
    assert len(final) == 1 and final <= {first, second}
    assert lib.backups() == [] and lib.stray() == []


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


def test_track_from_tags_keeps_each_artist_apart(tmp_path):
    """O ID3v2.3 guarda vários artistas num texto só ("A, B"): na volta, cada um vale sozinho."""
    path = write_song(tmp_path / NAME)
    for saved, channels in (
        (["Ana Rocha", "Luma"], ["Ana Rocha", "Luma", "Ana Rocha & Luma"]),
        (["Ana, a Grande"], ["Ana, a Grande"]),  # nome com vírgula: o nome inteiro continua valendo
    ):
        tags = ID3(path)
        tags.setall("TPE1", [TPE1(encoding=3, text=saved)])
        tags.save(path, v2_version=3, v23_sep=", ")
        t = swap.track_from_file(path)
        assert t.artist == ", ".join(saved)  # o nome do arquivo, as travas e as chaves não mudam
        assert all(matcher.channel_is_artist(t, c) for c in channels)
        assert not matcher.channel_is_artist(t, "Outro Canal")


def test_swap_rejects_names_that_are_not_songs_of_the_library(lib):
    for name in ("../x.mp3", "x.txt", ".trackport-x.mp3", "nao existe.mp3", "a/b.mp3"):
        with pytest.raises(swap.SwapError) as e:
            swap.run(lib.root, name, VID, lib.fetch(), "0")
        assert e.value.code == "not_found"
    lib.assert_untouched()


def test_recover_removes_the_parts_of_a_swap_that_stopped_before_replacing_anything(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    lib.mkdir(parents=True)
    old = lib / "A - B.mp3"
    old.write_bytes(b"antigo")
    playlist = tmp_path / "Lista"
    playlist.mkdir()
    library.place(old, playlist)
    ready = tmp_path / "novo.bin"
    ready.write_bytes(b"novo")
    stamp = "0a1b2c3d"
    backup = swap._make_backup(tmp_path, old.name, old, ["Lista", library.ALL_SONGS], ready, stamp)
    parts = [
        folder / f"{prefix}{stamp}-0.part"
        for folder in (playlist, lib)
        for prefix in (swap.STAGE_PREFIX, swap.UNDO_PREFIX)
    ]
    other = playlist / f"{swap.STAGE_PREFIX}ffffffff-0.part"  # de outra troca: não é desta recuperação
    for part in (*parts, other):
        part.write_bytes(b"sobra")

    swap.recover(tmp_path)

    assert not any(part.exists() for part in parts)
    assert other.exists()
    assert old.read_bytes() == (playlist / old.name).read_bytes() == b"antigo"
    assert not backup.exists()


def test_two_swaps_creating_the_old_audios_folder_together_both_work(tmp_path, monkeypatch):
    """Duas trocas começando juntas, sem a pasta dos áudios antigos ainda: as duas a veem ausente e as duas
    tentam criá-la. A que perde a corrida não pode virar erro, a pasta é uma só e já está lá."""
    root = tmp_path / "TrackPort"
    root.mkdir()
    both_saw_it_missing = threading.Barrier(2, timeout=5)
    real_lexists = os.path.lexists

    def lexists(path):
        found = real_lexists(path)
        if Path(path) == swap.old_audios_dir(root) and not found:
            both_saw_it_missing.wait()  # só segue quando as duas olharam
        return found

    monkeypatch.setattr(os.path, "lexists", lexists)
    results: list[object] = []

    def make():
        try:
            results.append(swap._backup_parent(root))
        except BaseException as e:
            results.append(e)

    threads = [threading.Thread(target=make) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert results == [swap.old_audios_dir(root)] * 2


def test_a_swap_that_ends_does_not_take_the_folder_from_one_that_is_starting(tmp_path, monkeypatch):
    """Uma troca termina e apaga a pasta dos áudios antigos, vazia, bem na hora em que outra acabou de
    conferi-la e vai criar a subpasta dela. A que está começando não pode falhar por isso."""
    root = tmp_path / "TrackPort"
    parent = swap.old_audios_dir(root)
    parent.mkdir(parents=True)
    real = swap._backup_parent
    ending: list[threading.Thread] = []

    def checked(*args, **kw):
        found = real(*args, **kw)
        t = threading.Thread(target=swap._drop_empty_parent, args=(parent,))
        ending.append(t)
        t.start()
        t.join(0.3)  # sem a trava, a pasta some aqui
        return found

    monkeypatch.setattr(swap, "_backup_parent", checked)
    folder = swap._new_backup_folder(root)
    ending[0].join(5)
    assert folder.is_dir() and folder.parent == parent
