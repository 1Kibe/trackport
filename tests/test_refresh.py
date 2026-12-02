"""Atualizar tudo: lê as playlists com link, uma por vez, sem baixar nada; a pessoa confirma depois.
Sem rede: o leitor de links e o download são falsos, e o que prende ou falha é controlado por eventos."""

from __future__ import annotations

import os
import shutil
import sys
import threading
import time
import unicodedata
from collections import defaultdict
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from test_swap import write_song
from trackport import downloader, library
from trackport.errors import PRIVATE_PLAYLIST, CodedError
from trackport.jobs import JobManager
from trackport.models import Collection, Track
from trackport.sources import LIST_SOURCE
from trackport.utils import safe_name as real_safe_name
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
LINK = "https://open.spotify.com/playlist/"
HOLD = "Trava"  # a faixa com este título fica "baixando" até o download ser liberado


def tracks(*titles: str) -> list[Track]:
    return [Track(t, ["Art"], duration=100) for t in titles]


class Setup:
    def __init__(self, tmp_path: Path, *, local: bool = True):
        self.root = tmp_path / "musicas"
        self.tmp = tmp_path
        self.sources: dict[str, Collection] = {}
        self.errors: dict[str, Exception] = {}
        self.gates: dict[str, threading.Event] = {}
        self.entered: dict[str, threading.Event] = defaultdict(threading.Event)
        self.reads: list[str] = []
        self.active = self.most_active = 0
        self.mu = threading.Lock()
        self.dl_gate = threading.Event()
        self.manager = JobManager(self.root, resolver=self.resolver, download=self.download, workers=2)
        self.app = web.create_app(
            self.manager, allowed_hosts=["testserver"], local=local, static_dir=None, resolver=self.resolver
        )
        self.client = TestClient(self.app)
        self.refresh = self.app.state.refresh if hasattr(self.app.state, "refresh") else None

    # ───────────── falsos ─────────────

    def resolver(self, link, **kw):
        with self.mu:
            self.active += 1
            self.most_active = max(self.most_active, self.active)
            self.reads.append(link)
        try:
            self.entered[link].set()
            gate = self.gates.get(link)
            if gate is not None:
                assert gate.wait(5), "a leitura ficou presa"
            if link in self.errors:
                raise self.errors[link]
            return self.sources[link]
        finally:
            with self.mu:
                self.active -= 1

    def download(self, t, outdir, bitrate, on_progress=None, should_cancel=None, name=None):
        if t.title == HOLD:
            assert self.dl_gate.wait(5), "o download ficou preso"
        name = name or downloader.file_name(t)
        (outdir / f"{name}.mp3").write_bytes(f"audio de {name}".encode())
        return downloader.OK, name

    # ───────────── biblioteca ─────────────

    def make(self, name: str, letter: str, *titles: str) -> str:
        """Uma playlist de link já baixada (pasta, .m3u8 e dados)."""
        link = LINK + letter
        self.sources[link] = Collection(name, tracks(*titles))
        job = self.manager.create(link)
        assert self.manager.wait(job.id, 5)
        assert self.manager.snapshot(job.id)["status"] == "done"
        self.reads.clear()
        self.entered.clear()
        return link

    def files(self) -> dict[str, bytes]:
        return {
            p.relative_to(self.root).as_posix(): p.read_bytes()
            for p in sorted(self.root.rglob("*"))
            if p.is_file()
        }

    def dirs(self) -> list[str]:
        return sorted(p.name for p in self.root.iterdir() if p.is_dir())

    def post(self, path: str, **body):
        return self.client.post(path, json=body or None, headers=SAME_ORIGIN)

    def run(self) -> dict:
        r = self.post("/api/refresh")
        assert r.status_code == 202, r.text
        assert self.refresh.wait_idle(5)
        return self.client.get("/api/refresh").json()

    def by_name(self, snap: dict) -> dict[str, dict]:
        return {p["name"]: p for p in snap["playlists"]}

    def wait_jobs(self) -> None:
        for job in self.manager.list_jobs():
            assert self.manager.wait(job["id"], 5)

    def close(self) -> None:
        self.dl_gate.set()
        for gate in self.gates.values():
            gate.set()
        self.manager.close()


