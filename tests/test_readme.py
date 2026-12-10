import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# o README.md em inglês é o que o GitHub e os buscadores mostram; o seletor no topo leva ao português
READMES = {"README.md": "Install", "README.pt-BR.md": "Como instalar"}
DOCS = [*(ROOT / name for name in READMES), *sorted((ROOT / "docs").glob("*.md"))]
REAL_IDS = [
    r"open\.spotify\.com/(?:intl-[\w-]+/)?(?:playlist|album|track)/[A-Za-z0-9]{22}",
    r"deezer\.com/(?:[a-z]{2}/)?(?:playlist|album|track|profile)/\d+",
    r"youtube\.com/(?:playlist\?list=|watch\?v=)[\w-]{6,}",
    r"youtu\.be/[\w-]{6,}",
]


def test_no_real_catalog_ids():
    for doc in DOCS:
        text = doc.read_text(encoding="utf-8")
        for pattern in REAL_IDS:
            assert not re.search(pattern, text), (doc.name, pattern)


def test_site_link_and_download_section_first():
    for name, install in READMES.items():
        text = (ROOT / name).read_text(encoding="utf-8")
        assert "https://1kibe.github.io/trackport/" in text, name
        assert re.findall(r"^## (.+)$", text, re.M)[0] == install, name


def test_readme_images_exist():
    for name in READMES:
        text = (ROOT / name).read_text(encoding="utf-8")
        for ref in re.findall(r'(?:\]\(|src=")(docs/imagens/[^)"]+)', text):
            assert (ROOT / ref).is_file(), ref


def test_language_switch_both_ways_with_the_same_content():
    en = (ROOT / "README.md").read_text(encoding="utf-8")
    pt = (ROOT / "README.pt-BR.md").read_text(encoding="utf-8")
    assert "**English** · [Português](README.pt-BR.md)" in en.split("\n---\n", 1)[0]
    assert "[English](README.md) · **Português**" in pt.split("\n---\n", 1)[0]
    # as duas versões mostram as mesmas imagens, os mesmos downloads, as mesmas linhas e as mesmas seções
    for pattern in (
        r'src="(docs/imagens/[^"]+)"',
        r"(https://github\.com/1Kibe/trackport/releases[^)\s\"]*)",
        r"^(curl .+|irm .+)$",
        r"^(## )",
    ):
        assert re.findall(pattern, en, re.M) == re.findall(pattern, pt, re.M), pattern


def test_demo_animation_at_top():
    # imagem animada toca sozinha no GitHub; vídeo enviado não (ele tira autoplay e loop)
    for name in READMES:
        top = (ROOT / name).read_text(encoding="utf-8").split("\n---\n", 1)[0]
        assert 'src="docs/imagens/apresentacao.webp"' in top, name
    data = (ROOT / "docs/imagens/apresentacao.webp").read_bytes()
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    assert data[12:16] == b"VP8X" and data[20] & 0x02, "WebP sem animação"
    assert b"ANIM" in data[:64]
    # 1280 px deixa os textos da interface legíveis; abaixo disso eles borram
    assert int.from_bytes(data[24:27], "little") + 1 >= 1280
    assert len(data) <= 16 * 1024 * 1024
