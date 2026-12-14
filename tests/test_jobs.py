from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import pytest

from trackport import downloader, library, matcher, origin, review
from trackport import loudness as loudness_mod
from trackport.jobs import MSG_PREVIEW, JobManager
from trackport.models import Collection, Track


def collection(n: int = 3) -> Collection:
    return Collection("Minha Lista", [Track(f"Faixa {i}", ["Art"], duration=100) for i in range(n)])


def fake_download(t, outdir: Path, bitrate, on_progress=None, should_cancel=None):
    on_progress(downloader.SEARCHING)
    on_progress(downloader.DOWNLOADING, 0.5, 1000.0)
    if t.title.endswith("2"):
        return downloader.NOT_FOUND, "x"
    name = f"Art - {t.title}"
    (outdir / f"{name}.mp3").write_bytes(b"x" * 10)
    on_progress(downloader.TAGGING)
    return downloader.OK, name


def blocking_download(gate: threading.Event):
    """Fica 'baixando' até o gate abrir; respeita should_cancel como o downloader real."""

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None):
        on_progress(downloader.DOWNLOADING, 0.1, 10.0)
        while not gate.is_set():
            if should_cancel():
                raise downloader.Cancelled
            time.sleep(0.01)
        return downloader.OK, f"Art - {t.title}"

    return download


def manager(tmp_path: Path, download, n: int = 3, workers: int = 2):
    events: list[tuple[str, dict]] = []
    m = JobManager(tmp_path, resolver=lambda link: collection(n), download=download, workers=workers)
    m.subscribe(lambda e, d: events.append((e, d)))
    return m, events


def wait_until(pred, timeout: float = 5.0) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.01)
    return False


def statuses(m: JobManager, job_id: str) -> list[str]:
    return [t["status"] for t in m.snapshot(job_id)["tracks"]]


