"""Leitura da lista colada: devagar, respeitando o Spotify, sem esperar de verdade nos testes."""

from __future__ import annotations

import contextlib
import threading
import time
from collections import deque
from datetime import datetime, timezone
from email.utils import format_datetime

import pytest
import requests

from spotify_fakes import Clock, Ctl, FakeSpotify, http_error, make_reader, sid, track_of
from trackport.sources import spotify
from trackport.sources import spotify_reader as sr
from trackport.sources.spotify_cache import FILE_NAME, TrackCache

WAIT = 5.0


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def cache(tmp_path):
    return TrackCache(tmp_path / FILE_NAME)


@pytest.fixture
def fake(clock):
    return FakeSpotify(clock)


def ids(n: int) -> list[str]:
    return [sid(i) for i in range(1, n + 1)]


def reader_threads() -> list[threading.Thread]:
    return [t for t in threading.enumerate() if t.name == "list-read"]


def spawn(fn):
    box: dict = {}

    def run():
        box["result"] = fn()

    th = threading.Thread(target=run, daemon=True)
    th.start()
    return th, box


def finish(th: threading.Thread):
    th.join(WAIT)
    assert not th.is_alive(), "a leitura não terminou"


def until(pred, timeout: float = WAIT) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred():
            return True
        time.sleep(0.002)
    return False


# ───────────── Retry-After ─────────────

NOW = 1_000_000.0


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("3", 3.0),
        (" 7 ", 7.0),
        ("0", 0.0),
        ("60", 60.0),
        ("61", 60.0),
        ("99999999999999999999", 60.0),
        (None, None),
        ("", None),
        ("abc", None),
        ("-5", None),
        ("1.5", None),
        ("1e3", None),
        ("nan", None),
        ("inf", None),
        ("٣", None),  # algarismo que não é ASCII
        ("Wed, 99 Foo 2099 99:99:99 GMT", None),
        (format_datetime(datetime.fromtimestamp(NOW + 12, timezone.utc), usegmt=True), 12.0),
        (format_datetime(datetime.fromtimestamp(NOW + 9999, timezone.utc), usegmt=True), 60.0),
        (format_datetime(datetime.fromtimestamp(NOW - 50, timezone.utc), usegmt=True), 0.0),
    ],
)
def test_retry_after_forms(value, expected):
    assert sr.parse_retry_after(value, NOW) == expected


# ───────────── leitura e cache ─────────────


def test_reads_everything_in_the_original_order_whatever_order_workers_finish(cache, fake, clock):
    first_done = threading.Event()

    def hold(s):
        if s == sid(1):  # a primeira só termina depois de a segunda e a terceira
            assert first_done.wait(WAIT)
        elif s == sid(3):
            first_done.set()

    fake.on_call = hold
    result = make_reader(cache, fake, clock).read(ids(4), Ctl())
    assert [t.spotify_id for t in result.ordered(ids(4))] == ids(4)
    assert result.unread == [] and not result.cancelled and not result.stalled
    assert fake.calls.index(sid(1)) < fake.calls.index(sid(3))


def test_ordered_skips_the_unread():
    result = sr.ReadResult(tracks={sid(2): track_of(sid(2)), sid(1): track_of(sid(1))})
    assert [t.spotify_id for t in result.ordered([sid(1), sid(9), sid(2)])] == [sid(1), sid(2)]


def test_two_at_a_time(cache, fake, clock):
    gate, running, peak = threading.Event(), [0], [0]
    lock = threading.Lock()

    def hold(s):
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        gate.wait(0.05)
        with lock:
            running[0] -= 1

    fake.on_call = hold
    make_reader(cache, fake, clock).read(ids(8), Ctl())
    assert peak[0] == 2


def test_second_reading_makes_zero_requests_and_new_songs_only(cache, fake, clock, tmp_path):
    reader = make_reader(cache, fake, clock)
    reader.read(ids(5), Ctl())
    assert sorted(fake.calls) == ids(5)
    fake.calls.clear()
    again = make_reader(TrackCache(tmp_path / FILE_NAME), fake, clock).read(ids(5), Ctl())
    assert fake.calls == [] and len(again.tracks) == 5
    fake.calls.clear()
    more = make_reader(TrackCache(tmp_path / FILE_NAME), fake, clock).read(ids(7), Ctl())
    assert sorted(fake.calls) == [sid(6), sid(7)] and len(more.tracks) == 7