@pytest.fixture
def s(tmp_path):
    setup = Setup(tmp_path)
    yield setup
    setup.close()


def three(s: Setup) -> list[str]:
    links = [s.make(f"Lista {c}", c, "T1") for c in "ABC"]
    for link in links:
        s.sources[link] = Collection(s.sources[link].name, tracks("T1", "Novo"))
    return links


# ───────────── leitura ─────────────


def test_reads_one_playlist_at_a_time_and_downloads_nothing(s):
    a, b, c = three(s)
    before_jobs, before_files = len(s.manager.list_jobs()), s.files()
    s.gates[b] = threading.Event()
    assert s.post("/api/refresh").status_code == 202
    assert s.entered[b].wait(5)
    mid = s.client.get("/api/refresh").json()
    assert mid["state"] == "reading" and (mid["done"], mid["total"]) == (1, 3)
    states = {p["name"]: p["state"] for p in mid["playlists"]}
    assert states == {"Lista A": "ok", "Lista B": "reading", "Lista C": "waiting"}
    assert c not in s.reads
    s.gates[b].set()
    assert s.refresh.wait_idle(5)
    snap = s.client.get("/api/refresh").json()
    assert snap["state"] == "done" and (snap["done"], snap["total"]) == (3, 3)
    assert s.reads == [a, b, c] and s.most_active == 1
    for p in snap["playlists"]:
        assert p["kind"] == "link" and p["state"] == "ok" and p["busy"] is False
        assert p["added"] == [{"title": "Novo", "artist": "Art"}]
        assert p["retry"] == [] and p["removed"] == [] and p["review"] == [] and p["suspects"] == []
        assert p["truncated"] is False and p["code"] == "" and p["message"] == ""
    assert len(s.manager.list_jobs()) == before_jobs and s.files() == before_files


def test_idle_before_the_first_run(s):
    snap = s.client.get("/api/refresh").json()
    assert snap.pop("seq") > 0
    assert snap == {"state": "idle", "done": 0, "total": 0, "playlists": []}


def test_no_full_path_in_any_answer(s):
    three(s)
    s.errors[LINK + "B"] = RuntimeError(str(s.root))
    snap = s.run()
    text = str(snap) + s.client.get("/api/refresh").text
    assert str(s.tmp) not in text and str(s.root) not in text


def test_a_failure_does_not_stop_the_others_and_retry_reads_only_that_one(s):
    a, b, c = three(s)
    s.errors[b] = RuntimeError("detalhe interno")
    snap = s.run()
    p = s.by_name(snap)
    assert s.reads == [a, b, c]
    assert (p["Lista A"]["state"], p["Lista B"]["state"], p["Lista C"]["state"]) == ("ok", "error", "ok")
    assert p["Lista B"]["code"] == "read_failed"
    assert p["Lista B"]["message"] == "não consegui ler o link: RuntimeError"
    assert (snap["state"], snap["done"], snap["total"]) == ("done", 3, 3)
    del s.errors[b]
    s.reads.clear()
    assert s.post("/api/refresh/retry", name="Lista B").status_code == 202
    assert s.refresh.wait_idle(5)
    after = s.by_name(s.client.get("/api/refresh").json())
    assert s.reads == [b] and after["Lista B"]["state"] == "ok" and after["Lista B"]["code"] == ""
    assert after["Lista B"]["added"] == [{"title": "Novo", "artist": "Art"}]


def test_a_coded_error_keeps_its_code(s):
    a, _, _ = three(s)
    s.errors[a] = CodedError(PRIVATE_PLAYLIST)
    p = s.by_name(s.run())["Lista A"]
    assert p["state"] == "error" and p["code"] == PRIVATE_PLAYLIST and "privada" in p["message"]


def test_retry_of_unknown_or_unlinked_playlist_is_404(s):
    three(s)
    s.run()
    assert s.post("/api/refresh/retry", name="Não existe").status_code == 404
    assert s.post("/api/refresh/retry", name="../..").status_code == 404


def test_retry_after_the_output_folder_changed_is_404_and_reads_nothing(s, tmp_path):
    three(s)
    s.run()
    s.reads.clear()
    s.manager.out_root = tmp_path / "outra"
    assert s.post("/api/refresh/retry", name="Lista B").status_code == 404
    assert s.refresh.wait_idle(5) and s.reads == []
    assert s.client.get("/api/refresh").json()["state"] == "idle"