def test_job_runs_to_completion(tmp_path):
    m, events = manager(tmp_path, fake_download)
    job = m.create("https://open.spotify.com/playlist/x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "done" and snap["name"] == "Minha Lista"
    assert statuses(m, job.id) == ["done", "done", "not_found"]
    s = snap["summary"]
    assert s["total"] == 3 and s["done"] == 2 and s["not_found"] == 1
    assert s["progress"] == 1.0 and s["size"] == 20 and s["eta"] is None
    assert Path(snap["outdir"]) == tmp_path / "Minha Lista"
    kinds = [e for e, _ in events]
    assert kinds[0] == "job" and "track" in kinds and kinds[-1] == "job"
    assert m.list_jobs()[0]["id"] == job.id and "tracks" not in m.list_jobs()[0]


def test_resolve_error_fails_job(tmp_path):
    def bad(link):
        raise ValueError("Link não reconhecido: x")

    m = JobManager(tmp_path, resolver=bad, download=fake_download)
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "failed" and "não reconhecido" in snap["error"] and snap["tracks"] == []


def test_error_in_one_track_does_not_stop_others(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None):
        if t.title.endswith("1"):
            raise RuntimeError("boom")
        return downloader.OK, f"Art - {t.title}"

    m, _ = manager(tmp_path, download)
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert statuses(m, job.id) == ["done", "failed", "done"]
    assert m.snapshot(job.id)["tracks"][1]["error"] == "RuntimeError"


def test_pause_requeues_and_resume_finishes(tmp_path):
    gate = threading.Event()
    m, _ = manager(tmp_path, blocking_download(gate), n=2, workers=2)
    job = m.create("x")
    assert wait_until(lambda: m.snapshot(job.id)["summary"]["active"] == 2)
    assert m.pause(job.id) and not m.pause(job.id)
    assert wait_until(lambda: statuses(m, job.id) == ["queued", "queued"])
    assert m.snapshot(job.id)["status"] == "paused"
    gate.set()
    assert m.resume(job.id) and not m.resume(job.id)
    assert m.wait(job.id, 5)
    assert statuses(m, job.id) == ["done", "done"]


def test_busy_only_while_something_downloads(tmp_path):
    # no Android, o aviso fixo na barra de notificações acompanha este estado
    gate = threading.Event()
    m, _ = manager(tmp_path, blocking_download(gate), n=2, workers=2)
    assert not m.busy()
    job = m.create("x")
    assert m.busy()
    assert wait_until(lambda: m.snapshot(job.id)["summary"]["active"] == 2)
    assert m.busy()
    assert m.pause(job.id)
    # pausado não baixa nada: as vagas voltam e o aviso pode sair
    assert wait_until(lambda: not m.busy())
    assert m.resume(job.id)
    assert m.busy()
    gate.set()
    assert m.wait(job.id, 5)
    assert wait_until(lambda: not m.busy())


def test_busy_while_a_download_holds_or_waits_for_a_slot(tmp_path):
    # escolhas e trocas de áudio não são jobs, mas usam as mesmas vagas
    m, _ = manager(tmp_path, fake_download, workers=1)
    m.slots.acquire("review")
    assert m.busy()
    m.slots.release()
    assert not m.busy()


def test_cancel_then_remove(tmp_path):
    gate = threading.Event()
    m, events = manager(tmp_path, blocking_download(gate), n=4, workers=2)
    job = m.create("x")
    assert wait_until(lambda: m.snapshot(job.id)["summary"]["active"] == 2)
    assert not m.remove(job.id)  # ainda rodando
    assert m.cancel(job.id)
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "cancelled" and set(statuses(m, job.id)) == {"cancelled"}
    assert snap["summary"]["progress"] == 0.0  # nada foi baixado: cancelado não conta como avanço
    assert not m.cancel(job.id)
    assert m.remove(job.id) and m.snapshot(job.id) is None
    assert events[-1] == ("removed", {"id": job.id})


def test_listener_errors_are_ignored(tmp_path):
    m, _ = manager(tmp_path, fake_download)
    m.subscribe(lambda e, d: 1 / 0)
    job = m.create("x")
    assert m.wait(job.id, 5) and m.snapshot(job.id)["status"] == "done"


def test_unsubscribe(tmp_path):
    m = JobManager(tmp_path, resolver=lambda link: collection(1), download=fake_download)
    seen = []
    unsubscribe = m.subscribe(lambda e, d: seen.append(e))
    unsubscribe()
    job = m.create("x")
    assert m.wait(job.id, 5) and seen == []


def test_job_fails_cleanly_when_folder_cannot_be_created(tmp_path):
    blocker = tmp_path / "arquivo"
    blocker.write_text("não é pasta")
    m = JobManager(blocker, resolver=lambda link: collection(2), download=fake_download)
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "failed" and "Não consegui criar a pasta" in snap["error"]
    assert set(statuses(m, job.id)) == {"failed"}


def test_fills_missing_spotify_covers(tmp_path):
    """A embed de playlist do Spotify vem sem capa: o job busca e publica a de cada faixa."""
    tracks = [
        Track("Com capa", ["Art"], cover_url="https://img/ja-tinha"),
        Track("Sem capa", ["Art"], spotify_id="abc"),
        Track("Sem id", ["Art"]),
    ]
    asked = []

    def cover(track_id):
        asked.append(track_id)
        return f"https://img/{track_id}"

    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection("Lista", tracks),
        download=fake_download,
        cover=cover,
    )
    events = []
    m.subscribe(lambda e, d: events.append((e, d)))
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert wait_until(lambda: m.snapshot(job.id)["tracks"][1]["cover_url"] == "https://img/abc")
    assert asked == ["abc"]
    assert [t["cover_url"] for t in m.snapshot(job.id)["tracks"]] == [
        "https://img/ja-tinha",
        "https://img/abc",
        "",
    ]
    assert tracks[1].cover_url == "https://img/abc"  # o tagger reaproveita
    assert any(e == "track" and d["track"]["cover_url"] == "https://img/abc" for e, d in events)


# ───────────── escolha da pessoa (músicas que não têm resultado certo) ─────────────


def choice_download(seen: list | None = None):
    """Baixa tudo, menos a "Faixa 1", que não tem resultado certo e espera a escolha."""

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if seen is not None:
            seen.append((t.title, t.audio_id))
        if t.title == "Faixa 1" and not t.audio_id:
            opts = [matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 99, False, "review", -1, ["channel"])]
            raise downloader.NeedsChoice(opts)
        name = name or f"Art - {t.title}"
        (outdir / f"{name}.mp3").write_bytes(b"x" * 10)
        return downloader.OK, name

    return download


