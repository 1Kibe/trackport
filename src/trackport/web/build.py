"""Compila a interface na primeira execução, para quem clonou o repositório.

Pacotes publicados já trazem a interface pronta em `static/`; no código-fonte ela é gerada a
partir de `web/` com o npm (Node.js). Sem npm, o servidor mostra uma página explicando o passo.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

STATIC_DIR = Path(__file__).parent / "static"
WEB_DIR = Path(__file__).resolve().parents[3] / "web"  # src/trackport/web/build.py → <repo>/web


def ensure_built(
    static_dir: Path = STATIC_DIR,
    web_dir: Path = WEB_DIR,
    run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
) -> bool:
    """Garante a interface compilada. Devolve False se não der (o servidor segue sem ela)."""
    if (static_dir / "index.html").is_file():
        return True
    npm = shutil.which("npm")
    if not (web_dir / "package.json").is_file() or not npm:
        return False
    print("  Compilando a interface (só na primeira vez; leva cerca de um minuto)...")
    install = "ci" if (web_dir / "package-lock.json").is_file() else "install"
    for args in ([npm, install, "--no-fund", "--no-audit"], [npm, "run", "build"]):
        result = run(args, cwd=web_dir)
        if result.returncode != 0:
            print(f"  Não consegui compilar a interface ({' '.join(args[1:])} falhou).", file=sys.stderr)
            return False
    return (static_dir / "index.html").is_file()
