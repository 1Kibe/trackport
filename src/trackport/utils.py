"""Utilidades sem dependência de rede."""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

_BAD = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
# Nomes que o Windows reserva para dispositivos (com ou sem extensão): CON, NUL, COM1...
_RESERVED = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def safe_name(s: str, limit: int = 120) -> str:
    """Nome de arquivo válido em Windows, macOS e Linux."""
    s = _BAD.sub("_", s).strip()[:limit].rstrip(" .")
    if not s:
        return "sem_nome"
    if s.split(".")[0].strip().upper() in _RESERVED:
        s = "_" + s
    return s


def find_key(obj, key):
    """Busca recursiva por uma chave num JSON aninhado."""
    if isinstance(obj, dict):
        if key in obj:
            return obj[key]
        values = obj.values()
    elif isinstance(obj, list):
        values = obj
    else:
        return None
    for v in values:
        hit = find_key(v, key)
        if hit is not None:
            return hit
    return None


def load_dotenv(path: str | Path = ".env") -> None:
    """Carrega KEY=VALUE de um .env (sem sobrescrever variáveis já definidas)."""
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("'\""))


def utf8_console() -> None:
    """No Windows, com a saída redirecionada (pipe/arquivo), o Python usa cp1252
    e quebra em caracteres como ▶ e ✔. Força UTF-8 sem derrubar o programa."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
