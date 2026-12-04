"""Registro das opções que o servidor já mostrou: só elas podem virar prévia."""

from __future__ import annotations

import pytest

from trackport.preview.allowed import Allowed

A, B, C = "aaaaaaaaaaa", "bbbbbbbbbbb", "-cc_ccccccc"


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock():
    return Clock()


def test_only_registered_options_of_that_song_are_allowed(clock):
    reg = Allowed(clock=clock)
    reg.replace("song:1", [A, B])
    assert reg.allows("song:1", A)
    assert reg.allows("song:1", B)
    # um id válido de 11 caracteres, mas que o servidor não mostrou
    assert not reg.allows("song:1", C)
    # a mesma opção não vale para outra música
    assert not reg.allows("song:2", A)


@pytest.mark.parametrize(
    "bad",
    [
        "https://www.youtube.com/watch?v=aaaaaaaaaaa",
        "../../etc/passwd",
        "aaaaaaaaaa",
        "aaaaaaaaaaaa",
        "aaaaaaaaa/a/b",
        "artista/sets",
        "https://soundcloud.com/artista/faixa",
        "aaaaaaaaaá",
        "aaaaaaaaaa\n",
        "",
        None,
        123,
    ],
)
def test_urls_paths_and_malformed_ids_are_never_registered_nor_allowed(clock, bad):
    reg = Allowed(clock=clock)
    reg.replace("song:1", [A, bad])
    assert reg.allows("song:1", A)
    assert not reg.allows("song:1", bad)


def test_replacing_the_list_drops_old_ids_and_adding_keeps_them(clock):
    reg = Allowed(clock=clock)
    reg.replace("song:1", [A])
    reg.add("song:1", [B])  # busca ou link colado
    assert reg.allows("song:1", A) and reg.allows("song:1", B)
    reg.replace("song:1", [C])  # nova lista de opções
    assert not reg.allows("song:1", A)
    assert not reg.allows("song:1", B)
    assert reg.allows("song:1", C)


def test_forget_and_clear(clock):
    reg = Allowed(clock=clock)
    reg.replace("song:1", [A])
    reg.replace("song:2", [B])
    reg.forget("song:1")
    assert not reg.allows("song:1", A)
    assert reg.allows("song:2", B)
    reg.clear()
    assert not reg.allows("song:2", B)


def test_each_option_expires_on_its_own(clock):
    reg = Allowed(clock=clock, ttl=60)
    reg.replace("song:1", [A])
    clock.now += 40
    reg.add("song:1", [B])
    clock.now += 21  # A tem 61 s; B, 21 s
    assert not reg.allows("song:1", A)
    assert reg.allows("song:1", B)
    clock.now += 40
    assert not reg.allows("song:1", B)
    # registrar de novo renova
    reg.add("song:1", [A])
    assert reg.allows("song:1", A)


def test_size_is_limited_per_song_and_in_songs(clock):
    reg = Allowed(clock=clock, max_keys=2, max_ids=3)
    ids = [f"{i:011d}" for i in range(5)]
    reg.replace("song:1", ids[:3])
    reg.add("song:1", ids[3:])  # as mais antigas saem
    assert [reg.allows("song:1", v) for v in ids] == [False, False, True, True, True]
    reg.replace("song:2", [A])
    clock.now += 1
    reg.replace("song:3", [B])  # a música registrada há mais tempo sai
    assert not reg.allows("song:1", ids[4])
    assert reg.allows("song:2", A) and reg.allows("song:3", B)
    assert len(reg) == 2


def test_a_replace_with_too_many_ids_keeps_the_first_ones(clock):
    reg = Allowed(clock=clock, max_ids=2)
    reg.replace("song:1", [A, B, C])
    assert reg.allows("song:1", A) and reg.allows("song:1", B)
    assert not reg.allows("song:1", C)


@pytest.mark.parametrize("key", ["", "x" * 201, None, 3])
def test_invalid_keys_are_a_programming_error(clock, key):
    reg = Allowed(clock=clock)
    with pytest.raises(ValueError):
        reg.replace(key, [A])
    assert not reg.allows(key, A)