def test_cache_is_written_on_finish_even_for_a_short_list(cache, fake, clock, tmp_path):
    make_reader(cache, fake, clock).read(ids(3), Ctl())
    assert TrackCache(tmp_path / FILE_NAME).get(sid(2)) is not None


def test_unread_are_not_cached(cache, fake, clock, tmp_path):
    fake.script[sid(2)] = [http_error(404)]
    result = make_reader(cache, fake, clock).read(ids(3), Ctl())
    assert result.unread == [sid(2)]
    assert TrackCache(tmp_path / FILE_NAME).get(sid(2)) is None
    fake.script[sid(2)] = ["ok"]
    fake.calls.clear()
    again = make_reader(TrackCache(tmp_path / FILE_NAME), fake, clock).read(ids(3), Ctl())
    assert fake.calls == [sid(2)] and again.unread == []


@pytest.mark.parametrize(
    "step",
    [
        http_error(404),
        http_error(403),
        http_error(400),
        "no_track",
        ValueError("x"),
        RuntimeError("x"),
        KeyError("x"),
    ],
    ids=["404", "403", "400", "sem música", "ValueError", "RuntimeError", "KeyError"],
)
def test_not_found_or_no_track_is_unread_without_repeating(step, cache, fake, clock):
    fake.script[sid(1)] = [step]
    result = make_reader(cache, fake, clock).read(ids(1), Ctl())
    assert result.unread == [sid(1)] and fake.calls == [sid(1)] and clock.sleeps == []


# ───────────── recusas e pausa compartilhada ─────────────


def test_429_waits_for_retry_after_then_goes_on(cache, fake, clock):
    fake.script[sid(1)] = [http_error(429, "3"), "ok"]
    result = make_reader(cache, fake, clock, workers=1).read(ids(1), Ctl())
    assert result.unread == [] and fake.calls == [sid(1), sid(1)]
    assert fake.times[1] - fake.times[0] >= 3.0


@pytest.mark.parametrize(
    "error",
    [http_error(500), http_error(503), requests.ConnectionError("x"), requests.Timeout("x")],
    ids=["500", "503", "rede", "tempo esgotado"],
)
def test_5xx_and_network_failures_are_retried(error, cache, fake, clock):
    fake.script[sid(1)] = [error, "ok"]
    result = make_reader(cache, fake, clock, workers=1).read(ids(1), Ctl())
    assert result.unread == [] and len(fake.calls) == 2


def test_waits_double_on_each_refusal_and_give_up_after_five_attempts(cache, fake, clock):
    fake.script[sid(1)] = [http_error(429)]  # recusa sempre
    result = make_reader(cache, fake, clock, workers=1).read(ids(1), Ctl())
    assert result.unread == [sid(1)] and len(fake.calls) == 5
    gaps = [b - a for a, b in zip(fake.times, fake.times[1:], strict=False)]
    assert gaps == pytest.approx([1.0, 2.0, 4.0, 8.0], abs=0.02)


def test_wait_is_capped_at_sixty_seconds(cache, fake, clock):
    fake.script[sid(1)] = [http_error(429, "9999"), "ok"]
    make_reader(cache, fake, clock, workers=1).read(ids(1), Ctl())
    assert 60.0 <= fake.times[1] - fake.times[0] < 60.5


def test_a_success_resets_the_doubling(cache, fake, clock):
    fake.script[sid(1)] = [http_error(500), http_error(500), "ok"]  # esperas de 1 s e 2 s
    fake.script[sid(2)] = [http_error(500), "ok"]  # recomeça em 1 s
    make_reader(cache, fake, clock, workers=1).read(ids(2), Ctl())
    t = fake.times
    assert t[4] - t[3] == pytest.approx(1.0, abs=0.02)


