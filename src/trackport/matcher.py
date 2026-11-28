"""Escolhe, entre os resultados do YouTube Music, o vídeo que corresponde à faixa."""

from __future__ import annotations

import re
import unicodedata

from trackport import ytmusic
from trackport.models import Track

CUTOFF = 60  # score máximo aceito
BAD_WORDS = ("live", "ao vivo", "cover", "karaoke", "remix", "8d", "slowed", "sped up")


def norm(s: str) -> str:
    """Minúsculas, sem acento e com pontuação virando espaço: 'Teku-Ising' == 'teku ising'."""
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return " ".join(re.sub(r"[\W_]+", " ", s).split())


def has_words(text: str, words: str) -> bool:
    """`words` aparece em `text` como palavras inteiras (ambos já normalizados)."""
    return bool(words) and f" {words} " in f" {text} "


def score(track: Track, result: dict) -> float:
    """Quanto menor, melhor. Penaliza diferença de duração, artista/título diferentes
    e versões alternativas (ao vivo, cover, remix...)."""
    dur = result.get("duration_seconds") or 0
    d = abs(dur - track.duration) if track.duration and dur else 15
    res_title = norm(result.get("title") or "")
    res_artists = norm(" ".join(a.get("name", "") for a in result.get("artists") or []))
    my_title = norm(track.title)
    base_title = norm(re.split(r" \(| \[| - ", track.title)[0])
    artist_hit = any(has_words(res_artists, norm(a)) for a in track.artists)
    title_hit = has_words(res_title, base_title)
    bad = any(has_words(res_title, w) and not has_words(my_title, w) for w in BAD_WORDS)
    return (
        d
        + (0 if artist_hit else 30)
        + (0 if title_hit else 15)
        + (40 if bad else 0)
        + (0 if artist_hit or title_hit else 100)  # nem artista nem título: é outra música
    )


def pick_best(track: Track, results: list[dict]) -> dict | None:
    cands = [r for r in results if r.get("videoId")]
    if not cands:
        return None
    best = min(cands, key=lambda r: score(track, r))
    return best if score(track, best) < CUTOFF else None


def find_video(track: Track) -> str | None:
    """videoId da faixa no YouTube Music: primeiro entre as músicas, depois entre os vídeos."""
    if track.video_id:
        return track.video_id
    q = f"{track.artists[0]} {track.title}"
    for flt in ("songs", "videos"):
        try:
            hit = pick_best(track, ytmusic.client().search(q, filter=flt, limit=10))
        except Exception:  # noqa: BLE001 — erro de rede/parse numa busca não derruba a playlist
            hit = None
        if hit:
            return hit["videoId"]
    return None
