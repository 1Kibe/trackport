from __future__ import annotations

from trackport.matcher import norm, pick_best, score
from trackport.models import Track


def r(vid, title, artist, dur):
    return {"videoId": vid, "title": title, "artists": [{"name": artist}], "duration_seconds": dur}


def test_prefers_original_over_live_and_cover():
    t = Track("Evidências", ["Chitãozinho & Xororó"], duration=281)
    res = [
        r("live", "Evidências (Ao Vivo)", "Chitãozinho & Xororó", 300),
        r("cover", "Evidências", "Fulano Cover", 281),
        r("good", "Evidências", "Chitãozinho & Xororó", 283),
    ]
    assert pick_best(t, res)["videoId"] == "good"


def test_rejects_unrelated():
    t = Track("Evidências", ["Chitãozinho & Xororó"], duration=281)
    assert pick_best(t, [r("x", "Outra coisa (karaoke)", "Z", 30)]) is None
    assert pick_best(t, []) is None


def test_ignores_accents_and_punctuation():
    assert norm("Teku-Ising (Remix)") == "teku ising remix"
    t = Track("Evidencias", ["Chitaozinho & Xororo"], duration=281)
    assert pick_best(t, [r("ok", "Evidências", "Chitãozinho & Xororó", 282)])["videoId"] == "ok"


def test_rejects_close_duration_without_artist_or_title():
    """Caso real: faixa que não existe no YT Music. Os candidatos têm duração parecida,
    mas nem artista nem título batem; antes um deles era aceito."""
    t = Track("TEKU-ISING (Shirako Takamoto Theme) [Hot Wheels Acceleracers]", ["TV-FM"], duration=173)
    res = [
        r("a", "AcceleRacers OST - Mark Mrdeza - Go", "Wordgamelive", 166),
        r("b", "Bassline", "DJCaponex", 164),
        r("c", "Battle Spec (Shirako Takamoto)", "AcePopcorn", 158),
    ]
    assert pick_best(t, res) is None
    assert pick_best(t, [r("ok", "Teku-Ising", "TV FM", 174)])["videoId"] == "ok"


def test_alternate_version_words_are_whole_words():
    assert score(Track("Oliver", ["X"], duration=100), r("v", "Oliver", "X", 100)) == 0
    assert score(Track("Song", ["X"], duration=100), r("v", "Song (Live)", "X", 100)) == 40


def test_remix_in_original_title_is_not_penalized():
    t = Track("High Forever - Marlon Hoffstadt Remix", ["Petite Meller", "Marlon Hoffstadt"], duration=229)
    hit = r("ok", "High Forever (Marlon Hoffstadt Remix)", "Petite Meller", 230)
    assert score(t, hit) == 1