def test_track_without_sure_match_waits_for_choice_and_job_finishes(tmp_path):
    m, events = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "done"
    assert statuses(m, job.id) == ["done", "review", "done"]
    s = snap["summary"]
    assert s["review"] == 1 and s["done"] == 2 and s["failed"] == 0 and s["not_found"] == 0
    assert s["progress"] == 1.0
    [pending] = review.entries(tmp_path)
    assert pending["track"]["title"] == "Faixa 1" and pending["playlists"] == ["Minha Lista"]
    assert pending["options"][0]["video_id"] == "aaaaaaaaaaa"
    assert pending["slots"] == {"Minha Lista": "Art - Faixa 1"}
    assert not (tmp_path / "Minha Lista" / "Art - Faixa 1.mp3").exists()
    assert not (tmp_path / "Todas as músicas" / "Art - Faixa 1.mp3").exists()
    assert any(e == "review" and d["items"] for e, d in events)


def test_review_is_neither_failed_nor_removed_in_the_playlist_comparison(tmp_path):
    m, _ = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    folder = tmp_path / "Minha Lista"
    meta = library.read_meta(folder)
    assert meta["failed"] == []
    assert meta["order"] == ["Art - Faixa 0", "Art - Faixa 1", "Art - Faixa 2"]  # inclui a pendente
    diff = library.compare(folder, collection(3), tmp_path)
    assert diff["removed"] == [] and diff["retry"] == []


def test_reopening_the_same_list_does_not_duplicate_the_pending(tmp_path):
    m, _ = manager(tmp_path, choice_download())
    for _ in range(2):
        job = m.create("x")
        assert m.wait(job.id, 5)
    assert len(review.entries(tmp_path)) == 1


def test_cancelling_a_job_keeps_pendings_already_created(tmp_path):
    gate = threading.Event()
    inner = choice_download()

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if t.title == "Faixa 2":
            while not gate.is_set():
                if should_cancel():
                    raise downloader.Cancelled
                time.sleep(0.01)
        return inner(t, outdir, bitrate, on_progress, should_cancel, name)

    m, _ = manager(tmp_path, download, workers=3)
    job = m.create("x")
    assert wait_until(lambda: len(review.entries(tmp_path)) == 1)
    assert m.cancel(job.id) and m.wait(job.id, 5)
    assert len(review.entries(tmp_path)) == 1
    assert library.read_meta(tmp_path / "Minha Lista")["failed"] == []


def test_earlier_choice_is_used_without_asking_again(tmp_path):
    seen: list = []
    review.set_choice(tmp_path, Track("Faixa 1", ["Art"], duration=100), "bbbbbbbbbbb")
    m, _ = manager(tmp_path, choice_download(seen))
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert statuses(m, job.id) == ["done", "done", "done"]
    assert ("Faixa 1", "bbbbbbbbbbb") in seen and review.entries(tmp_path) == []


