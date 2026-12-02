"""Favoritas, reproduções e confirmações: só arquivo que não existe conta como vazio.

Se o arquivo existe mas não dá para ler ou entender, a gravação é recusada e os bytes ficam iguais.
"""

from __future__ import annotations

import errno
import pathlib
import threading

import pytest

from test_library import SAME_ORIGIN, client, mp3
from trackport import library, userdata

# nome do arquivo, gravação, segunda gravação (outra chave), leitura, formato errado
CASES = {
    "stats": (
        userdata.STATS_FILE,
        lambda root, k="novo.mp3": userdata.record_play(root, k),
        lambda root: userdata.stats(root),
        b'["nao","e","dict"]',
    ),
    "favorites": (
        userdata.FAVORITES_FILE,
        lambda root, k="novo.mp3": userdata.set_favorite(root, k, True),
        lambda root: userdata.favorites(root),
        b'{"nao": "e lista"}',
    ),
    "audio_ok": (
        userdata.AUDIO_OK_FILE,
        lambda root, k="novo.mp3": userdata.confirm_audio(root, k, "sig-" + k),
        lambda root: userdata.audio_confirmed(root),
        b'["nao","e","dict"]',
    ),
}
EMPTY_VIEW = {"stats": {"plays": {}, "recent": []}, "favorites": [], "audio_ok": {}}

BAD_CONTENT = {
    "nao_utf8": b"\xff\xfe\x00[\x80broken",
    "json_invalido": b'{"plays": [1, 2',
    "vazio": b"",
    "aninhado_demais": b"[" * 200000 + b"]" * 200000,
}


@pytest.fixture(params=sorted(CASES))
def case(request):
    file, write, read, wrong = CASES[request.param]
    return request.param, file, write, read, wrong


def _deny_reads(monkeypatch, file: str, exc: OSError) -> None:
    real_open = pathlib.Path.open

    def fake_open(self, mode="r", *a, **kw):
        if self.name == file and "r" in mode and "+" not in mode:
            raise exc
        return real_open(self, mode, *a, **kw)

    monkeypatch.setattr(pathlib.Path, "open", fake_open)


def test_missing_file_counts_as_empty_and_first_write_creates_it(tmp_path, case):
    name, file, write, read, _ = case
    assert read(tmp_path) == EMPTY_VIEW[name]
    write(tmp_path)
    assert (tmp_path / file).is_file()


@pytest.mark.parametrize("kind", sorted(BAD_CONTENT))
def test_unreadable_content_refuses_write_and_keeps_bytes(tmp_path, case, kind):
    name, file, write, read, _ = case
    raw = BAD_CONTENT[kind]
    (tmp_path / file).write_bytes(raw)
    assert read(tmp_path) == EMPTY_VIEW[name]  # a leitura não derruba nada
    with pytest.raises(userdata.UserDataError):
        write(tmp_path)
    assert (tmp_path / file).read_bytes() == raw


def test_wrong_format_refuses_write_and_keeps_bytes(tmp_path, case):
    name, file, write, read, wrong = case
    (tmp_path / file).write_bytes(wrong)
    assert read(tmp_path) == EMPTY_VIEW[name]
    with pytest.raises(userdata.UserDataError):
        write(tmp_path)
    assert (tmp_path / file).read_bytes() == wrong


def test_stats_with_wrong_inner_type_refuses_write(tmp_path):
    raw = b'{"plays": [], "recent": []}'
    (tmp_path / userdata.STATS_FILE).write_bytes(raw)
    with pytest.raises(userdata.UserDataError):
        userdata.record_play(tmp_path, "a.mp3")
    assert (tmp_path / userdata.STATS_FILE).read_bytes() == raw


@pytest.mark.parametrize(
    "exc",
    [
        PermissionError(errno.EACCES, "negado"),
        PermissionError(13, "em uso por outro programa", None, 32),
        OSError(errno.EIO, "erro de leitura"),
    ],
    ids=["permissao", "em_uso", "io"],
)
def test_read_denied_refuses_write_and_recovers_when_readable(tmp_path, monkeypatch, case, exc):
    name, file, write, read, _ = case
    write(tmp_path, "antigo.mp3")  # um arquivo válido, com dados
    path = tmp_path / file
    before = path.read_bytes()
    with monkeypatch.context() as m:
        _deny_reads(m, file, exc)
        assert read(tmp_path) == EMPTY_VIEW[name]
        with pytest.raises(userdata.UserDataError) as info:
            write(tmp_path, "novo.mp3")
        assert str(tmp_path) not in str(info.value) and file not in str(info.value)
    assert path.read_bytes() == before
    write(tmp_path, "novo.mp3")  # depois que o arquivo volta a abrir, tentar de novo funciona
    assert b"antigo.mp3" in path.read_bytes() and b"novo.mp3" in path.read_bytes()


def test_replace_failure_keeps_old_file_and_next_try_works(tmp_path, monkeypatch, case):
    _name, file, write, _read, _ = case
    write(tmp_path, "antigo.mp3")
    path = tmp_path / file
    before = path.read_bytes()
    real_replace = library.os.replace

    def broken(src, dst):
        raise PermissionError(errno.EACCES, "negado")

    monkeypatch.setattr(library.os, "replace", broken)
    with pytest.raises(userdata.UserDataError) as info:
        write(tmp_path, "novo.mp3")
    assert str(tmp_path) not in str(info.value)
    assert path.read_bytes() == before
    monkeypatch.setattr(library.os, "replace", real_replace)
    write(tmp_path, "novo.mp3")
    assert b"antigo.mp3" in path.read_bytes() and b"novo.mp3" in path.read_bytes()


