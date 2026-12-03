"""Pedidos com limites (o leitor da lista colada): redirecionamento só para os hosts permitidos, teto de
tamanho e prazo total. Sem os limites, `net.get` continua igual para todo o resto."""

from __future__ import annotations

import threading
import time

import pytest
import requests

from trackport import net

PAGE = "https://open.spotify.com/embed/track/0000000000000000000007"
HOSTS = frozenset({"open.spotify.com"})
MB = 1024 * 1024


class Streamed:
    """Resposta de mentira, no formato do `requests` com `stream=True`."""

    def __init__(self, status=200, chunks=(b"ok",), headers=None, block: threading.Event | None = None):
        self.status_code = status
        self.headers = headers or {}
        self.encoding = "utf-8"
        self._chunks = chunks
        self._block = block
        self.closed = False
        self.read = 0  # pedaços entregues

    @property
    def is_redirect(self) -> bool:
        return self.status_code in (301, 302, 303, 307, 308) and "location" in self.headers

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code), response=self)

    def iter_content(self, chunk_size=1):
        for chunk in self._chunks:
            if self._block is not None:
                self._block.wait(5)  # uma resposta que não chega: só a conexão fechada solta
            if self.closed:
                raise requests.exceptions.ChunkedEncodingError("conexão fechada")
            self.read += 1
            yield chunk

    def close(self) -> None:
        self.closed = True
        if self._block is not None:
            self._block.set()

    @property
    def text(self) -> str:
        return b"".join(self._chunks).decode()


@pytest.fixture
def web(monkeypatch):
    """Troca `requests.get` por rotas fixas. Como o de verdade, segue redirecionamentos se não pedirem
    o contrário. Guarda cada endereço pedido e os argumentos."""
    routes: dict[str, Streamed] = {}
    calls: list[tuple[str, dict]] = []

    def get(url, **kw):
        calls.append((url, kw))
        response = routes[url]
        if kw.get("allow_redirects", True) and response.is_redirect:
            return get(response.headers["location"], **kw)
        return response

    monkeypatch.setattr(requests, "get", get)
    return routes, calls


def limited(url=PAGE, **kw):
    return net.get(
        url, hosts=HOSTS, max_bytes=kw.pop("max_bytes", 2 * MB), deadline=kw.pop("deadline", 30), **kw
    )


def test_redirect_to_another_site_is_never_requested(web):
    routes, calls = web
    routes[PAGE] = Streamed(302, headers={"location": "https://evil.test/x"})
    routes["https://evil.test/x"] = Streamed(chunks=(b"outro site",))
    with pytest.raises(net.RedirectRefused):
        limited()
    assert [url for url, _ in calls] == [PAGE]
    assert routes[PAGE].closed


@pytest.mark.parametrize(
    "target",
    [
        "http://open.spotify.com/embed/track/x",  # sem https
        "https://user:pw@open.spotify.com/embed/track/x",
        "https://open.spotify.com:8443/embed/track/x",
        "https://open.spotify.com.evil.test/x",
        "//evil.test/x",
    ],
)
def test_redirect_must_stay_on_https_spotify(web, target):
    routes, calls = web
    routes[PAGE] = Streamed(301, headers={"location": target})
    with pytest.raises(net.RedirectRefused):
        limited()
    assert len(calls) == 1


def test_redirect_within_spotify_is_followed_and_too_many_are_refused(web):
    routes, calls = web
    other = "https://open.spotify.com/embed/track/0000000000000000000008"
    routes[PAGE] = Streamed(302, headers={"location": "/embed/track/0000000000000000000008"})
    routes[other] = Streamed(chunks=(b"<html>", b"certa</html>"))
    assert limited().text == "<html>certa</html>"
    assert [url for url, _ in calls] == [PAGE, other]
    routes[other] = Streamed(302, headers={"location": PAGE})  # volta e meia: um laço
    with pytest.raises(net.RedirectRefused):
        limited()


def test_body_over_the_cap_stops_reading(web):
    routes, _ = web
    endless = Streamed(chunks=iter(lambda: b"x" * (64 * 1024), None))
    routes[PAGE] = endless
    with pytest.raises(net.ResponseTooLarge):
        limited(max_bytes=2 * MB)
    assert endless.read <= 2 * MB // (64 * 1024) + 1 and endless.closed


def test_declared_size_over_the_cap_is_refused_before_reading(web):
    routes, _ = web
    routes[PAGE] = Streamed(chunks=(b"x",), headers={"content-length": str(3 * MB)})
    with pytest.raises(net.ResponseTooLarge):
        limited(max_bytes=2 * MB)
    assert routes[PAGE].read == 0


def test_a_slow_answer_ends_at_the_total_deadline(web, monkeypatch):
    routes, _ = web
    now = [100.0]
    monkeypatch.setattr(net, "_clock", lambda: now[0])

    def slow():
        while True:
            now[0] += 10  # cada pedaço chega 10 s depois do anterior
            yield b"x"

    routes[PAGE] = Streamed(chunks=slow())
    with pytest.raises(requests.Timeout):
        limited(deadline=30)
    assert routes[PAGE].read <= 3 and routes[PAGE].closed


def test_a_read_that_blocks_is_cut_at_the_deadline(web):
    routes, _ = web
    routes[PAGE] = Streamed(chunks=(b"x", b"y"), block=threading.Event())
    start = time.monotonic()
    with pytest.raises(requests.Timeout):
        limited(deadline=0.3)
    assert time.monotonic() - start < 3 and routes[PAGE].closed


def test_an_http_error_is_still_an_http_error(web):
    routes, _ = web
    routes[PAGE] = Streamed(404)
    with pytest.raises(requests.HTTPError) as e:
        limited()
    assert e.value.response.status_code == 404


def test_without_limits_net_get_is_unchanged(web):
    routes, calls = web
    routes[PAGE] = Streamed(302, headers={"location": "https://open.spotify.com/x"})
    routes["https://open.spotify.com/x"] = Streamed(chunks=(b"segue",))
    assert net.get(PAGE).text == "segue"
    assert calls[0][1] == {"headers": net.UA, "timeout": net.TIMEOUT}


def test_the_list_reader_asks_with_the_limits(fake_get):
    from conftest import FakeResponse, next_data_html
    from trackport.sources import spotify_reader

    one = "0000000000000000000007"
    response = FakeResponse()
    entity = {"type": "track", "name": "Música", "id": one, "artists": [{"name": "A"}], "duration": 1000}
    response.text = next_data_html({"props": {"pageProps": {"state": {"data": {"entity": entity}}}}})
    calls = fake_get({f"https://open.spotify.com/embed/track/{one}": response})
    assert spotify_reader.read_track(one).title == "Música"
    kw = calls[0][1]
    assert kw["hosts"] == {"open.spotify.com"} and kw["max_bytes"] == 2 * MB and 0 < kw["deadline"] <= 60


def test_final_url_has_no_default_that_allows_every_address(monkeypatch):
    """Sem `allowed`, final_url não faz pedido nenhum: não existe padrão que aceite qualquer endereço."""
    monkeypatch.setattr(
        "trackport.net.requests.head", lambda *a, **kw: pytest.fail("pediu sem checar o endereço")
    )
    with pytest.raises(TypeError):
        net.final_url("http://127.0.0.1/admin")  # type: ignore[call-arg]
