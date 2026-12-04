"""Erros da prévia: códigos estáveis, textos curtos e nada do erro original."""

from __future__ import annotations

import errno
import re

import pytest

from trackport.preview import errors


def test_every_code_has_a_short_message_without_paths_urls_or_ids():
    assert set(errors.MESSAGES) == set(errors.CODES)
    for code, text in errors.MESSAGES.items():
        assert re.fullmatch(r"[a-z_]+", code)
        assert 0 < len(text) <= 120, code
        assert "/" not in text and "\\" not in text, code
        assert "http" not in text.lower(), code
        # nada parecido com um id: letras misturadas com números, "_" ou "-"
        assert not any(re.search(r"[0-9_-]", w) and re.search(r"[A-Za-z]", w) for w in text.split()), code


def test_codes_cover_what_the_screen_must_tell_apart():
    for code in ("not_allowed", "too_long", "too_large", "timeout", "unsupported", "cancelled"):
        assert code in errors.CODES
    for code in ("network", "no_space", "failed", "not_found"):
        assert code in errors.CODES


def test_unknown_code_becomes_failed_and_the_original_text_is_never_kept():
    e = errors.PreviewError("C:\\Users\\alguem\\segredo https://x.test/a?v=dQw4w9WgXcQ")
    assert e.code == errors.FAILED
    assert e.message == errors.MESSAGES[errors.FAILED]
    assert str(e) == e.message
    assert e.as_dict() == {"code": errors.FAILED, "message": errors.MESSAGES[errors.FAILED]}


def test_worker_exit_codes_round_trip_and_anything_else_is_failed():
    for code in (errors.TOO_LONG, errors.TOO_LARGE, errors.UNSUPPORTED, errors.NETWORK, errors.NO_SPACE):
        assert errors.from_exit(errors.exit_code(code)) == code
    assert errors.from_exit(0) is None
    for other in (1, 2, -9, 137, 255, errors.exit_code(errors.FAILED)):
        assert errors.from_exit(other) == errors.FAILED
    assert errors.exit_code("o que for") == errors.exit_code(errors.FAILED)


@pytest.mark.parametrize(
    ("exc", "code"),
    [
        (OSError(errno.ENOSPC, "No space left on device"), errors.NO_SPACE),
        (OSError(errno.EDQUOT, "Disk quota exceeded"), errors.NO_SPACE),
        (OSError(errno.EACCES, "Permission denied"), errors.FAILED),
        (ValueError("x"), errors.FAILED),
    ],
)
def test_disk_full_is_told_apart_from_other_errors(exc, code):
    assert errors.code_for(exc) == code


def test_windows_disk_full_codes_are_no_space():
    for winerror in (39, 112):
        e = OSError(None, "disco cheio")
        e.winerror = winerror
        assert errors.code_for(e) == errors.NO_SPACE


def test_messages_name_the_service_of_the_audio():
    assert errors.message(errors.TOO_LONG) == errors.MESSAGES[errors.TOO_LONG]
    assert errors.message(errors.TOO_LONG, "youtube_music").endswith("Ouça no YouTube Music.")
    for code in errors.CODES:
        text = errors.message(code, "soundcloud")
        assert "YouTube" not in text, code
    assert errors.message(errors.NETWORK, "soundcloud").startswith("Não consegui falar com o SoundCloud.")
    assert errors.message(errors.FAILED, "soundcloud").endswith("Ouça no SoundCloud.")
    assert errors.message("estranho", "soundcloud") == errors.message(errors.FAILED, "soundcloud")
