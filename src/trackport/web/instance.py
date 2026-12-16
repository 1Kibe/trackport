"""Prova de que o servidor numa porta é o TrackPort desta pessoa, e não outro programa.

Quem abre o TrackPort de novo reaproveita o que já roda na porta (server.running_trackport). Sem
prova, qualquer programa do computador que escutasse na 8765 e imitasse o /api/health tomaria o lugar
do app: o ícone não abriria nada, ou abriria a página dele no navegador.

Cada servidor sorteia um segredo ao subir e o guarda na pasta de dados da pessoa (só ela lê), num
arquivo por porta. A outra abertura lê o segredo, manda um desafio aleatório no /api/health e confere
a resposta (HMAC-SHA256 do desafio). O segredo nunca passa pela rede, e uma resposta não serve para
outro desafio.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import os
import re
import secrets
from pathlib import Path

from trackport.datadir import data_dir

CHALLENGE = re.compile(r"[0-9a-f]{32,128}")


def _file(port: int, folder: Path | None = None) -> Path:
    return (folder or data_dir()) / "instancias" / f"{port}.key"


def answer(secret: bytes, challenge: str) -> str:
    return hmac.new(secret, challenge.encode("ascii"), hashlib.sha256).hexdigest()


class Instance:
    """O segredo deste servidor: gravado ao subir, usado para responder ao desafio."""

    def __init__(self, port: int, folder: Path | None = None) -> None:
        self._secret = secrets.token_bytes(32)
        self.path = _file(port, folder)
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        part = self.path.with_name(f"{self.path.name}.{os.getpid()}.part")
        part.unlink(missing_ok=True)
        # criado já só para a pessoa (no Windows, a pasta do perfil já é só dela)
        fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(self._secret.hex().encode("ascii"))
        part.replace(self.path)

    def respond(self, challenge: object) -> str | None:
        """A resposta ao desafio; None se ele não tem o formato esperado."""
        if not isinstance(challenge, str) or not CHALLENGE.fullmatch(challenge):
            return None
        return answer(self._secret, challenge)

    def close(self) -> None:
        """Apaga o segredo, se ainda for o deste servidor (outro pode ter subido na porta depois)."""
        with contextlib.suppress(OSError):
            if self.path.read_text(encoding="ascii").strip() == self._secret.hex():
                self.path.unlink()


def challenge_for(port: int, folder: Path | None = None) -> tuple[str, str] | None:
    """(desafio, resposta esperada) para o servidor desta porta; None sem segredo gravado para ela."""
    try:
        secret = bytes.fromhex(_file(port, folder).read_text(encoding="ascii").strip())
    except (OSError, ValueError):
        return None
    if len(secret) != 32:
        return None
    challenge = secrets.token_hex(16)
    return challenge, answer(secret, challenge)
