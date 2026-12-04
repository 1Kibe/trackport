"""Os arquivos da playlist (.m3u8 e .trackport.json): nada do que não deu para ler ou entender se perde."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import pytest

from spotify_fakes import sid, track_of
from test_library import symlink_or_skip
from test_list_jobs import LINK, WAIT, name_of
from test_list_review import ReviewLab, unreadable
from trackport import cli, downloader, library, listjob, swap
from trackport.errors import CodedError
from trackport.models import Collection


@pytest.fixture
def lab(tmp_path):
    lab = ReviewLab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def meta_path(lab) -> Path:
    return lab.folder / library.META


def copies(folder: Path) -> list[Path]:
    """As cópias de dados danificados que estão na pasta da playlist."""
    return sorted(folder.glob(".trackport.danificado-*.json"))


def run_link(lab, *numbers: int, **kw) -> dict:
    lab.link_tracks = [track_of(sid(n)) for n in numbers]
    job = lab.manager.create(LINK, **kw)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    return lab.manager.snapshot(job.id)


def update(lab, kind: str, *numbers: int) -> dict:
    """A mesma playlist de novo, por link ou por lista colada."""
    return lab.run(numbers, update=True) if kind == "list" else run_link(lab, *numbers)


# ───────────── a gravação que falha no meio ─────────────


@pytest.mark.parametrize("where", ["text", "open", "replace"])
def test_a_write_that_fails_leaves_the_file_and_no_temporary(tmp_path, monkeypatch, where):
    target = tmp_path / "dados.json"
    target.write_text("antes", encoding="utf-8")
    other = tmp_path / ".trackport-outro.tmp"  # o temporário de outra gravação não é desta
    other.write_text("de outro", encoding="utf-8")
    opened: list[int] = []
    real = tempfile.mkstemp

    def mkstemp(*args, **kw):
        fd, name = real(*args, **kw)
        opened.append(fd)
        return fd, name

    def broken(*args, **kw):
        raise PermissionError(13, "em uso")

    with monkeypatch.context() as patch:
        patch.setattr(library.tempfile, "mkstemp", mkstemp)
        if where == "open":
            patch.setattr(library.os, "fdopen", broken)
        elif where == "replace":
            patch.setattr(library.os, "replace", broken)
        text = "meio emoji " + chr(0xD83D) if where == "text" else "depois"
        with pytest.raises(UnicodeEncodeError if where == "text" else PermissionError):
            library._write_atomic(target, text)
    assert sorted(p.name for p in tmp_path.iterdir()) == [".trackport-outro.tmp", "dados.json"]
    assert target.read_text("utf-8") == "antes" and other.read_text("utf-8") == "de outro"
    [fd] = opened
    with pytest.raises(OSError):
        os.fstat(fd)  # o descritor foi fechado


def test_a_write_that_works_leaves_only_the_file(tmp_path):
    target = tmp_path / "dados.json"
    library._write_atomic(target, "linha 1\nção\n")
    assert target.read_text("utf-8") == "linha 1\nção\n"
    assert [p.name for p in tmp_path.iterdir()] == ["dados.json"]


# ───────────── .trackport.json que dá para ler, mas não para entender ─────────────

DAMAGED = {
    "cortado": b'{"source": "https://exemplo", "order": ["a"',
    "outra codificação": '{"name": "Canção"}'.encode("cp1252"),
    "aninhado demais": b"[" * 100_000,
    "outro formato": b'["a", "b"]',
    "texto que não dá para gravar": b'{"name": "x", "source": "\\ud83d"}',
    "número que não é JSON": b'{"updated_at": NaN}',
    "vazio": b"",
}


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("content", DAMAGED.values(), ids=DAMAGED)
def test_damaged_data_is_copied_before_being_written_again(lab, kind, content):
    update(lab, kind, 1, 2)
    meta_path(lab).write_bytes(content)
    snap = update(lab, kind, 1, 2, 3)
    assert snap["status"] == "done"
    [copy] = copies(lab.folder)
    assert copy.read_bytes() == content
    assert lab.meta()["files"] == [name_of(n) for n in (1, 2, 3)] == lab.m3u() == lab.meta()["order"]
    assert lab.meta()["source"] == (LINK if kind == "link" else "lista:spotify")
    update(lab, kind, 1, 2, 3)
    assert copies(lab.folder) == [copy]  # dados bons não geram outra cópia


@pytest.mark.parametrize("content", DAMAGED.values(), ids=DAMAGED)
def test_damaged_data_and_its_copy_never_stop_the_screens(lab, content):
    lab.run([1, 2])
    meta_path(lab).write_bytes(content)
    (lab.folder / ".trackport.danificado-20261201-101500-0a1b2c3d.json").write_bytes(content)
    data = library.LibraryIndex().scan(lab.root)
    assert json.dumps(data, allow_nan=False).encode("utf-8")
    assert [p["name"] for p in data["playlists"]] == ["Lista"] and len(data["songs"]) == 2
    assert data["playlists"][0]["source"] == "" and data["playlists"][0]["failed"] == []
    diff = library.compare(lab.folder, Collection("Lista", [track_of(sid(1))]))
    assert diff["removed"] == [name_of(2)] and library.read_meta(lab.folder) == {}


def test_what_is_still_good_in_the_data_is_used_and_the_rest_is_copied(lab):
    lab.not_found = {sid(2)}
    run_link(lab, 1, 2, 3)
    good = lab.meta()
    failed = {"file": name_of(9), "title": "Música 9", "artist": "Artista 9", "status": "failed"}
    strange = {
        **good,
        "name": 5,
        "files": "texto",
        "failed": [7, {"file": ["x"]}, failed],
        "order": [name_of(1), None, name_of(9), name_of(3)],
    }
    raw = json.dumps(strange).encode("utf-8")
    meta_path(lab).write_bytes(raw)
    shown = library.read_meta(lab.folder)
    assert shown["source"] == LINK and shown["failed"] == [failed]
    assert shown["order"] == [name_of(1), name_of(9), name_of(3)]
    assert "name" not in shown and "files" not in shown
    playlist = library.LibraryIndex().scan(lab.root)["playlists"][0]
    assert playlist["source"] == LINK and playlist["failed"] == [
        {"title": "Música 9", "artist": "Artista 9", "status": "failed", "file": name_of(9)}
    ]
    lab.unsure = {sid(4)}
    lab.run([1, 3, 4], update=True)
    [copy] = copies(lab.folder)
    assert copy.read_bytes() == raw
    assert lab.meta()["order"] == [name_of(n) for n in (1, 9, 3, 4)]


@pytest.mark.parametrize("posix", [False, True], ids=["este-sistema", "posix-simulado"])
def test_the_copy_is_on_the_disk_before_the_new_data(lab, monkeypatch, posix):
    lab.run([1])
    raw = DAMAGED["cortado"]
    meta_path(lab).write_bytes(raw)
    steps: list[str] = []
    real_fd, real_dir, real_replace = swap._sync_fd, swap._sync_dir, os.replace

    def sync_fd(fd):
        steps.append("conteúdo")
        if fd is not None:
            real_fd(fd)

    def sync_dir(folder):
        steps.append("nome")
        if posix:  # como no Linux e no macOS: os nomes da pasta também vão para o disco por _sync_fd
            swap._sync_fd(None)
        else:
            real_dir(folder)

    def replace(src, dst):
        if Path(dst).name == library.META:
            assert [c.read_bytes() for c in copies(lab.folder)] == [raw]
            steps.append("troca")
        real_replace(src, dst)

    with monkeypatch.context() as patch:
        patch.setattr(swap, "_sync_fd", sync_fd)
        patch.setattr(swap, "_sync_dir", sync_dir)
        patch.setattr(library.os, "replace", replace)
        lab.run([1, 2], update=True)
    # a ordem é o que importa, e não quantas vezes cada sistema grava no disco (no Linux e no macOS, a
    # pasta também passa por _sync_fd): o conteúdo da cópia, depois o nome dela, e só então a troca
    assert "troca" in steps
    assert steps.index("conteúdo") < steps.index("nome") < steps.index("troca")


@pytest.mark.parametrize("kind", ["link", "list"])
@pytest.mark.parametrize("step", ["_sync_fd", "_sync_dir"])
def test_without_the_copy_nothing_is_written_over_the_damaged_data(lab, monkeypatch, kind, step):
    update(lab, kind, 1)
    raw = DAMAGED["cortado"]
    meta_path(lab).write_bytes(raw)

    def full(*args):
        raise OSError(28, "sem espaço")

    with monkeypatch.context() as patch:
        patch.setattr(swap, step, full)
        snap = update(lab, kind, 1, 2)
    assert snap["status"] == "done" and lab.files() == [name_of(1), name_of(2)]
    assert meta_path(lab).read_bytes() == raw and copies(lab.folder) == []  # nem uma cópia pela metade


def test_the_copy_never_takes_the_name_of_another_file(lab, monkeypatch):
    lab.run([1])
    raw = DAMAGED["cortado"]
    meta_path(lab).write_bytes(raw)
    names = iter(["00000000", "00000000", "11111111"])
    monkeypatch.setattr(library.secrets, "token_hex", lambda size: next(names))
    monkeypatch.setattr(library.time, "strftime", lambda fmt, *a: "20261201-101500")
    taken = lab.folder / ".trackport.danificado-20261201-101500-00000000.json"
    taken.write_bytes(b"de outra vez")
    lab.run([1, 2], update=True)
    assert taken.read_bytes() == b"de outra vez"
    other = lab.folder / ".trackport.danificado-20261201-101500-11111111.json"
    assert other.read_bytes() == raw and copies(lab.folder) == [taken, other]


def test_writes_that_fail_again_and_again_do_not_pile_up_copies(lab, monkeypatch):
    lab.run([1])
    raw = DAMAGED["cortado"]
    meta_path(lab).write_bytes(raw)
    real_replace = os.replace

    def replace(src, dst):
        if Path(dst).name == library.META:
            raise PermissionError(13, "em uso")
        real_replace(src, dst)

    with monkeypatch.context() as patch:
        patch.setattr(library.os, "replace", replace)
        for _ in range(3):
            assert lab.run([1, 2], update=True)["status"] == "done"
    assert meta_path(lab).read_bytes() == raw
    [copy] = copies(lab.folder)
    lab.run([1, 2], update=True)
    assert copies(lab.folder) == [copy] and copy.read_bytes() == raw
    assert lab.meta()["source"] == "lista:spotify"


def test_a_choice_never_writes_over_damaged_data(lab):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    for content in DAMAGED.values():
        meta_path(lab).write_bytes(content)
        library.add_to_playlist(lab.folder, name_of(2))
        assert meta_path(lab).read_bytes() == content and copies(lab.folder) == []
    partial = json.dumps({"source": LINK, "files": [name_of(1), 5]}).encode("utf-8")
    meta_path(lab).write_bytes(partial)
    lab.choose(2)
    assert lab.meta()["files"] == [name_of(1), name_of(2)] and lab.pending() == []
    [copy] = copies(lab.folder)
    assert copy.read_bytes() == partial


def test_removing_songs_never_writes_over_damaged_data(lab):
    lab.run([1, 2])
    raw = DAMAGED["cortado"]
    meta_path(lab).write_bytes(raw)
    assert listjob.remove_names(lab.folder, lab.root, [name_of(2)]).count == 1
    assert meta_path(lab).read_bytes() == raw and copies(lab.folder) == []
    partial = json.dumps({"source": LINK, "files": [name_of(1)], "failed": ["x"]}).encode("utf-8")
    meta_path(lab).write_bytes(partial)
    assert listjob.remove_names(lab.folder, lab.root, [name_of(2)]).count == 0
    [copy] = copies(lab.folder)
    assert copy.read_bytes() == partial and lab.meta()["failed"] == []


# ───────────── .trackport.json que não dá para ler ─────────────


def test_a_list_over_a_link_playlist_never_writes_over_data_it_could_not_read(lab, monkeypatch):
    """Uma lista colada que atualiza uma playlist de link troca a origem, mas nunca grava por cima de um
    `.trackport.json` que não deu para ler: ele e a ordem ficam como estavam, e o link continua lá."""
    run_link(lab, 1, 2, 3)
    before = {n: (lab.folder / n).read_bytes() for n in ("Lista.m3u8", library.META)}
    with monkeypatch.context() as patch:
        unreadable(patch, meta_path(lab))
        snap = lab.run([1, 4], update=True)
    assert snap["status"] == "done" and snap["warning_code"] == "playlist_not_saved"
    assert {n: (lab.folder / n).read_bytes() for n in before} == before
    assert lab.meta()["source"] == LINK and copies(lab.folder) == []
    assert lab.files() == [name_of(n) for n in (1, 2, 3, 4)]  # a nova entrou; nada saiu


def test_a_link_never_writes_over_data_it_could_not_read(lab, monkeypatch):
    lab.not_found = {sid(2)}
    run_link(lab, 1, 2)
    before = meta_path(lab).read_bytes()
    with monkeypatch.context() as patch:
        unreadable(patch, meta_path(lab))
        snap = run_link(lab, 1, 2, 3)
        with pytest.raises(OSError):
            library.write_meta(lab.folder, source="x", name="x", files=[], failed=[], truncated=False)
        assert library.read_meta(lab.folder) == {}
        assert library.LibraryIndex().scan(lab.root)["playlists"][0]["source"] == ""
    assert snap["status"] == "done" and meta_path(lab).read_bytes() == before
    assert lab.files() == [name_of(1), name_of(3)] == lab.m3u()  # a música nova entra
    run_link(lab, 1, 2, 3)
    assert lab.meta()["files"] == [name_of(1), name_of(3)]


@pytest.mark.parametrize("flow", ["link", "list", "choice", "remove", "write_meta"])
def test_what_is_written_comes_from_a_single_read(lab, monkeypatch, flow):
    """Decidir com uma leitura e gravar com outra poderia perder o que mudou entre as duas."""
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    steps: list[str] = []
    real_bytes, real_text, real_replace = Path.read_bytes, Path.read_text, os.replace

    def spy(real):
        def read(path, *args, **kw):
            if path.name == library.META:
                steps.append("leitura")
            return real(path, *args, **kw)

        return read

    def replace(src, dst):
        if Path(dst).name == library.META:
            steps.append("gravação")
        real_replace(src, dst)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "read_bytes", spy(real_bytes))
        patch.setattr(Path, "read_text", spy(real_text))
        patch.setattr(library.os, "replace", replace)
        if flow in ("link", "list"):
            update(lab, flow, 1, 3)
        elif flow == "choice":
            library.add_to_playlist(lab.folder, name_of(2))
        elif flow == "remove":
            listjob.remove_names(lab.folder, lab.root, [name_of(3)])
        else:
            library.write_meta(lab.folder, source="x", name="x", files=[], failed=[], truncated=False)
    assert steps[: steps.index("gravação")] == ["leitura"]


# ───────────── linha de comando ─────────────


def run_cli(monkeypatch, tmp_path, out: Path, *lists: str) -> int:
    """`trackport <links>` de verdade, com leitura e download de mentira. Cada link é uma playlist."""

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        name = name or downloader.file_name(t)
        (outdir / f"{name}.mp3").write_bytes(b"MP3")
        return downloader.OK, name

    monkeypatch.chdir(tmp_path)  # sem o .env de ninguém
    monkeypatch.setattr(cli.shutil, "which", lambda name: "ffmpeg")
    monkeypatch.setattr(cli, "download", download)
    monkeypatch.setattr(
        cli, "resolve", lambda link, **kw: Collection(link, [track_of(sid(1)), track_of(sid(2))])
    )
    return cli.main(["-o", str(out), *lists])


@pytest.mark.parametrize("content", [DAMAGED["cortado"], b'{"source": "https://exemplo"}'])
def test_the_command_line_never_touches_the_data_of_the_playlist(monkeypatch, tmp_path, capsys, content):
    folder = tmp_path / "musicas" / "Lista"
    folder.mkdir(parents=True)
    (folder / library.META).write_bytes(content)
    assert run_cli(monkeypatch, tmp_path, tmp_path / "musicas", "Lista") == 0
    assert (folder / library.META).read_bytes() == content and copies(folder) == []
    assert len(list(folder.glob("*.mp3"))) == 2


def test_the_command_line_never_writes_over_a_m3u_it_could_not_read(monkeypatch, tmp_path, capsys):
    out = tmp_path / "musicas"
    m3u = out / "Lista" / "Lista.m3u8"
    m3u.parent.mkdir(parents=True)
    m3u.write_bytes(b"#EXTM3U\nMinha ordem.mp3\n")
    with monkeypatch.context() as patch:
        unreadable(patch, m3u)
        assert run_cli(patch, tmp_path, out, "Lista", "Outra") == 0
    assert m3u.read_bytes() == b"#EXTM3U\nMinha ordem.mp3\n"
    assert len(list(m3u.parent.glob("*.mp3"))) == 2
    assert (out / "Outra" / "Outra.m3u8").is_file()  # a próxima playlist segue


def test_a_link_never_writes_over_a_m3u_it_could_not_read(lab, monkeypatch):
    run_link(lab, 1)
    m3u = lab.folder / "Lista.m3u8"
    before = m3u.read_bytes()
    with monkeypatch.context() as patch:
        unreadable(patch, m3u)
        assert run_link(lab, 1, 2)["status"] == "done"
    assert m3u.read_bytes() == before and lab.files() == [name_of(1), name_of(2)]


# ───────────── links simbólicos: nunca lidos, trocados nem apagados ─────────────

OUTSIDE = b'{"source": "https://de-fora", "failed": [{"file": "De fora", "title": "De fora"}]}'


def as_link(monkeypatch, path: Path, target: Path, real: bool) -> None:
    """`path` vira um link para `target`. Com `real` falso, um arquivo comum se passa por um link: assim o
    teste vale também onde não dá para criar links."""
    path.unlink(missing_ok=True)
    if real:
        symlink_or_skip(path, target)
        return
    path.write_bytes(target.read_bytes())
    is_symlink, readlink = Path.is_symlink, os.readlink
    monkeypatch.setattr(Path, "is_symlink", lambda p: p == path or is_symlink(p))
    monkeypatch.setattr(os, "readlink", lambda p: str(target) if Path(p) == path else readlink(p))


def still_a_link(path: Path, target: Path, real: bool, content: bytes) -> bool:
    if real and not (path.is_symlink() and path.resolve() == target.resolve()):
        return False
    return path.read_bytes() == content == target.read_bytes()


@pytest.mark.parametrize("real", [True, False])
@pytest.mark.parametrize("flow", ["link", "list", "choice", "remove", "write_meta"])
def test_data_that_is_a_link_is_never_read_nor_replaced(lab, monkeypatch, tmp_path, flow, real):
    lab.unsure = {sid(2)}
    lab.run([1, 2, 3])
    target = tmp_path / "fora.json"
    target.write_bytes(OUTSIDE)
    as_link(monkeypatch, meta_path(lab), target, real)
    assert library.read_meta(lab.folder) == {}
    assert library.LibraryIndex().scan(lab.root)["playlists"][0]["source"] == ""
    if flow in ("link", "list"):
        assert update(lab, flow, 1, 3, 4)["status"] == "done"
        assert lab.files() == [name_of(1), name_of(3), name_of(4)] == lab.m3u()
    elif flow == "choice":
        lab.choose(2)
        assert sorted(lab.m3u()) == [name_of(1), name_of(2), name_of(3)] and lab.pending() == []
    elif flow == "remove":
        assert listjob.remove_names(lab.folder, lab.root, [name_of(3)]).count == 1
        assert lab.m3u() == [name_of(1)]
    else:
        with pytest.raises(library.KeptLink):
            library.write_meta(lab.folder, source="x", name="x", files=[], failed=[], truncated=False)
    assert still_a_link(meta_path(lab), target, real, OUTSIDE) and copies(lab.folder) == []


def test_a_broken_link_in_place_of_the_data_stays_as_it_is(lab, tmp_path):
    lab.run([1])
    meta_path(lab).unlink()
    missing = tmp_path / "não existe.json"
    symlink_or_skip(meta_path(lab), missing)
    for kind in ("link", "list"):
        assert update(lab, kind, 1, 2)["status"] == "done"
        assert meta_path(lab).is_symlink() and not missing.exists()


@pytest.mark.parametrize("real", [True, False])
def test_a_m3u_that_is_a_link_is_never_read_nor_replaced_by_a_link_job(lab, monkeypatch, tmp_path, real):
    run_link(lab, 1, 2)
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    m3u = lab.folder / "Lista.m3u8"
    as_link(monkeypatch, m3u, target, real)
    assert run_link(lab, 2, 3, remove_missing=True)["status"] == "done"
    assert lab.files() == [name_of(2), name_of(3)]
    assert lab.meta()["files"] == [name_of(2), name_of(3)]
    assert still_a_link(m3u, target, real, b"de fora")


@pytest.mark.parametrize("real", [True, False])
def test_the_command_line_never_replaces_links(monkeypatch, tmp_path, capsys, real):
    out = tmp_path / "musicas"
    folder = out / "Lista"
    folder.mkdir(parents=True)
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    with monkeypatch.context() as patch:
        as_link(patch, folder / "Lista.m3u8", target, real)
        assert run_cli(patch, tmp_path, out, "Lista", "Outra") == 0
        assert still_a_link(folder / "Lista.m3u8", target, real, b"de fora")
    assert len(list(folder.glob("*.mp3"))) == 2 and (out / "Outra" / "Outra.m3u8").is_file()


# ───────────── a foto da playlist ─────────────


@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_a_photo_with_something_unreadable_is_no_photo(lab, monkeypatch, name):
    lab.run([1])
    assert library.playlist_snapshot(lab.folder) == library.playlist_snapshot(lab.folder) is not None
    with monkeypatch.context() as patch:
        unreadable(patch, lab.folder / name)
        assert library.playlist_snapshot(lab.folder) is None
    (lab.folder / name).unlink()
    (lab.folder / name).mkdir()  # nem arquivo nem link: também não dá para ler
    assert library.playlist_snapshot(lab.folder) is None


def test_a_folder_that_cannot_be_listed_is_no_photo(lab, monkeypatch):
    lab.run([1])
    real = os.scandir

    def scandir(path):
        if Path(path) == lab.folder:
            raise PermissionError(13, "sem permissão")
        return real(path)

    with monkeypatch.context() as patch:
        patch.setattr(os, "scandir", scandir)
        assert library.playlist_snapshot(lab.folder) is None
    assert library.playlist_snapshot(lab.root / "não existe") is None


@pytest.mark.parametrize("real", [True, False])
@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_the_photo_tells_a_link_from_nothing_and_from_another_link(lab, monkeypatch, tmp_path, name, real):
    lab.run([1])
    path = lab.folder / name
    photos = [library.playlist_snapshot(lab.folder)]
    path.unlink()
    photos.append(library.playlist_snapshot(lab.folder))
    for target in (tmp_path / "a.txt", tmp_path / "b.txt"):
        target.write_bytes(b"igual")
        with monkeypatch.context() as patch:
            as_link(patch, path, target, real)
            photos.append(library.playlist_snapshot(lab.folder))
            assert library.playlist_snapshot(lab.folder) == photos[-1]
    path.unlink()
    path.write_bytes(b"igual")  # um arquivo comum com o conteúdo do alvo
    photos.append(library.playlist_snapshot(lab.folder))
    assert None not in photos and len(set(photos)) == 5


def finished_with_missing(lab):
    """Um job de lista terminado em que a música 3 saiu da lista."""
    lab.run([1, 2, 3], update=True)
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]
    return job


def refused(lab, job) -> None:
    """A remoção é recusada com `list_changed`, sem mudar nada."""
    before = {p.name: p.lstat().st_mtime_ns for p in lab.folder.iterdir()}
    with pytest.raises(CodedError) as e:
        lab.manager.remove_missing(job.id)
    assert e.value.code == "list_changed" and e.value.status == 409
    assert {p.name: p.lstat().st_mtime_ns for p in lab.folder.iterdir()} == before
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(3)]


@pytest.mark.parametrize("name", ["Lista.m3u8", library.META])
def test_what_could_not_be_read_twice_is_never_unchanged(lab, monkeypatch, name):
    """Sem conseguir ler no fim do job nem no clique, não dá para dizer que nada mudou."""
    path = lab.folder / name
    with monkeypatch.context() as patch:
        real = library.write_meta
        last = {"n": 0}

        def write_meta(*args, **kw):
            real(*args, **kw)
            last["n"] += 1
            if last["n"] == 2:  # depois da escrita final do segundo job e antes da foto
                unreadable(patch, path)

        patch.setattr(library, "write_meta", write_meta)
        job = finished_with_missing(lab)
        path.write_bytes(path.name.encode("utf-8"))  # mudou sem ninguém conseguir ver
        refused(lab, job)
    refused(lab, job)  # já dá para ler, mas não há foto do fim do job para comparar
    again = lab.start([1, 2], update=True)
    assert lab.manager.wait(again.id, WAIT)
    assert lab.manager.remove_missing(again.id) == 1
    assert lab.files() == [name_of(1), name_of(2)]


@pytest.mark.parametrize("real", [True, False])
def test_a_link_that_went_away_is_a_change(lab, monkeypatch, tmp_path, real):
    target = tmp_path / "fora.txt"
    target.write_bytes(b"de fora")
    lab.run([1, 2, 3])
    m3u = lab.folder / "Lista.m3u8"
    with monkeypatch.context() as patch:
        as_link(patch, m3u, target, real)
        job = finished_with_missing(lab)
    m3u.unlink()
    refused(lab, job)


def test_a_playlist_that_stops_being_readable_during_the_removal_is_refused(lab, monkeypatch):
    job = finished_with_missing(lab)

    def broken(folder):
        raise PermissionError(13, "em uso")

    for name in ("load_meta", "playlist_files"):
        with monkeypatch.context() as patch:
            patch.setattr(library, name, broken)
            refused(lab, job)
    assert lab.manager.remove_missing(job.id) == 1


def test_a_removal_that_cannot_save_the_order_still_answers(lab, monkeypatch):
    job = finished_with_missing(lab)

    def broken(*args, **kw):
        raise UnicodeEncodeError("utf-8", chr(0xDCE9), 0, 1, "nome que não dá para gravar")

    with monkeypatch.context() as patch:
        patch.setattr(library, "write_playlist", broken)
        patch.setattr(library, "write_meta", broken)
        assert lab.manager.remove_missing(job.id) == 1
    snap = lab.manager.snapshot(job.id)
    assert snap["removed"] == 1 and snap["missing"] == [] and lab.files() == [name_of(1), name_of(2)]