def test_search_failure_is_a_short_failure_not_not_found(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        raise matcher.SearchError("detalhe interno: https://exemplo/segredo")

    m, _ = manager(tmp_path, download, n=1)
    job = m.create("x")
    assert m.wait(job.id, 5)
    [track] = m.snapshot(job.id)["tracks"]
    assert track["status"] == "failed" and "segredo" not in track["error"] and track["error"]
    assert review.entries(tmp_path) == []


def test_soundcloud_search_failure_names_soundcloud(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        raise matcher.SearchError("detalhe interno", origin.SOUNDCLOUD)

    m, _ = manager(tmp_path, download, n=1)
    job = m.create("x")
    assert m.wait(job.id, 5)
    [track] = m.snapshot(job.id)["tracks"]
    assert track["status"] == "failed" and "SoundCloud" in track["error"] and "interno" not in track["error"]


def test_chosen_soundcloud_preview_says_so_in_words(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        raise downloader.PreviewOnly

    m, _ = manager(tmp_path, download, n=1)
    job = m.create("x")
    assert m.wait(job.id, 5)
    [track] = m.snapshot(job.id)["tracks"]
    assert track["status"] == "failed" and track["error"] == MSG_PREVIEW


def test_manager_exposes_the_review_queue_with_its_own_download(tmp_path):
    m, _ = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    [item] = m.review.items()
    m.review.choose(item["id"], "aaaaaaaaaaa")
    assert m.review.wait_idle(5)
    assert (tmp_path / "Minha Lista" / "Art - Faixa 1.mp3").is_file()
    assert (tmp_path / "Minha Lista" / "Minha Lista.m3u8").read_text(encoding="utf-8").splitlines()[1:] == [
        "Art - Faixa 0.mp3",
        "Art - Faixa 1.mp3",
        "Art - Faixa 2.mp3",
    ]
    assert review.entries(tmp_path) == []
    m.close()


# ───────────── revisão: guardar, posição, ligação com a fila ─────────────


def test_pending_is_keyed_by_the_real_folder_name(tmp_path):
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection("Rock: 2024/1", [Track("Faixa 1", ["Art"], duration=100)]),
        download=choice_download(),
    )
    job = m.create("x")
    assert m.wait(job.id, 5)
    folder = Path(m.snapshot(job.id)["outdir"])
    assert folder.name != "Rock: 2024/1"
    [pending] = review.entries(tmp_path)
    assert pending["playlists"] == [folder.name] and list(pending["slots"]) == [folder.name]


@pytest.mark.parametrize("error", [OSError("disco cheio"), review.StoreFull("cheio"), review.StoreError("x")])
def test_failure_to_store_the_pending_fails_only_that_track_with_a_short_message(
    tmp_path, monkeypatch, error
):
    def broken(*a, **kw):
        raise error

    monkeypatch.setattr(review, "add", broken)
    m, _ = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["status"] == "done" and statuses(m, job.id) == ["done", "failed", "done"]
    msg = snap["tracks"][1]["error"]
    assert msg and "disco" not in msg and "OSError" not in msg and snap["tracks"][1]["review_id"] == ""


def test_review_tracks_know_their_pending_and_follow_its_fate(tmp_path):
    m, events = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    pid = snap["tracks"][1]["review_id"]
    assert pid and snap["tracks"][0]["review_id"] == ""
    m.review.choose(pid, "aaaaaaaaaaa")
    assert m.review.wait_idle(5)
    snap = m.snapshot(job.id)
    track = snap["tracks"][1]
    assert track["status"] == "done" and Path(track["file"]) == tmp_path / "Minha Lista" / "Art - Faixa 1.mp3"
    assert snap["summary"]["review"] == 0 and snap["summary"]["done"] == 3
    assert any(
        e == "track" and d["track"]["status"] == "done" and d["track"]["index"] == 1 for e, d in events
    )
    assert events[-1][0] in ("job", "track", "review", "review_progress")


def test_discarding_a_pending_cancels_its_tracks(tmp_path):
    m, _ = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    pid = m.snapshot(job.id)["tracks"][1]["review_id"]
    assert m.review.discard(pid)
    snap = m.snapshot(job.id)
    assert snap["tracks"][1]["status"] == "cancelled" and snap["summary"]["review"] == 0
    assert snap["summary"]["cancelled"] == 1


def test_choice_that_finishes_before_the_job_marks_the_track_still_resolves_it(tmp_path, monkeypatch):
    real_add = review.add
    holder = {}

    def add_then_resolve(root, t, playlist, slot, options, **kw):
        pid = real_add(root, t, playlist, slot, options, **kw)
        holder["queue"].choose(pid, "aaaaaaaaaaa")
        assert holder["queue"].wait_idle(5)  # a escolha termina antes de add devolver
        return pid

    monkeypatch.setattr(review, "add", add_then_resolve)
    m, _ = manager(tmp_path, choice_download())
    holder["queue"] = m.review
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["tracks"][1]["status"] == "done" and snap["summary"]["review"] == 0
    assert "Art - Faixa 1.mp3" in (tmp_path / "Minha Lista" / "Minha Lista.m3u8").read_text(encoding="utf-8")


def tagged_download(gate: threading.Event, wait_for: str):
    """Baixa com tags de verdade (para o nome olhar a gravação); a faixa `wait_for` espera o portão."""
    from trackport import tagger

    inner_names = {}

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if t.title == wait_for:
            while not gate.is_set():
                if should_cancel():
                    raise downloader.Cancelled
                time.sleep(0.01)
        elif t.spotify_id == "sB" and not t.audio_id:
            opts = [matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 99, False, "review", -1, ["channel"])]
            raise downloader.NeedsChoice(opts)
        name = name or downloader.file_name(t)
        path = outdir / f"{name}.mp3"
        path.write_bytes(b"MP3 audio")
        tagger.tag_mp3(path, t)
        inner_names[t.spotify_id] = name
        return downloader.OK, name

    return download


def test_choice_finished_while_the_job_runs_keeps_its_planned_position_even_with_alternative_name(
    tmp_path, monkeypatch
):
    from trackport import tagger

    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness_mod, "measure", lambda path: None)
    gate = threading.Event()
    tracks = [
        Track("Faixa", ["Art"], duration=100, spotify_id="sA"),
        Track("Faixa", ["Art"], duration=200, spotify_id="sB"),  # mesmo nome base, outra gravação
        Track("Ultima", ["Art"], duration=100, spotify_id="sC"),
    ]
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection("Lista", tracks),
        download=tagged_download(gate, "Ultima"),
        workers=3,
    )
    job = m.create("x")
    assert wait_until(lambda: len(review.entries(tmp_path)) == 1)
    assert wait_until(lambda: m.snapshot(job.id)["tracks"][0]["status"] == "done")
    [pending] = review.entries(tmp_path)
    m.review.choose(pending["id"], "aaaaaaaaaaa")
    assert m.review.wait_idle(5)
    gate.set()  # só agora o job termina e grava a lista
    assert m.wait(job.id, 5)
    folder = tmp_path / "Lista"
    lines = [x for x in (folder / "Lista.m3u8").read_text(encoding="utf-8").splitlines() if x[0] != "#"]
    assert (len(lines) == 3 and lines[0] == "Art - Faixa.mp3" and lines[2] == "Ultima.mp3") or lines[
        2
    ] == "Art - Ultima.mp3"
    assert lines[1] != lines[0] and (folder / lines[1]).is_file()  # nome alternativo, na posição planejada
    meta = library.read_meta(folder)
    assert [f"{n}.mp3" for n in meta["files"]] == lines and meta["failed"] == []
    assert m.snapshot(job.id)["tracks"][1]["status"] == "done"


