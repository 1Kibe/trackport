"""Um arquivo que não pôde ser lido por um instante (antivírus, cópia de segurança, outra gravação) não deixa
resposta errada guardada: nem na escolha do nome, nem no índice de códigos, nem na Biblioteca."""

from __future__ import annotations

import ctypes
import json
import os
import threading
import time

import mutagen._util
import pytest

from test_duplicates import WAIT, track
from test_naming import tagged
from trackport import codeindex, downloader, identity, library, naming

A, B = track(sid="s1", dur=100), track(sid="s2", dur=200)  # mesmo nome, gravações diferentes
BOTH = ["A - T", "A - T (3m20s)"]


@pytest.fixture(autouse=True)
def patient(monkeypatch):
    """Cada teste começa sem ter desistido de esperar por outro arquivo."""
    monkeypatch.setattr(identity, "_hurry_until", 0.0, raising=False)


@pytest.fixture
def hold(monkeypatch):
    """Faz de conta que outro programa segura o arquivo: abrir dá PermissionError enquanto `held` valer."""
    state = {"held": True, "tries": 0}
    real = open

    def refuse(path, *a, **kw):
        if str(path).endswith(".mp3") and state["held"]:
            state["tries"] += 1
            raise PermissionError(13, "Permission denied", str(path))
        return real(path, *a, **kw)

    monkeypatch.setattr(mutagen._util, "open", refuse, raising=False)
    monkeypatch.setattr(time, "sleep", lambda s: None)
    return state


def test_a_held_file_is_read_again_later(tmp_path, hold):
    hold["held"] = False
    tagged(tmp_path / "A - T.mp3", A)
    hold["held"] = True
    assert naming.choose_name(tmp_path, B) == ("A - T", True)  # não deu para ler: vale como arquivo de antes
    hold["held"] = False
    assert naming.choose_name(tmp_path, B) == ("A - T (3m20s)", False)
    assert naming.plan_names([A, B], tmp_path) == BOTH


def test_the_code_index_reads_a_held_file_again(tmp_path, hold, monkeypatch):
    hold["held"] = False
    tagged(tmp_path / "A - Velho.mp3", A)
    then = time.time() - 60
    os.utime(tmp_path, (then, then))  # a pasta parada: só o arquivo preso justifica olhar de novo
    clock = [1000.0]
    monkeypatch.setattr(time, "monotonic", lambda: clock[0])
    hold["held"] = True
    assert codeindex.find(tmp_path, A) == []
    tries = hold["tries"]
    for _ in range(50):
        codeindex.find(tmp_path, A)
    assert hold["tries"] == tries  # uma lista inteira de faixas não fica insistindo no mesmo arquivo
    hold["held"] = False
    clock[0] += 60
    assert codeindex.find(tmp_path, A) == ["A - Velho"]


def test_the_library_reads_a_held_song_again(tmp_path, hold):
    lib = library.all_songs_dir(tmp_path)
    hold["held"] = False
    path = tagged(lib / "minha.mp3", A)
    index = library.LibraryIndex(store=tmp_path / "biblioteca.json")
    hold["held"] = True
    [song] = index.scan(tmp_path)["songs"]
    assert (song["title"], song["artist"]) == ("minha", "")  # aparece pelo nome, em vez de sumir
    hold["held"] = False
    again = library.LibraryIndex(store=tmp_path / "biblioteca.json")  # o engano também não foi para o disco
    for each in (index, again):
        [song] = each.scan(tmp_path)["songs"]
        assert (song["title"], song["artist"]) == ("T", "A")
    assert again.scan(tmp_path) == library.LibraryIndex().scan(tmp_path) and path.is_file()


def test_a_file_caught_half_written_is_read_again(tmp_path):
    """O relógio dos arquivos anda aos saltos (~15 ms no Windows): quem lê no meio da gravação vê a mesma
    data e o mesmo tamanho do arquivo pronto, mas ainda sem as tags."""
    path = tagged(tmp_path / "A - T.mp3", A)
    ready, st = path.read_bytes(), path.stat()
    path.write_bytes(bytes(len(ready)))
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))
    assert naming.choose_name(tmp_path, B) == ("A - T", True)
    path.write_bytes(ready)
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))
    assert naming.plan_names([A, B], tmp_path) == BOTH


def test_an_old_file_without_tags_is_read_only_once(tmp_path, monkeypatch):
    path = tmp_path / "A - T.mp3"
    path.write_bytes(bytes(500))
    then = time.time() - 60
    os.utime(path, (then, then))
    parses = []
    real = identity._parse
    monkeypatch.setattr(identity, "_parse", lambda p: parses.append(p) or real(p))
    for _ in range(5):
        assert naming.choose_name(tmp_path, B) == ("A - T", True)
    assert len(parses) == 1


@pytest.mark.skipif(os.name != "nt", reason="só o Windows deixa um programa trancar a leitura dos outros")
def test_windows_waits_for_the_program_that_holds_the_file(tmp_path):
    path = tagged(library.all_songs_dir(tmp_path) / "A - T.mp3", A)
    kernel = ctypes.WinDLL("kernel32")
    kernel.CreateFileW.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    read, share_nothing, open_existing = 0x80000000, 0, 3
    handle = kernel.CreateFileW(str(path), read, share_nothing, None, open_existing, 0, None)
    release = threading.Timer(0.08, kernel.CloseHandle, [handle])
    release.start()
    downloaded = []

    def download(t, out, bitrate, name=None, **kw):
        final = out / f"{name or downloader.file_name(t)}.mp3"
        if final.exists():
            return downloader.SKIPPED, final.stem
        downloaded.append(tagged(final, t).stem)
        return downloader.OK, final.stem

    assert library.fetch(download, B, tmp_path, None, "192") == (downloader.OK, "A - T (3m20s)")
    release.join(WAIT)
    assert downloaded == ["A - T (3m20s)"]


@pytest.mark.skipif(os.name != "nt", reason="só o Windows espera")
def test_a_library_that_cannot_be_read_does_not_wait_for_each_song(tmp_path, hold, monkeypatch):
    """Pasta vinda de outro computador, sem permissão de leitura: a espera é uma só, não uma por música."""
    hold["held"] = False
    songs = [track(f"T{i}", sid=f"s{i}", dur=100) for i in range(20)]
    for t in songs:
        tagged(tmp_path / f"{naming.base_name(t)}.mp3", t)
    hold["held"] = True
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    naming.plan_names(songs, tmp_path)
    assert 0 < sum(waits) < 0.5


def test_a_song_stored_wrong_by_an_older_version_is_read_again(tmp_path):
    """Até a 0.6.2 o engano ia para o disco: sem capa, sem artista e com 0:00 até o arquivo mudar."""
    store = tmp_path / "biblioteca.json"
    path = tagged(library.all_songs_dir(tmp_path) / "Banda - minha.mp3", A)
    library.LibraryIndex(store=store).scan(tmp_path)
    data = json.loads(store.read_text(encoding="utf-8"))
    data["entries"][str(path)]["song"].update(title="minha", artist="Banda", duration=0)
    store.write_text(json.dumps(data), encoding="utf-8")
    [song] = library.LibraryIndex(store=store).scan(tmp_path)["songs"]
    assert (song["title"], song["artist"]) == ("T", "A")
