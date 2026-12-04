"""Jobs de lista colada de ponta a ponta, com leitor e downloads de mentira.

Cada cenário confere o que a pessoa vê: os arquivos da playlist, o .m3u8, os metadados e o job."""

from __future__ import annotations

import contextlib
import json
import os
import threading
import time
from pathlib import Path

import pytest
from mutagen.id3 import ID3, TIT2, TPE1

from spotify_fakes import Clock, FakeSpotify, http_error, make_reader, sid, track_of
from trackport import downloader, identity, library, matcher, naming
from trackport.errors import CodedError
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.sources.spotify_cache import FILE_NAME, TrackCache

WAIT = 10.0
LINK = "https://open.spotify.com/playlist/abc"


def name_of(n: int) -> str:
    return f"Artista {n} - Música {n}"


def ids(*numbers: int) -> list[str]:
    return [sid(n) for n in numbers]


def until(pred, timeout: float = WAIT) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred():
            return True
        time.sleep(0.005)
    return False


def shutdown(manager: JobManager, gates: list[threading.Event]) -> None:
    """Solta os gates, cancela todos os jobs, para a fila de escolhas e confere que os jobs terminaram:
    nenhuma thread fica presa, nem quando um assert falha no meio do teste."""
    for gate in gates:
        gate.set()
    jobs = [j["id"] for j in manager.list_jobs()]
    for job_id in jobs:
        manager.cancel(job_id)
    stuck = [job_id for job_id in jobs if not manager.wait(job_id, WAIT)]
    manager.close()
    assert not stuck, f"jobs que não terminaram: {stuck}"


class Lab:
    def __init__(self, tmp_path: Path, workers: int = 2) -> None:
        self.root = tmp_path / "musicas"
        self.root.mkdir()
        self.clock = Clock()
        self.fake = FakeSpotify(self.clock)
        self.cache = TrackCache(tmp_path / "dados" / FILE_NAME)
        self.reader = make_reader(self.cache, self.fake, self.clock)
        self.downloads: list[str] = []  # ids de verdade baixados
        self.not_found: set[str] = set()
        self.unsure: set[str] = set()  # sem resultado certo: esperam a escolha da pessoa
        self.hold = None  # hold(track): chamado dentro do download, para segurá-lo
        self.link_tracks: list[Track] = []
        self.events: list[tuple[str, dict]] = []
        self.manager = JobManager(
            self.root,
            download=self.download,
            list_reader=self.reader,
            workers=workers,
            cover=lambda s: "",
            resolver=lambda link: Collection("Lista", list(self.link_tracks)),
        )
        self.manager.subscribe(lambda e, d: self.events.append((e, d)))
        self.gates: list[threading.Event] = []

    def gate(self) -> threading.Event:
        """Um Event que o fim do teste solta sozinho (para o que estiver esperando nele)."""
        gate = threading.Event()
        self.gates.append(gate)
        return gate

    def close(self) -> None:
        shutdown(self.manager, self.gates)

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        name = name or downloader.file_name(t)
        final = outdir / f"{name}.mp3"
        if os.path.lexists(final):
            return downloader.SKIPPED, name
        if on_progress:  # o download de verdade avisa que começou a procurar; o job conta como ativa
            on_progress(downloader.SEARCHING, None, None)
        if self.hold:
            self.hold(t, should_cancel)
        if should_cancel and should_cancel():
            raise downloader.Cancelled
        if t.spotify_id in self.unsure and not t.audio_id:
            opt = matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 99, False, "review", -1, ["channel"])
            raise downloader.NeedsChoice([opt])
        if t.spotify_id in self.not_found:
            return downloader.NOT_FOUND, name
        final.write_bytes(b"MP3")
        tags = ID3()
        tags.add(TIT2(encoding=3, text=t.title))
        tags.add(TPE1(encoding=3, text=t.artists))
        identity.write_identity(tags, t)
        tags.save(final)
        self.downloads.append(t.spotify_id)
        return downloader.OK, name

    @property
    def folder(self) -> Path:
        return self.root / "Lista"

    def start(self, numbers_or_ids, name: str = "Lista", update: bool = False, **kw):
        wanted = [sid(n) if isinstance(n, int) else n for n in numbers_or_ids]
        return self.manager.create_list(name, wanted, update=update, **kw)

    def run(self, numbers_or_ids, name: str = "Lista", update: bool = False, **kw) -> dict:
        job = self.start(numbers_or_ids, name, update, **kw)
        assert self.manager.wait(job.id, WAIT), "o job não terminou"
        return self.manager.snapshot(job.id)

    def m3u(self, folder: Path | None = None) -> list[str]:
        folder = folder or self.folder
        lines = (folder / f"{folder.name}.m3u8").read_text("utf-8").splitlines()
        assert lines[0] == "#EXTM3U"
        return [Path(line).stem for line in lines[1:]]

    def files(self, folder: Path | None = None) -> list[str]:
        return sorted(p.stem for p in (folder or self.folder).glob("*.mp3"))

    def meta(self) -> dict:
        return library.read_meta(self.folder)

    def forget(self, n: int) -> None:
        """Tira a música do cache (para o leitor ter de pedir de novo ao Spotify)."""
        self.cache._items.pop(sid(n), None)

    def all_songs(self) -> list[str]:
        return sorted(p.stem for p in library.all_songs_dir(self.root).glob("*.mp3"))


