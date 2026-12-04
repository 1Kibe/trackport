from __future__ import annotations

import json
import os
import tempfile
from unittest import mock

import pytest

# Antes de importar o pacote: qualquer código que resolva a pasta na importação já vê uma temporária.
os.environ["TRACKPORT_CACHE"] = tempfile.mkdtemp(prefix="trackport-cache-")

from trackport import net, soundcloud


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
def isolated_data_dir(tmp_path_factory, monkeypatch):
    """A pasta de dados do TrackPort nunca é a real: cada teste usa uma temporária."""
    monkeypatch.setenv("TRACKPORT_CACHE", str(tmp_path_factory.mktemp("trackport-cache")))


@pytest.fixture(autouse=True)
def no_soundcloud(monkeypatch):
    """A busca e a leitura de faixas do SoundCloud nunca saem para a internet nos testes: sem resultado,
    a não ser que o teste troque (`sound_searches=`, ou trocando estas funções)."""
    monkeypatch.setattr(soundcloud, "search", lambda query, limit=soundcloud.SEARCH_LIMIT: [])

    def no_track(path):
        raise soundcloud.Unavailable("rede desligada no teste")

    monkeypatch.setattr(soundcloud, "track", no_track)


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