def test_cancel_stops_between_playlists_and_drops_the_one_being_read(s):
    a, b, _ = three(s)
    s.gates[b] = threading.Event()
    assert s.post("/api/refresh").status_code == 202
    assert s.entered[b].wait(5)
    snap = s.post("/api/refresh/cancel").json()
    assert snap["state"] == "cancelled"
    s.gates[b].set()
    assert s.refresh.wait_idle(5)
    snap = s.client.get("/api/refresh").json()
    p = s.by_name(snap)
    assert snap["state"] == "cancelled" and s.reads == [a, b]
    assert (p["Lista A"]["state"], p["Lista B"]["state"], p["Lista C"]["state"]) == (
        "ok",
        "waiting",
        "waiting",
    )
    assert p["Lista B"]["added"] == [] and p["Lista A"]["added"] == [{"title": "Novo", "artist": "Art"}]
    assert snap["done"] == 1
    # depois de cancelar, dá para começar de novo
    assert s.run()["state"] == "done"


def test_start_and_retry_while_reading_are_409(s):
    a, _, _ = three(s)
    s.gates[a] = threading.Event()
    assert s.post("/api/refresh").status_code == 202
    assert s.entered[a].wait(5)
    assert s.post("/api/refresh").status_code == 409
    assert s.post("/api/refresh/retry", name="Lista B").status_code == 409
    assert s.post("/api/refresh/download", names=["Lista B"]).status_code == 409
    s.gates[a].set()
    assert s.refresh.wait_idle(5)
    assert s.post("/api/refresh").status_code == 202  # terminou: pode de novo
    assert s.refresh.wait_idle(5)


def test_progress_is_published_as_refresh_events(s):
    three(s)
    events = []
    s.manager.subscribe(lambda e, d: events.append((e, d)))
    s.run()
    sent = [d for e, d in events if e == "refresh"]
    assert sent and sent[-1]["state"] == "done" and sent[-1]["done"] == 3
    assert [d["done"] for d in sent] == sorted(d["done"] for d in sent)


# ───────────── sem link, lista colada, pastas que ficam de fora ─────────────


def test_unlinked_and_pasted_lists_are_separate_and_never_read(s):
    a = s.make("Lista A", "A", "T1")
    write_song(s.root / "Sem link" / "Art - Solta.mp3")
    for name, source in (
        ("Colada", LIST_SOURCE),
        ("Curtidas", "liked"),
        ("Curtidas antigas", LINK[:-9] + "collection/tracks"),
    ):
        write_song(s.root / name / "Art - X.mp3")
        library.write_meta(
            s.root / name, source=source, name=name, files=["Art - X"], failed=[], truncated=False
        )
    snap = s.run()
    kinds = {p["name"]: p["kind"] for p in snap["playlists"]}
    assert kinds == {
        "Colada": "pasted_list",
        "Curtidas": "pasted_list",
        "Curtidas antigas": "pasted_list",
        "Lista A": "link",
        "Sem link": "no_link",
    }
    assert snap["total"] == 1 and s.reads == [a]
    for p in snap["playlists"]:
        if p["kind"] != "link":
            assert set(p) == {"name", "kind"}
    res = s.post("/api/refresh/download", names=["Sem link", "Colada"]).json()
    assert [(r["name"], r["status"], r["reason"]) for r in res["results"]] == [
        ("Sem link", "skipped", "not_link"),
        ("Colada", "skipped", "not_link"),
    ]
    assert s.reads == [a]


def test_unreadable_playlist_file_is_its_own_kind_and_never_read(s):
    a = s.make("Lista A", "A", "T1")
    s.make("Lista B", "B", "T1")
    write_song(s.root / "Sem link" / "Art - Solta.mp3")
    meta = s.root / "Lista A" / library.META
    meta.unlink()
    meta.mkdir()  # existe, mas não dá para ler como arquivo (OSError, e não "ausente")
    snap = s.run()
    kinds = {p["name"]: p["kind"] for p in snap["playlists"]}
    assert kinds == {"Lista A": "unreadable", "Lista B": "link", "Sem link": "no_link"}
    assert snap["total"] == 1 and a not in s.reads
    assert set(s.by_name(snap)["Lista A"]) == {"name", "kind"}
    [r] = s.post("/api/refresh/download", names=["Lista A"]).json()["results"]
    assert (r["status"], r["reason"]) == ("skipped", "unreadable")