def test_concurrent_writes_lose_nothing(tmp_path):
    errors: list[BaseException] = []

    def work(i: int) -> None:
        try:
            userdata.record_play(tmp_path, f"{i}.mp3")
            userdata.set_favorite(tmp_path, f"{i}.mp3", True)
            userdata.confirm_audio(tmp_path, f"{i}.mp3", f"s{i}")
        except BaseException as e:
            errors.append(e)

    threads = [threading.Thread(target=work, args=(i,)) for i in range(24)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert not errors
    assert len(userdata.stats(tmp_path)["plays"]) == 24
    assert len(userdata.favorites(tmp_path)) == 24
    assert len(userdata.audio_confirmed(tmp_path)) == 24


def test_same_track_played_concurrently_counts_every_play(tmp_path):
    threads = [threading.Thread(target=userdata.record_play, args=(tmp_path, "a.mp3")) for _ in range(30)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert userdata.stats(tmp_path)["plays"]["a.mp3"]["count"] == 30


# ───────────── pela API: erro claro em vez de 500, e nada apagado ─────────────


def test_api_reads_survive_corrupt_files_and_writes_say_why(tmp_path):
    c, m = client(tmp_path)
    mp3(library.all_songs_dir(m.out_root) / "A - Um.mp3", "Um", "A")
    sid = {s["file"]: s["id"] for s in c.get("/api/library").json()["songs"]}["A - Um.mp3"]
    bad = b"\xff{ruim"
    for file in (userdata.STATS_FILE, userdata.FAVORITES_FILE, userdata.AUDIO_OK_FILE):
        (m.out_root / file).write_bytes(bad)
    assert c.get("/api/library").json()["favorites"] == []
    assert c.get("/api/library/stats").status_code == 200
    calls = [
        c.put(f"/api/library/favorites/{sid}", headers=SAME_ORIGIN),
        c.delete(f"/api/library/favorites/{sid}", headers=SAME_ORIGIN),
        c.post("/api/library/played", json={"id": sid}, headers=SAME_ORIGIN),
        c.post(f"/api/library/song/{sid}/audio/confirm", headers=SAME_ORIGIN),
    ]
    for r in calls:
        assert r.status_code == 503, r.text
        body = r.json()
        assert body["code"] == "userdata_unavailable"
        assert str(tmp_path) not in body["detail"] and ".trackport" not in body["detail"]
    for file in (userdata.STATS_FILE, userdata.FAVORITES_FILE, userdata.AUDIO_OK_FILE):
        assert (m.out_root / file).read_bytes() == bad


def test_symlink_is_not_followed_when_reading(tmp_path):
    target = tmp_path / "alvo.json"
    target.write_text('["x.mp3"]', encoding="utf-8")
    root = tmp_path / "root"
    root.mkdir()
    try:
        (root / userdata.FAVORITES_FILE).symlink_to(target)
    except OSError:
        pytest.skip("sem permissão para criar link simbólico")
    assert userdata.favorites(root) == []
    with pytest.raises(userdata.UserDataError):
        userdata.set_favorite(root, "y.mp3", True)
    assert (root / userdata.FAVORITES_FILE).is_symlink()  # o link não é trocado por um arquivo novo
    assert target.read_text(encoding="utf-8") == '["x.mp3"]'


@pytest.mark.parametrize(
    ("file", "before", "write"),
    [
        (userdata.FAVORITES_FILE, b'["x.mp3"]', lambda r: userdata.set_favorite(r, "y.mp3", True)),
        (userdata.STATS_FILE, b'{"recent": ["x.mp3"]}', lambda r: userdata.record_play(r, "y.mp3")),
        (userdata.AUDIO_OK_FILE, b'{"x.mp3": "a"}', lambda r: userdata.confirm_audio(r, "y.mp3", "b")),
    ],
)
def test_a_link_is_never_replaced_by_a_write(tmp_path, monkeypatch, file, before, write):
    """O mesmo caso sem criar um link de verdade, que no Windows pede privilégio."""
    path = tmp_path / file
    path.write_bytes(before)
    real = pathlib.Path.is_symlink
    monkeypatch.setattr(pathlib.Path, "is_symlink", lambda self: self == path or real(self))
    with pytest.raises(userdata.UserDataError):
        write(tmp_path)
    assert path.read_bytes() == before


def test_favorite_names_says_when_the_file_cannot_be_read(tmp_path):
    # quem precisa decidir o que pode sair da biblioteca não pode tratar "não li" como "nenhuma favorita"
    assert userdata.favorite_names(tmp_path) == []
    userdata.set_favorite(tmp_path, "a.mp3", True)
    assert userdata.favorite_names(tmp_path) == ["a.mp3"]
    (tmp_path / userdata.FAVORITES_FILE).write_bytes(b"{quebrado")
    with pytest.raises(userdata.UserDataError):
        userdata.favorite_names(tmp_path)
    assert userdata.favorites(tmp_path) == []  # a tela continua sem erro
