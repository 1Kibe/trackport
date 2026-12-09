"""O ffmpeg da medição de volume roda sem abrir janela de terminal no app do Windows."""

from __future__ import annotations

import subprocess
import sys

from trackport import loudness


def test_measure_never_opens_a_terminal_window(monkeypatch, tmp_path):
    calls = []

    def run(cmd, **kw):
        calls.append(kw)
        return subprocess.CompletedProcess(cmd, 1, "", "")

    monkeypatch.setattr(loudness.subprocess, "run", run)
    assert loudness.measure(tmp_path / "a.mp3") is None
    assert calls, "o ffmpeg não foi chamado"
    if sys.platform == "win32":
        assert calls[0]["creationflags"] == subprocess.CREATE_NO_WINDOW
    else:
        assert "creationflags" not in calls[0]
