"""Vagas de download e travas de música pegas juntas (sem rede)."""

from __future__ import annotations

import threading
import time

import pytest

from trackport import slots, songlock
from trackport.downloader import Cancelled
from trackport.slots import DownloadSlots


def wait(pred, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.005)
    return False


def start(target, *args, **kw):
    t = threading.Thread(target=target, args=args, kwargs=kw, daemon=True)
    t.start()
    return t


# ───────────── vagas ─────────────


def test_never_more_than_the_limit_at_once():
    slots = DownloadSlots(3)
    lock = threading.Lock()
    now, peak = [0], [0]

    def work():
        slots.acquire("playlist")
        with lock:
            now[0] += 1
            peak[0] = max(peak[0], now[0])
        time.sleep(0.01)
        with lock:
            now[0] -= 1
        slots.release()

    threads = [start(work) for _ in range(12)]
    for t in threads:
        t.join(10)
    assert peak[0] == 3 and slots.in_use == 0 and slots.limit == 3


def test_turn_alternates_between_kinds_and_otherwise_follows_arrival():
    slots = DownloadSlots(1)
    slots.acquire("playlist")  # o último a receber vaga foi "playlist"
    order, done = [], threading.Event()

    def work(kind, label):
        slots.acquire(kind)
        order.append(label)
        slots.release()

    threads = []
    for kind, label in (("playlist", "P1"), ("playlist", "P2"), ("review", "R1"), ("review", "R2")):
        threads.append(start(work, kind, label))
        assert wait(lambda: slots.waiting == len(threads))
    slots.release()
    for t in threads:
        t.join(5)
    done.set()
    # P1 chegou primeiro, mas a vez é do outro tipo; depois alterna; no fim, só sobra um tipo
    assert order == ["R1", "P1", "R2", "P2"]


def test_a_waiter_that_cancels_leaves_the_queue_and_keeps_the_slot_count():
    slots = DownloadSlots(1)
    slots.acquire("playlist")
    stop = threading.Event()
    seen = []

    def work():
        try:
            slots.acquire("review", stop.is_set, poll=0.01)
        except Cancelled:
            seen.append("cancelled")

    t = start(work)
    assert wait(lambda: slots.waiting == 1)
    stop.set()
    t.join(5)
    assert seen == ["cancelled"] and slots.waiting == 0 and slots.in_use == 1
    slots.release()
    slots.acquire("playlist")  # a vaga continua inteira
    assert slots.in_use == 1


def test_waiting_for_a_slot_is_not_a_busy_loop():
    slots = DownloadSlots(1)
    slots.acquire("playlist")
    stop, calls, seen = threading.Event(), [], []

    def cancelled():
        calls.append(1)
        return stop.is_set()

    def work():
        try:
            slots.acquire("review", cancelled, 0.05)
        except Cancelled:
            seen.append("cancelled")

    t = start(work)
    assert wait(lambda: slots.waiting == 1)
    time.sleep(0.4)
    assert len(calls) <= 15  # uma olhada a cada 0.05 s, não um laço
    stop.set()
    t.join(5)
    assert seen == ["cancelled"]


def test_release_wakes_the_waiter_without_waiting_for_the_poll():
    slots = DownloadSlots(1)
    slots.acquire("playlist")
    got = threading.Event()

    def work():
        slots.acquire("review", poll=30)
        got.set()

    start(work)
    assert wait(lambda: slots.waiting == 1)
    slots.release()
    assert got.wait(2)


# ───────────── vaga e travas juntas ─────────────


def test_hold_all_takes_every_key_and_the_slot_and_cleans_up():
    slots = DownloadSlots(2)
    with songlock.hold_all(["a", "b"], slots=slots, kind="review"):
        assert songlock.users("a") == songlock.users("b") == 1 and slots.in_use == 1
        with pytest.raises(songlock.Busy), songlock.hold_all(["b"], wait=False):
            pass
    assert songlock.users("a") == songlock.users("b") == 0 and slots.in_use == 0