@pytest.fixture
def lab(tmp_path):
    lab = Lab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


# ───────────── a: lista nova ─────────────


def test_new_list(lab):
    snap = lab.run(range(1, 6), ignored={"duplicates": 2, "invalid": 3})
    assert snap["status"] == "done" and snap["kind"] == "list" and snap["link"] == "lista:spotify"
    assert snap["name"] == "Lista" and snap["error"] == "" and snap["error_code"] == ""
    assert snap["reading"] is None and snap["unread"] == [] and snap["missing"] == []
    assert snap["ignored"] == {"duplicates": 2, "invalid": 3}
    assert [t["status"] for t in snap["tracks"]] == ["done"] * 5
    assert snap["summary"]["total"] == 5 and snap["summary"]["done"] == 5
    assert lab.m3u() == [name_of(n) for n in range(1, 6)]
    assert lab.files() == sorted(name_of(n) for n in range(1, 6)) == lab.all_songs()
    meta = lab.meta()
    assert meta["source"] == "lista:spotify" and meta["name"] == "Lista" and meta["failed"] == []
    assert meta["files"] == [name_of(n) for n in range(1, 6)]
    assert lab.downloads == ids(*range(1, 6)) or sorted(lab.downloads) == ids(*range(1, 6))


def test_results_follow_the_pasted_order_whatever_order_the_reads_finish(lab):
    first_done = threading.Event()

    def hold(s):
        if s == sid(1):
            assert first_done.wait(WAIT)
        elif s == sid(3):
            first_done.set()

    lab.fake.on_call = hold
    snap = lab.run([5, 1, 2, 3, 4])
    assert [t["title"] for t in snap["tracks"]] == [f"Música {n}" for n in (5, 1, 2, 3, 4)]
    assert lab.m3u() == [name_of(n) for n in (5, 1, 2, 3, 4)]


# ───────────── b: a mesma lista de novo ─────────────


def test_same_list_again_downloads_nothing_and_changes_nothing(lab):
    lab.run(range(1, 6))
    before = (lab.m3u(), lab.files(), (lab.folder / f"{lab.folder.name}.m3u8").read_bytes())
    lab.downloads.clear()
    lab.fake.calls.clear()
    snap = lab.run(range(1, 6), update=True)
    assert lab.downloads == [] and lab.fake.calls == []  # nem baixou nem leu de novo (cache)
    assert snap["missing"] == [] and snap["unread"] == [] and snap["status"] == "done"
    assert (lab.m3u(), lab.files(), (lab.folder / f"{lab.folder.name}.m3u8").read_bytes()) == before
    assert all(t["status"] in ("done", "skipped") for t in snap["tracks"])


def test_same_name_without_update_is_refused(lab):
    lab.run(range(1, 3))
    with pytest.raises(CodedError) as e:
        lab.start([1, 2])
    assert e.value.code == "playlist_exists" and e.value.status == 409


