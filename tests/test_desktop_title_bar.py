"""Barra de título do app de janela: acompanha a cor Base no tema escuro e fica como sempre no claro.

A cor chega da página (window.pywebview.api.theme), então tudo que não for ``#rrggbb`` volta às
cores de sempre. O pywebview não é necessário: a conta é uma função pura, e a parte do Windows
(DwmSetWindowAttribute) é trocada por um gravador.
"""

from __future__ import annotations

import pytest

from trackport import desktop

ORIGINAL_DARK = {"caption": "#05061a", "text": "#f4f3f8", "dark": True}
ORIGINAL_LIGHT = {"caption": "#ffffff", "text": "#17131f", "dark": False}


def _luminance(code: str) -> float:
    def lin(v: float) -> float:
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    r, g, b = (lin(int(code[i : i + 2], 16) / 255) for i in (1, 3, 5))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _contrast(a: str, b: str) -> float:
    la, lb = _luminance(a), _luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def test_sem_cor_a_barra_e_a_de_sempre():
    # a Original não manda cor: a barra fica idêntica à de antes das cores do fundo
    assert desktop.title_bar_colors("dark", None) == ORIGINAL_DARK
    assert desktop.title_bar_colors("dark") == ORIGINAL_DARK
    assert desktop.title_bar_colors("light", None) == ORIGINAL_LIGHT


def test_as_cores_de_sempre_continuam_as_mesmas():
    assert desktop.TITLE_BAR["dark"] == {"caption": "#05061a", "text": "#f4f3f8"}
    assert desktop.TITLE_BAR["light"] == {"caption": "#ffffff", "text": "#17131f"}


@pytest.mark.parametrize("base", ["#020a12", "#030c08", "#10040c", "#02030f"])
def test_no_escuro_a_barra_usa_a_base(base):
    colors = desktop.title_bar_colors("dark", base)
    assert colors["caption"] == base
    assert colors["text"] == "#f4f3f8"  # fundo escuro: texto claro, como sempre
    assert colors["dark"] is True


def test_aceita_maiusculas_e_devolve_minusculas():
    assert desktop.title_bar_colors("dark", "#0A0B1C")["caption"] == "#0a0b1c"


@pytest.mark.parametrize("base", ["#020a12", "#ffffff", None, "lixo"])
def test_no_claro_a_barra_continua_branca(base):
    assert desktop.title_bar_colors("light", base) == ORIGINAL_LIGHT


@pytest.mark.parametrize(
    "base",
    [
        "",
        " ",
        "#fff",  # abreviado não vale
        "fff000",  # sem #
        "#12345",
        "#1234567",
        "#gggggg",
        "#02030f\n",  # sobra de linha
        " #02030f",
        "#02030f ",
        "rgb(2, 3, 15)",
        "red",
        "url(javascript:alert(1))",
        "#02030f; color: red",
        "#０２０３０f",  # algarismos de largura total
        "#02030f\x00",
        0x02030F,
        1.5,
        True,
        ["#02030f"],
        {"caption": "#02030f"},
        b"#02030f",
    ],
)
def test_valor_invalido_usa_a_barra_de_sempre(base):
    assert desktop.title_bar_colors("dark", base) == ORIGINAL_DARK


def test_base_clara_no_escuro_ganha_texto_escuro():
    colors = desktop.title_bar_colors("dark", "#ffd24a")
    assert colors["caption"] == "#ffd24a"
    assert colors["text"] == desktop.TITLE_BAR["light"]["text"]
    assert colors["dark"] is False  # botões da janela escuros sobre fundo claro


@pytest.mark.parametrize(
    "base",
    [
        "#000000",
        "#02030f",
        "#1a1a1a",
        "#404040",
        "#808080",
        "#a0a0a0",
        "#c0c0c0",
        "#ffd24a",
        "#ffffff",
        "#0f6e7a",
        "#a33a3a",
    ],
)
def test_o_texto_e_o_de_maior_contraste(base):
    colors = desktop.title_bar_colors("dark", base)
    light, dark = desktop.TITLE_BAR["dark"]["text"], desktop.TITLE_BAR["light"]["text"]
    chosen, other = (light, dark) if colors["text"] == light else (dark, light)
    assert colors["text"] in (light, dark)
    assert _contrast(chosen, base) >= _contrast(other, base)
    assert colors["dark"] is (colors["text"] == light)


# ── a ponte (window.pywebview.api.theme) ──────────────────────────────────────────────────────


@pytest.fixture
def windows(monkeypatch):
    """Faz a ponte achar a janela e grava o que iria para o DwmSetWindowAttribute."""
    calls: list[tuple[int, int]] = []
    monkeypatch.setattr(desktop.sys, "platform", "win32")
    monkeypatch.setattr(desktop, "_find_hwnd", lambda title: 7)
    monkeypatch.setattr(desktop, "_dwm_set", lambda hwnd, attr, value: calls.append((attr, value)))
    return calls


def _expected(caption: str, text: str, dark: bool) -> list[tuple[int, int]]:
    return [(20, 1 if dark else 0), (35, desktop._rgb(caption)), (36, desktop._rgb(text))]


def test_ponte_original_pinta_como_sempre(windows):
    assert desktop.Bridge().theme("dark") is True
    assert windows == _expected("#05061a", "#f4f3f8", True)


def test_ponte_com_base_pinta_a_base(windows):
    assert desktop.Bridge().theme("dark", "#020a12") is True
    assert windows == _expected("#020a12", "#f4f3f8", True)


def test_ponte_base_clara_pinta_texto_escuro(windows):
    assert desktop.Bridge().theme("dark", "#ffffff") is True
    assert windows == _expected("#ffffff", "#17131f", False)


def test_ponte_claro_ignora_a_base(windows):
    assert desktop.Bridge().theme("light", "#020a12") is True
    assert windows == _expected("#ffffff", "#17131f", False)


def test_ponte_valor_invalido_pinta_como_sempre(windows):
    assert desktop.Bridge().theme("dark", "javascript:alert(1)") is True
    assert windows == _expected("#05061a", "#f4f3f8", True)


def test_ponte_tema_desconhecido_nao_pinta(windows):
    assert desktop.Bridge().theme("azul", "#020a12") is False
    assert windows == []


def test_ponte_sem_janela_nao_pinta(monkeypatch):
    calls: list[tuple[int, int]] = []
    monkeypatch.setattr(desktop.sys, "platform", "win32")
    monkeypatch.setattr(desktop, "_find_hwnd", lambda title: 0)
    monkeypatch.setattr(desktop, "_dwm_set", lambda hwnd, attr, value: calls.append((attr, value)))
    assert desktop.Bridge().theme("dark", "#020a12") is False
    assert calls == []


def test_ponte_fora_do_windows_nao_faz_nada(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "linux")
    assert desktop.Bridge().theme("dark", "#020a12") is False