def test_hold_all_busy_gives_back_the_slot_and_the_locks_it_got():
    slots = DownloadSlots(1)
    with songlock.hold("b"):
        with pytest.raises(songlock.Busy) as e, songlock.hold_all(["a", "b"], slots=slots, wait=False):
            pass
        assert e.value.key == "b"
        assert slots.in_use == 0
        assert songlock.users("a") == 0  # a que já tinha pegado foi solta e a entrada sumiu
        with songlock.hold_all(["a"], wait=False):  # e está livre para outro
            pass
    assert songlock.users("b") == 0


def test_hold_all_waits_for_a_release_without_holding_the_slot():
    slots = DownloadSlots(1)
    entered = threading.Event()

    def work():
        with songlock.hold_all(["k"], slots=slots, kind="review", poll=30):
            entered.set()

    with songlock.hold("k"):
        t = start(work)
        assert wait(lambda: songlock.users("k") == 2)
        time.sleep(0.1)
        assert not entered.is_set()
        assert slots.in_use == 0  # esperando a trava, a vaga está livre para outro
        slots.acquire("playlist")
        slots.release()
    assert entered.wait(2)  # a soltura de `hold` acorda quem espera, sem esperar o poll
    t.join(5)
    assert songlock.users("k") == 0 and slots.in_use == 0


def test_hold_all_waiting_for_a_slot_holds_no_lock():
    slots = DownloadSlots(1)
    slots.acquire("playlist")
    entered = threading.Event()

    def work():
        with songlock.hold_all(["k"], slots=slots, kind="review", poll=0.01):
            entered.set()

    t = start(work)
    assert wait(lambda: slots.waiting == 1)
    with songlock.hold_all(["k"], wait=False):  # ninguém espera vaga com a trava presa
        pass
    assert not entered.is_set()
    slots.release()
    assert entered.wait(2)
    t.join(5)
    assert songlock.users("k") == 0 and slots.in_use == 0


def test_hold_all_cancel_while_waiting_for_the_lock_cleans_everything():
    slots = DownloadSlots(1)
    stop = threading.Event()
    seen = []

    def work():
        try:
            with songlock.hold_all(["k"], slots=slots, should_cancel=stop.is_set, poll=0.01):
                seen.append("entrou")
        except Cancelled:
            seen.append("cancelled")

    with songlock.hold("k"):
        t = start(work)
        assert wait(lambda: songlock.users("k") == 2)
        stop.set()
        t.join(5)
        assert seen == ["cancelled"]
        assert songlock.users("k") == 1 and slots.in_use == 0 and slots.waiting == 0
    assert songlock.users("k") == 0


def test_hold_all_waiting_for_the_lock_is_not_a_busy_loop():
    stop, calls, seen = threading.Event(), [], []

    def cancelled():
        calls.append(1)
        return stop.is_set()

    def work():
        try:
            with songlock.hold_all(["k"], should_cancel=cancelled, poll=0.05):
                seen.append("entrou")
        except Cancelled:
            seen.append("cancelled")

    with songlock.hold("k"):
        t = start(work)
        assert wait(lambda: songlock.users("k") == 2)
        time.sleep(0.4)
        assert len(calls) <= 15
        stop.set()
        t.join(5)
    assert seen == ["cancelled"]


def test_hold_all_ordered_keys_from_two_threads_never_deadlock():
    done = []

    def work(keys):
        for _ in range(30):
            with songlock.hold_all(keys, poll=0.01):
                pass
        done.append(1)

    a = start(work, ["x", "y"])
    b = start(work, ["y", "x"])  # ordem contrária: sem esperar com uma trava na mão, não trava
    a.join(10)
    b.join(10)
    assert len(done) == 2 and songlock.users("x") == songlock.users("y") == 0


@pytest.mark.parametrize("cpus,workers", [(None, 4), (2, 4), (8, 4), (12, 6), (16, 8), (22, 8), (64, 8)])
def test_default_workers_follows_the_processor_between_4_and_8(monkeypatch, cpus, workers):
    monkeypatch.setattr(slots.os, "cpu_count", lambda: cpus)
    assert slots.default_workers() == workers
