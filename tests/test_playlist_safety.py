"""Os arquivos da playlist (.m3u8 e .trackport.json): nada do que não deu para ler ou entender se perde."""

from __future__ import annotations

import os
import tempfile

import pytest

from trackport import library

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
