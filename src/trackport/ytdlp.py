"""Opções comuns do yt-dlp."""

from __future__ import annotations

# O yt-dlp precisa de um runtime JS pro YouTube e, por padrão, só habilita o deno.
# Habilitando os outros, ele usa o primeiro que achar no PATH (na ordem abaixo).
JS_RUNTIMES = ("deno", "node", "bun")


def options(**extra) -> dict:
    return {"js_runtimes": {rt: {} for rt in JS_RUNTIMES}, **extra}
