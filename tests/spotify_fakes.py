"""Peças de mentira para testar a leitura da lista colada sem rede e sem esperar de verdade."""

from __future__ import annotations

import threading
import time

import requests

from trackport.models import Track
from trackport.sources.spotify_reader import ListReader, ReadLimits


def sid(n: int) -> str:
    """Um id de 22 caracteres inventado."""
    return f"{n:022d}"


def track_of(s: str, duration: int = 100) -> Track:
    """A música de um id, como `read_track` a devolve (com a origem)."""
    n = int(s)
    return Track(
        f"Música {n}", [f"Artista {n}"], duration=duration, spotify_id=s, source="spotify", source_id=s
    )


class Clock:
    """Relógio de mentira: dormir só avança o tempo, sem esperar."""

    def __init__(self) -> None:
        self.now = 1000.0
        self.sleeps: list[float] = []
        self._lock = threading.Lock()

    def monotonic(self) -> float:
        with self._lock:
            return self.now

    def sleep(self, seconds: float) -> None:
        with self._lock:
            self.sleeps.append(seconds)
            self.now += seconds
        time.sleep(0)  # deixa as outras leituras andarem


class Ctl:
    """O controle de um job: cancelar, pausar e continuar, como o JobManager faz."""

    def __init__(self) -> None:
        self.cancelled = False
        self.paused = False
        self.resumed = threading.Event()
        self.resumed.set()

    def interrupted(self) -> bool:
        return self.cancelled or self.paused

    def pause(self) -> None:
        self.paused = True
        self.resumed.clear()

    def resume(self) -> None:
        self.paused = False
        self.resumed.set()

    def cancel(self) -> None:
        self.cancelled = True
        self.resumed.set()


def http_error(status: int, retry_after: str | None = None) -> requests.HTTPError:
    response = requests.Response()
    response.status_code = status
    if retry_after is not None:
        response.headers["Retry-After"] = retry_after
    return requests.HTTPError(f"{status}", response=response)


class FakeSpotify:
    """A página pública de mentira: cada id tem uma fila de respostas (uma por tentativa)."""

    def __init__(self, clock: Clock | None = None) -> None:
        self.script: dict[str, list] = {}
        self.calls: list[str] = []
        self.times: list[float] = []
        self.clock = clock
        self.lock = threading.Lock()
        self.on_call = None  # chamado com o id, fora da trava (para segurar uma leitura)
        self.tracks: dict[str, Track] = {}  # a música de um id, se não for a padrão

    def __call__(self, s: str):
        with self.lock:
            self.calls.append(s)
            if self.clock:
                self.times.append(self.clock.monotonic())
            steps = self.script.get(s)
            step = steps.pop(0) if steps and len(steps) > 1 else (steps[0] if steps else None)
        if self.on_call:
            self.on_call(s)
        if isinstance(step, BaseException):
            raise step
        if step == "no_track":
            return None
        return self.tracks.get(s) or track_of(s)


def make_reader(cache, fake: FakeSpotify, clock: Clock, **kw) -> ListReader:
    limits = ReadLimits(clock=clock.monotonic, poll=kw.pop("poll", 0.01))
    return ListReader(cache, fake, limits=limits, sleep=clock.sleep, wall=lambda: 1_000_000.0, **kw)
