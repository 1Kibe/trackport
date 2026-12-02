"""Pasta de dados do TrackPort (configurações) e a gravação privada de JSON."""

from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path

# Arquivos da antiga integração com a API do Spotify, apagados na primeira abertura da versão nova.
OLD_SPOTIFY_FILES = ("spotify_app.json", "spotify_token.json")


def data_dir() -> Path:
    """`TRACKPORT_CACHE` ou `~/.cache/trackport`."""
    return Path(os.environ.get("TRACKPORT_CACHE") or (Path.home() / ".cache" / "trackport"))


def write_private_json(path: Path, data: dict) -> None:
    """Grava já com permissão 600 (só o dono lê), sem janela em que o arquivo fique aberto, e sem
    seguir symlink (em POSIX). No Windows, quem protege é a pasta do perfil do usuário."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink():
        raise OSError(f"{path} é um link simbólico; apague-o antes de salvar")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f)
    with contextlib.suppress(OSError):  # arquivo antigo criado com outra permissão
        os.chmod(path, 0o600)


def remove_old_spotify_files(folder: Path | None = None) -> None:
    """Apaga só `spotify_app.json` e `spotify_token.json`, pelo nome exato. Não lê o conteúdo, não
    segue symlink (apaga o próprio link), pula pastas e ignora qualquer erro."""
    base = Path(folder) if folder is not None else data_dir()
    for name in OLD_SPOTIFY_FILES:
        path = base / name
        with contextlib.suppress(OSError):
            if path.is_symlink() or path.is_file():
                path.unlink()
