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


def test_downloads_badge_counts_only_exe_and_apk():
    # o selo do README lê o JSON que este workflow publica; o agendamento mantém o número em dia
    text = WF.read_text(encoding="utf-8")
    assert "schedule:" in text and "cron:" in text
    assert "site/selos/downloads.json" in text
    pattern = re.search(r'test\("(.+?)"\)', text).group(1).replace("\\\\", "\\")
    names = [
        "TrackPort-windows-x64.exe",
        "TrackPort-0.4.0-windows-x64.exe",
        "TrackPort-0.4.0-android.apk",
        "TrackPort-0.4.0-android.apk.sha256",
        "SHA256SUMS.txt",
        "trackport-0.4.0-py3-none-any.whl",
    ]
    assert [n for n in names if re.search(pattern, n)] == names[:3]
    readme = (WF.parents[2] / "README.md").read_text(encoding="utf-8")
    json_url = "https%3A%2F%2F1kibe.github.io%2Ftrackport%2Fselos%2Fdownloads.json"
    assert f"img.shields.io/endpoint?url={json_url}" in readme
    assert "github/downloads/1Kibe/trackport/total" not in readme