def test_discarded_or_removed_songs_are_not_re_added_by_the_job(tmp_path, monkeypatch):
    from trackport import tagger

    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    monkeypatch.setattr(loudness_mod, "measure", lambda path: None)
    gate = threading.Event()
    tracks = [
        Track("Faixa", ["Art"], duration=100, spotify_id="sA"),
        Track("Outra", ["Art"], duration=100, spotify_id="sB"),
        Track("Ultima", ["Art"], duration=100, spotify_id="sC"),
    ]
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection("Lista", tracks),
        download=tagged_download(gate, "Ultima"),
        workers=3,
    )
    job = m.create("x")
    assert wait_until(lambda: len(review.entries(tmp_path)) == 1)
    [pending] = review.entries(tmp_path)
    assert m.review.discard(pending["id"])
    gate.set()
    assert m.wait(job.id, 5)
    text = (tmp_path / "Lista" / "Lista.m3u8").read_text(encoding="utf-8")
    assert "Outra" not in text and library.read_meta(tmp_path / "Lista")["files"] == [
        "Art - Faixa",
        "Art - Ultima",
    ]


def test_compare_lists_pending_apart(tmp_path):
    folder = tmp_path / "Lista"
    folder.mkdir()
    (folder / "Art - Faixa 0.mp3").write_bytes(b"x")
    col = collection(3)
    diff = library.compare(folder, col, tmp_path, pending=lambda t: t.title == "Faixa 1")
    assert [t.title for t in diff["review"]] == ["Faixa 1"]
    assert [t.title for t in diff["added"]] == ["Faixa 2"] and diff["retry"] == [] and diff["removed"] == []
    assert diff["kept"] == 1  # a que espera a escolha ainda não está na pasta
    diff = library.compare(folder, col, tmp_path)
    assert diff["review"] == [] and [t.title for t in diff["added"]] == ["Faixa 1", "Faixa 2"]


# ───────────── a escolha só mexe nos jobs da mesma biblioteca ─────────────


def two_libraries(tmp_path):
    """Dois jobs com a mesma lista, um em cada biblioteca: a mesma faixa dá o mesmo id de pendência."""
    lib_a, lib_b = tmp_path / "A", tmp_path / "B"
    m, _ = manager(lib_a, choice_download())
    job_a = m.create("x")
    assert m.wait(job_a.id, 5)
    m.out_root = lib_b
    job_b = m.create("x")
    assert m.wait(job_b.id, 5)
    pid = m.snapshot(job_a.id)["tracks"][1]["review_id"]
    assert pid == m.snapshot(job_b.id)["tracks"][1]["review_id"]
    return m, job_a, job_b, pid, lib_a, lib_b


def test_choice_in_one_library_does_not_touch_a_job_from_another(tmp_path):
    m, job_a, job_b, pid, lib_a, _lib_b = two_libraries(tmp_path)
    m.review.choose(pid, "aaaaaaaaaaa")  # a biblioteca atual é a B
    assert m.review.wait_idle(5)
    assert statuses(m, job_b.id)[1] == "done"
    assert statuses(m, job_a.id)[1] == "review"
    assert m.snapshot(job_a.id)["tracks"][1]["file"] == ""
    assert not (lib_a / "Minha Lista" / "Art - Faixa 1.mp3").exists()


