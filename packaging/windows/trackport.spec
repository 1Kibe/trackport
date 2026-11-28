# PyInstaller: monta o TrackPort para Windows numa pasta (dist/TrackPort), com a interface
# compilada, o ícone, o ffmpeg e o runtime JS do yt-dlp. O instalador (trackport.iss) empacota
# essa pasta.
#
#   uv sync --extra desktop --group build
#   cd web && npm ci && npm run build && cd ..
#   uv run pyinstaller packaging/windows/trackport.spec --noconfirm
#
# TRACKPORT_BIN: pasta com ffmpeg.exe, ffprobe.exe (e as DLLs, se for a versão "shared") e
# deno.exe. Padrão: build/bin.
import os
import re
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata
from PyInstaller.utils.win32.versioninfo import (
    FixedFileInfo,
    StringFileInfo,
    StringStruct,
    StringTable,
    VarFileInfo,
    VarStruct,
    VSVersionInfo,
)

ROOT = Path(SPECPATH).resolve().parents[1]  # noqa: F821 — SPECPATH vem do PyInstaller
SRC = ROOT / "src" / "trackport"
BIN = Path(os.environ.get("TRACKPORT_BIN") or ROOT / "build" / "bin")
ICON = SRC / "assets" / "trackport.ico"

if not (SRC / "web" / "static" / "index.html").is_file():
    raise SystemExit("Interface não compilada: rode `npm ci && npm run build` em web/ antes.")
tools = sorted(p for p in BIN.glob("*") if p.suffix.lower() in (".exe", ".dll"))
missing = {"ffmpeg.exe", "ffprobe.exe", "deno.exe"} - {p.name.lower() for p in tools}
if missing:
    raise SystemExit(f"Faltam em {BIN}: {', '.join(sorted(missing))}")

pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
version = re.search(r'(?m)^version = "([^"]+)"', pyproject).group(1)
numbers = tuple(int(n) for n in re.findall(r"\d+", version)[:3]) + (0,)
info = VSVersionInfo(
    ffi=FixedFileInfo(filevers=numbers, prodvers=numbers),
    kids=[
        StringFileInfo(
            [
                StringTable(
                    "041604B0",  # português (Brasil), Unicode
                    [
                        StringStruct("CompanyName", "1Kibe"),
                        StringStruct("FileDescription", "TrackPort"),
                        StringStruct("FileVersion", version),
                        StringStruct("InternalName", "TrackPort"),
                        StringStruct("LegalCopyright", "MIT"),
                        StringStruct("OriginalFilename", "TrackPort.exe"),
                        StringStruct("ProductName", "TrackPort"),
                        StringStruct("ProductVersion", version),
                    ],
                )
            ]
        ),
        VarFileInfo([VarStruct("Translation", [0x0416, 1200])]),
    ],
)

a = Analysis(  # noqa: F821
    [str(ROOT / "packaging" / "windows" / "trackport_app.py")],
    pathex=[str(ROOT / "src")],
    datas=[
        (str(SRC / "web" / "static"), "trackport/web/static"),
        (str(SRC / "assets"), "trackport/assets"),
        *collect_data_files("yt_dlp_ejs"),
        *collect_data_files("ytmusicapi"),
        *copy_metadata("trackport"),  # __version__ vem dos metadados do pacote
        # executáveis como dados: vão como estão para bin/, sem análise de dependências
        *[(str(p), "bin") for p in tools],
    ],
    hiddenimports=[*collect_submodules("trackport"), *collect_submodules("uvicorn"), "yt_dlp_ejs"],
    excludes=["pytest", "_pytest", "IPython"],
    noarchive=False,
)
pyz = PYZ(a.pure)  # noqa: F821
exe = EXE(  # noqa: F821
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="TrackPort",
    icon=str(ICON),
    version=info,
    console=False,
    upx=False,  # UPX aumenta os falsos positivos de antivírus
)
coll = COLLECT(exe, a.binaries, a.datas, name="TrackPort", upx=False)  # noqa: F821