def test_the_pause_is_shared_by_both_workers(cache, fake, clock):
    """Quando uma leitura é recusada, a outra também espera: nada sai antes do fim da pausa."""
    refused_at = []

    def first_refusal(s):
        refused_at.append(clock.monotonic())

    fake.script[sid(1)] = [http_error(429, "5"), "ok"]
    fake.on_call = lambda s: first_refusal(s) if s == sid(1) and not refused_at else None
    make_reader(cache, fake, clock).read(ids(6), Ctl())
    after = [t for t in fake.times if t > refused_at[0]]
    assert after and min(after) >= refused_at[0] + 5.0 - 0.001


def test_two_simultaneous_refusals_double_only_once(cache, fake, clock):
    barrier = threading.Barrier(2)
    fake.script[sid(1)] = [http_error(429), "ok"]
    fake.script[sid(2)] = [http_error(429), "ok"]

    def meet(s):
        if len(fake.calls) <= 2:
            barrier.wait(WAIT)  # os dois pedidos estão no ar ao mesmo tempo

    fake.on_call = meet
    make_reader(cache, fake, clock).read(ids(2), Ctl())
    assert clock.sleeps and sum(clock.sleeps) == pytest.approx(1.0, abs=0.05)  # uma pausa, não duas


def test_gives_up_when_the_spotify_keeps_refusing(cache, fake, clock):
    for i in ids(40):
        fake.script[i] = [http_error(429)]
    result = make_reader(cache, fake, clock).read(ids(40), Ctl())
    assert result.stalled and not result.cancelled
    assert result.unread == ids(40) and len(fake.calls) <= (sr.GIVE_UP_AFTER + 2) * sr.MAX_ATTEMPTS


def test_404_in_between_does_not_count_as_a_stall(cache, fake, clock):
    for i in ids(30):
        fake.script[i] = [http_error(404)]
    result = make_reader(cache, fake, clock).read(ids(30), Ctl())
    assert not result.stalled and len(result.unread) == 30 and len(fake.calls) == 30


# ───────────── pausar, cancelar e a vez ─────────────


def test_every_path_stops_its_workers(cache, fake, clock):
    make_reader(cache, fake, clock).read(ids(6), Ctl())
    assert reader_threads() == []
    fake.script = {i: [http_error(429)] for i in ids(30)}
    make_reader(cache, fake, clock).read(ids(30), Ctl())  # desistiu
    assert reader_threads() == []
    ctl = Ctl()
    ctl.cancel()
    make_reader(cache, fake, clock).read(ids(6), ctl)
    assert reader_threads() == []


def test_cancel_during_a_long_backoff_takes_effect_within_a_fifth_of_a_second(cache, tmp_path):
    fake = FakeSpotify()
    fake.script[sid(1)] = [http_error(429, "60")]
    reader = sr.ListReader(TrackCache(tmp_path / FILE_NAME), fake, limits=sr.ReadLimits(), workers=1)
    ctl = Ctl()
    th, box = spawn(lambda: reader.read(ids(2), ctl))
    assert until(lambda: len(fake.calls) >= 1)
    time.sleep(0.05)  # já esperando a pausa
    start = time.monotonic()
    ctl.cancel()
    finish(th)
    assert time.monotonic() - start < 0.5
    assert box["result"].cancelled and reader_threads() == []


def test_pause_during_a_long_backoff_takes_effect_and_frees_the_turn(cache, tmp_path):
    fake = FakeSpotify()
    fake.script[sid(1)] = [http_error(429, "60")]
    limits = sr.ReadLimits()
    reader = sr.ListReader(TrackCache(tmp_path / FILE_NAME), fake, limits=limits, workers=1)
    ctl = Ctl()
    th, box = spawn(lambda: reader.read(ids(2), ctl))
    assert until(lambda: len(fake.calls) >= 1)
    time.sleep(0.05)
    start = time.monotonic()
    ctl.pause()
    assert until(lambda: not limits.turn.busy and reader_threads() == [], 1.0)
    assert time.monotonic() - start < 0.5
    assert th.is_alive()  # pausada, não terminou
    ctl.cancel()
    finish(th)
    assert box["result"].cancelled


