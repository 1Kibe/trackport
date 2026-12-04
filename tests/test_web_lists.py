"""Rotas da lista colada: criar o job, tentar de novo as músicas não lidas e tirar as que saíram.

O texto colado nunca volta numa resposta (nem nos erros 413 e 422) e nunca chega aos logs."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from spotify_fakes import http_error, sid, track_of
from test_list_jobs import LINK, WAIT, Lab, name_of
from trackport import errors
from trackport.errors import LIST_EMPTY, LIST_TOO_LONG, MESSAGES, PLAYLIST_EXISTS, CodedError
from trackport.sources import spotify_list
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
SECRET = "TEXTO-COLADO-QUE-NAO-PODE-VOLTAR"


def track_link(n: int) -> str:
    return f"https://open.spotify.com/track/{sid(n)}"


def text_of(*numbers: int) -> str:
    return "\n".join(track_link(n) for n in numbers)


@pytest.fixture
def lab(tmp_path):
    lab = Lab(tmp_path)
    try:
        yield lab
    finally:
        lab.close()


def client(lab: Lab, local: bool = True) -> TestClient:
    app = web.create_app(lab.manager, allowed_hosts=["testserver"], local=local, static_dir=None)
    return TestClient(app)


def paste(c: TestClient, **body):
    return c.post("/api/lists", json=body, headers=SAME_ORIGIN)


# ───────────── criar ─────────────


def test_paste_creates_a_list_job_with_only_the_ids(lab):
    c = client(lab)
    text = f"{text_of(1, 2, 3)}\n{track_link(1)}?si=abc\n{SECRET}"
    r = paste(c, name="Minha lista", text=text)
    assert r.status_code == 201
    job = r.json()
    assert job["kind"] == "list" and job["name"] == "Minha lista" and job["link"] == "lista:spotify"
    assert job["ignored"] == {"duplicates": 1, "invalid": 1}
    assert SECRET not in r.text and "si=abc" not in r.text
    assert lab.manager.wait(job["id"], WAIT)
    snap = c.get(f"/api/jobs/{job['id']}").json()
    assert snap["status"] == "done" and [t["status"] for t in snap["tracks"]] == ["done"] * 3
    assert SECRET not in str(snap)
    assert lab.m3u(lab.root / "Minha lista") == [name_of(n) for n in (1, 2, 3)]


def test_text_without_songs_is_list_empty_and_starts_nothing(lab):
    c = client(lab)
    r = paste(c, name="Lista", text=f"{SECRET}\nhttps://open.spotify.com/playlist/{sid(1)}")
    assert r.status_code == 400
    assert r.json() == {"detail": MESSAGES[LIST_EMPTY], "code": LIST_EMPTY}
    assert lab.manager.list_jobs() == [] and lab.fake.calls == []


PAGE_TEXT = "\n".join(
    [
        "Início",
        "Buscar",
        "Sua Biblioteca",
        "Músicas Curtidas",
        "Playlist • 238 músicas",
        "Título",
        "3:41",
        "4:05",
    ]
)


def test_text_of_the_spotify_page_gets_its_own_notice_and_starts_nothing(lab):
    c = client(lab)
    r = paste(c, name="Lista", text=f"{PAGE_TEXT}\n{SECRET}")
    assert r.status_code == 400
    assert r.json() == {"detail": errors.MESSAGES[errors.LIST_PAGE_TEXT], "code": errors.LIST_PAGE_TEXT}
    assert SECRET not in r.text and "Biblioteca" not in r.text  # o texto colado nunca volta
    assert lab.manager.list_jobs() == [] and lab.fake.calls == []


WEB_PLAYER_PAGE = (Path(__file__).parent / "fixtures" / "spotify_web_player_page.txt").read_text("utf-8")
PLAYLIST_IN_FOOTER = "37i9dQZF1CLcTo7UzL0sYK"


def test_web_player_page_with_a_playlist_link_starts_nothing(lab):
    """O Ctrl+A no player do navegador traz a página inteira, com um link de playlist no rodapé."""
    c = client(lab)
    assert PLAYLIST_IN_FOOTER in WEB_PLAYER_PAGE and "open.spotify.com/track/" not in WEB_PLAYER_PAGE
    page_with_loose_link = f"{WEB_PLAYER_PAGE}\nhttps://open.spotify.com/playlist/{PLAYLIST_IN_FOOTER}\n"
    for text in (WEB_PLAYER_PAGE, page_with_loose_link):
        r = paste(c, name="Lista", text=text)
        assert r.status_code == 400
        assert r.json() == {"detail": MESSAGES[errors.LIST_PAGE_TEXT], "code": errors.LIST_PAGE_TEXT}
        assert PLAYLIST_IN_FOOTER not in r.text and "Biblioteca" not in r.text  # o texto nunca volta
    assert lab.manager.list_jobs() == [] and lab.fake.calls == []  # nenhuma playlist, nenhuma música


def test_page_text_notice_says_where_to_copy_from():
    message = errors.MESSAGES[errors.LIST_PAGE_TEXT]
    assert "texto da página do Spotify" in message and "não os links das músicas" in message
    assert "app do Spotify instalado no computador" in message
    assert "Ctrl+A" in message and "Ctrl+C" in message


def test_page_text_does_not_change_the_normal_cases(lab):
    c = client(lab)
    ordinary = paste(c, name="Lista", text=f"{SECRET}\n{SECRET}\n{SECRET}")  # várias linhas, sem sinais
    assert ordinary.json()["code"] == LIST_EMPTY
    playlist = paste(c, name="Lista", text=f"https://open.spotify.com/playlist/{sid(1)}")
    assert playlist.json()["code"] == LIST_EMPTY
    with_songs = paste(c, name="Lista", text=f"{PAGE_TEXT}\n{text_of(1, 2)}")  # com links, o resto é ignorado
    assert with_songs.status_code == 201
    assert with_songs.json()["ignored"] == {"duplicates": 0, "invalid": 8}
    assert lab.manager.wait(with_songs.json()["id"], WAIT)


def test_text_over_1_mb_is_list_too_long_and_never_echoed(lab):
    c = client(lab)
    text = f"{track_link(1)}\n{SECRET}" + "x" * spotify_list.MAX_BYTES
    r = paste(c, name="Lista", text=text)
    assert r.status_code == 413
    assert r.json() == {"detail": MESSAGES[LIST_TOO_LONG], "code": LIST_TOO_LONG}
    assert lab.manager.list_jobs() == []


def test_body_far_over_the_limit_is_refused_by_its_size(lab):
    c = client(lab)
    body = b'{"name": "Lista", "text": "' + SECRET.encode() + b"y" * (5 * spotify_list.MAX_BYTES) + b'"}'
    r = c.post("/api/lists", content=body, headers={**SAME_ORIGIN, "content-type": "application/json"})
    assert r.status_code == 413 and r.json()["code"] == LIST_TOO_LONG
    assert SECRET not in r.text


def test_body_over_the_limit_without_a_declared_size_is_refused_too(lab):
    c = client(lab)

    def chunks():
        yield b'{"name": "Lista", "text": "' + SECRET.encode()
        for _ in range(6):
            yield b"z" * spotify_list.MAX_BYTES
        yield b'"}'

    r = c.post("/api/lists", content=chunks(), headers={**SAME_ORIGIN, "content-type": "application/json"})
    assert r.status_code == 413 and r.json()["code"] == LIST_TOO_LONG
    assert SECRET not in r.text and lab.manager.list_jobs() == []


def test_more_than_10_000_songs_is_list_too_long(lab):
    c = client(lab)
    text = text_of(*range(1, spotify_list.MAX_TRACKS + 2))
    assert len(text.encode()) < spotify_list.MAX_BYTES  # o limite de músicas, e não o de tamanho
    r = paste(c, name="Lista", text=text)
    assert r.status_code == 413 and r.json()["code"] == LIST_TOO_LONG
    assert lab.manager.list_jobs() == []


@pytest.mark.parametrize("name", ["", "   ", "x" * 121, "..", ".escondida", " .trackport-tmp-1"])
def test_bad_name_is_422_without_the_text(lab, name):
    c = client(lab)
    r = paste(c, name=name, text=f"{text_of(1)}\n{SECRET}")
    assert r.status_code == 422
    assert SECRET not in r.text and track_link(1) not in r.text
    assert isinstance(r.json()["detail"], str)
    assert lab.manager.list_jobs() == [] and not any(lab.root.iterdir())


@pytest.mark.parametrize("name", ["..", ".escondida", " .trackport-audios-antigos"])
def test_hidden_folder_names_are_refused_also_without_the_route(lab, name):
    with pytest.raises(ValueError):
        lab.manager.create_list(name, [sid(1)])
    assert lab.manager.list_jobs() == [] and not any(lab.root.iterdir())


def test_creating_a_list_reads_the_disk_without_holding_the_jobs_lock(lab, monkeypatch):
    """Ler a pasta das músicas pode demorar (disco lento, rede): nunca com a trava geral dos jobs, que
    segura a API inteira."""
    from trackport import library

    held: list[bool] = []
    real_find = library.find_playlist

    def find(root, name):
        held.append(lab.manager._lock._is_owned())
        return real_find(root, name)

    monkeypatch.setattr(library, "find_playlist", find)
    lab.run([1, 2])
    lab.run([1, 2, 3], update=True)
    with pytest.raises(CodedError):
        lab.manager.create_list("Lista", [sid(1)])  # já existe: 409 continua igual
    assert held and not any(held)


def test_two_new_lists_with_the_same_name_at_once_start_only_one(lab, monkeypatch):
    """A conferência do disco sai da trava, mas a dos jobs continua dentro: duas listas novas com o mesmo
    nome, coladas juntas, não começam as duas."""
    from trackport import library

    gate = lab.gate()
    arrived = threading.Barrier(2, timeout=WAIT)
    real_find = library.find_playlist

    def find(root, name):
        found = real_find(root, name)
        arrived.wait()  # as duas leram o disco antes de qualquer uma criar o job
        return found

    monkeypatch.setattr(library, "find_playlist", find)
    lab.hold = lambda t, cancel: gate.wait(WAIT)
    results: list[object] = []

    def start():
        try:
            results.append(lab.manager.create_list("Nova", [sid(1)]))
        except CodedError as e:
            results.append(e.code)

    threads = [threading.Thread(target=start) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(WAIT)
    assert sorted(type(r).__name__ for r in results) == ["Job", "str"]
    assert PLAYLIST_EXISTS in results


@pytest.mark.parametrize(
    "body",
    [
        b'{"name": "Lista", "text": "' + SECRET.encode(),  # JSON cortado
        b'["Lista", "' + SECRET.encode() + b'"]',  # não é um objeto
        b'{"name": "Lista", "text": 12}',
        b'{"name": ["' + SECRET.encode() + b'"], "text": "a"}',
        b'{"name": "Lista", "text": "a", "update": "' + SECRET.encode() + b'"}',
        b"[" * 100_000 + b"]" * 100_000,  # fundo demais para o leitor de JSON
        b"\xff\xfe" + SECRET.encode(),  # nem é UTF-8
    ],
)
def test_malformed_body_is_422_without_echo(lab, body):
    c = client(lab)
    r = c.post("/api/lists", content=body, headers={**SAME_ORIGIN, "content-type": "application/json"})
    assert r.status_code == 422
    assert SECRET not in r.text and isinstance(r.json()["detail"], str)
    assert lab.manager.list_jobs() == []


def test_existing_name_is_409_unless_it_is_an_update(lab):
    lab.run([1, 2])
    c = client(lab)
    r = paste(c, name="LISTA", text=text_of(1, 2, 3))
    assert r.status_code == 409
    assert r.json() == {"detail": MESSAGES[PLAYLIST_EXISTS], "code": PLAYLIST_EXISTS}
    r = paste(c, name="Lista", text=text_of(1, 2, 3), update=True)
    assert r.status_code == 201
    assert lab.manager.wait(r.json()["id"], WAIT)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)]


def test_paste_from_another_site_is_refused(lab):
    c = client(lab)
    r = c.post(
        "/api/lists", json={"name": "Lista", "text": text_of(1)}, headers={"origin": "http://outro.test"}
    )
    assert r.status_code == 403 and lab.manager.list_jobs() == []


def test_list_job_seen_from_outside_has_no_server_paths(lab):
    lab.fake.script[sid(2)] = [http_error(404)]
    c = client(lab, local=False)
    r = paste(c, name="Lista", text=text_of(1, 2))
    assert r.status_code == 201
    assert lab.manager.wait(r.json()["id"], WAIT)
    snap = c.get(f"/api/jobs/{r.json()['id']}").json()
    assert snap["outdir"] == "Lista"
    assert str(lab.root) not in str(snap) and str(lab.root.parent) not in str(snap)
    assert snap["unread"] == [{"id": sid(2), "link": track_link(2)}]
    assert all("/" not in t["file"] and "\\" not in t["file"] for t in snap["tracks"])


# ───────────── tentar de novo ─────────────


def test_retry_reads_the_same_list_again_as_an_update(lab):
    lab.fake.script[sid(2)] = [http_error(404)]
    first = lab.run([1, 2, 3])
    assert [u["id"] for u in first["unread"]] == [sid(2)]
    lab.fake.script.pop(sid(2))
    c = client(lab)
    r = c.post(f"/api/jobs/{first['id']}/retry", headers=SAME_ORIGIN)
    assert r.status_code == 201
    again = r.json()
    assert again["id"] != first["id"] and again["kind"] == "list" and again["name"] == "Lista"
    assert lab.manager.wait(again["id"], WAIT)
    assert lab.m3u() == [name_of(n) for n in (1, 2, 3)]


def test_retry_needs_a_finished_list_job_with_unread_songs(lab):
    done = lab.run([1, 2])
    c = client(lab)
    assert c.post(f"/api/jobs/{done['id']}/retry", headers=SAME_ORIGIN).status_code == 409
    assert c.post("/api/jobs/naoexiste/retry", headers=SAME_ORIGIN).status_code == 404
    lab.link_tracks = [track_of(sid(5))]
    link = lab.manager.create(LINK)
    assert lab.manager.wait(link.id, WAIT)
    assert c.post(f"/api/jobs/{link.id}/retry", headers=SAME_ORIGIN).status_code == 409


# ───────────── tirar as que saíram da lista ─────────────


def test_remove_missing_takes_out_only_what_left_the_list(lab):
    lab.run([1, 2, 3, 4])
    job = lab.start([1, 2], update=True)
    assert lab.manager.wait(job.id, WAIT)
    c = client(lab)
    r = c.post(f"/api/jobs/{job.id}/remove-missing", headers=SAME_ORIGIN)
    assert r.status_code == 200 and r.json()["removed"] == 2
    assert r.json()["job"]["missing"] == [] and r.json()["job"]["removed"] == 2
    assert lab.files() == [name_of(1), name_of(2)]
    assert lab.all_songs() == sorted(name_of(n) for n in range(1, 5))  # continuam em "Todas as músicas"
    again = c.post(f"/api/jobs/{job.id}/remove-missing", headers=SAME_ORIGIN)
    assert again.status_code == 200 and again.json()["removed"] == 0


def test_remove_missing_only_from_this_computer(lab):
    lab.run([1, 2, 3])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    r = client(lab, local=False).post(f"/api/jobs/{job.id}/remove-missing", headers=SAME_ORIGIN)
    assert r.status_code == 403
    assert lab.files() == sorted(name_of(n) for n in (1, 2, 3))
    assert lab.manager.snapshot(job.id)["missing"] == [name_of(2), name_of(3)]


def test_remove_missing_after_the_playlist_changed_is_list_changed(lab):
    lab.run([1, 2, 3])
    job = lab.start([1], update=True)
    assert lab.manager.wait(job.id, WAIT)
    lab.link_tracks = [track_of(sid(5))]
    link = lab.manager.create(LINK)  # outro job escreve na mesma playlist
    assert lab.manager.wait(link.id, WAIT)
    r = client(lab).post(f"/api/jobs/{job.id}/remove-missing", headers=SAME_ORIGIN)
    assert r.status_code == 409 and r.json()["code"] == "list_changed"
    assert name_of(2) in lab.files() and name_of(3) in lab.files()


def test_remove_missing_needs_a_finished_list_job(lab):
    c = client(lab)
    assert c.post("/api/jobs/naoexiste/remove-missing", headers=SAME_ORIGIN).status_code == 404
    lab.link_tracks = [track_of(sid(5))]
    link = lab.manager.create(LINK)
    assert lab.manager.wait(link.id, WAIT)
    assert c.post(f"/api/jobs/{link.id}/remove-missing", headers=SAME_ORIGIN).status_code == 409