# ───────────── c: duas músicas novas ─────────────


def test_two_songs_added_download_only_those(lab):
    lab.run(range(1, 4))
    lab.downloads.clear()
    snap = lab.run([1, 2, 3, 4, 5], update=True)
    assert sorted(lab.downloads) == ids(4, 5) and snap["missing"] == []
    assert lab.m3u() == [name_of(n) for n in range(1, 6)]
    assert lab.fake.calls.count(sid(1)) == 1  # as três primeiras vieram do cache


def test_songs_added_in_the_middle_follow_the_list_order(lab):
    lab.run([1, 2, 3])
    lab.run([1, 9, 2, 8, 3], update=True)
    assert lab.m3u() == [name_of(n) for n in (1, 9, 2, 8, 3)]


# ───────────── d: duas músicas saíram da lista ─────────────


def test_songs_gone_are_listed_and_kept_until_remove_missing(lab):
    lab.run(range(1, 6))
    job = lab.start([1, 2, 3], update=True)
    assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "done" and snap["missing"] == [name_of(4), name_of(5)]
    assert lab.files() == sorted(name_of(n) for n in range(1, 6))  # nada saiu
    assert lab.m3u() == [name_of(n) for n in range(1, 6)]  # nem da ordem

    removed = lab.manager.remove_missing(job.id)
    assert removed == 2
    after = lab.manager.snapshot(job.id)
    assert after["missing"] == [] and after["removed"] == 2
    assert lab.files() == [name_of(n) for n in (1, 2, 3)]
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)]
    assert lab.meta()["files"] == [name_of(n) for n in (1, 2, 3)]
    assert lab.all_songs() == sorted(name_of(n) for n in range(1, 6))  # continuam em "Todas as músicas"
    assert lab.manager.remove_missing(job.id) == 0  # de novo: nada a tirar


def test_remove_missing_removing_everything_leaves_no_stale_m3u(lab):
    lab.run([1, 2])
    job = lab.start([7], update=True)
    lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(1), name_of(2)]
    assert lab.manager.remove_missing(job.id) == 2
    assert lab.files() == [name_of(7)] and lab.m3u() == [name_of(7)]


def test_remove_missing_only_for_finished_uncancelled_list_jobs(lab):
    gate = lab.gate()
    lab.run([1, 2, 3])
    lab.hold = lambda t, cancel: gate.wait(WAIT)
    job = lab.start([1, 9], update=True)
    assert until(lambda: lab.manager.snapshot(job.id)["status"] == "running")
    assert lab.manager.remove_missing(job.id) is None  # ainda rodando
    lab.manager.cancel(job.id)
    gate.set()
    lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "cancelled" and snap["missing"] == []
    assert lab.manager.remove_missing(job.id) is None
    link = lab.manager.create(LINK)
    lab.link_tracks = [track_of(sid(1))]
    lab.manager.wait(link.id, WAIT)
    assert lab.manager.remove_missing(link.id) is None  # job de link
    assert lab.manager.remove_missing("nao-existe") is None


# ───────────── e: músicas que não deu para ler ─────────────


def test_unreadable_songs_never_become_removals(lab):
    lab.run([1, 2, 3, 4, 5])
    before_files = lab.files()
    lab.fake.script[sid(3)] = [http_error(404)]
    lab.forget(3)  # a música 3 não está no cache: o Spotify precisa responder (e não responde)
    lab.downloads.clear()
    snap = lab.run([2, 1, 3, 4, 5, 6], update=True)
    assert snap["status"] == "done"
    assert snap["unread"] == [{"id": sid(3), "link": f"https://open.spotify.com/track/{sid(3)}"}]
    assert snap["missing"] == []
    assert lab.files() == sorted([*before_files, name_of(6)])  # a 3 continua, sem nome conhecido
    # a ordem da lista vale para as lidas; a 3 fica onde estava, depois da 2 que a antecedia
    assert lab.m3u() == [name_of(n) for n in (2, 3, 1, 4, 5, 6)]
    assert lab.meta()["files"] == lab.m3u()
    assert lab.downloads == [sid(6)]