def test_a_paused_list_gives_the_turn_to_the_next_one(tmp_path, clock):
    limits = sr.ReadLimits(clock=clock.monotonic, poll=0.01)
    fake_a, fake_b = FakeSpotify(), FakeSpotify()
    started = threading.Event()
    fake_a.on_call = lambda s: started.set()
    gate = threading.Event()
    fake_a_hold = fake_a.on_call

    def hold_first(s):
        fake_a_hold(s)
        if s == sid(1):
            gate.wait(WAIT)

    fake_a.on_call = hold_first
    a = sr.ListReader(TrackCache(tmp_path / "a.json"), fake_a, limits=limits, workers=1, sleep=clock.sleep)
    b = sr.ListReader(TrackCache(tmp_path / "b.json"), fake_b, limits=limits, workers=1, sleep=clock.sleep)
    ctl_a, ctl_b = Ctl(), Ctl()
    th_a, box_a = spawn(lambda: a.read(ids(4), ctl_a))
    assert started.wait(WAIT)
    th_b, box_b = spawn(lambda: b.read(ids(3), ctl_b))
    time.sleep(0.05)
    assert th_b.is_alive() and fake_b.calls == []  # B espera a vez da lista A
    ctl_a.pause()
    gate.set()
    finish(th_b)  # A pausada devolveu a vez: B termina sem esperar A continuar
    assert len(box_b["result"].tracks) == 3 and th_a.is_alive()
    ctl_a.resume()
    finish(th_a)
    assert len(box_a["result"].tracks) == 4  # e A continua depois, do ponto onde parou
    assert sorted(fake_a.calls) == ids(4)  # nenhuma música lida duas vezes


def test_waiting_for_the_turn_can_be_cancelled_or_paused_quickly(tmp_path):
    limits = sr.ReadLimits()
    gate = threading.Event()
    holder = FakeSpotify()
    holder.on_call = lambda s: gate.wait(WAIT)
    a = sr.ListReader(TrackCache(tmp_path / "a.json"), holder, limits=limits, workers=1)
    waiter = FakeSpotify()
    b = sr.ListReader(TrackCache(tmp_path / "b.json"), waiter, limits=limits, workers=1)
    th_a, _ = spawn(lambda: a.read(ids(1), Ctl()))
    assert until(lambda: len(holder.calls) == 1)
    ctl = Ctl()
    th_b, box = spawn(lambda: b.read(ids(3), ctl))
    time.sleep(0.05)
    start = time.monotonic()
    ctl.pause()
    time.sleep(0.3)
    assert th_b.is_alive() and waiter.calls == []  # pausada na fila, sem ler nada
    ctl.resume()
    ctl.cancel()
    finish(th_b)
    assert time.monotonic() - start < 1.0 and box["result"].cancelled and waiter.calls == []
    gate.set()
    finish(th_a)
    assert reader_threads() == [] and not limits.turn.busy


def test_lists_take_turns_in_arrival_order(tmp_path, clock):
    limits = sr.ReadLimits(clock=clock.monotonic, poll=0.01)
    order = []
    gate = threading.Event()
    readers = []
    for name in "abc":
        f = FakeSpotify()
        f.on_call = lambda s, name=name: (order.append(name), gate.wait(0.02)) if s == sid(1) else None
        readers.append(
            (name, sr.ListReader(TrackCache(tmp_path / f"{name}.json"), f, limits=limits, workers=1))
        )
    threads = []
    for _, reader in readers:
        threads.append(spawn(lambda reader=reader: reader.read(ids(1), Ctl()))[0])
        time.sleep(0.03)  # chegam em ordem
    for th in threads:
        finish(th)
    assert order == ["a", "b", "c"]


def test_the_turn_is_shared_by_default_in_the_process():
    a, b = sr.ListReader(None), sr.ListReader(None)  # type: ignore[arg-type]
    assert a.limits is b.limits is sr.PROCESS_LIMITS


# ───────────── progresso ─────────────


def test_progress_counts_up_to_the_total_and_flags_waiting(cache, fake, clock):
    fake.script[sid(2)] = [http_error(404)]
    seen = []
    make_reader(cache, fake, clock).read(ids(5), Ctl(), lambda d, t, w: seen.append((d, t, w)))
    assert seen[-1] == (5, 5, False) and all(t == 5 for _, t, _ in seen)
    done = [d for d, _, _ in seen]
    assert done == sorted(done)


