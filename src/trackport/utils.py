"""Utilidades sem dependência de rede."""

from __future__ import annotations

import contextlib
import errno
import os
import re
import secrets
import shutil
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


def os_error(e: BaseException) -> OSError | None:
    """O erro do sistema por trás de um erro do mutagen (o arquivo sumiu, está preso por outro programa, o
    disco falhou), ou None se o problema é o conteúdo. EINVAL é conteúdo: posição que não há no arquivo."""
    found = next((x for x in (e, *e.args) if isinstance(x, OSError)), None)
    return None if found is None or found.errno == errno.EINVAL else found


def clean_name(s: str) -> str:
    """O texto como entra num nome de arquivo, ainda sem o corte do tamanho."""
    return _BAD.sub("_", s).strip()


def safe_name(s: str, limit: int = 120) -> str:
    """Nome de arquivo válido em Windows, macOS e Linux."""
    s = clean_name(s)[:limit].rstrip(" .")
    if not s:
        return "sem_nome"
    if s.split(".")[0].strip().upper() in _RESERVED:
        s = "_" + s
    return s


# Cópia oculta, ao lado do destino, de um arquivo vindo de outro disco (com a extensão do destino: na pasta
# Música do Android só valem as de áudio, de lista e de letra)
SIBLING_PREFIX = ".trackport-novo-"
_SIBLING_NAME = re.compile(rf"{re.escape(SIBLING_PREFIX)}[0-9a-f]{{12}}\.[A-Za-z0-9]{{1,8}}")


def is_sibling_name(name: str) -> bool:
    """O nome inteiro é o de uma cópia oculta de `publish_new` (formato exato)."""
    return _SIBLING_NAME.fullmatch(name) is not None


def _other_disk(src: Path, dest: Path) -> bool:
    try:
        return Path(src).stat().st_dev != Path(dest).parent.stat().st_dev
    except OSError:
        return False


def publish_new(src: Path, dest: Path) -> bool:
    """Põe o arquivo pronto em `dest` sem nunca sobrescrever: True se criou o nome, False se já
    havia algo ali (inclusive um link simbólico). Quem olha `dest` vê o arquivo inteiro ou nada.

    O link físico falha com FileExistsError se o nome já existe, de forma atômica, no NTFS e nos
    sistemas POSIX. Sem link (FAT/exFAT, algumas redes), o Windows renomeia, e o rename dele também
    recusa um nome existente. No macOS e no Linux sem link, só resta conferir e trocar: ali sobra
    uma janela mínima, em que outro processo pode criar o nome entre a conferência e a troca.

    Com `src` em outro disco (o Android grava os downloads na área do app e publica na pasta Música),
    o arquivo é copiado antes para um irmão oculto de `dest` e publicado de lá, pela mesma regra."""
    if _other_disk(src, dest):
        return _publish_across(src, dest)
    try:
        return _publish_here(src, dest)
    except OSError as e:
        if e.errno != errno.EXDEV:
            raise
    return _publish_across(src, dest)


def _publish_here(src: Path, dest: Path) -> bool:
    try:
        os.link(src, dest)
        return True
    except FileExistsError:
        return False
    except OSError:
        pass
    if os.name == "nt":
        try:
            os.rename(src, dest)
            return True
        except FileExistsError:
            return False
    if os.path.lexists(dest):
        return False
    os.replace(src, dest)
    return True


def _publish_across(src: Path, dest: Path) -> bool:
    """Copia `src` para um irmão oculto de `dest`, no mesmo disco, e publica o irmão. O irmão não fica."""
    sibling = dest.with_name(f"{SIBLING_PREFIX}{secrets.token_hex(6)}{dest.suffix}")
    try:
        with open(src, "rb") as r, open(sibling, "xb") as w:
            shutil.copyfileobj(r, w, 1 << 20)
            w.flush()
            os.fsync(w.fileno())
        return _publish_here(sibling, dest)
    finally:
        with contextlib.suppress(OSError):
            os.unlink(sibling)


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