def test_unread_song_with_no_file_yet_is_listed_and_the_rest_is_downloaded(lab):
    lab.fake.script[sid(2)] = [http_error(404)]
    snap = lab.run([1, 2, 3])
    assert [u["id"] for u in snap["unread"]] == [sid(2)] and snap["missing"] == []
    assert lab.m3u() == [name_of(1), name_of(3)]
    assert [t["title"] for t in snap["tracks"]] == ["Música 1", "Música 3"]


# ───────────── f: nenhuma música lida ─────────────


def test_nothing_read_fails_and_leaves_the_playlist_alone(lab):
    lab.run([1, 2, 3])
    before = {p.name: p.read_bytes() for p in lab.folder.iterdir()}
    for n in (7, 8):
        lab.fake.script[sid(n)] = [http_error(404)]
    snap = lab.run([7, 8], update=True)
    assert snap["status"] == "failed" and snap["error_code"] == "list_unreadable" and snap["error"]
    assert [u["id"] for u in snap["unread"]] == ids(7, 8) and snap["missing"] == []
    assert snap["reading"] is None and snap["tracks"] == []
    assert {p.name: p.read_bytes() for p in lab.folder.iterdir()} == before


def test_nothing_read_in_a_new_playlist_creates_nothing(lab):
    lab.fake.script[sid(1)] = [http_error(404)]
    snap = lab.run([1], name="Nova")
    assert snap["status"] == "failed" and not (lab.root / "Nova").exists()


# ───────────── g: cancelar ─────────────


def test_cancel_while_reading_loses_nothing(lab):
    lab.run([1, 2])
    before = {p.name: p.read_bytes() for p in lab.folder.iterdir()}
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    job = lab.start([1, 2, 7, 8], update=True)
    assert until(lambda: lab.fake.calls and lab.manager.snapshot(job.id)["reading"] is not None)
    assert lab.manager.cancel(job.id)
    gate.set()
    assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "cancelled" and snap["reading"] is None and snap["missing"] == []
    assert {p.name: p.read_bytes() for p in lab.folder.iterdir()} == before


def test_cancel_while_reading_a_new_list_creates_no_folder(lab):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    job = lab.start([1, 2, 3], name="Nova")
    assert until(lambda: lab.fake.calls)
    lab.manager.cancel(job.id)
    gate.set()
    lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["status"] == "cancelled" and not (lab.root / "Nova").exists()


def test_cancel_while_downloading_keeps_what_was_there_and_what_arrived(lab):
    lab.run([1, 2, 3])
    gate = lab.gate()

    def hold(t, cancel):
        if t.spotify_id in ids(8, 9):
            while not gate.is_set():
                if cancel and cancel():
                    raise downloader.Cancelled
                time.sleep(0.005)

    lab.hold = hold
    job = lab.start([3, 8, 1, 9, 2], update=True)
    assert until(lambda: lab.manager.snapshot(job.id)["summary"]["active"] >= 1)
    lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "cancelled" and snap["missing"] == []
    assert lab.files() == sorted(name_of(n) for n in (1, 2, 3))
    assert lab.m3u() == [name_of(n) for n in (3, 1, 2)]  # as que já existiam seguem a ordem da lista
    assert lab.meta()["source"] == "lista:spotify"


def test_cancelled_download_keeps_previous_failures_marked(lab):
    lab.not_found = {sid(2)}
    lab.run([1, 2, 3])
    assert [f["file"] for f in lab.meta()["failed"]] == [name_of(2)]
    started = threading.Event()

    def hold(t, cancel):
        started.set()
        until(lambda: cancel and cancel())  # espera o cancelamento de verdade
        raise downloader.Cancelled

    lab.hold = hold
    job = lab.start([1, 2, 3], update=True)
    assert started.wait(WAIT)
    assert lab.manager.cancel(job.id)
    assert lab.manager.wait(job.id, WAIT), "o job não terminou"
    assert lab.manager.snapshot(job.id)["status"] == "cancelled"
    assert [f["file"] for f in lab.meta()["failed"]] == [name_of(2)]


# ───────────── h: pausar e continuar ─────────────


