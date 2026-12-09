"""Preferências da interface (tema, fundo, volume, player, menu...) guardadas na pasta de dados.

A interface guarda as preferências no localStorage da janela, que é separado por endereço, porta
incluída. Quando a porta muda, a janela abre com um armazenamento vazio e tudo volta ao padrão: no
Android a porta muda a cada abertura do app, e no computador muda quando a 8765 está ocupada. Esta
cópia, ao lado do settings.json, devolve as preferências qualquer que seja a porta.

O servidor não interpreta os valores: guarda texto, com limite de tamanho, em chaves com o prefixo
da interface. Quem lê e confere cada valor é a própria interface, como faz com o localStorage."""

from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

from trackport.datadir import data_dir, write_private_json

FILE_NAME = "ui-prefs.json"
KEY = re.compile(r"trackport[-.:][A-Za-z0-9._:-]{1,64}")
MAX_KEYS = 64
MAX_VALUE = 8 * 1024  # caracteres por valor
MAX_TOTAL = 64 * 1024  # caracteres somando chaves e valores


def valid_key(key: object) -> bool:
    return isinstance(key, str) and KEY.fullmatch(key) is not None


def _valid_value(value: object) -> bool:
    return isinstance(value, str) and len(value) <= MAX_VALUE


def _size(prefs: dict[str, str]) -> int:
    return sum(len(k) + len(v) for k, v in prefs.items())


class UiPrefs:
    """O arquivo ui-prefs.json na pasta de dados do TrackPort. Leitura e gravação passam pela mesma
    trava: no Windows, trocar o arquivo enquanto outra thread o lê daria erro."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self.file = (Path(base_dir) if base_dir else data_dir()) / FILE_NAME
        self._lock = threading.Lock()

    def _read(self) -> dict[str, str]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if not isinstance(data, dict):
            return {}
        # um arquivo mexido à mão: fica só o que caberia numa gravação normal
        prefs = {k: v for k, v in data.items() if valid_key(k) and _valid_value(v)}
        return prefs if len(prefs) <= MAX_KEYS and _size(prefs) <= MAX_TOTAL else {}

    def load(self) -> dict[str, str]:
        with self._lock:
            return self._read()

    def update(self, changes: dict[str, str | None]) -> None:
        """Aplica as mudanças (None apaga a chave) e grava. ValueError se uma chave ou um valor não
        servir, ou se o total passar do limite: nesse caso nada muda."""
        for key, value in changes.items():
            if not valid_key(key):
                raise ValueError(f"chave inválida: {key[:80]!r}")
            if value is not None and not _valid_value(value):
                raise ValueError(f"valor longo demais em {key}")
        with self._lock:
            prefs = self._read()
            for key, value in changes.items():
                if value is None:
                    prefs.pop(key, None)
                else:
                    prefs[key] = value
            if len(prefs) > MAX_KEYS or _size(prefs) > MAX_TOTAL:
                raise ValueError("preferências demais")
            # grava ao lado e troca de uma vez: um corte no meio não deixa o arquivo pela metade
            temp = self.file.with_name(FILE_NAME + ".tmp")
            write_private_json(temp, prefs)
            os.replace(temp, self.file)
