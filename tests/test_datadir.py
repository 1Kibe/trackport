from __future__ import annotations

from pathlib import Path

import pytest

from trackport import datadir


def test_data_dir_follows_env(monkeypatch, tmp_path):
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path / "x"))
    assert datadir.data_dir() == tmp_path / "x"


def test_data_dir_default_is_home_cache(monkeypatch):
    monkeypatch.delenv("TRACKPORT_CACHE", raising=False)
    assert datadir.data_dir() == Path.home() / ".cache" / "trackport"


def test_write_private_json_roundtrip(tmp_path):
    f = tmp_path / "a" / "s.json"
    datadir.write_private_json(f, {"a": 1})
    assert f.read_text(encoding="utf-8") == '{"a": 1}'


def test_removes_both_old_spotify_files(tmp_path):
    (tmp_path / "spotify_app.json").write_text("x")
    (tmp_path / "spotify_token.json").write_text("y")
    datadir.remove_old_spotify_files(tmp_path)
    assert not (tmp_path / "spotify_app.json").exists()
    assert not (tmp_path / "spotify_token.json").exists()


def test_other_files_untouched(tmp_path):
    for name in ("settings.json", "spotify_app.json.bak", "Spotify_App.json2", "outro.json"):
        (tmp_path / name).write_text("keep")
    (tmp_path / "spotify_token.json").write_text("y")
    datadir.remove_old_spotify_files(tmp_path)
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted(
        ["settings.json", "spotify_app.json.bak", "Spotify_App.json2", "outro.json"]
    )


def test_symlink_removed_but_target_kept(tmp_path):
    target = tmp_path / "alvo.json"
    target.write_text("precioso")
    link = tmp_path / "spotify_token.json"
    try:
        link.symlink_to(target)
    except (OSError, NotImplementedError):
        pytest.skip("sem permissão para criar symlink")
    datadir.remove_old_spotify_files(tmp_path)
    assert not link.is_symlink() and not link.exists()
    assert target.read_text() == "precioso"


def test_directory_with_same_name_untouched(tmp_path):
    d = tmp_path / "spotify_app.json"
    d.mkdir()
    (d / "dentro.txt").write_text("keep")
    datadir.remove_old_spotify_files(tmp_path)
    assert (d / "dentro.txt").read_text() == "keep"


def test_missing_folder_is_fine(tmp_path):
    datadir.remove_old_spotify_files(tmp_path / "nao-existe")


def test_never_reads_contents(tmp_path, monkeypatch):
    (tmp_path / "spotify_app.json").write_text("segredo")

    def boom(*a, **k):
        raise AssertionError("não deve ler")

    monkeypatch.setattr(Path, "read_text", boom)
    monkeypatch.setattr(Path, "read_bytes", boom)
    datadir.remove_old_spotify_files(tmp_path)
    assert not (tmp_path / "spotify_app.json").exists()


def test_default_folder_uses_data_dir(monkeypatch, tmp_path):
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path))
    (tmp_path / "spotify_token.json").write_text("y")
    datadir.remove_old_spotify_files()
    assert not (tmp_path / "spotify_token.json").exists()