def test_discard_in_one_library_does_not_touch_a_job_from_another(tmp_path):
    m, job_a, job_b, pid, _, _ = two_libraries(tmp_path)
    assert m.review.discard(pid)
    assert statuses(m, job_b.id)[1] == "cancelled"
    assert statuses(m, job_a.id)[1] == "review"


def test_file_is_only_set_when_the_mp3_is_in_the_jobs_folder(tmp_path):
    m, _ = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    pid = m.snapshot(job.id)["tracks"][1]["review_id"]
    m._review_resolved(tmp_path, pid, "Art - Faixa 1")  # nunca foi posto na pasta da playlist
    track = m.snapshot(job.id)["tracks"][1]
    assert track["file"] == "" and track["status"] == "failed" and track["review_id"] == ""
    assert m.snapshot(job.id)["summary"]["review"] == 0


# ───────────── a escolha termina antes de a pendência ser guardada ─────────────


def aware_download(calls: list):
    """Como o downloader de verdade: se o arquivo já existe, é SKIPPED; senão, Faixa 1 pede escolha."""

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        name = name or f"Art - {t.title}"
        calls.append((t.title, t.audio_id, outdir.name))
        if (outdir / f"{name}.mp3").exists():
            return downloader.SKIPPED, name
        if t.title == "Faixa 1" and not t.audio_id:
            opts = [matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 99, False, "review", -1, ["channel"])]
            raise downloader.NeedsChoice(opts)
        (outdir / f"{name}.mp3").write_bytes(b"x" * 10)
        return downloader.OK, name

    return download


def test_song_chosen_while_another_job_stores_its_pending_is_not_left_pending(tmp_path, monkeypatch):
    calls: list = []
    names = {"lista a": "Lista A", "lista b": "Lista B"}
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection(
            names[link], [Track("Faixa 1", ["Art"], duration=100, spotify_id="s1")]
        ),
        download=aware_download(calls),
        workers=1,
    )
    job_a = m.create("lista a")
    assert m.wait(job_a.id, 5)
    [pid] = [e["id"] for e in review.entries(tmp_path)]
    real_add = review.add
    state = {"first": True}

    def add_late(root, t, playlist, slot, options, **kw):
        if state["first"] and playlist == "Lista B":
            state["first"] = False
            m.review.choose(pid, "aaaaaaaaaaa")  # a fila baixa e tira a pendência antes de ela voltar
            assert m.review.wait_idle(5)
            assert review.entries(tmp_path) == []
        return real_add(root, t, playlist, slot, options, **kw)

    monkeypatch.setattr(review, "add", add_late)
    job_b = m.create("lista b")
    assert m.wait(job_b.id, 5)
    snap = m.snapshot(job_b.id)
    assert statuses(m, job_b.id) == ["skipped"]
    assert Path(snap["tracks"][0]["file"]) == tmp_path / "Lista B" / "Art - Faixa 1.mp3"
    assert (tmp_path / "Lista B" / "Art - Faixa 1.mp3").is_file()
    assert review.entries(tmp_path) == []  # a pendência velha saiu
    assert "Art - Faixa 1.mp3" in (tmp_path / "Lista B" / "Lista B.m3u8").read_text(encoding="utf-8")
    assert snap["summary"]["review"] == 0 and snap["tracks"][0]["review_id"] == ""