def test_progress_callback_errors_do_not_stop_the_reading(cache, fake, clock):
    def boom(d, t, w):
        raise RuntimeError("x")

    result = make_reader(cache, fake, clock).read(ids(3), Ctl(), boom)
    assert len(result.tracks) == 3 and reader_threads() == []


# ───────────── só o endereço montado com o id ─────────────


def test_only_the_embed_address_built_from_the_id_is_requested(fake_get):
    from trackport.sources.spotify_reader import read_track

    page = (
        '<html><script id="__NEXT_DATA__" type="application/json">'
        '{"props":{"pageProps":{"state":{"data":{"entity":{"type":"track","name":"Música","id":"%s",'
        '"artists":[{"name":"Artista"}],"duration":65000}}}}}}</script></html>'
    )
    from conftest import FakeResponse

    one = sid(7)
    response = FakeResponse()
    response.text = page % one
    calls = fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    got = read_track(one)
    assert (got.title, got.artists, got.duration, got.spotify_id) == ("Música", ["Artista"], 65, one)
    assert [url for url, _ in calls] == [f"https://open.spotify.com/embed/track/{one}"]
    for bad in ("../../etc/passwd", "http://evil.test/", one[:21], one + "a", "a/b", ""):
        with pytest.raises(ValueError):
            read_track(bad)
    assert len(calls) == 1  # um id inválido nem chega à rede


def test_the_origin_is_the_requested_id_whatever_the_page_says(fake_get, cache):
    """A origem (serviço e id) é a do id pedido, na primeira leitura e na leitura pelo cache."""
    from conftest import FakeResponse, next_data_html
    from trackport.sources.spotify_reader import read_track

    one, other = sid(7), sid(8)
    response = FakeResponse()
    entity = {
        "type": "track",
        "name": "Música",
        "id": other,  # a página pode apontar para outra versão da mesma música
        "artists": [{"name": "Artista"}],
        "duration": 65000,
    }
    response.text = next_data_html({"props": {"pageProps": {"state": {"data": {"entity": entity}}}}})
    fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    first = read_track(one)
    assert (first.source, first.source_id, first.spotify_id) == ("spotify", one, one)
    cache.put(one, first)
    cache.flush()
    again = TrackCache(cache.path).get(one)
    assert (again.source, again.source_id, again.spotify_id) == ("spotify", one, one)
    assert "source" not in cache.path.read_text("utf-8")  # o id já está no arquivo: não se repete


def test_a_song_page_with_another_list_never_becomes_the_wrong_song(fake_get, cache):
    """A página de uma música pode trazer outra lista (recomendações, por exemplo): só a entity do tipo
    música vale. Senão, o título errado seria gravado no cache com o id pedido."""
    from conftest import FakeResponse, next_data_html
    from trackport.sources.spotify_reader import read_track

    one = sid(7)
    other_list = [
        {"title": "Errada", "subtitle": "Outro", "uri": f"spotify:track:{sid(8)}", "duration": 1000}
    ]
    entity = {
        "type": "track",
        "name": "Certa",
        "id": one,
        "artists": [{"name": "Artista"}],
        "duration": 65000,
    }
    page = {
        "props": {"pageProps": {"state": {"data": {"entity": entity}}, "related": {"trackList": other_list}}}
    }
    response = FakeResponse()
    response.text = next_data_html(page)
    fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    got = read_track(one)
    assert (got.title, got.artists, got.duration) == ("Certa", ["Artista"], 65)
    cache.put(one, got)
    assert cache.get(one).title == "Certa"
    # a mesma regra para um link de música colado no Início
    assert [t.title for t in spotify.parse_embed(response.text, "track").tracks] == ["Certa"]
    # sem a entity da música, a outra lista não vale como música: a página fica sem música
    page["props"]["pageProps"]["state"]["data"]["entity"] = {"type": "artist", "name": "Alguém"}
    response.text = next_data_html(page)
    assert read_track(one) is None
    # numa playlist, a lista continua valendo mesmo fora da entity (como antes)
    playlist = {
        "props": {
            "pageProps": {
                "state": {"data": {"entity": {"type": "playlist", "name": "P"}}},
                "x": {"trackList": other_list},
            }
        }
    }
    assert [t.title for t in spotify.parse_embed(next_data_html(playlist), "playlist").tracks] == ["Errada"]


