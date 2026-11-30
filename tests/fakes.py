"""Auxiliares de teste: resultados falsos do matcher, sem rede."""

from __future__ import annotations

from trackport import matcher


def sure(video_id: str = "vid"):
    """Substituto de `matcher.find` que acha a faixa com certeza."""
    cand = matcher.Candidate(video_id, "", "", 0, True, matcher.SURE, 0, [])
    return lambda track: matcher.Result(cand, [cand])


def nothing():
    """Substituto de `matcher.find` que não acha nada."""
    return lambda track: matcher.Result()


def needs_choice(*video_ids: str):
    """Substituto de `matcher.find` que só tem opções a conferir."""
    opts = [
        matcher.Candidate(v, f"Opção {v}", "Canal", 100, False, matcher.REVIEW, 1, ["channel"])
        for v in video_ids
    ]
    return lambda track: matcher.Result(None, list(opts))
