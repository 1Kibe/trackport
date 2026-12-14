"""O contador de downloads do README (.github/contagem/contar.py)."""

import importlib.util
import io
import json
import sys
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[1] / ".github/contagem"
spec = importlib.util.spec_from_file_location("contar", FOLDER / "contar.py")
contar = importlib.util.module_from_spec(spec)
sys.modules["contar"] = contar  # o dataclass procura o módulo pelo nome
spec.loader.exec_module(contar)


def release(tag: str, **counts: int) -> dict:
    v = tag.removeprefix("v")
    names = {
        "site_exe": "TrackPort-windows-x64.exe",
        "exe": f"TrackPort-{v}-windows-x64.exe",
        "site_apk": "TrackPort-android.apk",
        "apk": f"TrackPort-{v}-android.apk",
        "apk_hash": f"TrackPort-{v}-android.apk.sha256",
        "wheel": f"trackport-{v}-py3-none-any.whl",
        "sums": "SHA256SUMS.txt",
    }
    assets = [{"name": names[key], "download_count": n} for key, n in counts.items()]
    return {"tag_name": tag, "assets": assets}


def test_each_path_is_told_apart_by_the_file_it_downloads():
    # 9 do site; 10 com a versão no nome, 3 deles com o hash (7 hashes, 4 da instalação de uma linha)
    r = release("v1.2.3", site_exe=9, exe=10, site_apk=6, apk=5, apk_hash=2, wheel=4, sums=7)
    v = contar.count(r, {})
    assert (v.windows_new, v.windows_stores, v.windows_updates) == (9, 7, 3)
    assert (v.android_new, v.android_updates, v.one_line) == (9, 2, 4)
    assert v.total == 9 + 10 + 6 + 5 + 4  # os arquivos de hash não são instalação


def test_own_downloads_are_left_out_and_never_go_below_zero():
    r = release("v1.2.3", site_exe=3, wheel=8, sums=8)
    ours = {"TrackPort-windows-x64.exe": 5, "trackport-1.2.3-py3-none-any.whl": 7, "SHA256SUMS.txt": 7}
    v = contar.count(r, ours)
    assert (v.windows_new, v.one_line, v.windows_updates, v.total) == (0, 1, 0, 1)
    assert v.ours == 3 + 7


def test_no_app_update_before_the_update_button_existed():
    v = contar.count(release("v0.2.0", exe=2, sums=2), {})
    assert (v.windows_updates, v.windows_stores) == (0, 2)
    v = contar.count(release("v0.3.1", apk=2, apk_hash=2), {})
    assert (v.android_updates, v.android_new) == (0, 2)


def test_badge_and_table(monkeypatch, capsys, tmp_path):
    pages = [[release("v9.0.0", site_exe=2)], [release("v8.0.0", site_apk=3), release("nightly", exe=50)]]
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(pages)))
    monkeypatch.setattr(sys, "stdout", out := io.TextIOWrapper(io.BytesIO(), encoding="cp1252"))
    badge = tmp_path / "selos/downloads.json"
    assert contar.main(["--selo", str(badge)]) == 0
    assert json.loads(badge.read_text(encoding="utf-8")) == {
        "schemaVersion": 1,
        "label": "downloads",
        "message": "5",
    }
    out.flush()
    text = out.buffer.getvalue().decode("utf-8")
    assert "**5** no total" in text and "| v9.0.0 | 2 |" in text and "nightly" not in text


def test_own_downloads_file_names_real_assets():
    # um nome errado aqui não daria erro: só deixaria de descontar
    ours = json.loads((FOLDER / "nossos.json").read_text(encoding="utf-8"))
    for tag, files in ours.items():
        version = contar.TAG.fullmatch(tag)[1]
        apk = f"TrackPort-{version}-android.apk"
        known = {contar.WINDOWS, contar.ANDROID, contar.SUMS, apk, f"{apk}.sha256"}
        known |= {f"TrackPort-{version}-windows-x64.exe", f"trackport-{version}-py3-none-any.whl"}
        assert set(files) <= known, tag
        assert all(isinstance(n, int) and n > 0 for n in files.values()), tag