def test_pause_and_resume_while_reading(lab):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT) if s == sid(1) else None
    job = lab.start([1, 2, 3, 4])
    assert until(lambda: lab.fake.calls)
    assert lab.manager.pause(job.id)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "paused" and snap["reading"] is not None and snap["reading"]["total"] == 4
    gate.set()
    time.sleep(0.1)
    assert lab.manager.snapshot(job.id)["status"] == "paused"
    assert lab.manager.resume(job.id)
    assert lab.manager.snapshot(job.id)["status"] in ("resolving", "running")
    assert lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["status"] == "done" and len(lab.files()) == 4
    assert sorted(lab.fake.calls) == ids(1, 2, 3, 4)  # nenhuma música lida duas vezes


def test_pause_and_resume_while_downloading(lab):
    gate = lab.gate()
    lab.hold = lambda t, cancel: gate.wait(WAIT)
    job = lab.start([1, 2, 3])
    assert until(lambda: lab.manager.snapshot(job.id)["summary"]["active"] >= 1)
    assert lab.manager.pause(job.id) and lab.manager.snapshot(job.id)["status"] == "paused"
    assert not lab.manager.pause(job.id)
    gate.set()
    assert lab.manager.resume(job.id)
    assert lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["status"] == "done" and len(lab.files()) == 3


def test_link_jobs_still_cannot_be_paused_while_resolving(tmp_path):
    gate = threading.Event()

    def slow(link):
        gate.wait(WAIT)
        return Collection("L", [Track("t", ["a"])])

    m = JobManager(tmp_path, resolver=slow, download=lambda *a, **k: (downloader.NOT_FOUND, "x"))
    try:
        job = m.create("x")
        assert until(lambda: m.snapshot(job.id)["status"] == "resolving")
        assert not m.pause(job.id)
        gate.set()
        assert m.wait(job.id, WAIT)
    finally:
        shutdown(m, [gate])


# ───────────── i: repetidas e gravações diferentes com o mesmo nome ─────────────


def test_repeated_song_is_downloaded_once(lab):
    # mesma gravação
    lab.fake.tracks[sid(2)] = Track("Música 1", ["Artista 1"], duration=100, spotify_id=sid(2))
    snap = lab.run([1, 2, 3])
    assert len(lab.downloads) == 2 and lab.files() == sorted([name_of(1), name_of(3)])
    assert [Path(t["file"]).stem for t in snap["tracks"]] == [name_of(1), name_of(1), name_of(3)]
    assert lab.m3u() == [name_of(1), name_of(1), name_of(3)]


def test_different_recordings_with_the_same_name_stay_separate_and_stable(lab):
    lab.fake.tracks[sid(1)] = Track("Canção", ["Banda"], duration=100, spotify_id=sid(1))
    lab.fake.tracks[sid(2)] = Track("Canção", ["Banda"], duration=300, spotify_id=sid(2))
    first = lab.run([1, 2])
    names = [Path(t["file"]).stem for t in first["tracks"]]
    assert len(set(names)) == 2 and len(lab.files()) == 2 and len(lab.downloads) == 2
    for order in ([1, 2], [2, 1]):  # de novo, em qualquer ordem: mesmos nomes, nada baixado
        again = lab.run(order, update=True)
        assert sorted(Path(t["file"]).stem for t in again["tracks"]) == sorted(names)
        assert len(lab.downloads) == 2 and again["missing"] == [] and len(lab.files()) == 2


# ───────────── j: o fim do job é uma foto da playlist ─────────────


def test_remove_missing_after_another_job_changed_the_playlist(lab):
    lab.run([1, 2, 3])
    job = lab.start([1], update=True)
    lab.manager.wait(job.id, WAIT)
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(2), name_of(3)]
    lab.link_tracks = [track_of(sid(5))]
    link = lab.manager.create(LINK)  # outro job escreve na mesma playlist
    lab.manager.wait(link.id, WAIT)
    with pytest.raises(CodedError) as e:
        lab.manager.remove_missing(job.id)
    assert e.value.code == "list_changed" and e.value.status == 409
    assert name_of(2) in lab.files() and name_of(3) in lab.files()  # nada saiu
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(2), name_of(3)]