def test_symlinked_playlist_folder_is_left_out(s, tmp_path):
    s.make("Lista A", "A", "T1")
    outside = tmp_path / "fora"
    write_song(outside / "Art - Y.mp3")
    try:
        os.symlink(outside, s.root / "Atalho", target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("sem links simbólicos neste sistema")
    snap = s.run()
    assert [p["name"] for p in snap["playlists"]] == ["Lista A"]


def test_hard_linked_songs_are_read_like_any_other(s):
    link = s.make("Lista A", "A", "T1", "T2")
    folder, lib = s.root / "Lista A", library.all_songs_dir(s.root)
    assert os.path.samefile(folder / "Art - T1.mp3", lib / "Art - T1.mp3")
    s.sources[link] = Collection("Lista A", tracks("T1", "T2", "T3"))
    p = s.by_name(s.run())["Lista A"]
    assert p["added"] == [{"title": "T3", "artist": "Art"}] and p["removed"] == []


# ───────────── confirmar ─────────────


def test_expired_read_that_changed_asks_again_and_starts_nothing(s):
    a, _, _ = three(s)
    s.run()
    jobs = len(s.manager.list_jobs())
    s.sources[a] = Collection("Lista A", tracks("T1", "Novo", "Outra"))
    s.refresh._clock = lambda: time.monotonic() + 10_000
    res = s.post("/api/refresh/download", names=["Lista A"]).json()
    [r] = res["results"]
    assert res["changed"] is True and r["status"] == "changed" and r["changed"] is True
    assert [t["title"] for t in r["playlist"]["added"]] == ["Novo", "Outra"]
    assert len(s.manager.list_jobs()) == jobs
    # com o resumo novo confirmado, começa
    res = s.post("/api/refresh/download", names=["Lista A"]).json()
    [r] = res["results"]
    assert res["changed"] is False and r["status"] == "started" and r["job_id"]
    s.wait_jobs()
    assert (s.root / "Lista A" / "Art - Outra.mp3").is_file() and (
        s.root / "Lista A" / "Art - Novo.mp3"
    ).is_file()


def test_expired_read_that_did_not_change_starts_after_reading_again(s):
    a, _, _ = three(s)
    s.run()
    s.reads.clear()
    s.refresh._clock = lambda: time.monotonic() + 10_000
    res = s.post("/api/refresh/download", names=["Lista A"]).json()
    assert res["changed"] is False and res["results"][0]["status"] == "started"
    assert a in s.reads  # leu de novo


def test_fresh_read_is_not_read_again(s):
    three(s)
    s.run()
    s.reads.clear()
    before = {j["id"] for j in s.manager.list_jobs()}
    res = s.post("/api/refresh/download", names=["Lista A", "Lista C"]).json()
    assert [r["status"] for r in res["results"]] == ["started", "started"]
    s.wait_jobs()
    assert s.reads == []  # o download usa a lista já lida
    new = [j for j in s.manager.list_jobs() if j["id"] not in before]
    assert sorted(j["name"] for j in new) == ["Lista A", "Lista C"]
    assert (s.root / "Lista A" / "Art - Novo.mp3").is_file() and not (
        s.root / "Lista B" / "Art - Novo.mp3"
    ).exists()


def test_each_confirmed_playlist_is_its_own_normal_job(s):
    three(s)
    s.run()
    before = {j["id"] for j in s.manager.list_jobs()}
    res = s.post(
        "/api/refresh/download", names=["Lista A", "Lista B", "Lista A"]
    ).json()  # repetido conta uma vez
    ids = [r["job_id"] for r in res["results"]]
    assert len(ids) == 2 and len(set(ids)) == 2 and not set(ids) & before
    s.wait_jobs()
    assert {s.manager.snapshot(i)["name"] for i in ids} == {"Lista A", "Lista B"}


def test_playlist_already_updating_is_busy_and_does_not_start_another(s):
    a, _, _ = three(s)
    s.sources[a] = Collection("Lista A", tracks("T1", HOLD))
    s.run()
    first = s.manager.create(a)  # outra atualização da mesma playlist, presa no download
    deadline = time.time() + 5
    while time.time() < deadline and not s.manager.snapshot(first.id)["tracks"]:
        time.sleep(0.01)
    jobs = len(s.manager.list_jobs())
    snap = s.client.get("/api/refresh").json()
    assert s.by_name(snap)["Lista A"]["busy"] is True and s.by_name(snap)["Lista B"]["busy"] is False
    res = s.post("/api/refresh/download", names=["Lista A", "Lista B"]).json()
    assert [(r["name"], r["status"]) for r in res["results"]] == [("Lista A", "busy"), ("Lista B", "started")]
    assert len(s.manager.list_jobs()) == jobs + 1
    s.dl_gate.set()
    s.wait_jobs()


def test_unknown_names_are_skipped(s):
    three(s)
    s.run()
    res = s.post("/api/refresh/download", names=["Nada", "../Lista A"]).json()
    assert [(r["status"], r["reason"]) for r in res["results"]] == [("skipped", "not_found")] * 2
    assert s.post("/api/refresh/download", names=[]).json()["results"] == []


def test_playlist_with_nothing_to_download_is_skipped(s):
    s.make("Lista A", "A", "T1")
    s.run()
    res = s.post("/api/refresh/download", names=["Lista A"]).json()
    assert res["results"][0]["status"] == "skipped" and res["results"][0]["reason"] == "nothing"


def test_failed_before_are_tried_again_and_listed_apart(s):
    link = s.make("Lista A", "A", "T1")
    folder = s.root / "Lista A"
    library.write_meta(
        folder,
        source=link,
        name="Lista A",
        files=["Art - T1"],
        failed=[{"file": "Art - Falhou", "title": "Falhou", "artist": "Art"}],
        truncated=False,
    )
    s.sources[link] = Collection("Lista A", tracks("T1", "Falhou"))
    p = s.by_name(s.run())["Lista A"]
    assert p["added"] == [] and p["retry"] == [{"title": "Falhou", "artist": "Art"}]
    res = s.post("/api/refresh/download", names=["Lista A"]).json()
    assert res["results"][0]["status"] == "started"
    s.wait_jobs()
    assert (folder / "Art - Falhou.mp3").is_file()


# ───────────── nada removido, trocado nem criado ─────────────


def test_reading_and_confirming_never_remove_or_replace_anything(s):
    link = s.make("Lista A", "A", "T1", "T2")
    s.sources[link] = Collection("Lista A", tracks("T1", "T3"))  # T2 saiu da origem
    before = s.files()
    p = s.by_name(s.run())["Lista A"]
    assert p["removed"] == ["Art - T2"] and p["added"] == [{"title": "T3", "artist": "Art"}]
    assert s.files() == before  # ler não muda nenhum arquivo, nem o .m3u8
    s.post("/api/refresh/download", names=["Lista A"])
    s.wait_jobs()
    after = s.files()
    for name in ("Lista A/Art - T1.mp3", "Lista A/Art - T2.mp3", "Todas as músicas/Art - T2.mp3"):
        assert after[name] == before[name]
    assert "Lista A/Art - T3.mp3" in after
    assert not [n for n in before if n not in after]  # nenhum arquivo sumiu


def test_a_name_changed_at_the_origin_uses_the_existing_folder(s):
    link = s.make("Lista A", "A", "T1")
    s.sources[link] = Collection("Outro nome na origem", tracks("T1", "Novo"))
    dirs = s.dirs()
    snap = s.run()
    assert [p["name"] for p in snap["playlists"]] == ["Lista A"]
    s.post("/api/refresh/download", names=["Lista A"])
    s.wait_jobs()
    assert s.dirs() == dirs and (s.root / "Lista A" / "Art - Novo.mp3").is_file()
    assert next(j["name"] for j in s.manager.list_jobs()) == "Lista A"


@pytest.mark.parametrize(
    "new_name",
    ["LISTA Á", unicodedata.normalize("NFD", "Lista Á"), "lista á"],
    ids=["maiusculas", "acento decomposto", "minusculas"],
)
def test_names_that_only_differ_in_case_or_accents_do_not_make_a_new_folder(s, new_name):
    link = s.make("Lista Á", "A", "T1")
    s.sources[link] = Collection(new_name, tracks("T1", "Novo"))
    dirs = s.dirs()
    s.run()
    s.post("/api/refresh/download", names=["Lista Á"])
    s.wait_jobs()
    assert s.dirs() == dirs and (s.root / "Lista Á" / "Art - Novo.mp3").is_file()


def _folder_by_hand(s: Setup, name: str, letter: str) -> str:
    """Pasta de playlist criada fora do TrackPort, com o nome exato e o link guardado."""
    link = LINK + letter
    write_song(s.root / name / "Art - T1.mp3")
    library.write_meta(s.root / name, source=link, name=name, files=["Art - T1"], failed=[], truncated=False)
    s.sources[link] = Collection(name, tracks("T1", "Novo"))
    return link


def test_a_folder_name_that_would_change_does_not_start_a_job_that_makes_another_folder(s, monkeypatch):
    # No Windows um nome com ":" nem existe; o `safe_name` que troca o "#" faz o mesmo papel
    _folder_by_hand(s, "Rock # 2020", "A")
    monkeypatch.setattr(library, "safe_name", lambda n, limit=120: real_safe_name(n.replace("#", "_"), limit))
    dirs, files, jobs = s.dirs(), s.files(), len(s.manager.list_jobs())
    assert [p["name"] for p in s.run()["playlists"]] == ["Rock # 2020"]
    res = s.post("/api/refresh/download", names=["Rock # 2020"]).json()
    [r] = res["results"]
    assert (r["status"], r["reason"], r["job_id"]) == ("skipped", "folder_name", "")
    s.wait_jobs()
    assert s.dirs() == dirs and s.files() == files and len(s.manager.list_jobs()) == jobs


@pytest.mark.skipif(sys.platform == "win32", reason="o Windows não aceita ':' no nome da pasta")
@pytest.mark.parametrize(
    "name", ["Rock: 2020", "Mix?", "L" * 130], ids=["dois pontos", "interrogacao", "longo"]
)
def test_real_names_that_safe_name_changes_are_left_out(s, name):
    _folder_by_hand(s, name, "A")
    dirs, files = s.dirs(), s.files()
    s.run()
    [r] = s.post("/api/refresh/download", names=[name]).json()["results"]
    assert (r["status"], r["reason"]) == ("skipped", "folder_name")
    s.wait_jobs()
    assert s.dirs() == dirs and s.files() == files


def test_a_playlist_deleted_after_the_reading_is_not_downloaded_again(s):
    # o cartão ainda mostra a playlist lida antes; confirmar não recria a pasta que foi para a Lixeira
    _folder_by_hand(s, "Lista Z", "Z")
    s.run()
    shutil.move(str(s.root / "Lista Z"), str(s.root.parent / "lixeira-falsa"))
    [r] = s.post("/api/refresh/download", names=["Lista Z"]).json()["results"]
    assert (r["status"], r["reason"], r["job_id"]) == ("skipped", "not_found", "")
    s.wait_jobs()
    assert not (s.root / "Lista Z").exists()


# ───────────── estado depois de começar o download ─────────────


def test_after_a_download_starts_the_summary_is_cleared_and_marked_as_started(s):
    three(s)
    s.run()
    assert s.post("/api/refresh/download", names=["Lista A"]).json()["results"][0]["status"] == "started"
    s.wait_jobs()
    p = s.by_name(s.client.get("/api/refresh").json())
    assert p["Lista A"]["added"] == [] and p["Lista A"]["retry"] == [] and p["Lista A"]["started"] is True
    assert p["Lista B"]["started"] is False and p["Lista B"]["added"] != []
    # confirmar de novo não baixa outra vez
    res = s.post("/api/refresh/download", names=["Lista A"]).json()["results"][0]
    assert res["status"] == "skipped" and res["reason"] == "nothing"


def test_retry_clears_the_started_mark(s):
    three(s)
    s.run()
    s.post("/api/refresh/download", names=["Lista A"])
    s.wait_jobs()
    assert s.post("/api/refresh/retry", name="Lista A").status_code == 202
    assert s.refresh.wait_idle(5)
    p = s.by_name(s.client.get("/api/refresh").json())["Lista A"]
    assert p["started"] is False and p["state"] == "ok"


def test_busy_goes_back_to_false_with_a_refresh_event_when_the_job_ends(s):
    a, _, _ = three(s)
    s.sources[a] = Collection("Lista A", tracks("T1", HOLD))
    s.run()
    events = []
    s.manager.subscribe(lambda e, d: events.append((e, d)))
    assert s.post("/api/refresh/download", names=["Lista A"]).json()["results"][0]["status"] == "started"

    def last_busy():
        sent = [d for e, d in events if e == "refresh"]
        return s.by_name(sent[-1])["Lista A"]["busy"] if sent else None

    assert last_busy() is True
    s.dl_gate.set()
    s.wait_jobs()
    deadline = time.time() + 5
    while time.time() < deadline and last_busy() is not False:
        time.sleep(0.01)
    assert last_busy() is False


def test_every_snapshot_and_event_carries_a_growing_seq(s):
    three(s)
    events = []
    s.manager.subscribe(lambda e, d: events.append((e, d)))
    first = s.client.get("/api/refresh").json()["seq"]
    s.run()
    seqs = [d["seq"] for e, d in events if e == "refresh"]
    assert seqs and seqs == sorted(seqs) and len(set(seqs)) == len(seqs) and seqs[0] > first
    assert s.client.get("/api/refresh").json()["seq"] > seqs[-1]
    s.post("/api/refresh/cancel")
    assert s.client.get("/api/refresh").json()["seq"] > seqs[-1]


def test_creating_a_job_for_a_playlist_already_updating_is_409_with_a_stable_code(s):
    a, _, _ = three(s)
    s.sources[a] = Collection("Lista A", tracks("T1", HOLD))
    first = s.manager.create(a)  # presa no download
    deadline = time.time() + 5
    while time.time() < deadline and not s.manager.snapshot(first.id)["tracks"]:
        time.sleep(0.01)
    jobs = len(s.manager.list_jobs())
    r = s.post("/api/jobs", link=a)
    assert (
        r.status_code == 409 and r.json()["code"] == "playlist_busy" and "atualizando" in r.json()["detail"]
    )
    assert len(s.manager.list_jobs()) == jobs
    other = s.post("/api/jobs", link=LINK + "B")  # outra playlist segue normal
    assert other.status_code == 201
    s.dl_gate.set()
    s.wait_jobs()
    assert s.post("/api/jobs", link=a).status_code == 201  # terminou: pode de novo
    s.wait_jobs()


# ───────────── pedidos de fora ─────────────

ROUTES = [
    ("post", "/api/refresh", None),
    ("get", "/api/refresh", None),
    ("post", "/api/refresh/cancel", None),
    ("post", "/api/refresh/retry", {"name": "Lista A"}),
    ("post", "/api/refresh/download", {"names": ["Lista A"]}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_requests_from_outside_this_computer_are_403(tmp_path, method, path, body):
    out = Setup(tmp_path, local=False)
    try:
        r = getattr(out.client, method)(path, headers=SAME_ORIGIN, **({"json": body} if body else {}))
        assert r.status_code == 403
        assert out.reads == [] and out.manager.list_jobs() == []
    finally:
        out.close()


@pytest.mark.parametrize(("method", "path", "body"), [r for r in ROUTES if r[0] == "post"])
@pytest.mark.parametrize(
    "headers", [{"origin": "http://evil.example"}, {"sec-fetch-site": "cross-site"}], ids=["origem", "site"]
)
def test_requests_from_another_site_are_403(s, method, path, body, headers):
    three(s)
    r = s.client.post(path, headers=headers, **({"json": body} if body else {}))
    assert r.status_code == 403 and s.reads == []


def test_proxy_headers_count_as_outside(s):
    three(s)
    r = s.client.post("/api/refresh", headers={**SAME_ORIGIN, "x-forwarded-for": "1.2.3.4"})
    assert r.status_code == 403 and s.reads == []
