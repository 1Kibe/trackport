import re
from pathlib import Path

WF = Path(__file__).resolve().parents[1] / ".github/workflows/pages.yml"


def test_actions_pinned_by_sha():
    uses = re.findall(r"uses:\s*(\S+)(.*)", WF.read_text(encoding="utf-8"))
    assert len(uses) == 4
    for ref, comment in uses:
        assert re.fullmatch(r"[\w.-]+/[\w.-]+@[0-9a-f]{40}", ref), ref
        assert re.match(r"\s*# v\d", comment), ref


def test_permissions_triggers_and_target():
    text = WF.read_text(encoding="utf-8")
    for line in (
        "contents: read",
        "pages: write",
        "id-token: write",
        "workflow_dispatch:",
        '- "site/**"',
        '- ".github/workflows/pages.yml"',
        "path: site",
        "name: github-pages",
        "persist-credentials: false",
        "cancel-in-progress: false",
    ):
        assert line in text, line
    for bad in ("pull_request", "secrets.", "write-all"):
        assert bad not in text, bad


def test_downloads_badge_comes_from_the_counter():
    # o selo do README lê o JSON que este workflow publica; o agendamento mantém o número em dia
    text = WF.read_text(encoding="utf-8")
    assert "schedule:" in text and "cron:" in text
    assert "python3 .github/contagem/contar.py --selo site/selos/downloads.json" in text
    assert '- ".github/contagem/**"' in text
    readme = (WF.parents[2] / "README.md").read_text(encoding="utf-8")
    json_url = "https%3A%2F%2F1kibe.github.io%2Ftrackport%2Fselos%2Fdownloads.json"
    assert f"img.shields.io/endpoint?url={json_url}" in readme
    assert "github/downloads/1Kibe/trackport/total" not in readme


def test_pypi_takes_the_wheel_without_adding_a_download():
    # cada tentativa de publicar baixava o .whl da release e entrava no contador (7 vezes na 0.5.0)
    text = (WF.parent / "pypi.yml").read_text(encoding="utf-8")
    assert "gh run download" in text and "actions: read" in text
    assert text.index("gh run download") < text.index("gh release download")
    assert "sha256sum --check --strict" in text
