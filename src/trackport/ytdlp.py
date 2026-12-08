"""Opções comuns do yt-dlp."""

from __future__ import annotations

import shutil
import sysconfig

# O yt-dlp precisa de um runtime JS pro YouTube e, por padrão, só habilita o deno.
# Habilitando os outros, ele usa o primeiro que achar (na ordem abaixo): na pasta de scripts do
# Python em uso (o Deno do PyPI, que o instalador de uma linha põe junto com o TrackPort) ou no PATH.
JS_RUNTIMES = ("deno", "node", "bun")

# Caminho do executável do QuickJS (o app Android embarca um); None = não configurado.
_quickjs_path: str | None = None


def use_quickjs(path: str | None) -> None:
    """Configura (ou, com None, remove) o QuickJS como runtime JS do yt-dlp."""
    global _quickjs_path
    _quickjs_path = path


def quickjs_path() -> str | None:
    return _quickjs_path


def find_js_runtime() -> str | None:
    """O runtime JS que o yt-dlp vai usar, procurando onde ele procura; None se não houver nenhum."""
    scripts = sysconfig.get_path("scripts")
    for rt in JS_RUNTIMES:
        if (scripts and shutil.which(rt, path=scripts)) or shutil.which(rt):
            return rt
    return None


def options(**extra) -> dict:
    runtimes: dict = {rt: {} for rt in JS_RUNTIMES}
    if _quickjs_path:
        runtimes["quickjs"] = {"path": _quickjs_path}
    return {"js_runtimes": runtimes, **extra}
