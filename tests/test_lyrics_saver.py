"""Letras guardadas em segundo plano para tocar sem internet (lyrics_saver.py)."""

from __future__ import annotations

import json
import threading

from trackport.lyrics import SourceError
from trackport.lyrics_saver import MAX_FAILURES, RETRY_MISSING, LyricsSaver, Pending


def items(*keys: str) -> list[Pending]:
    return [Pending(k, f"id-{k}") for k in keys]


def saver(tmp_path, pending, fetch, clock=lambda: 1000.0, **kw) -> LyricsSaver:
    kw = {"start_delay": 0, "debounce": 0, "pause": 0, **kw}
    return LyricsSaver(pending, fetch, store=tmp_path / "sem.json", clock=clock, **kw)


def test_sweep_asks_each_song_in_order(tmp_path):
    asked = []

    def fetch(sid):
        asked.append(sid)
        return True

    assert saver(tmp_path, lambda: items("a", "b"), fetch).sweep() == 2
    assert asked == ["id-a", "id-b"]
    assert not (tmp_path / "sem.json").exists()  # nada a anotar


def test_sweep_stops_when_the_sources_do_not_answer(tmp_path):
    asked = []

    def offline(sid):
        asked.append(sid)
        raise SourceError("sem internet")

    s = saver(tmp_path, lambda: items(*"abcdef"), offline)
    assert s.sweep() == 0
    assert len(asked) == MAX_FAILURES  # sem internet: para e fica para a próxima rodada


def test_one_failing_song_does_not_stop_the_others(tmp_path):
    def fetch(sid):
        if sid == "id-a":
            raise SourceError("só esta")
        if sid == "id-b":
            raise ValueError("estranho")
        return True

    assert saver(tmp_path, lambda: items("a", "b", "c", "d"), fetch).sweep() == 2


def test_missing_lyrics_wait_before_asking_again(tmp_path):
    now = [1000.0]
    asked = []

    def fetch(sid):
        asked.append(sid)
        return False  # nenhuma fonte tem

    s = saver(tmp_path, lambda: items("a"), fetch, clock=lambda: now[0])
    s.sweep()
    assert json.loads((tmp_path / "sem.json").read_text(encoding="utf-8")) == {"a": 1000.0}
    s.sweep()
    assert asked == ["id-a"]  # anotada: não pergunta de novo logo
    now[0] += RETRY_MISSING + 1
    s.sweep()
    assert asked == ["id-a", "id-a"]


def test_note_forgets_songs_that_got_lyrics_or_left(tmp_path):
    old = 1000.0 - RETRY_MISSING - 1
    note = {"saiu": 1.0, "recente": 999.0, "achou": old}
    (tmp_path / "sem.json").write_text(json.dumps(note), encoding="utf-8")
    s = saver(tmp_path, lambda: items("recente", "achou"), lambda sid: True)
    assert s.sweep() == 1  # "recente" espera; "achou" foi perguntada de novo e agora tem letra
    assert json.loads((tmp_path / "sem.json").read_text(encoding="utf-8")) == {"recente": 999.0}


def test_interrupted_sweep_keeps_the_note(tmp_path):
    (tmp_path / "sem.json").write_text(json.dumps({"saiu": 1.0}), encoding="utf-8")

    def offline(sid):
        raise SourceError("sem internet")

    saver(tmp_path, lambda: items("a", "b", "c"), offline).sweep()
    assert json.loads((tmp_path / "sem.json").read_text(encoding="utf-8")) == {"saiu": 1.0}


def test_broken_note_is_ignored(tmp_path):
    (tmp_path / "sem.json").write_text('{"a": "ontem", "b": true, "c": 5}', encoding="utf-8")
    asked = []
    s = saver(tmp_path, lambda: items("a", "b", "c"), lambda sid: asked.append(sid) or True)
    s.sweep()
    assert asked == ["id-a", "id-b"]  # "c" foi anotada há pouco; as outras entradas não valem
    (tmp_path / "sem.json").write_text("não é json", encoding="utf-8")
    assert s.sweep() == 3


def test_background_runs_on_start_and_after_a_download(tmp_path):
    rounds = []
    ran = threading.Semaphore(0)

    def pending():
        rounds.append(1)
        ran.release()
        return []

    s = saver(tmp_path, pending, lambda sid: True, interval=3600)
    s.start()
    try:
        assert ran.acquire(timeout=5)  # a rodada da abertura
        s.kick()  # um download terminou
        assert ran.acquire(timeout=5)
    finally:
        s.close()
    assert len(rounds) == 2