def test_read_track_returns_none_for_a_page_without_a_track(fake_get):
    from conftest import FakeResponse, next_data_html

    one = sid(8)
    response = FakeResponse()
    response.text = next_data_html(
        {"props": {"pageProps": {"state": {"data": {"entity": {"type": "track"}}}}}}
    )
    fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    from trackport.sources.spotify_reader import read_track

    assert read_track(one) is None


# ───────────── época da pausa e ordem do progresso ─────────────


def test_a_success_from_an_older_epoch_does_not_reset_the_doubling(cache, fake, clock):
    """Recusa, sucesso de um pedido que saiu antes dela e nova recusa: a segunda pausa é de 2 s."""
    fake.script[sid(1)] = [http_error(429), http_error(429), "ok"]
    reader = make_reader(cache, fake, clock)
    backoff = reader.limits.backoff

    def on_call(s):
        if s == sid(2):  # saiu antes da recusa e só volta depois dela
            assert until(lambda: backoff.epoch >= 1)
        elif fake.calls.count(sid(1)) == 1:  # a primeira recusa só vem com o pedido do sid(2) no ar
            assert until(lambda: sid(2) in fake.calls)
        elif fake.calls.count(sid(1)) == 2:  # a nova recusa só vem depois desse sucesso
            assert until(lambda: cache.get(sid(2)) is not None)

    fake.on_call = on_call
    result = reader.read(ids(2), Ctl())
    assert not result.unread
    t = [when for call, when in zip(fake.calls, fake.times, strict=True) if call == sid(1)]
    assert t[1] - t[0] == pytest.approx(1.0, abs=0.05)
    assert t[2] - t[1] == pytest.approx(2.0, abs=0.05)


class RacyBackoff(sr.Backoff):
    """Segura a primeira leitura logo depois de ela saber que a pausa acabou, antes de pedir."""

    def __init__(self, clock):
        super().__init__(clock)
        self.armed = True
        self.reached = threading.Event()
        self.go = threading.Event()

    def _hold(self):
        if self.armed:
            self.armed = False
            self.reached.set()
            assert self.go.wait(WAIT)

    def state(self):
        value = super().state()
        self._hold()
        return value


def test_a_refusal_between_the_end_of_the_pause_and_the_request_is_not_counted_again(cache, fake, clock):
    fake.script[sid(1)] = [http_error(429), "ok"]
    reader = make_reader(cache, fake, clock, workers=1)
    backoff = reader.limits.backoff = RacyBackoff(clock.monotonic)
    th, box = spawn(lambda: reader.read(ids(1), Ctl()))
    assert backoff.reached.wait(WAIT)  # a leitura viu "sem pausa" e ainda não pediu
    backoff.refused(backoff.epoch, None)  # a outra leitura leva uma recusa agora
    assert backoff.epoch == 1
    backoff.go.set()
    finish(th)
    assert box["result"].tracks and backoff.epoch == 1  # a recusa do pedido antigo não dobra de novo


def test_progress_never_goes_backwards_even_when_threads_swap_places(cache, fake, clock):
    seen: list[int] = []
    entered = threading.Event()

    def progress(done, total, waiting):
        if done == 1 and not entered.is_set():  # a primeira leitura contou 1 e demora a avisar
            entered.set()
            until(lambda: 2 in seen, 0.5)  # a outra termina e tenta avisar 2: sem a trava, passa na frente
        seen.append(done)

    fake.on_call = lambda s: entered.wait(WAIT) if s == sid(2) else None
    result = make_reader(cache, fake, clock).read(ids(2), Ctl(), progress)
    assert len(result.tracks) == 2
    assert seen[-1] == 2 and seen == sorted(seen)


# ───────────── respostas que indicam bloqueio, sem pedir espera ─────────────

