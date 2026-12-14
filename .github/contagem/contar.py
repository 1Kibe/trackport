"""Conta os downloads das releases, sem os que o próprio projeto fez e sem perguntar nada a quem usa.

O GitHub guarda um total por arquivo, e cada caminho de instalação baixa um arquivo diferente:

- botão do site e do README: o nome fixo (`TrackPort-windows-x64.exe`, `TrackPort-android.apk`);
- atualização pelo app: o nome com a versão, sempre junto com o arquivo de hash
  (`SHA256SUMS.txt` no Windows, `.apk.sha256` no Android);
- instalação de uma linha: o `.whl`, também junto com o `SHA256SUMS.txt`;
- Scoop, winget e página da release: o nome com a versão, quase sempre sem o hash.

Por isso o número de atualizações é uma estimativa: o menor entre o programa e o hash que o acompanha.

Uso: gh api --paginate --slurp repos/1Kibe/trackport/releases | python contar.py [--selo arquivo.json]
A tabela sai em Markdown. `nossos.json` traz, por versão, quantas vezes o projeto baixou cada arquivo
(testes da release e robôs); some ali quando precisar baixar de uma release.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

OURS = Path(__file__).with_name("nossos.json")
WINDOWS, ANDROID, SUMS = "TrackPort-windows-x64.exe", "TrackPort-android.apk", "SHA256SUMS.txt"
TAG = re.compile(r"v(\d+\.\d+\.\d+)")
# a primeira versão a que o app chegava sozinho: o botão de atualizar saiu na 0.2.0 no Windows, e o
# primeiro APK foi o da 0.3.1. Antes disso, quem baixou o hash conferiu o arquivo à mão
WINDOWS_UPDATES_SINCE, ANDROID_UPDATES_SINCE = (0, 2, 1), (0, 3, 2)


@dataclass(frozen=True)
class Version:
    tag: str
    windows_new: int
    android_new: int
    one_line: int
    windows_stores: int
    windows_updates: int
    android_updates: int
    ours: int

    @property
    def total(self) -> int:
        new = self.windows_new + self.android_new + self.one_line + self.windows_stores
        return new + self.windows_updates + self.android_updates


def count(release: dict, ours: dict[str, int]) -> Version | None:
    """Os downloads de uma release por caminho, ou None se a tag não é de uma versão."""
    match = TAG.fullmatch(release.get("tag_name") or "")
    if match is None:
        return None
    version = match[1]
    raw = {asset["name"]: asset["download_count"] for asset in release["assets"]}

    def got(name: str) -> int:
        # o total do GitHub chega com atraso: logo depois de um teste, o desconto pode passar dele
        return max(0, raw.get(name, 0) - ours.get(name, 0))

    exe, apk = f"TrackPort-{version}-windows-x64.exe", f"TrackPort-{version}-android.apk"
    wheel = f"trackport-{version}-py3-none-any.whl"
    number = tuple(map(int, version.split(".")))
    windows_updates = android_updates = 0
    if number >= WINDOWS_UPDATES_SINCE:
        windows_updates = min(got(exe), max(0, got(SUMS) - got(wheel)))
    if number >= ANDROID_UPDATES_SINCE:
        android_updates = min(got(apk), got(f"{apk}.sha256"))
    programs = (WINDOWS, ANDROID, exe, apk, wheel)
    return Version(
        tag=release["tag_name"],
        windows_new=got(WINDOWS),
        # até a 0.4.0 o botão do site abria a página da release, e o APK só tinha o nome com a versão
        android_new=got(ANDROID) + got(apk) - android_updates,
        one_line=got(wheel),
        windows_stores=got(exe) - windows_updates,
        windows_updates=windows_updates,
        android_updates=android_updates,
        ours=sum(min(raw.get(name, 0), ours.get(name, 0)) for name in programs),
    )


def table(versions: list[Version]) -> str:
    total = sum(v.total for v in versions)
    updates = sum(v.windows_updates + v.android_updates for v in versions)
    lines = [
        "## Downloads do TrackPort",
        "",
        f"**{total}** no total: {total - updates} instalações e {updates} atualizações pelo app. "
        f"Fora da conta: {sum(v.ours for v in versions)} downloads do próprio projeto (testes e robôs).",
        "",
        "| Versão | Windows, site | Android | Uma linha | Scoop, winget e página "
        "| Atualizou no Windows | Atualizou no Android |",
        "|---|--:|--:|--:|--:|--:|--:|",
    ]
    for v in versions:
        cells = (
            v.windows_new,
            v.android_new,
            v.one_line,
            v.windows_stores,
            v.windows_updates,
            v.android_updates,
        )
        lines.append(f"| {v.tag} | " + " | ".join(map(str, cells)) + " |")
    lines += [
        "",
        "Quem atualiza já tinha o app: as duas últimas colunas somadas dão uma ideia de quantos aparelhos "
        "usavam o TrackPort quando a versão saiu. É uma estimativa: quem não atualizou fica de fora, e robôs "
        "de terceiros (antivírus, winget) ainda entram na conta. O PyPI não aparece aqui.",
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Conta os downloads das releases do TrackPort.")
    parser.add_argument("--selo", type=Path, help="grava também o JSON do selo do README (shields.io)")
    args = parser.parse_args(argv)
    ours = json.loads(OURS.read_text(encoding="utf-8"))
    releases = [release for page in json.load(sys.stdin) for release in page]
    counted = (count(release, ours.get(release.get("tag_name"), {})) for release in releases)
    versions = [version for version in counted if version is not None]
    if args.selo:
        args.selo.parent.mkdir(parents=True, exist_ok=True)
        message = str(sum(version.total for version in versions))
        badge = {"schemaVersion": 1, "label": "downloads", "message": message}
        args.selo.write_text(json.dumps(badge) + "\n", encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(table(versions))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
