from __future__ import annotations

import threading
import time
from pathlib import Path

from trackport import downloader, library, matcher, review
from trackport.jobs import JobManager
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
    m = JobManager(tmp_path, resolver=lambda link, api: collection(n), download=download, workers=workers)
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
    def bad(link, api):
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
    m = JobManager(tmp_path, resolver=lambda link, api: collection(1), download=fake_download)
    seen = []
    unsubscribe = m.subscribe(lambda e, d: seen.append(e))
    unsubscribe()
    job = m.create("x")
    assert m.wait(job.id, 5) and seen == []


def test_job_fails_cleanly_when_folder_cannot_be_created(tmp_path):
    blocker = tmp_path / "arquivo"
    blocker.write_text("não é pasta")
    m = JobManager(blocker, resolver=lambda link, api: collection(2), download=fake_download)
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
        resolver=lambda link, api: Collection("Lista", tracks),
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
            seen.append((t.title, t.video_id))
        if t.title == "Faixa 1" and not t.video_id:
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


def test_manager_exposes_the_review_queue_with_its_own_download(tmp_path):
    m, events = manager(tmp_path, choice_download())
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
