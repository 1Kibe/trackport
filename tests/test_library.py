from __future__ import annotations

import os
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from mutagen.id3 import APIC, ID3, TIT2, TPE1

from test_jobs import blocking_download, collection, fake_download, manager, wait_until
from trackport import downloader, folders, library
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def mp3(path: Path, title: str, artist: str, cover: bool = False) -> Path:
    """MP3 de mentira, só com as tags ID3 (o leitor tolera áudio inválido)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"")
    tags = ID3()
    tags.add(TIT2(encoding=3, text=title))
    tags.add(TPE1(encoding=3, text=artist))
    if cover:
        tags.add(APIC(encoding=3, mime="image/png", type=3, desc="Cover", data=PNG))
    tags.save(path)
    return path


def counting_download():
    calls = []

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None):
        name = downloader.file_name(t)
        calls.append(name)
        if (outdir / f"{name}.mp3").exists():
            return downloader.SKIPPED, name
        mp3(outdir / f"{name}.mp3", t.title, t.artist)
        return downloader.OK, name

    return download, calls


# ───────────── layout ─────────────


def test_playlist_dir_never_clashes_with_all_songs(tmp_path):
    assert library.playlist_dir(tmp_path, "Rock: Anos 80") == tmp_path / "Rock_ Anos 80"
    assert library.playlist_dir(tmp_path, "todas as músicas").name == "todas as músicas (playlist)"


def test_place_links_without_copying(tmp_path):
    src = mp3(tmp_path / "lib" / "A - B.mp3", "B", "A")
    dest = library.place(src, tmp_path / "pl")
    assert dest.read_bytes() == src.read_bytes()
    assert src.stat().st_nlink == 2  # link físico: o mesmo arquivo nas duas pastas
    assert library.place(src, tmp_path / "pl") == dest  # já existe: não mexe


def test_place_copies_when_link_fails(tmp_path, monkeypatch):
    src = mp3(tmp_path / "lib" / "A - B.mp3", "B", "A")

    def no_link(a, b):
        raise OSError("outro disco")

    monkeypatch.setattr(library.os, "link", no_link)
    dest = library.place(src, tmp_path / "pl")
    assert dest.read_bytes() == src.read_bytes() and src.stat().st_nlink == 1


def test_fetch_downloads_once_and_links_into_each_playlist(tmp_path):
    download, calls = counting_download()
    assert calls == []
    t = Track("Clair de lune", ["Debussy"])
    one, two = library.playlist_dir(tmp_path, "Calma"), library.playlist_dir(tmp_path, "Piano")
    assert library.fetch(download, t, tmp_path, one, "0") == (downloader.OK, "Debussy - Clair de lune")
    assert library.fetch(download, t, tmp_path, two, "0")[0] == downloader.SKIPPED
    lib = library.all_songs_dir(tmp_path) / "Debussy - Clair de lune.mp3"
    assert lib.exists() and (one / lib.name).exists() and (two / lib.name).exists()
    assert lib.stat().st_nlink == 3
    assert calls == ["Debussy - Clair de lune"] * 2  # a segunda só confere que já existe


def test_fetch_adopts_files_from_old_playlist_folders(tmp_path):
    download, calls = counting_download()
    t = Track("Gnossienne No. 1", ["Satie"])
    old = mp3(library.playlist_dir(tmp_path, "Antiga") / "Satie - Gnossienne No. 1.mp3", t.title, "Satie")
    assert library.fetch(download, t, tmp_path, old.parent, "0")[0] == downloader.SKIPPED
    assert calls == [] and (library.all_songs_dir(tmp_path) / old.name).exists()


def test_write_playlist_keeps_order(tmp_path):
    pl = tmp_path / "Lista"
    for n in ("B - 2", "A - 1"):
        mp3(pl / f"{n}.mp3", n, "")
    m3u = library.write_playlist(pl, ["B - 2", "falta", "A - 1"])
    assert m3u.read_text(encoding="utf-8") == "#EXTM3U\nB - 2.mp3\nA - 1.mp3\n"


def test_sync_puts_playlist_files_in_all_songs(tmp_path):
    mp3(tmp_path / "Antiga" / "X - Y.mp3", "Y", "X")
    mp3(tmp_path / "Outra" / "X - Y.mp3", "Y", "X")
    assert library.sync(tmp_path) == 1
    assert (library.all_songs_dir(tmp_path) / "X - Y.mp3").exists()
    assert library.sync(tmp_path) == 0


def test_job_saves_in_all_songs_and_playlist(tmp_path):
    m = JobManager(tmp_path, resolver=lambda link: collection(), download=fake_download)
    job = m.create("x")
    assert m.wait(job.id, 5)
    lib, pl = library.all_songs_dir(tmp_path), tmp_path / "Minha Lista"
    assert (lib / "Art - Faixa 0.mp3").exists() and (pl / "Art - Faixa 0.mp3").exists()
    assert (pl / "Minha Lista.m3u8").read_text(encoding="utf-8").splitlines()[1:] == [
        "Art - Faixa 0.mp3",
        "Art - Faixa 1.mp3",
    ]


# ───────────── leitura ─────────────


def test_scan_lists_songs_and_playlists_in_order(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    a = mp3(lib / "Bach - Air.mp3", "Air", "Bach", cover=True)
    b = mp3(lib / "Satie - Gymnopédie.mp3", "Gymnopédie", "Satie")
    pl = tmp_path / "Calma"
    library.place(b, pl)
    library.place(a, pl)
    library.write_playlist(pl, ["Satie - Gymnopédie", "Bach - Air"])
    mp3(tmp_path / "Só aqui" / "Mozart - Lacrimosa.mp3", "Lacrimosa", "Mozart")  # ainda sem sync

    index = library.LibraryIndex()
    data = index.scan(tmp_path)
    by_title = {s["title"]: s for s in data["songs"]}
    assert set(by_title) == {"Air", "Gymnopédie", "Lacrimosa"}
    assert by_title["Air"]["artist"] == "Bach" and by_title["Air"]["has_cover"]
    calma = next(p for p in data["playlists"] if p["name"] == "Calma")
    assert calma["songs"] == [by_title["Gymnopédie"]["id"], by_title["Air"]["id"]]  # ordem do .m3u8
    assert index.cover(by_title["Air"]["id"]) == (PNG, "image/png")
    assert index.cover(by_title["Gymnopédie"]["id"]) is None
    assert index.cover("0" * 16) is None


def test_scan_reads_a_replaced_file_that_kept_the_same_date_and_size(tmp_path):
    """A análise de volume põe um arquivo novo no lugar com a data de antes; o cache não pode valer."""
    lib = library.all_songs_dir(tmp_path)
    song = mp3(lib / "Bach - Air.mp3", "Air", "Bach")
    index = library.LibraryIndex()
    assert index.scan(tmp_path)["songs"][0]["title"] == "Air"
    new = mp3(lib / "novo.part", "Aim", "Bach")  # outro arquivo, do mesmo tamanho
    assert new.stat().st_size == song.stat().st_size
    stamp = song.stat().st_mtime_ns
    os.utime(new, ns=(stamp, stamp))
    os.replace(new, song)
    assert song.stat().st_mtime_ns == stamp
    assert index.scan(tmp_path)["songs"][0]["title"] == "Aim"


def test_scan_with_cache_reads_each_file_once(tmp_path, monkeypatch):
    """Com o cache quente, listar a biblioteca consulta cada arquivo uma vez só: no Windows (e no
    celular) cada consulta ao disco custa caro, e a lista é relida sempre que um download termina."""
    lib = library.all_songs_dir(tmp_path)
    pl = tmp_path / "Lista"
    index = library.LibraryIndex()
    calls = []
    real = os.stat

    def warm_scan_calls(count: int) -> int:
        for i in range(count):
            library.place(mp3(lib / f"Artista - Música {i}.mp3", f"Música {i}", "Artista"), pl)
        first = index.scan(tmp_path)
        calls.clear()
        monkeypatch.setattr(os, "stat", lambda *a, **k: calls.append(a[0]) or real(*a, **k))
        again = index.scan(tmp_path)
        monkeypatch.setattr(os, "stat", real)
        assert again == first
        assert len(again["songs"]) == count
        return len(calls)

    small = warm_scan_calls(20)
    big = warm_scan_calls(40)
    # cada música nova (na pasta de todas e na playlist) acrescenta uma consulta, não cinco
    assert big - small <= 20, f"{small} consultas com 20 músicas e {big} com 40"


def test_folder_only_opens_listed_playlists(tmp_path):
    mp3(tmp_path / "Calma" / "A - B.mp3", "B", "A")
    index = library.LibraryIndex()
    assert index.folder(tmp_path, None) == library.all_songs_dir(tmp_path)
    assert index.folder(tmp_path, "Calma") == tmp_path / "Calma"
    assert index.folder(tmp_path, "..") is None and index.folder(tmp_path, "../../Windows") is None


# ───────────── pasta das músicas ─────────────


def test_xdg_music_dir(tmp_path):
    cfg = tmp_path / "user-dirs.dirs"
    cfg.write_text('XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_MUSIC_DIR="$HOME/Música"\n', encoding="utf-8")
    assert folders._xdg_music({"XDG_CONFIG_HOME": str(tmp_path)}) == Path.home() / "Música"
    assert folders._xdg_music({"XDG_MUSIC_DIR": "/srv/musica"}) == Path("/srv/musica")
    assert folders._xdg_music({"XDG_CONFIG_HOME": str(tmp_path / "nada")}) is None


def test_default_output_is_music_trackport():
    assert folders.default_output_dir() == folders.music_dir() / "TrackPort"


def test_resolve_output_precedence(tmp_path):
    s = folders.FolderSettings(tmp_path)
    assert folders.resolve_output(None, s) == (folders.default_output_dir(), False)
    s.save(tmp_path / "escolhida")
    assert folders.resolve_output(None, s) == (tmp_path / "escolhida", False)
    assert folders.resolve_output(str(tmp_path / "cli"), s) == (tmp_path / "cli", True)
    s.save(None)
    assert s.saved() is None


def test_check_output_dir(tmp_path):
    with pytest.raises(ValueError, match="caminho completo"):
        folders.check_output_dir("relativa/pasta")
    file = tmp_path / "arquivo.txt"
    file.write_text("x")
    with pytest.raises(ValueError, match="arquivo"):
        folders.check_output_dir(str(file))
    with pytest.raises(ValueError, match="raiz"):
        folders.check_output_dir(Path(tmp_path.anchor).as_posix())
    assert folders.check_output_dir(str(tmp_path / "nova" / "pasta")).is_dir()


# ───────────── API local ─────────────


def client(tmp_path, *, local=True, locked=False):
    m = JobManager(tmp_path / "musicas", resolver=lambda link: collection(), download=fake_download)
    app = web.create_app(
        m,
        allowed_hosts=["testserver"],
        local=local,
        static_dir=None,
        folders=folders.FolderSettings(tmp_path / "cfg"),
        out_locked=locked,
    )
    return TestClient(app), m


def test_api_change_output_dir(tmp_path):
    c, m = client(tmp_path)
    s = c.get("/api/settings").json()
    assert s["output_editable"] and not s["output_locked"] and s["all_songs_dir"].endswith("Todas as músicas")
    new = tmp_path / "Minhas músicas"
    r = c.put("/api/settings/output-dir", json={"path": str(new)}, headers=SAME_ORIGIN)
    assert r.status_code == 200 and Path(r.json()["output_dir"]) == new.resolve()
    assert Path(m.out_root) == new.resolve() and new.is_dir()
    assert folders.FolderSettings(tmp_path / "cfg").saved() == new.resolve()
    assert c.put("/api/settings/output-dir", json={"path": "relativa"}).status_code == 400


def test_api_output_dir_rules(tmp_path):
    c, _ = client(tmp_path, locked=True)
    assert c.put("/api/settings/output-dir", json={"path": str(tmp_path / "x")}).status_code == 409
    c, _ = client(tmp_path, local=False)
    assert c.put("/api/settings/output-dir", json={"path": str(tmp_path / "x")}).status_code == 403
    assert c.post("/api/settings/pick-folder").status_code == 403
    assert c.post("/api/library/open", json={}).status_code == 403
    c, _ = client(tmp_path)
    r = c.put(
        "/api/settings/output-dir",
        json={"path": str(tmp_path / "x")},
        headers={"x-forwarded-for": "10.0.0.9"},
    )
    assert r.status_code == 403


def test_api_library(tmp_path, monkeypatch):
    c, m = client(tmp_path)
    job = c.post("/api/jobs", json={"link": "x"}).json()
    assert m.wait(job["id"], 5)
    mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach", cover=True)
    data = c.get("/api/library").json()
    assert {s["title"] for s in data["songs"]} >= {"Air"}
    assert [p["name"] for p in data["playlists"]] == ["Minha Lista"]
    air = next(s for s in data["songs"] if s["title"] == "Air")
    r = c.get(f"/api/library/cover/{air['id']}")
    assert r.status_code == 200 and r.content == PNG and r.headers["content-type"] == "image/png"
    assert c.get("/api/library/cover/..%2F..%2Fetc").status_code == 404
    assert c.get("/api/library/cover/" + "f" * 16).status_code == 404

    opened = []
    monkeypatch.setattr(web, "_open_folder", opened.append)
    assert c.post("/api/library/open", json={"playlist": "Minha Lista"}).status_code == 200
    assert c.post("/api/library/open", json={}).status_code == 200
    assert c.post("/api/library/open", json={"playlist": "../.."}).status_code == 404
    assert opened == [(m.out_root / "Minha Lista").resolve(), library.all_songs_dir(m.out_root).resolve()]


def test_playlist_from_the_old_liked_source_still_listed(tmp_path):
    c, m = client(tmp_path)
    folder = m.out_root / "Curtidas"
    mp3(folder / "Bach - Air.mp3", "Air", "Bach")
    library.write_meta(
        folder, source="liked", name="Spotify · Curtidas", files=["Bach - Air"], failed=[], truncated=False
    )
    data = c.get("/api/library").json()
    assert [p["name"] for p in data["playlists"]] == ["Curtidas"]
    assert {s["title"] for s in data["songs"]} >= {"Air"}


# ───────────── links simbólicos e pastas perigosas ─────────────


def symlink_or_skip(link: Path, target: Path, is_dir: bool = False) -> None:
    try:
        link.symlink_to(target, target_is_directory=is_dir)
    except (OSError, NotImplementedError):
        pytest.skip("o sistema não deixa criar link simbólico aqui")


def test_failed_notice_is_listed_and_dismissed_for_good(tmp_path):
    c, m = client(tmp_path)
    folder = m.out_root / "Minha Lista"
    mp3(folder / "Bach - Air.mp3", "Air", "Bach")
    failed = [{"file": "overrated - x", "title": "x", "artist": "overrated", "status": "not_found"}]
    kept = dict(source="lista:spotify", name="Minha Lista", files=["Bach - Air"], truncated=False)
    library.write_meta(folder, failed=failed, **kept)
    listed = c.get("/api/library").json()["playlists"][0]
    assert listed["failed"] == [
        {"title": "x", "artist": "overrated", "status": "not_found", "file": "overrated - x"}
    ]
    body = {"playlist": "Minha Lista"}
    assert c.post("/api/library/dismiss-failed", json=body, headers=SAME_ORIGIN).status_code == 200
    assert c.get("/api/library").json()["playlists"][0]["failed"] == []
    meta = library.read_meta(folder)
    assert meta["failed"] == [] and meta["files"] == ["Bach - Air"] and meta["source"] == "lista:spotify"
    again = c.post("/api/library/dismiss-failed", json=body, headers=SAME_ORIGIN)
    assert again.status_code == 200  # sem aviso nenhum: nada a fazer


def test_dismiss_failed_only_for_real_playlists(tmp_path):
    c, _ = client(tmp_path)
    for name in ("Nao existe", "../..", library.ALL_SONGS):
        r = c.post("/api/library/dismiss-failed", json={"playlist": name}, headers=SAME_ORIGIN)
        assert r.status_code == 404


def test_dismiss_failed_keeps_a_symlinked_meta(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    target = tmp_path / "fora.json"
    target.write_text('{"failed": [{"file": "a", "title": "a"}]}', encoding="utf-8")
    symlink_or_skip(folder / library.META, target)
    assert library.dismiss_failed(folder) == 0  # um link nunca é seguido nem trocado
    assert "a" in target.read_text(encoding="utf-8")


def test_place_never_writes_through_a_symlink(tmp_path):
    victim = tmp_path / "importante.txt"
    victim.write_text("original")
    src = mp3(tmp_path / "lib" / "A - B.mp3", "B", "A")
    pl = tmp_path / "pl"
    pl.mkdir()
    symlink_or_skip(pl / "A - B.mp3", victim)  # plantado no lugar do destino
    library.place(src, pl)
    assert victim.read_text() == "original"


def test_sync_ignores_symlinked_files_and_folders(tmp_path):
    outside = tmp_path / "fora"
    secret = outside / "segredo.mp3"
    mp3(secret, "x", "y")
    root = tmp_path / "TrackPort"
    (root / "Lista").mkdir(parents=True)
    symlink_or_skip(root / "Lista" / "segredo.mp3", secret)
    symlink_or_skip(root / "Atalho", outside, is_dir=True)
    assert library.sync(root) == 0
    assert [p.name for p in library.playlist_dirs(root)] == ["Lista"]
    assert library.LibraryIndex().scan(root)["songs"] == []


def test_sync_does_not_copy_when_links_fail(tmp_path, monkeypatch):
    mp3(tmp_path / "Antiga" / "X - Y.mp3", "Y", "X")

    def no_link(a, b):
        raise OSError("disco sem links")

    monkeypatch.setattr(library.os, "link", no_link)
    assert library.sync(tmp_path) == 0
    assert not (library.all_songs_dir(tmp_path) / "X - Y.mp3").exists()


def test_check_output_dir_refuses_home_and_system_folders(monkeypatch, tmp_path):
    with pytest.raises(ValueError, match="pessoal"):
        folders.check_output_dir(str(Path.home()))
    monkeypatch.setattr(folders, "_system_dirs", lambda: [tmp_path / "sistema"])
    with pytest.raises(ValueError, match="sistema"):
        folders.check_output_dir(str(tmp_path / "sistema" / "musicas"))


def test_network_mode_hides_server_paths(tmp_path):
    c, _ = client(tmp_path, local=False)
    s = c.get("/api/settings").json()
    assert s["output_dir"] == "musicas" and s["default_output_dir"] == "" and not s["output_editable"]
    lib = c.get("/api/library").json()
    assert lib["root"] == "musicas" and lib["all_songs_dir"] == "Todas as músicas"


def test_job_open_folder_refused_through_proxy(tmp_path, monkeypatch):
    opened = []
    monkeypatch.setattr(web, "_open_folder", opened.append)
    c, m = client(tmp_path)
    job = c.post("/api/jobs", json={"link": "x"}).json()
    assert m.wait(job["id"], 5)
    r = c.post(f"/api/jobs/{job['id']}/open-folder", headers={"x-forwarded-for": "10.0.0.9"})
    assert r.status_code == 403 and opened == []


def test_api_audio_streams_with_range(tmp_path):
    c, m = client(tmp_path)
    song = mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach")
    song.write_bytes(song.read_bytes() + b"\xff" * 4096)  # "áudio" depois das tags
    sid = next(s["id"] for s in c.get("/api/library").json()["songs"] if s["title"] == "Air")
    full = c.get(f"/api/library/audio/{sid}")
    assert full.status_code == 200 and full.headers["content-type"] == "audio/mpeg"
    assert full.content == song.read_bytes()
    part = c.get(f"/api/library/audio/{sid}", headers={"range": "bytes=10-19"})
    assert part.status_code == 206 and part.content == song.read_bytes()[10:20]
    assert c.get("/api/library/audio/" + "0" * 16).status_code == 404
    assert c.get("/api/library/audio/..%2F..%2Fsegredo").status_code == 404


# ───────────── playlist alterada na origem ─────────────


def tracks(*names: str) -> list[Track]:
    return [Track(n, ["Art"], duration=100) for n in names]


def test_compare_new_removed_and_failed(tmp_path):
    folder = tmp_path / "Lista"
    for n in ("A", "B", "C"):
        mp3(folder / f"Art - {n}.mp3", n, "Art")
    library.write_meta(
        folder,
        source="x",
        name="Lista",
        files=[],
        failed=[{"file": "Art - E", "title": "E"}],
        truncated=False,
    )
    diff = library.compare(folder, Collection("Lista", tracks("A", "C", "D", "E")))
    assert [t.title for t in diff["added"]] == ["D"]
    assert [t.title for t in diff["retry"]] == ["E"]
    assert diff["removed"] == ["Art - B"] and diff["kept"] == 2 and diff["exists"]


def test_compare_never_removes_when_list_is_cut(tmp_path):
    folder = tmp_path / "Grande"
    mp3(folder / "Art - Faixa 150.mp3", "Faixa 150", "Art")
    diff = library.compare(folder, Collection("Grande", tracks("A"), truncated=True))
    assert diff["removed"] == [] and diff["truncated"]


def test_remove_from_playlist_keeps_the_only_copy(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    shared = mp3(lib / "Art - A.mp3", "A", "Art")
    folder = tmp_path / "Lista"
    library.place(shared, folder)
    only_here = mp3(folder / "Art - B.mp3", "B", "Art")  # pasta antiga, sem cópia na biblioteca
    assert (
        library.remove_from_playlist(folder, tmp_path, ["Art - A", "Art - B", "../fora", "nao existe"]) == 2
    )
    assert not (folder / "Art - A.mp3").exists() and shared.exists()
    assert not only_here.exists() and (lib / "Art - B.mp3").exists()


def test_remove_from_playlist_never_deletes_a_different_audio_with_the_same_name(tmp_path):
    """A troca de áudio preserva um arquivo diferente com o mesmo nome: tirá-lo daqui o apagaria."""
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "Art - A.mp3", "A", "Art")
    folder = tmp_path / "Lista"
    other = mp3(folder / "Art - A.mp3", "A", "Art")
    with open(other, "ab") as f:
        f.write(b"outro audio")
    before = other.read_bytes()
    assert library.remove_from_playlist(folder, tmp_path, ["Art - A"]) == 0
    assert other.read_bytes() == before and (lib / "Art - A.mp3").is_file()


def test_remove_from_playlist_accepts_a_copy_that_only_differs_in_the_tags(tmp_path):
    """Sem links físicos, o volume pode ter sido gravado só na cópia de "Todas as músicas"."""
    lib = library.all_songs_dir(tmp_path)
    shared = mp3(lib / "Art - A.mp3", "A", "Art")
    folder = tmp_path / "Lista"
    copy = mp3(folder / "Art - A.mp3", "Título com outro tamanho", "Art")
    assert copy.read_bytes() != shared.read_bytes()
    assert library.remove_from_playlist(folder, tmp_path, ["Art - A"]) == 1
    assert not copy.exists() and shared.is_file()


@pytest.mark.parametrize("target", ["folder", "broken link"])
def test_remove_from_playlist_needs_a_real_song_in_the_library(tmp_path, target):
    lib = library.all_songs_dir(tmp_path)
    lib.mkdir(parents=True)
    keep = lib / "Art - A.mp3"
    if target == "folder":
        keep.mkdir()
    else:
        symlink_or_skip(keep, tmp_path / "nao existe.mp3")
    song = mp3(tmp_path / "Lista" / "Art - A.mp3", "A", "Art")
    assert library.remove_from_playlist(tmp_path / "Lista", tmp_path, ["Art - A"]) == 0
    assert song.is_file()


def test_job_saves_source_and_failures(tmp_path):
    m = JobManager(tmp_path, resolver=lambda link: collection(), download=fake_download)
    job = m.create("https://open.spotify.com/playlist/abc")
    assert m.wait(job.id, 5)
    meta = library.read_meta(tmp_path / "Minha Lista")
    assert meta["source"] == "https://open.spotify.com/playlist/abc"
    assert meta["files"] == ["Art - Faixa 0", "Art - Faixa 1"]
    assert [f["file"] for f in meta["failed"]] == ["Art - Faixa 2"]  # o fake não acha a faixa 2


def test_cancelled_update_keeps_list_and_failures(tmp_path):
    folder = tmp_path / "Minha Lista"
    mp3(library.all_songs_dir(tmp_path) / "Art - Faixa 3.mp3", "Faixa 3", "Art")
    library.place(library.all_songs_dir(tmp_path) / "Art - Faixa 3.mp3", folder)
    before = {"file": "Art - Faixa 2", "title": "Faixa 2", "artist": "Art", "status": "not_found"}
    library.write_meta(
        folder, source="x", name="Minha Lista", files=["Art - Faixa 3"], failed=[before], truncated=False
    )
    gate = threading.Event()
    m, _ = manager(tmp_path, blocking_download(gate), n=4, workers=2)
    job = m.create("x")
    assert wait_until(lambda: m.snapshot(job.id)["summary"]["active"] == 2)
    assert m.cancel(job.id) and m.wait(job.id, 5)
    meta = library.read_meta(folder)
    # as faixas 2 e 3 nem foram vistas: a 3 continua na lista e a 2 continua para tentar de novo
    assert meta["files"] == ["Art - Faixa 3"]
    assert meta["failed"] == [before]
    assert "Art - Faixa 3.mp3" in (folder / "Minha Lista.m3u8").read_text(encoding="utf-8")


def test_job_removes_missing_only_when_asked(tmp_path):
    folder = tmp_path / "Minha Lista"
    mp3(library.all_songs_dir(tmp_path) / "Art - Saiu.mp3", "Saiu", "Art")
    library.place(library.all_songs_dir(tmp_path) / "Art - Saiu.mp3", folder)
    m = JobManager(tmp_path, resolver=lambda link: collection(), download=fake_download)
    job = m.create("x")
    assert m.wait(job.id, 5) and (folder / "Art - Saiu.mp3").exists()
    job = m.create("x", remove_missing=True)
    assert m.wait(job.id, 5)
    assert not (folder / "Art - Saiu.mp3").exists() and m.snapshot(job.id)["removed"] == 1
    assert (library.all_songs_dir(tmp_path) / "Art - Saiu.mp3").exists()


def test_api_check_and_reuse(tmp_path):
    calls = []

    def resolver(link):
        calls.append(link)
        return collection()

    m = JobManager(tmp_path / "musicas", resolver=resolver, download=fake_download)
    app = web.create_app(m, allowed_hosts=["testserver"], static_dir=None, resolver=resolver)
    c = TestClient(app)
    first = c.post("/api/playlists/check", json={"link": "https://open.spotify.com/playlist/abc"}).json()
    assert not first["exists"] and len(first["added"]) == 3 and first["removed"] == []
    job = c.post("/api/jobs", json={"link": "https://open.spotify.com/playlist/abc"}).json()
    assert m.wait(job["id"], 5)
    assert calls == ["https://open.spotify.com/playlist/abc"]  # o download aproveitou a lista conferida

    library.place(mp3(tmp_path / "x" / "Art - Antiga.mp3", "Antiga", "Art"), m.out_root / "Minha Lista")
    again = c.post("/api/playlists/check", json={"playlist": "Minha Lista"}).json()
    assert again["exists"] and again["added"] == [] and [r["title"] for r in again["retry"]] == ["Faixa 2"]
    assert again["removed"] == ["Art - Antiga"] and again["kept"] == 2
    assert c.post("/api/playlists/check", json={"playlist": "../.."}).status_code == 404
    assert c.post("/api/playlists/check", json={}).status_code == 400


def test_proxy_sees_the_network_view(tmp_path):
    c, _ = client(tmp_path)
    proxy = {"x-forwarded-for": "203.0.113.5"}
    assert c.get("/api/health").json()["local"] and not c.get("/api/health", headers=proxy).json()["local"]
    s = c.get("/api/settings", headers=proxy).json()
    assert s["output_dir"] == "musicas" and not s["output_editable"] and not s["can_pick_folder"]
    assert "youtube" not in s
    assert c.get("/api/library", headers=proxy).json()["root"] == "musicas"


def test_jobs_hide_server_paths_from_outside(tmp_path):
    for local, headers in ((False, {}), (True, {"x-forwarded-for": "203.0.113.5"})):
        c, m = client(tmp_path / str(local), local=local)
        job = c.post("/api/jobs", json={"link": "x"}, headers=headers).json()
        assert job["outdir"] in ("", "Minha Lista")
        assert m.wait(job["id"], 5)
        for snap in (
            c.get(f"/api/jobs/{job['id']}", headers=headers).json(),
            c.get("/api/jobs", headers=headers).json()[0],
        ):
            assert snap["outdir"] == "Minha Lista"
            files = [t["file"] for t in snap.get("tracks", [])]
            assert all("/" not in f and "\\" not in f for f in files)
        # neste computador continua o caminho completo (abrir pasta, título com o caminho)
        if local:
            assert Path(c.get(f"/api/jobs/{job['id']}").json()["outdir"]).is_absolute()


def test_outside_event_strips_paths(tmp_path):
    root = tmp_path / "musicas"
    track = {"index": 0, "file": str(root / "Lista" / "A - B.mp3"), "error": f"falhou em {root / 'Lista'}"}
    ev = web.outside_event("track", {"job_id": "1", "track": track, "summary": {}, "status": "running"}, root)
    assert ev["track"]["file"] == "A - B.mp3" and str(tmp_path) not in ev["track"]["error"]
    job = {
        "id": "1",
        "outdir": str(root / "Lista"),
        "error": f"sem espaço em {Path.home() / 'x'}",
        "tracks": [track],
    }
    snap = web.outside_event("snapshot", {"jobs": [job]}, root)["jobs"][0]
    assert snap["outdir"] == "Lista" and snap["error"].startswith("sem espaço em ~")
    assert snap["tracks"][0]["file"] == "A - B.mp3"
    assert web.outside_event("removed", {"id": "1"}, root) == {"id": "1"}


# ───────────── playlist só pelo .m3u8 (sem links físicos) ─────────────


def m3u_playlist(root: Path, name: str, lines: list[str]) -> Path:
    folder = root / name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}.m3u8").write_text("#EXTM3U\n" + "\n".join(lines) + "\n", encoding="utf-8")
    return folder


def test_members_reads_m3u8_when_folder_has_no_mp3(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "A.mp3", "A", "Art")
    mp3(lib / "B.mp3", "B", "Art")
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/B.mp3", "../Todas as músicas/A.mp3"])
    assert library.members(folder, tmp_path) == [lib / "B.mp3", lib / "A.mp3"]


def test_members_prefers_files_in_folder(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "B.mp3", "B", "Art")
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/B.mp3"])
    here = mp3(folder / "A.mp3", "A", "Art")
    assert library.members(folder, tmp_path) == [here]


def test_members_ignores_paths_outside_library(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "A.mp3", "A", "Art")
    mp3(tmp_path / "segredo.mp3", "S", "Art")
    mp3(tmp_path / "Outra" / "A.mp3", "A", "Art")
    folder = m3u_playlist(
        tmp_path,
        "Rock",
        [
            "../../segredo.mp3",
            "/etc/x.mp3",
            "..\\x.mp3",
            "../Outra/A.mp3",
            "../Todas as músicas/../segredo.mp3",
            "D:segredo.mp3",
        ],
    )
    assert library.members(folder, tmp_path) == []


def test_members_keeps_special_names(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    special = mp3(lib / "Já #1 – 🎵.mp3", "Já", "Art")
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/Já #1 – 🎵.mp3", "# comentário"])
    assert library.members(folder, tmp_path) == [special]


def test_members_skips_symlinks(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    lib.mkdir(parents=True)
    real = mp3(tmp_path / "fora.mp3", "F", "Art")
    symlink_or_skip(lib / "L.mp3", real)
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/L.mp3"])
    assert library.members(folder, tmp_path) == []


def test_write_playlist_points_to_all_songs_without_links(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "A.mp3", "A", "Art")
    folder = tmp_path / "Rock"
    folder.mkdir()
    m3u = library.write_playlist(folder, ["A", "nao existe"], tmp_path)
    assert m3u is not None
    assert m3u.read_text(encoding="utf-8").splitlines() == ["#EXTM3U", "../Todas as músicas/A.mp3"]


def test_fetch_without_copy_keeps_playlist_folder_empty(tmp_path, monkeypatch):
    def no_link(*a, **k):
        raise OSError("sem links")

    monkeypatch.setattr(library.os, "link", no_link)
    download, _ = counting_download()
    folder = tmp_path / "Rock"
    status, name = library.fetch(download, tracks("A")[0], tmp_path, folder, "0", copy=False)
    assert status == downloader.OK
    assert (library.all_songs_dir(tmp_path) / f"{name}.mp3").exists()
    assert not list(folder.glob("*.mp3"))


def test_compare_and_scan_use_m3u8_playlists(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    for n in ("A", "B"):
        mp3(lib / f"Art - {n}.mp3", n, "Art")
    folder = m3u_playlist(
        tmp_path, "Rock", ["../Todas as músicas/Art - B.mp3", "../Todas as músicas/Art - A.mp3"]
    )
    diff = library.compare(folder, Collection("Rock", tracks("A", "B", "C")), tmp_path)
    assert diff["kept"] == 2 and [t.title for t in diff["added"]] == ["C"] and diff["removed"] == []
    data = library.LibraryIndex().scan(tmp_path)
    by_id = {s["id"]: s["file"] for s in data["songs"]}
    assert [by_id[i] for i in data["playlists"][0]["songs"]] == ["Art - B.mp3", "Art - A.mp3"]


def no_links(monkeypatch):
    def no_link(*a, **k):
        raise OSError("sem links")

    monkeypatch.setattr(library.os, "link", no_link)


def test_m3u8_job_points_state_file_to_all_songs(tmp_path, monkeypatch):
    no_links(monkeypatch)
    m = JobManager(
        tmp_path, resolver=lambda link: collection(1), download=fake_download, playlist_copies=False
    )
    job = m.create("x")
    assert m.wait(job.id, 5)
    file = Path(m.snapshot(job.id)["tracks"][0]["file"])
    assert file.is_file() and file.parent == library.all_songs_dir(tmp_path)
    assert not list((tmp_path / "Minha Lista").glob("*.mp3"))


def test_cancelled_m3u8_job_keeps_unreached_tracks(tmp_path, monkeypatch):
    no_links(monkeypatch)
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "Art - Faixa 3.mp3", "Faixa 3", "Art")
    m3u_playlist(tmp_path, "Minha Lista", ["../Todas as músicas/Art - Faixa 3.mp3"])
    gate = threading.Event()
    m = JobManager(
        tmp_path,
        resolver=lambda link: collection(4),
        download=blocking_download(gate),
        workers=2,
        playlist_copies=False,
    )
    job = m.create("x")
    assert wait_until(lambda: m.snapshot(job.id)["summary"]["active"] == 2)
    assert m.cancel(job.id) and m.wait(job.id, 5)
    text = (tmp_path / "Minha Lista" / "Minha Lista.m3u8").read_text(encoding="utf-8")
    assert "../Todas as músicas/Art - Faixa 3.mp3" in text


def test_remove_from_playlist_rewrites_m3u8(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    for n in ("A", "B"):
        mp3(lib / f"{n}.mp3", n, "Art")
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/A.mp3", "../Todas as músicas/B.mp3"])
    assert library.remove_from_playlist(folder, tmp_path, ["A", "../fora"]) == 1
    assert (lib / "A.mp3").exists() and (lib / "B.mp3").exists()
    assert (folder / "Rock.m3u8").read_text(encoding="utf-8").splitlines() == [
        "#EXTM3U",
        "../Todas as músicas/B.mp3",
    ]


def test_a_playlist_file_that_is_a_symlink_is_never_read_or_replaced(tmp_path):
    outside = tmp_path / "segredo.txt"
    outside.write_text("senha-de-fora\n", encoding="utf-8")
    folder = tmp_path / "TrackPort" / "Lista"
    folder.mkdir(parents=True)
    m3u = folder / "Lista.m3u8"
    symlink_or_skip(m3u, outside)
    assert library._m3u_names(folder) == []
    library.add_to_playlist(folder, "Art - Nova")
    assert m3u.is_symlink() and outside.read_text(encoding="utf-8") == "senha-de-fora\n"


def test_playlist_names_ignore_a_symlink_on_any_system(tmp_path, monkeypatch):
    """O mesmo sem precisar criar um link (no Windows, isso pede permissão)."""
    folder = tmp_path / "Lista"
    folder.mkdir()
    m3u = folder / "Lista.m3u8"
    m3u.write_text("#EXTM3U\nsenha-de-fora\n", encoding="utf-8")
    real = Path.is_symlink
    monkeypatch.setattr(Path, "is_symlink", lambda p: p == m3u or real(p))
    assert library._m3u_names(folder) == []
    library.add_to_playlist(folder, "Art - Nova")
    assert m3u.read_text(encoding="utf-8") == "#EXTM3U\nsenha-de-fora\n"


def test_add_to_playlist_keeps_lines_that_point_to_the_library(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    mp3(lib / "A.mp3", "A", "Art")
    mp3(lib / "B.mp3", "B", "Art")
    folder = m3u_playlist(tmp_path, "Rock", ["../Todas as músicas/A.mp3"])
    library.add_to_playlist(folder, "B")  # sem link na pasta: a linha nova também aponta para a biblioteca
    assert (folder / "Rock.m3u8").read_text(encoding="utf-8").splitlines() == [
        "#EXTM3U",
        "../Todas as músicas/A.mp3",
        "../Todas as músicas/B.mp3",
    ]


def test_old_youtube_session_setting_is_ignored(tmp_path):
    """settings.json de antes da remoção da sessão do YouTube: a chave velha não atrapalha nada."""
    from trackport.folders import FolderSettings

    (tmp_path / "settings.json").write_text(
        '{"youtube_cookies_browser": "firefox", "output_dir": "/tmp/x"}', encoding="utf-8"
    )
    s = FolderSettings(tmp_path)
    s.saved()  # não levanta
    s.save(None)
    assert FolderSettings(tmp_path).saved() is None


# ───────────── leitura única das tags e cache em disco ─────────────


def test_read_song_reads_tags_and_handles_missing_or_broken_parts(tmp_path):
    from mutagen.id3 import TALB

    plain = tmp_path / "Banda - Sem Tags.mp3"
    plain.write_bytes(b"\x00" * 64)
    song = library.read_song(plain)
    assert (song.title, song.artist, song.album, song.duration, song.has_cover) == (
        "Sem Tags",
        "Banda",
        "",
        0,
        False,
    )

    # tags válidas e áudio inválido: as tags valem, a duração fica 0
    tagged = mp3(tmp_path / "x.mp3", "Título", "Fulano", cover=True)
    tags = ID3(tagged)
    tags.add(TALB(encoding=3, text="Álbum"))
    tags.save(tagged)
    song = library.read_song(tagged)
    assert (song.title, song.artist, song.album, song.duration, song.has_cover) == (
        "Título",
        "Fulano",
        "Álbum",
        0,
        True,
    )
    assert song.id == library.song_id(tagged) and (song.gain, song.peak) == (None, None)

    many = mp3(tmp_path / "y.mp3", "Dueto", "A")
    tags = ID3(many)
    tags.add(TPE1(encoding=3, text=["A", "B"]))
    tags.save(many)
    assert library.read_song(many).artist == "A, B"


def _store_lib(tmp_path):
    lib = library.all_songs_dir(tmp_path)
    for i in range(3):
        mp3(lib / f"m{i}.mp3", f"Música {i}", "Artista")
    return lib


def _spy(monkeypatch):
    calls = []
    real = library.read_song
    monkeypatch.setattr(library, "read_song", lambda p: calls.append(p.name) or real(p))
    return calls


def test_store_survives_restart_and_skips_unchanged_files(tmp_path, monkeypatch):
    lib = _store_lib(tmp_path)
    store = tmp_path / "data" / "library-index.json"
    first = library.LibraryIndex(store=store).scan(tmp_path)
    assert store.is_file()
    calls = _spy(monkeypatch)
    again = library.LibraryIndex(store=store).scan(tmp_path)
    assert again == first and calls == []

    # arquivo trocado (tamanho e data diferentes) é relido; os outros, não
    mp3(lib / "m1.mp3", "Outro título comprido", "Artista")
    os.utime(lib / "m1.mp3", ns=(1, 2))
    idx = library.LibraryIndex(store=store)
    changed = idx.scan(tmp_path)
    assert calls == ["m1.mp3"]
    assert sorted(s["title"] for s in changed["songs"])[0] == "Música 0"
    assert "Outro título comprido" in [s["title"] for s in changed["songs"]]
    sid = next(s["id"] for s in changed["songs"] if s["file"] == "m0.mp3")
    assert idx.path(sid) == lib / "m0.mp3" and idx.song(sid).title == "Música 0"


def test_store_drops_removed_files_and_never_rewrites_when_unchanged(tmp_path, monkeypatch):
    import json

    lib = _store_lib(tmp_path)
    store = tmp_path / "library-index.json"
    idx = library.LibraryIndex(store=store)
    idx.scan(tmp_path)
    stamp = store.stat().st_mtime_ns
    writes = []
    real = os.replace
    monkeypatch.setattr(os, "replace", lambda *a: writes.append(a) or real(*a))
    idx.scan(tmp_path)
    library.LibraryIndex(store=store).scan(tmp_path)
    assert writes == [] and store.stat().st_mtime_ns == stamp

    (lib / "m2.mp3").unlink()
    library.LibraryIndex(store=store).scan(tmp_path)
    assert len(writes) == 1
    assert sorted(json.loads(store.read_text(encoding="utf-8"))["entries"]) == sorted(
        str(lib / f"m{i}.mp3") for i in range(2)
    )


@pytest.mark.parametrize(
    "content",
    [
        "isto não é json",
        '{"version": 99, "entries": {}}',
        '{"version": 1, "entries": []}',
        "[1, 2]",
        '{"version": 1, "entries": {"x": {"key": [1, 2], "song": {}}, "y": 3}}',
    ],
)
def test_store_ignores_garbage_and_rereads(tmp_path, monkeypatch, content):
    _store_lib(tmp_path)
    store = tmp_path / "library-index.json"
    store.write_text(content, encoding="utf-8")
    calls = _spy(monkeypatch)
    result = library.LibraryIndex(store=store).scan(tmp_path)
    assert sorted(calls) == ["m0.mp3", "m1.mp3", "m2.mp3"] and len(result["songs"]) == 3


def test_store_rejects_entry_with_wrong_types(tmp_path, monkeypatch):
    import json

    lib = _store_lib(tmp_path)
    store = tmp_path / "library-index.json"
    library.LibraryIndex(store=store).scan(tmp_path)
    data = json.loads(store.read_text(encoding="utf-8"))
    data["entries"][str(lib / "m0.mp3")]["song"]["duration"] = "muito"
    store.write_text(json.dumps(data), encoding="utf-8")
    calls = _spy(monkeypatch)
    library.LibraryIndex(store=store).scan(tmp_path)
    assert calls == ["m0.mp3"]


@pytest.mark.parametrize(
    ("field", "value"),
    [("file", "m1.mp3"), ("file", "../fora.mp3"), ("id", "../../etc"), ("id", "ABCDEF0123456789")],
)
def test_store_rejects_entry_whose_name_or_id_does_not_fit(tmp_path, monkeypatch, field, value):
    import json

    lib = _store_lib(tmp_path)
    store = tmp_path / "library-index.json"
    library.LibraryIndex(store=store).scan(tmp_path)
    data = json.loads(store.read_text(encoding="utf-8"))
    data["entries"][str(lib / "m0.mp3")]["song"][field] = value
    store.write_text(json.dumps(data), encoding="utf-8")
    calls = _spy(monkeypatch)
    result = library.LibraryIndex(store=store).scan(tmp_path)
    assert calls == ["m0.mp3"]
    assert sorted(s["file"] for s in result["songs"]) == ["m0.mp3", "m1.mp3", "m2.mp3"]


@pytest.mark.skipif(os.name != "nt", reason="só o Windows recusa trocar um arquivo que está sendo lido")
def test_write_waits_for_a_reader_to_finish(tmp_path):
    path = tmp_path / "dados.json"
    path.write_text("antes", encoding="utf-8")
    reader = path.open("rb")
    threading.Timer(0.06, reader.close).start()
    library._write_atomic(path, "depois")
    assert path.read_text(encoding="utf-8") == "depois"
    assert [p.name for p in tmp_path.iterdir()] == ["dados.json"]


def test_api_edges_measures_the_listed_song_once(tmp_path, monkeypatch):
    from trackport import edges

    c, m = client(tmp_path)
    mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach")
    sid = next(s["id"] for s in c.get("/api/library").json()["songs"] if s["title"] == "Air")
    seen = []
    monkeypatch.setattr(edges, "measure_edges", lambda p, g: seen.append(p.name) or edges.Edges(0.4, 5.2))
    assert c.get(f"/api/library/edges/{sid}").json() == {"head": 0.4, "tail": 5.2}
    assert c.get(f"/api/library/edges/{sid}").json() == {"head": 0.4, "tail": 5.2}
    assert seen == ["Bach - Air.mp3"]
    assert c.get("/api/library/edges/" + "0" * 16).status_code == 404
    assert c.get("/api/library/edges/..%2F..%2Fsegredo").status_code == 404


def test_api_edges_unknown_when_not_measurable(tmp_path, monkeypatch):
    from trackport import edges

    c, m = client(tmp_path)
    mp3(library.all_songs_dir(m.out_root) / "Bach - Air.mp3", "Air", "Bach")
    sid = next(s["id"] for s in c.get("/api/library").json()["songs"] if s["title"] == "Air")
    monkeypatch.setattr(edges, "measure_edges", lambda p, g: None)
    assert c.get(f"/api/library/edges/{sid}").json() == {"head": None, "tail": None}
