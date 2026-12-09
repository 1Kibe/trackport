"""Opções comuns do yt-dlp."""

from __future__ import annotations

import shutil
import sysconfig

# O yt-dlp precisa de um runtime JS pro YouTube e, por padrão, só habilita o deno.
# Habilitando os outros, ele usa o primeiro que achar (na ordem abaixo): na pasta de scripts do
# Python em uso (o Deno do PyPI, que o instalador de uma linha põe junto com o TrackPort) ou no PATH.
JS_RUNTIMES = ("deno", "node", "bun")

# Clientes do YouTube que entregam o áudio sem o desafio JavaScript. O padrão do yt-dlp pede o desafio a
# cada música, e no celular o QuickJS gastava de 16 a 19 s de CPU por faixa; estes dão os mesmos formatos
# de áudio. Só no 251 (opus), que é o que o padrão escolhe quando ele existe: o MP3 sai igual. Sem o 251, ou
# se o cliente recusar o vídeo, quem baixa volta para o padrão (`downloader`).
NO_JS_CLIENTS = ("visionos",)
NO_JS_FORMAT = "251"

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


def no_js(opts: dict) -> dict:
    """As mesmas opções, pedindo o áudio do YouTube pelos clientes sem o desafio JavaScript e só no formato
    251. As outras opções do extrator, se houver, continuam."""
    args = {**(opts.get("extractor_args") or {})}
    args["youtube"] = {**args.get("youtube", {}), "player_client": list(NO_JS_CLIENTS)}
    return {**opts, "extractor_args": args, "format": NO_JS_FORMAT}
