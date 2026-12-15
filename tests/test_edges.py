"""Onde o som de cada música começa e termina, para o crossfade não misturar a próxima com silêncio."""

from __future__ import annotations

import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from trackport import edges

needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="sem ffmpeg")


def _mp3(path: Path, lead: float, tone: float, trail: float) -> Path:
    """MP3 de verdade: `lead` s mudo, `tone` s de seno, `trail` s mudo."""
    graph = (
        f"anullsrc=r=44100:cl=stereo:d={lead}[a];"
        f"sine=frequency=440:sample_rate=44100:duration={tone},aformat=channel_layouts=stereo[b];"
        f"anullsrc=r=44100:cl=stereo:d={trail}[c];"
        "[a][b][c]concat=n=3:v=0:a=1[out]"
    )
    subprocess.run(
        ["ffmpeg", "-v", "error", "-filter_complex", graph, "-map", "[out]", "-b:a", "128k", str(path)],
        check=True,
    )
    return path


@needs_ffmpeg
def test_finds_silence_at_both_ends(tmp_path):
    found = edges.measure_edges(_mp3(tmp_path / "a.mp3", 0.8, 3.0, 4.0), None)
    assert found is not None
    assert found.head == pytest.approx(0.8, abs=0.3)
    assert found.tail == pytest.approx(4.0, abs=0.3)


@needs_ffmpeg
def test_no_silence_means_zero(tmp_path):
    found = edges.measure_edges(_mp3(tmp_path / "a.mp3", 0.01, 5.0, 0.01), None)
    assert found is not None
    assert found.head == pytest.approx(0.0, abs=0.3)
    assert found.tail == pytest.approx(0.0, abs=0.3)


@needs_ffmpeg
def test_known_gain_sets_the_threshold(tmp_path):
    # seno em ~-3 LUFS: com ganho de -15 dB o limiar fica em -18+15-30 = -33, abaixo do seno
    found = edges.measure_edges(_mp3(tmp_path / "a.mp3", 0.5, 3.0, 2.0), -15.0)
    assert found is not None
    assert found.tail == pytest.approx(2.0, abs=0.3)


@needs_ffmpeg
def test_all_silent_is_unknown(tmp_path):
    path = tmp_path / "a.mp3"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=5", str(path)],
        check=True,
    )
    assert edges.measure_edges(path, None) is None


def test_ffmpeg_failure_is_unknown_and_hidden(monkeypatch, tmp_path):
    calls = []

    def run(cmd, **kw):
        calls.append(kw)
        return subprocess.CompletedProcess(cmd, 1, "", "")

    monkeypatch.setattr(edges.subprocess, "run", run)
    assert edges.measure_edges(tmp_path / "a.mp3", None) is None
    assert calls, "o ffmpeg não foi chamado"
    if sys.platform == "win32":
        assert calls[0]["creationflags"] == subprocess.CREATE_NO_WINDOW


def test_missing_ffmpeg_is_unknown(monkeypatch, tmp_path):
    def run(cmd, **kw):
        raise FileNotFoundError("ffmpeg")

    monkeypatch.setattr(edges.subprocess, "run", run)
    assert edges.measure_edges(tmp_path / "a.mp3", None) is None


def test_cache_measures_each_song_once(monkeypatch, tmp_path):
    path = tmp_path / "a.mp3"
    path.write_bytes(b"x")
    seen = []

    def measure(p, gain):
        seen.append(p)
        return edges.Edges(0.5, 3.0)

    monkeypatch.setattr(edges, "measure_edges", measure)
    cache = edges.EdgeCache()
    assert cache.get("a" * 16, path, None) == edges.Edges(0.5, 3.0)
    assert cache.get("a" * 16, path, None) == edges.Edges(0.5, 3.0)
    assert len(seen) == 1