def test_remove_missing_after_a_file_was_added_by_hand(lab):
    lab.run([1, 2])
    job = lab.start([1], update=True)
    lab.manager.wait(job.id, WAIT)
    (lab.folder / "Outra.mp3").write_bytes(b"x")
    with pytest.raises(CodedError):
        lab.manager.remove_missing(job.id)


def test_remove_missing_after_the_order_file_changed(lab):
    lab.run([1, 2])
    job = lab.start([1], update=True)
    lab.manager.wait(job.id, WAIT)
    (lab.folder / "Lista.m3u8").write_text("#EXTM3U\n", encoding="utf-8")
    with pytest.raises(CodedError):
        lab.manager.remove_missing(job.id)


def test_same_names_are_not_enough_to_trust_the_check(lab):
    """O arquivo da playlist foi trocado por outro com o mesmo nome: a foto muda, pelo conteúdo da ordem."""
    lab.run([1, 2])
    job = lab.start([1], update=True)
    lab.manager.wait(job.id, WAIT)
    meta = lab.folder / ".trackport.json"
    meta.write_text(json.dumps({**json.loads(meta.read_text("utf-8")), "source": "https://outro"}), "utf-8")
    with pytest.raises(CodedError):
        lab.manager.remove_missing(job.id)


# ───────────── k: tentar de novo ─────────────


def test_retry_reads_the_same_list_again_as_an_update(lab):
    lab.fake.script[sid(2)] = [http_error(404)]
    first = lab.start([1, 2, 3])
    lab.manager.wait(first.id, WAIT)
    assert [u["id"] for u in lab.manager.snapshot(first.id)["unread"]] == [sid(2)]
    lab.fake.script[sid(2)] = ["ok"]
    lab.downloads.clear()
    again = lab.manager.retry(first.id)
    assert again is not None and again.id != first.id and again.kind == "list" and again.name == "Lista"
    lab.manager.wait(again.id, WAIT)
    snap = lab.manager.snapshot(again.id)
    assert snap["status"] == "done" and snap["unread"] == [] and lab.downloads == [sid(2)]
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)]


def test_retry_after_a_total_failure_works(lab):
    lab.fake.script[sid(1)] = [http_error(404)]
    first = lab.start([1])
    lab.manager.wait(first.id, WAIT)
    assert lab.manager.snapshot(first.id)["status"] == "failed"
    lab.fake.script[sid(1)] = ["ok"]
    again = lab.manager.retry(first.id)
    lab.manager.wait(again.id, WAIT)
    assert lab.manager.snapshot(again.id)["status"] == "done" and lab.files() == [name_of(1)]


def test_retry_only_for_finished_list_jobs_with_unread(lab):
    ok = lab.start([1, 2])
    lab.manager.wait(ok.id, WAIT)
    assert lab.manager.retry(ok.id) is None  # nada não lido
    assert lab.manager.retry("nao-existe") is None
    lab.link_tracks = [track_of(sid(1))]
    link = lab.manager.create(LINK)
    lab.manager.wait(link.id, WAIT)
    assert lab.manager.retry(link.id) is None
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    lab.fake.script[sid(4)] = [http_error(404)]
    running = lab.start([4, 5], name="Outra")
    assert until(lambda: lab.fake.calls)
    assert lab.manager.retry(running.id) is None  # ainda lendo
    gate.set()
    lab.manager.wait(running.id, WAIT)


# ───────────── l: playlist que já existe ─────────────


@pytest.mark.parametrize(
    ("existing", "asked", "expected"),
    [
        ("Lista", "Lista", True),
        ("Lista", "lista", True),
        ("Lista", "LISTA  ", True),
        ("Li_st_a", 'Li:st"a', True),
        ("Lista", "Lista 2", False),
        ("Todas as músicas (playlist)", "todas as músicas", True),
        ("Todas as músicas", "Todas as músicas", False),  # a pasta geral não é uma playlist
        ("Café", "Café", True),  # acento composto e decomposto
    ],
)
def test_playlist_exists_compares_the_folder_name(tmp_path, existing, asked, expected):
    (tmp_path / existing).mkdir()
    assert library.playlist_exists(tmp_path, asked) is expected


