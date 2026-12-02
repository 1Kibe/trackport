"""Leitura da lista colada: só ids, em ordem, e nunca um endereço da pessoa."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from trackport.sources import spotify_list as sl

CASES = json.loads((Path(__file__).parent / "fixtures" / "spotify_list_cases.json").read_text("utf-8"))[
    "cases"
]
ID = "1aBcDeFgHiJkLmNoPqRsTu"
LIMIT_SECONDS = 3.0  # generoso: a leitura leva milissegundos; o teste só pega tempo explosivo


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_examples(case):
    got = sl.parse_list(case["text"])
    assert (got.ids, got.duplicates, got.invalid) == (case["ids"], case["duplicates"], case["invalid"])


def test_examples_use_22_character_made_up_ids():
    for case in CASES:
        assert all(len(i) == 22 for i in case["ids"])


def test_only_a_valid_id_builds_an_address():
    assert sl.track_url(ID) == f"https://open.spotify.com/track/{ID}"
    for bad in ("", ID[:21], ID + "a", "../" + ID[3:], ID[:21] + "é", ID[:21] + "/"):
        with pytest.raises(ValueError):
            sl.track_url(bad)


# ───────────── tempo e limites ─────────────

MB = 1_000_000


def hostile() -> list[tuple[str, str]]:
    link = "https://open.spotify.com/track/"
    return [
        ("a", "a" * MB),
        ("links sem id", link * (MB // len(link))),
        ("links quase certos", (link + "A" * 21 + " ") * (MB // (len(link) + 22))),
        ("interrogações", "?" * MB),
        ("quebras", "\n" * MB),
        ("CR e LF", "\r\n" * (MB // 2)),
        ("espaços", " " * MB),
        ("espaço e letra", "a " * (MB // 2)),
        ("uri", "spotify:track:" * (MB // 14)),
        ("://", "://" * (MB // 3)),
        ("arrobas", "https://open.spotify.com" + "@" * MB),
        ("fragmento enorme", f"https://open.spotify.com/track/{ID}#" + "#?" * (MB // 2)),
        ("intl", "https://open.spotify.com/intl-" + "pt/intl-" * (MB // 8)),
        ("endereços depois do ?", f"https://open.spotify.com/track/{ID}?" + "spotify:" * (MB // 8)),
        ("endereços depois do #", f"https://open.spotify.com/track/{ID}#" + "://" * (MB // 3)),
        ("muitos links grudados", (f"https://open.spotify.com/track/{ID}?si=1" * (MB // 60))),
    ]


@pytest.mark.parametrize(("name", "text"), hostile(), ids=[n for n, _ in hostile()])
def test_parsing_is_linear_on_one_megabyte_of_hostile_input(name, text):
    start = time.perf_counter()
    sl.parse_list(text)
    assert time.perf_counter() - start < LIMIT_SECONDS


def test_size_limit_counts_bytes_not_characters():
    sl.check_size("a" * sl.MAX_BYTES)
    with pytest.raises(sl.ListTooLong):
        sl.check_size("a" * (sl.MAX_BYTES + 1))
    # 600 mil caracteres de 2 bytes: menos de 1 milhão de caracteres, mais de 1 MB de bytes
    with pytest.raises(sl.ListTooLong):
        sl.check_size("é" * 600_000)
    with pytest.raises(sl.ListTooLong):
        sl.parse_list("é" * 600_000)
    sl.check_size("é" * 500_000)


def test_lone_surrogates_do_not_crash():
    got = sl.parse_list(f"\ud800 https://open.spotify.com/track/{ID}\n\udc00")
    assert got.ids == [ID] and got.invalid == ["\udc00"]
    sl.check_size("\ud800" * 10)


def test_track_limit_stops_early():
    ids = [f"{i:022d}" for i in range(sl.MAX_TRACKS + 1)]
    text = "\n".join(f"spotify:track:{i}" for i in ids)
    assert len(sl.parse_list(text).ids) == sl.MAX_TRACKS + 1  # sem limite
    assert len(sl.parse_list("\n".join(f"spotify:track:{i}" for i in ids[:-1]), sl.MAX_TRACKS).ids) == (
        sl.MAX_TRACKS
    )
    with pytest.raises(sl.ListTooLong):
        sl.parse_list(text, sl.MAX_TRACKS)


def test_repeated_ids_do_not_count_toward_the_track_limit():
    text = "\n".join([f"spotify:track:{ID}"] * 5000)
    got = sl.parse_list(text, max_tracks=3)
    assert got.ids == [ID] and got.duplicates == 4999