def test_changed_file_is_measured_again(monkeypatch, tmp_path):
    path = tmp_path / "a.mp3"
    path.write_bytes(b"x")
    seen = []
    monkeypatch.setattr(edges, "measure_edges", lambda p, g: seen.append(p) or edges.Edges(0.0, 1.0))
    cache = edges.EdgeCache()
    cache.get("a" * 16, path, None)
    path.write_bytes(b"outro audio")
    cache.get("a" * 16, path, None)
    assert len(seen) == 2


def test_unknown_result_is_kept_too(monkeypatch, tmp_path):
    # sem som achado (ou ffmpeg falhou) não mede de novo a cada pedido
    path = tmp_path / "a.mp3"
    path.write_bytes(b"x")
    seen = []
    monkeypatch.setattr(edges, "measure_edges", lambda p, g: seen.append(p))
    cache = edges.EdgeCache()
    assert cache.get("a" * 16, path, None) is None
    assert cache.get("a" * 16, path, None) is None
    assert len(seen) == 1


def test_one_measurement_at_a_time(monkeypatch, tmp_path):
    # várias músicas pedidas juntas (troca rápida): o ffmpeg nunca roda duas vezes ao mesmo tempo
    running = []
    peak = []

    def measure(p, gain):
        running.append(p)
        peak.append(len(running))
        time.sleep(0.05)
        running.remove(p)
        return edges.Edges(0.0, 1.0)

    monkeypatch.setattr(edges, "measure_edges", measure)
    # 5 pedidos (4 músicas + a repetida): com o limite de fila de verdade (4), a repetida às vezes entra
    # antes da quarta música, que volta sem medição, como manda o limite (o limite tem teste próprio, em
    # test_too_many_waiting_get_nothing_now_and_are_not_kept)
    monkeypatch.setattr(edges, "MAX_WAITING", 10)
    cache = edges.EdgeCache()
    paths = []
    for i in range(4):
        p = tmp_path / f"{i}.mp3"
        p.write_bytes(b"x")
        paths.append(p)
    threads = [threading.Thread(target=cache.get, args=(f"{i:016x}", p, None)) for i, p in enumerate(paths)]
    threads += [threading.Thread(target=cache.get, args=(f"{0:016x}", paths[0], None))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert max(peak) == 1
    assert len(peak) == 4  # a mesma música pedida duas vezes mediu uma vez só


def test_vanished_file_is_unknown(tmp_path):
    cache = edges.EdgeCache()
    assert cache.get("a" * 16, tmp_path / "sumiu.mp3", None) is None


def test_too_many_waiting_get_nothing_now_and_are_not_kept(monkeypatch, tmp_path):
    # pedidos em massa (ids diferentes) não ocupam as threads do servidor esperando a vez
    gate = threading.Event()
    measured = []

    def measure(p, gain):
        measured.append(p.name)
        gate.wait(5)
        return edges.Edges(0.0, 1.0)

    monkeypatch.setattr(edges, "measure_edges", measure)
    cache = edges.EdgeCache()
    paths = []
    for i in range(edges.MAX_WAITING + 2):
        p = tmp_path / f"{i}.mp3"
        p.write_bytes(b"x")
        paths.append(p)
    results = {}

    def ask(i):
        results[i] = cache.get(f"{i:016x}", paths[i], None)

    threads = [threading.Thread(target=ask, args=(i,)) for i in range(len(paths))]
    for t in threads[: edges.MAX_WAITING]:
        t.start()
    time.sleep(0.2)
    started = time.monotonic()
    for t in threads[edges.MAX_WAITING :]:
        t.start()
        t.join(1)
    assert time.monotonic() - started < 0.5  # os que passaram do limite voltaram na hora
    assert all(results[i] is None for i in range(edges.MAX_WAITING, len(paths)))
    gate.set()
    for t in threads:
        t.join()
    assert len(measured) == edges.MAX_WAITING
    # quem ficou sem medição pode pedir de novo depois
    assert cache.get(f"{edges.MAX_WAITING:016x}", paths[edges.MAX_WAITING], None) == edges.Edges(0.0, 1.0)
