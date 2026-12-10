"""A música já baixada é reconhecida pelo código (Spotify, ISRC, vídeo), mesmo com outro nome de arquivo."""

from __future__ import annotations

import os
import threading
import time

import pytest

from test_duplicates import WAIT, old_mp3, track
from test_naming import tagged
from trackport import codeindex, downloader, library, naming, songlock
from trackport.models import Collection


@pytest.mark.parametrize("code", [{"sid": "s1"}, {"isrc": "BRXXX2600001"}, {"vid": "abcdefghijk"}])
def test_a_retitled_song_is_recognized_by_its_code(tmp_path, code):
    tagged(tmp_path / "A - T.mp3", track(dur=200, **code))
    renamed = track("T - Remaster 2011", dur=200, **code)
    assert naming.choose_name(tmp_path, renamed) == ("A - T", True)
    assert naming.plan_names([renamed], tmp_path) == ["A - T"]


def test_a_renamed_file_is_recognized_too(tmp_path):
    tagged(tmp_path / "minha preferida.mp3", track(sid="s1", dur=200))
    assert naming.choose_name(tmp_path, track(sid="s1", dur=200)) == ("minha preferida", True)


def test_another_code_or_no_code_is_not_recognized(tmp_path):
    tagged(tmp_path / "A - T.mp3", track(sid="s1", dur=200))
    for other in (track("Outra", sid="s2", dur=200), track("Outra", dur=200)):
        assert naming.choose_name(tmp_path, other) == ("A - Outra", False)


def test_the_code_wins_over_an_old_file_with_the_new_name(tmp_path):
    old_mp3(tmp_path / "A - Novo.mp3", "Novo", "A")  # de antes: não prova nada
    tagged(tmp_path / "A - Velho.mp3", track("Velho", sid="s1", dur=200))
    assert naming.choose_name(tmp_path, track("Novo", sid="s1", dur=200)) == ("A - Velho", True)


def test_a_list_gives_the_file_to_every_track_of_that_song(tmp_path):
    tagged(tmp_path / "A - T.mp3", track(sid="s1", dur=200))
    same = track("T (Remaster)", sid="s1", dur=200)
    other = track("U", sid="s2", dur=90)
    assert naming.plan_names([other, same, same], tmp_path) == ["A - U", "A - T", "A - T"]


def aged(folder, seconds=60):
    """A pasta como se tivesse sido mexida há um tempo: a data dela vale como está."""
    then = time.time() - seconds
    os.utime(folder, (then, then))