def test_playlist_exists_without_the_root(tmp_path):
    assert not library.playlist_exists(tmp_path / "nada", "Lista")


def test_create_list_refuses_by_folder_name_not_by_text(lab):
    lab.run([1])
    for name in ("lista", "LISTA", " Lista "):
        with pytest.raises(CodedError) as e:
            lab.start([1], name=name)
        assert e.value.code == "playlist_exists"
    assert lab.start([1], name="LISTA", update=True)  # com update, vale


def test_create_list_refuses_while_another_job_is_creating_that_playlist(lab):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    first = lab.start([1], name="Nova")
    with pytest.raises(CodedError) as e:
        lab.start([2], name="nova")
    assert e.value.code == "playlist_exists"
    gate.set()
    lab.manager.wait(first.id, WAIT)


def test_an_existing_folder_with_other_case_is_the_one_updated(lab):
    (lab.root / "Minha Lista").mkdir()
    snap = lab.run([1], name="minha lista", update=True)
    assert Path(snap["outdir"]).name == "Minha Lista"
    folders = [p.name for p in lab.root.iterdir() if p.is_dir()]
    assert [n for n in folders if n.lower() == "minha lista"] == ["Minha Lista"]


@pytest.mark.skipif(os.name == "nt", reason="symlink pede privilégio no Windows")
def test_a_symlink_with_that_name_is_never_written_through(lab, tmp_path):
    outside = tmp_path / "fora"
    outside.mkdir()
    (lab.root / "Lista").symlink_to(outside)
    with pytest.raises(CodedError) as e:
        lab.start([1], update=True)
    assert e.value.code == "playlist_exists" and list(outside.iterdir()) == []


# ───────────── m: playlist que veio de um link ─────────────


def test_a_pasted_list_takes_over_a_playlist_that_came_from_a_link(lab):
    lab.link_tracks = [track_of(sid(1)), track_of(sid(2))]
    link = lab.manager.create(LINK)
    lab.manager.wait(link.id, WAIT)
    assert lab.meta()["source"] == LINK
    snap = lab.run([1, 2, 3], update=True)
    assert snap["status"] == "done" and lab.meta()["source"] == "lista:spotify"
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)]
    assert lab.downloads.count(sid(1)) == 1  # a 1 e a 2 já estavam lá


# ───────────── n: as falhas gravadas ─────────────


def test_failures_are_saved_and_cleared_when_they_work(lab):
    lab.not_found = {sid(2)}
    snap = lab.run([1, 2, 3])
    assert [t["status"] for t in snap["tracks"]] == ["done", "not_found", "done"]
    failed = lab.meta()["failed"]
    saved = failed[0].pop("track")  # a faixa inteira, para "Escolher o áudio" depois
    assert failed == [{"file": name_of(2), "title": "Música 2", "artist": "Artista 2", "status": "not_found"}]
    assert saved["title"] == "Música 2" and saved["source_id"] == sid(2) and "audio_id" not in saved
    plan = library.compare(lab.folder, Collection("Lista", [track_of(sid(n)) for n in (1, 2, 3)]))
    assert [t.title for t in plan["retry"]] == ["Música 2"] and plan["added"] == []
    lab.not_found = set()
    lab.run([1, 2, 3], update=True)
    assert lab.meta()["failed"] == [] and lab.m3u() == [name_of(n) for n in (1, 2, 3)]


def test_failures_of_songs_that_were_not_read_are_kept(lab):
    lab.not_found = {sid(2)}
    lab.run([1, 2, 3])
    lab.fake.script[sid(2)] = [http_error(404)]
    lab.forget(2)
    snap = lab.run([1, 2, 3], update=True)
    assert [u["id"] for u in snap["unread"]] == [sid(2)]
    assert [f["file"] for f in lab.meta()["failed"]] == [name_of(2)]


# ───────────── trabalhos ao mesmo tempo na mesma playlist ─────────────


