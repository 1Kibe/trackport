"""Navegador de onde o yt-dlp lê a sessão do YouTube (músicas curtidas e playlists privadas).

Desligado por padrão. A escolha fica no ``settings.json`` do usuário (o mesmo da pasta das
músicas) e vale também na linha de comando; ``--youtube-cookies`` troca só naquela execução.
Só o nome do navegador é guardado: os cookies continuam no navegador.
"""

from __future__ import annotations

import json
from pathlib import Path

from trackport.sources.spotify_api import default_cache, write_private_json
from trackport.sources.youtube import check_browser

KEY = "youtube_cookies_browser"


class YouTubeSettings:
    def __init__(self, base_dir: Path | None = None) -> None:
        self.file = (Path(base_dir) if base_dir else default_cache().parent) / "settings.json"

    def _load(self) -> dict:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def browser(self) -> str | None:
        try:
            return check_browser(self._load().get(KEY) or None)
        except (ValueError, AttributeError):
            return None  # arquivo editado à mão com valor inválido: desligado

    def save(self, browser: str | None) -> str | None:
        browser = check_browser(browser)
        data = self._load()
        if browser is None:
            data.pop(KEY, None)
        else:
            data[KEY] = browser
        write_private_json(self.file, data)
        return browser