UNKNOWN = {  # não dizem se a música existe
    "403": lambda: http_error(403),
    "401": lambda: http_error(401),
    "451": lambda: http_error(451),
    "página sem dados": lambda: RuntimeError("sem __NEXT_DATA__"),
    "dados que não são JSON": lambda: ValueError("JSON inválido"),
    "formato desconhecido": lambda: AttributeError("x"),
}
KNOWN = {  # dizem que a música não está lá
    "404": lambda: http_error(404),
    "410": lambda: http_error(410),
    "página que diz 404": lambda: spotify.MissingPage("x"),
    "página válida sem música": lambda: "no_track",
}


def script(fake, numbers, step) -> None:
    for n in numbers:
        fake.script[sid(n)] = [step()]


@pytest.mark.parametrize("step", UNKNOWN.values(), ids=UNKNOWN)
def test_ten_blocks_in_a_row_stop_the_reading(step, cache, fake, clock):
    script(fake, range(1, 501), step)
    result = make_reader(cache, fake, clock).read(ids(500), Ctl())
    assert 10 <= len(fake.calls) <= 11  # os 10 e, no máximo, o outro que já estava em andamento
    assert result.stalled and not result.cancelled and result.tracks == {}
    assert result.unread == ids(500) and clock.sleeps == [] and len(cache) == 0


@pytest.mark.parametrize("step", KNOWN.values(), ids=KNOWN)
def test_answers_that_say_the_song_is_gone_never_count_as_blocks(step, cache, fake, clock):
    script(fake, range(1, 101), step)
    result = make_reader(cache, fake, clock).read(ids(100), Ctl())
    assert len(fake.calls) == 100 and not result.stalled and result.unread == ids(100)


def test_only_a_song_that_was_read_restarts_the_count(cache, fake, clock):
    gone = list(KNOWN.values())
    script(fake, range(1, 10), UNKNOWN["403"])  # 9 bloqueios e uma leitura que deu certo (10)
    script(fake, range(11, 20), UNKNOWN["página sem dados"])  # mais 9
    for n, step in zip(range(20, 24), gone, strict=True):  # não contam nem zeram
        script(fake, [n], step)
    fake.script[sid(24)] = [http_error(503)]  # esgota as tentativas: é outra regra, e também não zera
    script(fake, [25], UNKNOWN["401"])  # o décimo
    result = make_reader(cache, fake, clock, workers=1).read(ids(40), Ctl())
    assert list(result.tracks) == [sid(10)] and result.stalled
    assert fake.calls == [*ids(24), *[sid(24)] * 4, sid(25)]
    assert result.unread == [s for s in ids(40) if s != sid(10)]


def test_blocks_do_not_count_as_given_up_songs_and_vice_versa(cache, fake, clock):
    for n in range(1, 9):
        fake.script[sid(n)] = [http_error(503)] if n % 4 == 0 else [http_error(403)]
    result = make_reader(cache, fake, clock, workers=1).read(ids(8), Ctl())
    assert not result.stalled and len(fake.calls) == 6 + 2 * 5  # 6 bloqueios e 2 que esgotaram as 5 vezes


def test_after_the_limit_only_the_requests_already_out_finish(cache, fake, clock):
    script(fake, range(2, 40), UNKNOWN["403"])
    reader = make_reader(cache, fake, clock)
    limit = threading.Event()

    def on_call(s):
        if s == sid(1):  # está em andamento quando a outra leitura chega ao limite
            assert limit.wait(WAIT)

    fake.on_call = on_call
    th, box = spawn(lambda: reader.read(ids(40), Ctl()))
    assert until(lambda: len(fake.calls) == 11)
    time.sleep(0.05)
    assert len(fake.calls) == 11  # a que chegou ao limite não pediu mais nada
    limit.set()
    finish(th)
    result = box["result"]
    assert len(fake.calls) == 11 and list(result.tracks) == [sid(1)] and result.stalled
    assert result.unread == ids(40)[1:] and cache.get(sid(1)) is not None


