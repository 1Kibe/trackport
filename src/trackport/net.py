"""HTTP compartilhado. Todas as requisições simples passam por aqui (um ponto só pra testar)."""

from __future__ import annotations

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


def final_url(url: str) -> str:
    """Segue redirecionamentos (links curtos) e devolve a URL final."""
    return requests.head(url, headers=UA, allow_redirects=True, timeout=TIMEOUT).url