def test_stale_check_runs_once_and_never_loops(tmp_path):
    seen = []

    def always_asks(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        seen.append(1)
        opts = [matcher.Candidate("aaaaaaaaaaa", "Outra", "Canal", 99, False, "review", -1, ["channel"])]
        raise downloader.NeedsChoice(opts)

    m, _ = manager(tmp_path, always_asks, n=1)
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert statuses(m, job.id) == ["review"] and len(seen) == 1  # sem arquivo, não há o que rever
    (tmp_path / "Todas as músicas").mkdir(exist_ok=True)
    (tmp_path / "Todas as músicas" / "Art - Faixa 0.mp3").write_bytes(b"x")  # existe, mas o fake ignora
    seen.clear()
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert len(seen) <= 2 and statuses(m, job.id) == ["review"]
    assert len(review.entries(tmp_path)) == 1


# ───────────── resumo do áudio no item concluído ─────────────


def audio_download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
    from trackport import origin, tagger

    name = name or downloader.file_name(t)
    path = outdir / f"{name}.mp3"
    if path.exists():
        return downloader.SKIPPED, name
    path.write_bytes(b"")
    audio = None if t.title == "Faixa 0" else origin.AudioInfo("dQw4w9WgXcQ", "Vídeo", "Canal", 99, True)
    tagger.tag_mp3(path, t, audio)
    return downloader.OK, name


def test_finished_tracks_carry_a_short_audio_summary_without_server_paths(tmp_path, monkeypatch):
    from trackport import tagger

    monkeypatch.setattr(tagger, "fetch_cover", lambda t, *a: None)
    m, events = manager(tmp_path, audio_download, n=2)
    job = m.create("x")
    assert m.wait(job.id, 5)
    first, second = m.snapshot(job.id)["tracks"]
    assert first["audio"] is None  # arquivo sem registro do áudio
    assert second["audio"] == {
        "service": "youtube_music",
        "video_id": "dQw4w9WgXcQ",
        "url": "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
        "title": "Vídeo",
        "channel": "Canal",
        "artist_channel": True,
        "chosen": False,
    }
    assert str(tmp_path) not in str(second["audio"])
    done_events = [d["track"] for e, d in events if e == "track" and d["track"]["index"] == 1]
    assert done_events[-1]["audio"]["channel"] == "Canal"


def test_a_job_waits_for_the_swap_recovery_before_its_first_download(tmp_path, monkeypatch):
    from trackport import swap

    order = []
    monkeypatch.setattr(swap, "ensure_recovered", lambda root: order.append(("recover", Path(root))))

    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        order.append(("download", t.title))
        (outdir / f"{name or t.title}.mp3").write_bytes(b"x")
        return downloader.OK, name or t.title

    m, _ = manager(tmp_path, download, n=2)
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert order[0] == ("recover", tmp_path) and [k for k, _ in order].count("recover") == 1
    assert [k for k, _ in order[1:]] == ["download", "download"]


def test_removing_songs_never_waits_for_a_playlist_with_the_job_lock(tmp_path, monkeypatch):
    """Um job que tira músicas da playlist e outro que termina na mesma pasta não podem se esperar."""
    m, _ = manager(tmp_path, fake_download)
    free: list[bool] = []

    def remove(folder, root, names):
        def probe():
            got = m._lock.acquire(timeout=2)
            free.append(got)
            if got:
                m._lock.release()

        other = threading.Thread(target=probe)
        other.start()
        other.join(5)
        return 4

    monkeypatch.setattr(library, "remove_from_playlist", remove)
    job = m.create("https://open.spotify.com/playlist/x", remove_missing=True)
    assert m.wait(job.id, 10)
    assert free == [True] and m.snapshot(job.id)["removed"] == 4


# ───────────── tamanho dos arquivos prontos ─────────────


def count_stats(monkeypatch) -> list[str]:
    """Anota cada `stat()` de um MP3, venha de `os` ou de `Path`."""
    seen: list[str] = []
    real_os, real_path = os.stat, Path.stat

    def note(path) -> None:
        if str(path).endswith(".mp3"):
            seen.append(str(path))

    def os_stat(path, *args, **kw):
        note(path)
        return real_os(path, *args, **kw)

    def path_stat(self, *args, **kw):
        note(self)
        return real_path(self, *args, **kw)

    monkeypatch.setattr(os, "stat", os_stat)
    monkeypatch.setattr(Path, "stat", path_stat)
    return seen


def test_the_cost_of_the_size_grows_with_the_tracks_and_not_with_their_square(tmp_path, monkeypatch):
    totals = {}
    for n in (20, 40):
        with monkeypatch.context() as patch:
            seen = count_stats(patch)
            m, _ = manager(tmp_path / str(n), fake_download, n=n, workers=1)
            job = m.create("x")
            assert m.wait(job.id, 20)
            totals[n] = len(seen)
    assert totals[20] > 0 and totals[40] <= totals[20] * 2 + 5, totals


def test_asking_about_a_job_does_not_look_at_the_disk(tmp_path, monkeypatch):
    m, events = manager(tmp_path, fake_download, n=20)
    job = m.create("x")
    assert m.wait(job.id, 20)
    size = sum(p.stat().st_size for p in (tmp_path / "Minha Lista").glob("*.mp3"))
    with monkeypatch.context() as patch:
        seen = count_stats(patch)
        assert m.snapshot(job.id)["summary"]["size"] == size > 0
        assert m.list_jobs()[0]["summary"]["size"] == size
        assert seen == []
    assert events[-1][1]["summary"]["size"] == size


def test_the_size_follows_the_choice_of_the_person(tmp_path):
    m, events = manager(tmp_path, choice_download())
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["summary"]["size"] == 20  # dois arquivos de 10 bytes; o outro espera
    m.review.choose(m.snapshot(job.id)["tracks"][1]["review_id"], "aaaaaaaaaaa")
    assert m.review.wait_idle(5)
    assert m.snapshot(job.id)["summary"]["size"] == 30
    assert [d for e, d in events if e == "job"][-1]["summary"]["size"] == 30
    assert "size" not in m.snapshot(job.id)["tracks"][0]  # só a soma vai para fora
    m.close()


def test_a_file_that_is_gone_when_the_track_finishes_counts_as_zero(tmp_path):
    def download(t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        return downloader.OK, name or f"Art - {t.title}"  # diz que baixou, mas não há arquivo

    m, _ = manager(tmp_path, download, n=1)
    job = m.create("x")
    assert m.wait(job.id, 5)
    assert m.snapshot(job.id)["status"] == "done" and m.snapshot(job.id)["summary"]["size"] == 0


# ───────────── limite único de downloads de áudio ─────────────


class Counting:
    """Download que conta quantos acontecem ao mesmo tempo."""

    def __init__(self, gate: threading.Event | None = None):
        self.gate = gate
        self.lock = threading.Lock()
        self.now = self.peak = 0
        self.started: list[str] = []

    def __call__(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        with self.lock:
            self.now += 1
            self.peak = max(self.peak, self.now)
            self.started.append(t.title)
        try:
            on_progress(downloader.DOWNLOADING, 0.1, 10.0)
            while self.gate is not None and not self.gate.is_set():
                if should_cancel():
                    raise downloader.Cancelled
                time.sleep(0.005)
            time.sleep(0.01)
            return downloader.OK, name or f"Art - {t.title}"
        finally:
            with self.lock:
                self.now -= 1


def test_two_playlists_together_never_pass_the_jobs_limit(tmp_path):
    count = Counting()
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection(
            link, [Track(f"{link}{i}", ["Art"], duration=100) for i in range(6)]
        ),
        download=count,
        workers=2,
    )
    assert m.slots.limit == 2 and m.review._slots is m.slots
    a, b = m.create("A"), m.create("B")
    assert m.wait(a.id, 10) and m.wait(b.id, 10)
    assert count.peak == 2 and len(count.started) == 12 and m.slots.in_use == 0
    m.close()


def test_pausing_a_track_that_waits_for_a_slot_takes_it_out_without_downloading(tmp_path):
    gate = threading.Event()
    count = Counting(gate)
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection(
            link, [Track(f"{link}{i}", ["Art"], duration=100) for i in range(2)]
        ),
        download=count,
        workers=1,
    )
    a = m.create("A")
    assert wait_until(lambda: count.started == ["A0"])
    b = m.create("B")
    assert wait_until(lambda: m.slots.waiting == 1)
    assert m.pause(b.id)
    assert wait_until(lambda: m.slots.waiting == 0)  # a faixa pausada saiu da espera pela vaga
    assert count.started == ["A0"] and m.snapshot(b.id)["status"] == "paused"
    gate.set()
    assert m.wait(a.id, 10)
    assert count.started == ["A0", "A1"]  # a vaga foi para a outra faixa da playlist A, não para a pausada
    assert m.resume(b.id) and m.wait(b.id, 10)
    assert count.started[2:] == ["B0", "B1"] and m.slots.in_use == 0
    m.close()


def test_cancelling_a_track_that_waits_for_a_slot(tmp_path):
    gate = threading.Event()
    count = Counting(gate)
    m = JobManager(
        tmp_path,
        resolver=lambda link: Collection(link, [Track(f"{link}0", ["Art"], duration=100)]),
        download=count,
        workers=1,
    )
    a = m.create("A")
    assert wait_until(lambda: count.started == ["A0"])
    b = m.create("B")
    assert wait_until(lambda: m.slots.waiting == 1)
    assert m.cancel(b.id) and m.wait(b.id, 10)
    assert m.snapshot(b.id)["status"] == "cancelled" and count.started == ["A0"]
    gate.set()
    assert m.wait(a.id, 10) and m.slots.in_use == 0
    m.close()
