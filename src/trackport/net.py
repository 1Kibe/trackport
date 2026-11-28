"""HTTP compartilhado. Todas as requisições simples passam por aqui (um ponto só pra testar)."""

from __future__ import annotations

from collections.abc import Callable
from urllib.parse import urljoin

import requests

UA = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36"
}
TIMEOUT = 20


def get(url: str, **kw) -> requests.Response:
    r = requests.get(url, headers=UA, timeout=TIMEOUT, **kw)
    r.raise_for_status()
    return r


def final_url(url: str, allowed: Callable[[str], bool] = lambda u: True, max_hops: int = 5) -> str:
    """Segue redirecionamentos (links curtos) um a um e devolve a URL final.
    Cada endereço visitado precisa passar por `allowed`; senão, levanta ValueError."""
    for _ in range(max_hops + 1):
        if not allowed(url):
            raise ValueError(f"Redirecionamento para endereço não permitido: {url}")
        r = requests.head(url, headers=UA, allow_redirects=False, timeout=TIMEOUT)
        location = r.headers.get("location")
        if not r.is_redirect or not location:
            return url
        url = urljoin(url, location)
    raise ValueError("Redirecionamentos demais")
