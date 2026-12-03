import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = [ROOT / "README.md", *sorted((ROOT / "docs").glob("*.md"))]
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
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "https://1kibe.github.io/trackport/" in text
    assert re.findall(r"^## (.+)$", text, re.M)[0] == "Baixar"


def test_readme_images_exist():
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    for ref in re.findall(r'(?:\]\(|src=")(docs/imagens/[^)"]+)', text):
        assert (ROOT / ref).is_file(), ref


def test_demo_video_at_top():
    # o GitHub só mostra o player quando o link do vídeo enviado fica sozinho numa linha
    text = (ROOT / "README.md").read_text(encoding="utf-8")
    top = text.split("\n---\n", 1)[0]
    assert re.search(r"^https://github\.com/user-attachments/assets/[0-9a-f-]{36}$", top, re.M)
