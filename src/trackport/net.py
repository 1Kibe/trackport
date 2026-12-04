"""HTTP compartilhado. Todas as requisições simples passam por aqui (um ponto só pra testar)."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterable
from urllib.parse import urljoin, urlsplit

import requests

UA = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36"
}
TIMEOUT = 20
MAX_HOPS = 5  # redirecionamentos seguidos, nos pedidos com limites
CHUNK = 64 * 1024
_clock = time.monotonic


class RedirectRefused(ValueError):
    """Redirecionamento para um endereço fora dos permitidos, ou redirecionamentos demais."""


class ResponseTooLarge(ValueError):
    """A resposta passou do tamanho máximo."""


def get(
    url: str,
    *,
    hosts: Iterable[str] | None = None,
    max_bytes: int | None = None,
    deadline: float | None = None,
    **kw,
) -> requests.Response:
    """GET com o User-Agent e o tempo limite de sempre.

    Sem `hosts`, `max_bytes` e `deadline`, nada muda para quem já usa: segue redirecionamentos e lê o
    corpo inteiro. Com eles (o leitor da lista colada), o redirecionamento só vale para https nos
    `hosts` (RedirectRefused), o corpo para em `max_bytes` (ResponseTooLarge) e o pedido inteiro, com
    redirecionamentos e uma resposta que chega aos poucos, termina em `deadline` segundos
    (requests.Timeout)."""
    if hosts is None and max_bytes is None and deadline is None:
        r = requests.get(url, headers=UA, timeout=TIMEOUT, **kw)
        r.raise_for_status()
        return r
    return _limited_get(url, frozenset(h.lower() for h in hosts or ()), max_bytes, deadline, **kw)


def _allowed(url: str, hosts: frozenset[str]) -> bool:
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and not parts.username
        and not parts.password
        and port in (None, 443)
        and (parts.hostname or "").lower() in hosts
    )


def _cut_off(cut: threading.Event, response: requests.Response) -> None:
    """O prazo acabou: marca e fecha a conexão (a leitura que esperava termina com erro)."""
    cut.set()
    response.close()


def _limited_get(
    url: str, hosts: frozenset[str], max_bytes: int | None, deadline: float | None, **kw
) -> requests.Response:
    end = None if deadline is None else _clock() + deadline

    def rest() -> float:
        """O que falta do prazo total; requests.Timeout se ele acabou."""
        remaining = TIMEOUT if end is None else end - _clock()
        if remaining <= 0:
            raise requests.Timeout("O tempo total do pedido acabou")
        return remaining

    def left() -> float:  # o tempo limite de cada etapa (conectar, cada leitura), dentro do prazo
        return min(TIMEOUT, rest())

    for _ in range(MAX_HOPS + 1):
        r = requests.get(url, headers=UA, timeout=left(), allow_redirects=False, stream=True, **kw)
        cut = threading.Event()
        timer = None
        try:
            if r.is_redirect:
                target = urljoin(url, r.headers.get("location", ""))
                if not _allowed(target, hosts):
                    raise RedirectRefused("Redirecionamento para um endereço não permitido")
                url = target
                continue
            r.raise_for_status()
            declared = str(r.headers.get("content-length", ""))
            if max_bytes is not None and declared.isdigit() and int(declared) > max_bytes:
                raise ResponseTooLarge("A resposta é grande demais")
            if end is not None:
                # uma resposta que chega aos poucos, ou para no meio, não passa do prazo: a conexão é
                # fechada quando ele acaba, e a leitura que estava esperando termina
                timer = threading.Timer(rest(), _cut_off, (cut, r))
                timer.daemon = True
                timer.start()
            body = bytearray()
            try:
                for chunk in r.iter_content(CHUNK):
                    body += chunk
                    if max_bytes is not None and len(body) > max_bytes:
                        raise ResponseTooLarge("A resposta é grande demais")
                    left()
            except (ResponseTooLarge, requests.Timeout):
                raise
            except Exception:
                if cut.is_set():
                    raise requests.Timeout("O tempo total do pedido acabou") from None
                raise
            if cut.is_set():
                raise requests.Timeout("O tempo total do pedido acabou")
            out = requests.Response()
            out.status_code, out.headers, out.url = r.status_code, r.headers, url
            out.encoding = getattr(r, "encoding", None) or "utf-8"
            out._content = bytes(body)
            return out
        finally:
            if timer is not None:
                timer.cancel()
            r.close()
    raise RedirectRefused("Redirecionamentos demais")


def final_url(url: str, *, allowed: Callable[[str], bool], max_hops: int = 5) -> str:
    """Segue redirecionamentos (links curtos) um a um e devolve a URL final.
    Cada endereço visitado precisa passar por `allowed`; senão, levanta ValueError. Não há valor
    padrão que aceite tudo: quem chama diz quais endereços valem, antes do primeiro pedido."""
    for _ in range(max_hops + 1):
        if not allowed(url):
            raise ValueError(f"Redirecionamento para endereço não permitido: {url}")
        r = requests.head(url, headers=UA, allow_redirects=False, timeout=TIMEOUT)
        location = r.headers.get("location")
        if not r.is_redirect or not location:
            return url
        url = urljoin(url, location)
    raise ValueError("Redirecionamentos demais")