def test_a_refused_request_is_not_repeated_after_the_limit(cache, fake, clock):
    script(fake, range(2, 40), UNKNOWN["403"])
    fake.script[sid(1)] = [http_error(429, "3"), "ok"]
    limit = threading.Event()
    fake.on_call = lambda s: limit.wait(WAIT) if s == sid(1) else None
    reader = make_reader(cache, fake, clock)
    th, box = spawn(lambda: reader.read(ids(40), Ctl()))
    assert until(lambda: len(fake.calls) == 11)
    limit.set()
    finish(th)
    assert fake.calls.count(sid(1)) == 1 and len(fake.calls) == 11
    assert box["result"].unread == ids(40)


def test_the_count_is_shared_by_the_two_readings_at_the_same_time(cache, fake, clock):
    """As duas leituras recebem cada bloqueio juntas, e nenhum se perde na contagem."""
    script(fake, range(1, 41), UNKNOWN["403"])
    both = threading.Barrier(2)

    def on_call(s):
        with contextlib.suppress(threading.BrokenBarrierError):
            both.wait(1)

    fake.on_call = on_call
    result = make_reader(cache, fake, clock).read(ids(40), Ctl())
    assert len(fake.calls) == 10 or (len(fake.calls) == 11 and both.broken)
    assert result.stalled and result.unread == ids(40)


def test_pausing_keeps_the_count_and_trying_again_restarts_it(cache, fake, clock):
    script(fake, range(1, 41), UNKNOWN["403"])
    ctl = Ctl()
    reader = make_reader(cache, fake, clock, workers=1)

    def on_call(s):
        if len(fake.calls) == 6:
            ctl.pause()

    fake.on_call = on_call
    th, box = spawn(lambda: reader.read(ids(40), ctl))
    assert until(lambda: len(fake.calls) == 6)
    time.sleep(0.05)
    assert len(fake.calls) == 6 and th.is_alive()
    fake.on_call = None
    ctl.resume()
    finish(th)
    assert len(fake.calls) == 10 and box["result"].stalled
    fake.calls.clear()
    again = reader.read(ids(40), Ctl())  # a pessoa tentou de novo: a contagem começa do zero
    assert len(fake.calls) == 10 and again.stalled and again.unread == ids(40)


@pytest.mark.parametrize(
    ("data", "missing"),
    [
        ({"props": {"pageProps": {"status": 404}}}, True),
        ({"props": {"pageProps": {"status": 403}}}, False),
        ({"props": {"pageProps": {}}}, False),
    ],
)
def test_a_page_without_any_content_only_says_the_song_is_gone_with_a_404(fake_get, data, missing):
    from conftest import FakeResponse, next_data_html

    one = sid(9)
    response = FakeResponse()
    response.text = next_data_html(data)
    fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    with pytest.raises(spotify.MissingPage if missing else RuntimeError):
        sr.read_track(one)
    if not missing:  # um link comum continua como antes: sem faixas
        assert spotify.from_embed("track", one).tracks == []


def test_a_reading_waiting_for_a_refusal_ends_soon_after_the_limit(cache, tmp_path):
    """Relógio de verdade: quem espera uma pausa de 60 s não a cumpre se as respostas já são bloqueios."""
    fake = FakeSpotify()
    script(fake, range(2, 40), UNKNOWN["403"])
    fake.script[sid(1)] = [http_error(429, "60"), "ok"]
    limits = sr.ReadLimits(poll=0.05)
    reader = sr.ListReader(cache, fake, limits=limits)
    ready = threading.Event()

    def on_call(s):
        if s == sid(1):  # a recusa só chega com o outro pedido já em andamento
            assert until(lambda: sid(2) in fake.calls)
        else:  # e ele só termina quando a primeira leitura já espera a pausa
            assert until(lambda: limits.backoff.epoch == 1)
            ready.set()

    fake.on_call = on_call
    state = sr._Round()
    state.blocks = sr.BLOCK_LIMIT - 1  # falta um bloqueio para o limite
    result = sr.ReadResult()
    pending = deque(ids(39))
    start = time.monotonic()
    reader._round(pending, result, state, Ctl(), lambda waiting: None)
    assert ready.is_set() and time.monotonic() - start < WAIT * 2
    assert state.blocked and fake.calls.count(sid(1)) == 1 and len(fake.calls) == 2
