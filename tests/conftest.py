from __future__ import annotations

import json
from unittest import mock

import pytest

from trackport import net


def next_data_html(data: dict) -> str:
    """Página com o JSON no mesmo formato da embed do Spotify."""
    return f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(data)}</script></html>'


class FakeResponse:
    def __init__(self, data=None, content: bytes = b""):
        self._data, self.content = data, content
        self.text = json.dumps(data) if data is not None else ""

    def json(self):
        return self._data


@pytest.fixture(autouse=True)
def isolated_cache(tmp_path_factory, monkeypatch):
    """Nenhum teste lê ou grava no cache real do usuário (~/.cache/trackport)."""
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path_factory.mktemp("cache")))


@pytest.fixture
def fake_get(monkeypatch):
    """Troca `net.get` por um dicionário URL -> resposta (ou exceção). Guarda as URLs pedidas."""

    def install(routes: dict, default=None):
        calls: list[tuple[str, dict]] = []

        def get(url, **kw):
            calls.append((url, kw))
            hit = routes.get(url, default)
            if isinstance(hit, Exception):
                raise hit
            if hit is None:
                raise AssertionError(f"URL inesperada: {url}")
            return hit

        monkeypatch.setattr(net, "get", get)
        return calls

    return install


@pytest.fixture
def no_network(monkeypatch):
    """Garante que nenhum teste sai pra internet por acidente."""
    monkeypatch.setattr(net, "get", mock.Mock(side_effect=AssertionError("rede desligada no teste")))


@pytest.fixture(autouse=True)
def no_real_recycle_bin(monkeypatch):
    """Nenhum teste manda nada para a Lixeira de verdade: a função padrão do projeto já não faz isso, e
    aqui ela é trocada por uma que sempre recusa (os testes da troca põem a deles quando precisam)."""
    from trackport import swap

    def refuse(path):
        raise swap.TrashUnavailable("Lixeira desligada nos testes")

    monkeypatch.setattr(swap, "send_to_trash", refuse)