def test_a_file_that_enters_without_changing_the_folder_date_is_found(tmp_path):
    # no Windows, o que entra no mesmo tique do relógio não muda a data da pasta
    wanted = track("Novo", sid="s1", dur=200)
    before = os.stat(tmp_path)
    assert codeindex.find(tmp_path, wanted) == []
    tagged(tmp_path / "A - Velho.mp3", track("Velho", sid="s1", dur=200))
    os.utime(tmp_path, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert codeindex.find(tmp_path, wanted) == ["A - Velho"]


def test_the_index_follows_what_enters_and_leaves_the_folder(tmp_path):
    wanted = track("Novo", sid="s1", dur=200)
    assert codeindex.find(tmp_path, wanted) == []
    path = tagged(tmp_path / "A - Velho.mp3", track("Velho", sid="s1", dur=200))
    assert codeindex.find(tmp_path, wanted) == ["A - Velho"]
    path.unlink()
    assert codeindex.find(tmp_path, wanted) == []
    assert codeindex.find(tmp_path / "nao existe", wanted) == []


def test_a_file_whose_tags_changed_is_not_offered_for_the_old_code(tmp_path):
    path = tagged(tmp_path / "A - Velho.mp3", track("Velho", sid="s1", dur=200))
    wanted = track("Novo", sid="s1", dur=200)
    # o arquivo foi gravado há um tempo, como na vida real. Sem isso, no Windows as duas gravações caem
    # no mesmo tique do relógio (~15 ms) e a folga do ID3 mantém o tamanho: data e tamanho iguais, o
    # arquivo parece o mesmo
    aged(path)
    aged(tmp_path)
    assert codeindex.find(tmp_path, wanted) == ["A - Velho"]
    before = os.stat(tmp_path)
    tagged(path, track("Velho", sid="outro-codigo-bem-maior", dur=200))
    os.utime(tmp_path, ns=(before.st_atime_ns, before.st_mtime_ns))  # a pasta não "mudou"
    assert codeindex.find(tmp_path, wanted) == []


def test_tracks_without_codes_do_not_open_the_folder(tmp_path, monkeypatch):
    def scandir(path):
        raise AssertionError("não devia listar a pasta")

    monkeypatch.setattr(os, "scandir", scandir)
    assert codeindex.find(tmp_path, track()) == []


def test_an_unchanged_folder_is_listed_once(tmp_path, monkeypatch):
    tagged(tmp_path / "A - Outra.mp3", track("Outra", sid="s0"))
    aged(tmp_path)
    reads: list[str] = []
    real = os.scandir

    def scandir(path):
        reads.append(str(path))
        return real(path)

    monkeypatch.setattr(os, "scandir", scandir)
    for i in range(50):
        codeindex.find(tmp_path, track(f"Faixa {i}", sid=f"n{i}"))
    assert reads.count(str(tmp_path)) == 1


def test_fetch_does_not_download_a_retitled_song_again(tmp_path):
    lib, pl = library.all_songs_dir(tmp_path), library.playlist_dir(tmp_path, "Lista")
    tagged(lib / "A - T.mp3", track(sid="s1", dur=200))
    renamed = track("T - Remaster 2011", sid="s1", dur=200)

    def download(t, out, bitrate, name=None, **kw):
        final = out / f"{name or downloader.file_name(t)}.mp3"
        assert os.path.lexists(final), "baixaria de novo a mesma música"
        return downloader.SKIPPED, final.stem

    assert library.fetch(download, renamed, tmp_path, pl, "0") == (downloader.SKIPPED, "A - T")
    assert os.listdir(lib) == os.listdir(pl) == ["A - T.mp3"]
    diff = library.compare(pl, Collection("Lista", [renamed]), tmp_path)
    assert (diff["added"], diff["removed"], diff["kept"]) == ([], [], 1)


def test_a_hidden_leftover_copy_is_not_a_downloaded_song(tmp_path):
    # a cópia entre discos (Android) que morreu no meio fica oculta na pasta, já com as tags
    tagged(tmp_path / ".trackport-novo-0123456789ab.mp3", track(sid="s1", dur=200))
    assert codeindex.find(tmp_path, track(sid="s1", dur=200)) == []
    assert naming.choose_name(tmp_path, track(sid="s1", dur=200)) == ("A - T", False)


def test_the_list_and_the_single_track_agree_on_the_file(tmp_path):
    tagged(tmp_path / "A - T.mp3", track(sid="s1", dur=200))
    first = track(sid="s2", dur=200)  # pega o arquivo pelo nome e pela duração
    second = track("T - Remaster", sid="s1", dur=200)  # e esta, pelo código
    assert naming.plan_names([first, second], tmp_path) == ["A - T", "A - T"]
    assert naming.choose_name(tmp_path, second) == ("A - T", True)


def test_fetch_waits_for_whoever_holds_the_file_it_recognized(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    tagged(lib / "A - T.mp3", track(sid="s1", dur=200))
    renamed = track("T - Remaster 2011", sid="s1", dur=200)
    deadline = time.monotonic() + 0.4

    def download(t, out, bitrate, **kw):
        raise AssertionError("não podia entrar: a música está com outra thread")

    # a trava que a troca de áudio e o volume seguram: a do nome do arquivo
    with songlock.hold(library.name_lock_key(lib, "A - T")), pytest.raises(downloader.Cancelled):
        in_thread = []

        def work():
            try:
                library.fetch(
                    download, renamed, tmp_path, None, "0", should_cancel=lambda: time.monotonic() > deadline
                )
            except BaseException as e:  # a exceção volta para a thread do teste
                in_thread.append(e)

        worker = threading.Thread(target=work, daemon=True)
        worker.start()
        worker.join(WAIT)
        assert not worker.is_alive()
        raise in_thread[0]
