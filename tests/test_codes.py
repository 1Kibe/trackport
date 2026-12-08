"""Códigos de erro estáveis: a interface escolhe o guia pelo `code`, nunca pelo texto."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conftest import FakeResponse, next_data_html
from test_jobs import collection, fake_download
from trackport import cli, library
from trackport.errors import CodedError
from trackport.jobs import JobManager
from trackport.models import Collection
from trackport.sources import resolve, spotify
from trackport.web import app as web

SAME_ORIGIN = {"origin": "http://testserver"}
PRIVATE = (
    "Sua playlist parece estar privada. Deixe a playlist pública até o download terminar; "
    "depois, pode voltar para privada."
)
LIKED = "As Músicas Curtidas são privadas. Cole a lista das suas músicas para baixar."
PASTE_AGAIN = "Cole a lista inteira de novo para atualizar esta playlist"
NOT_FOUND_PAGE = {"props": {"pageProps": {"status": 404, "title": "Spotify"}}}


def make_client(tmp_path, resolver=None, local=True):
    resolver = resolver or (lambda link: collection())
    m = JobManager(tmp_path, resolver=resolver, download=fake_download, workers=2)
    app = web.create_app(m, allowed_hosts=["testserver"], local=local, static_dir=None, resolver=resolver)
    return TestClient(app), m


def saved_playlist(root, name, source):
    folder = root / name
    folder.mkdir(parents=True)
    library.write_meta(folder, source=source, name=name, files=[], failed=[], truncated=False)


# ───────────── fontes ─────────────


def test_private_playlist_has_its_code(fake_get):
    page = FakeResponse()
    page.text = next_data_html(NOT_FOUND_PAGE)
    fake_get({"https://open.spotify.com/embed/playlist/abc": page})
    with pytest.raises(CodedError) as e:
        resolve("https://open.spotify.com/playlist/abc")
    assert e.value.code == "private_playlist" and str(e.value) == PRIVATE
    assert isinstance(e.value, ValueError)  # quem já tratava ValueError continua funcionando


@pytest.mark.parametrize("kind", ["album", "track"])
def test_private_playlist_code_never_applies_to_albums_or_tracks(kind, fake_get):
    page = FakeResponse()
    page.text = next_data_html(NOT_FOUND_PAGE)
    fake_get({f"https://open.spotify.com/embed/{kind}/abc": page})
    with pytest.raises(ValueError) as e:
        resolve(f"https://open.spotify.com/{kind}/abc")
    assert not isinstance(e.value, CodedError)
    assert "playlist" not in str(e.value).lower() and "privada" not in str(e.value)
    assert (kind == "album" and "álbum" in str(e.value)) or (kind == "track" and "música" in str(e.value))


@pytest.mark.parametrize(
    "link",
    [
        "liked",
        "spotify:liked",
        "https://open.spotify.com/collection/tracks",
        "https://open.spotify.com/intl-pt/collection/tracks",
    ],
)
def test_liked_has_its_code(link, no_network):
    with pytest.raises(CodedError) as e:
        resolve(link)
    assert e.value.code == "liked_needs_list" and str(e.value) == LIKED


def test_saved_source_of_a_pasted_list_asks_to_paste_again(no_network):
    with pytest.raises(CodedError) as e:
        resolve("lista:spotify")
    assert e.value.code == "paste_list_again" and PASTE_AGAIN in str(e.value)


def test_collection_page_limit_is_100_only_when_the_public_page_hit_it():
    def embed(n):
        items = [
            {"uri": f"spotify:track:{i}", "title": f"T{i}", "subtitle": "A", "duration": 1000}
            for i in range(n)
        ]
        return next_data_html(
            {
                "props": {
                    "pageProps": {
                        "state": {"data": {"entity": {"type": "playlist", "name": "P", "trackList": items}}}
                    }
                }
            }
        )

    assert spotify.parse_embed(embed(100)).page_limit == 100
    assert spotify.parse_embed(embed(99)).page_limit == 0
    assert Collection("x").page_limit == 0


# ───────────── rotas ─────────────


@pytest.mark.parametrize("route", ["/api/resolve", "/api/playlists/check"])
def test_routes_answer_with_detail_and_code(tmp_path, route):
    client, _ = make_client(tmp_path, resolver=resolve)
    r = client.post(route, json={"link": "liked"}, headers=SAME_ORIGIN)
    assert r.status_code == 400 and r.json() == {"detail": LIKED, "code": "liked_needs_list"}


def test_plain_errors_have_no_code(tmp_path):
    def bad(link):
        raise ValueError("Link não reconhecido: x")

    client, _ = make_client(tmp_path, resolver=bad)
    r = client.post("/api/resolve", json={"link": "x"})
    assert r.status_code == 400 and r.json() == {"detail": "Link não reconhecido: x"}


def test_unknown_error_keeps_hiding_its_text(tmp_path):
    def broken(link):
        raise RuntimeError("detalhe interno")

    client, _ = make_client(tmp_path, resolver=broken)
    r = client.post("/api/playlists/check", json={"link": "x"})
    assert r.status_code == 502 and r.json() == {"detail": "não consegui ler o link: RuntimeError"}


def test_check_survives_removed_youtube_videos(tmp_path, monkeypatch):
    import yt_dlp

    from test_sources import REMOVIDOS, FakeYDL

    FakeYDL.result = REMOVIDOS
    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYDL)
    client, _ = make_client(tmp_path, resolver=resolve)
    r = client.post(
        "/api/playlists/check",
        json={"link": "https://www.youtube.com/playlist?list=PLabc"},
        headers=SAME_ORIGIN,
    )
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 2


def test_check_returns_the_page_limit(tmp_path):
    def limited(link):
        col = collection(2)
        col.page_limit = 100
        return col

    client, _ = make_client(tmp_path, resolver=limited)
    assert client.post("/api/playlists/check", json={"link": "x"}).json()["limit"] == 100
    client, _ = make_client(tmp_path)
    assert client.post("/api/playlists/check", json={"link": "x"}).json()["limit"] == 0


@pytest.mark.parametrize(
    "source",
    [
        "liked",
        "spotify:liked",
        "https://open.spotify.com/collection/tracks",
        "https://open.spotify.com/intl-pt/collection/tracks",
    ],
)
def test_saved_liked_playlist_asks_for_the_list_on_check_and_create(tmp_path, source):
    client, m = make_client(tmp_path, resolver=lambda link: pytest.fail("não deve ler nada"))
    saved_playlist(tmp_path, "Curtidas", source)
    r = client.post("/api/playlists/check", json={"playlist": "Curtidas"}, headers=SAME_ORIGIN)
    assert r.status_code == 400 and r.json() == {"detail": LIKED, "code": "liked_needs_list"}
    r = client.post("/api/jobs", json={"link": source}, headers=SAME_ORIGIN)
    assert r.status_code == 400 and r.json() == {"detail": LIKED, "code": "liked_needs_list"}
    assert m.list_jobs() == []


def test_saved_pasted_list_asks_to_paste_again_on_check_and_create(tmp_path):
    client, m = make_client(tmp_path, resolver=lambda link: pytest.fail("não deve ler nada"))
    saved_playlist(tmp_path, "Minha", "lista:spotify")
    r = client.post("/api/playlists/check", json={"playlist": "Minha"}, headers=SAME_ORIGIN)
    assert (
        r.status_code == 400 and r.json()["code"] == "paste_list_again" and PASTE_AGAIN in r.json()["detail"]
    )
    r = client.post("/api/jobs", json={"link": "lista:spotify"}, headers=SAME_ORIGIN)
    assert r.status_code == 400 and r.json()["code"] == "paste_list_again"
    assert m.list_jobs() == []


# ───────────── jobs ─────────────


def test_job_failure_exposes_error_code_in_snapshot_and_events(tmp_path):
    def liked(link):
        raise CodedError("private_playlist")

    m = JobManager(tmp_path, resolver=liked, download=fake_download)
    events = []
    m.subscribe(lambda e, d: events.append((e, d)))
    job = m.create("https://open.spotify.com/playlist/x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert (
        snap["status"] == "failed" and snap["error_code"] == "private_playlist" and snap["error"] == PRIVATE
    )
    assert events[-1][0] == "job" and events[-1][1]["error_code"] == "private_playlist"


def test_jobs_without_a_code_have_it_empty_and_the_new_fields(tmp_path):
    m = JobManager(tmp_path, resolver=lambda link: collection(1), download=fake_download)
    job = m.create("x")
    assert m.wait(job.id, 5)
    snap = m.snapshot(job.id)
    assert snap["error_code"] == "" and snap["kind"] == "link" and snap["reading"] is None
    assert (
        snap["unread"] == [] and snap["missing"] == [] and snap["ignored"] == {"duplicates": 0, "invalid": 0}
    )


# ───────────── linha de comando ─────────────


@pytest.mark.parametrize("link", ["liked", "lista:spotify"])
def test_cli_prints_the_readable_message(link, capsys, monkeypatch, no_network):
    monkeypatch.setattr(cli.shutil, "which", lambda name: "x")
    assert cli.main(["--list", link]) == 1
    err = capsys.readouterr().err
    assert (LIKED if link == "liked" else PASTE_AGAIN) in err
