from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
COMMONS = "https://commons.wikimedia.org/wiki/File:"
NAMES = [
    ("Noite Sem Fim", "Aurora Vesper"),
    ("Mesa Para Dois", "Os Lampiões"),
    ("Céu de Março", "Lina Arvoredo"),
    ("Ilha Quieta", "Cipreste"),
    ("Manhã Vermelha", "Kaio Nami"),
    ("Vapor e Luar", "Os Trilhos"),
    ("Doze Casas", "Íris Valente"),
    ("Órbita Lenta", "Orquestra Nebulosa"),
]
FONTS = ["geist-latin.woff2", "geist-latin-ext.woff2", "geist-mono-latin.woff2", "geist-mono-latin-ext.woff2"]


def test_covers_are_eight_small_jpegs():
    names = sorted(p.name for p in (SITE / "capas").iterdir())
    assert names == [f"{i:02d}.jpg" for i in range(1, 9)]
    for name in names:
        data = (SITE / "capas" / name).read_bytes()
        assert data[:2] == b"\xff\xd8", name
        assert len(data) <= 150_000, name


def test_fonts_ship_with_ofl_license():
    for name in FONTS:
        assert (SITE / "fontes" / name).read_bytes()[:4] == b"wOF2", name
    for lic in ("LICENSE-geist.txt", "LICENSE-geist-mono.txt"):
        assert "open font license" in (SITE / "fontes" / lic).read_text(encoding="utf-8").lower()


def test_favicon_is_brand_icon():
    assert (SITE / "favicon.svg").read_bytes() == (ROOT / "assets/brand/trackport-icon.svg").read_bytes()


def test_credits_file_lists_every_cover():
    text = (SITE / "creditos.txt").read_text(encoding="utf-8")
    assert text.count(COMMONS) == 8
    for title, artist in NAMES:
        assert f"{title} — {artist}" in text
    assert "fictícios" in text