def test_two_list_jobs_on_one_playlist_never_lose_entries(tmp_path):
    for turn in range(8):  # várias voltas: a corrida não é sempre a mesma
        folder = tmp_path / f"volta{turn}"
        folder.mkdir()
        lab = Lab(folder, workers=3)
        barrier = threading.Barrier(2)

        def hold(t, cancel, barrier=barrier):
            if t.spotify_id in ids(1, 4):
                with contextlib.suppress(threading.BrokenBarrierError):
                    barrier.wait(2)

        try:
            lab.hold = hold
            a = lab.start([1, 2, 3], update=True)
            b = lab.start([4, 5, 6], update=True)
            assert lab.manager.wait(a.id, WAIT) and lab.manager.wait(b.id, WAIT)
            assert sorted(lab.m3u()) == sorted(name_of(n) for n in range(1, 7))
            assert sorted(lab.meta()["files"]) == sorted(name_of(n) for n in range(1, 7))
            assert lab.files() == sorted(name_of(n) for n in range(1, 7))
        finally:
            lab.close()


def test_finishing_writes_are_serialized_per_playlist(lab):
    folder = lab.root / "Lista"
    folder.mkdir()
    inside = []

    def worker():
        with library.playlist_lock(folder):
            inside.append(1)
            time.sleep(0.05)
            assert len(inside) == 1
            inside.pop()

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(WAIT)
    assert not any(t.is_alive() for t in threads)
    # pastas diferentes não se travam
    with library.playlist_lock(folder), library.playlist_lock(lab.root / "outra"):
        pass


# ───────────── progresso, eventos e privacidade ─────────────


def test_reading_is_reported_without_flooding_the_events(lab):
    lab.not_found = set(ids(*range(1, 401)))  # só a leitura importa: sem 400 MP3 para criar e conferir
    snap = lab.run(range(1, 401))
    assert snap["status"] == "done" and snap["reading"] is None
    jobs = [d for e, d in lab.events if e == "job"]
    assert len(jobs) < 40  # 400 músicas não viram 400 eventos
    readings = [d["reading"] for d in jobs if d["reading"]]
    assert readings and all(r["total"] == 400 for r in readings)
    assert [d["reading"] for d in jobs[-1:]] == [None] and jobs[-1]["kind"] == "list"
    done = [r["done"] for r in readings]
    assert done == sorted(done)


def test_reading_state_while_waiting_for_the_turn(lab):
    gate = lab.gate()
    lab.fake.on_call = lambda s: gate.wait(WAIT)
    first = lab.start([1, 2], name="Primeira")
    assert until(lambda: lab.fake.calls)
    second = lab.start([3, 4], name="Segunda")
    assert until(lambda: (lab.manager.snapshot(second.id)["reading"] or {}).get("waiting") is True)
    snap = lab.manager.snapshot(second.id)
    assert snap["status"] == "resolving" and snap["reading"] == {"done": 0, "total": 2, "waiting": True}
    assert lab.manager.cancel(second.id)  # sai da fila na hora
    assert until(lambda: lab.manager.snapshot(second.id)["status"] == "cancelled", 1.0)
    gate.set()
    lab.manager.wait(first.id, WAIT)
    assert lab.manager.snapshot(first.id)["status"] == "done"


def test_the_pasted_text_is_never_kept(lab, tmp_path):
    lab.run([1, 2])
    blob = " ".join(json.dumps(d) for _, d in lab.events)
    for p in tmp_path.rglob("*"):
        if p.is_file() and p.suffix in (".json", ".m3u8"):
            blob += p.read_text("utf-8")
    assert "open.spotify.com" not in blob.replace("https://open.spotify.com/track/", "")


def test_link_jobs_get_the_new_fields_and_behave_as_before(lab):
    lab.link_tracks = [track_of(sid(1)), track_of(sid(2))]
    job = lab.manager.create(LINK)
    lab.manager.wait(job.id, WAIT)
    snap = lab.manager.snapshot(job.id)
    assert snap["kind"] == "link" and snap["link"] == LINK and snap["reading"] is None
    assert snap["unread"] == [] and snap["missing"] == [] and snap["error_code"] == ""
    assert lab.meta()["source"] == LINK
    assert naming.plan_names(lab.link_tracks, library.all_songs_dir(lab.root), lab.folder)[0] == name_of(1)
