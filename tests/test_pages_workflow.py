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
