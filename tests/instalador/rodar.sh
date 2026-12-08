#!/usr/bin/env bash
# Teste de ponta a ponta dos instaladores de uma linha (site/instalar.sh e site/instalar.ps1), rodado
# pelo workflow "Instaladores de uma linha". Monta uma release de mentira com o pacote da pasta dada,
# serve tudo num servidor local e cola a linha do site, como alguém colaria:
#
#   bash tests/instalador/rodar.sh sh <pasta do .whl>          # Linux e macOS
#   bash tests/instalador/rodar.sh pwsh <pasta do .whl>        # Windows, PowerShell 7
#   bash tests/instalador/rodar.sh powershell <pasta do .whl>  # Windows, PowerShell 5.1
#
# Primeiro com o SHA-256 errado (tem que parar sem instalar nada), depois com o certo. Instala de
# verdade (uv, FFmpeg e o comando trackport): é para máquinas descartáveis, como as do CI.
set -euo pipefail

kind=$1
wheels=$(cd "$2" && pwd)
root=$(cd "$(dirname "$0")/../.." && pwd)
port=${PORT:-8921}
base="http://127.0.0.1:$port"
work=$(mktemp -d)

whl=$(cd "$wheels" && ls trackport-*-py3-none-any.whl)
version=${whl#trackport-}
version=${version%-py3-none-any.whl}
if command -v sha256sum >/dev/null; then
  hash=$(sha256sum "$wheels/$whl" | cut -d ' ' -f 1)
else
  hash=$(shasum -a 256 "$wheels/$whl" | cut -d ' ' -f 1)
fi

# releases/: a certa; ruim/: o mesmo pacote com outro SHA-256 publicado
srv="$work/srv"
for release in releases ruim; do
  mkdir -p "$srv/$release/latest/download" "$srv/$release/download/v$version"
  cp "$wheels/$whl" "$srv/$release/download/v$version/"
done
printf '%s  %s\n' "$hash" "$whl" >"$srv/releases/latest/download/SHA256SUMS.txt"
printf '%064d  %s\n' 0 "$whl" >"$srv/ruim/latest/download/SHA256SUMS.txt"
cp "$root/site/instalar.sh" "$root/site/instalar.ps1" "$srv/"

case "$OSTYPE" in
  msys* | cygwin*) python=python ;;
  *) python=python3 ;;
esac
"$python" -m http.server "$port" --bind 127.0.0.1 --directory "$srv" >"$work/servidor.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
curl -fsS --retry 20 --retry-connrefused --retry-delay 1 -o /dev/null "$base/instalar.sh"

case "$kind" in
  sh)
    echo "::group::Release com o SHA-256 errado"
    if curl -fsSL "$base/instalar.sh" | TRACKPORT_RELEASES="$base/ruim" sh; then
      echo "::error::Instalou com o SHA-256 errado"
      exit 1
    fi
    export PATH="$HOME/.local/bin:$PATH"
    if uv tool list 2>/dev/null | grep -q '^trackport '; then
      echo "::error::O trackport ficou instalado depois da release com o SHA-256 errado"
      exit 1
    fi
    echo "::endgroup::"

    curl -fsSL "$base/instalar.sh" | TRACKPORT_RELEASES="$base/releases" sh
    "$(uv tool dir --bin)/trackport" --version
    ffmpeg -version | head -n 1
    tool_python="$(uv tool dir)/trackport/bin/python"
    ;;
  pwsh | powershell)
    cat >"$work/teste.ps1" <<EOF
\$ErrorActionPreference = 'Stop'
\$env:TRACKPORT_RELEASES = '$base/ruim'
\$stopped = \$false
try { irm '$base/instalar.ps1' | iex } catch { \$stopped = \$true; Write-Host "Parou, como devia: \$_" }
if (-not \$stopped) { throw 'Instalou com o SHA-256 errado' }
if (Get-Command trackport -ErrorAction SilentlyContinue) { throw 'O trackport ficou instalado depois da release errada' }

\$env:TRACKPORT_RELEASES = '$base/releases'
irm '$base/instalar.ps1' | iex
# na mesma janela, sem abrir outra: o script atualizou o PATH dela
trackport --version
if (\$LASTEXITCODE -ne 0) { throw 'trackport --version falhou' }
ffmpeg -version | Select-Object -First 1
EOF
    "$kind" -NoProfile -ExecutionPolicy Bypass -File "$work/teste.ps1"
    export PATH="$HOME/.local/bin:$PATH"
    tool_python="$(uv tool dir)/trackport/Scripts/python.exe"
    ;;
  *)
    echo "uso: rodar.sh sh|pwsh|powershell <pasta do .whl>" >&2
    exit 2
    ;;
esac

# o Deno do PyPI veio junto, ao lado do Python do TrackPort, e é o runtime que o yt-dlp e o app acham
"$tool_python" - <<'EOF'
import sysconfig

from yt_dlp.utils._jsruntime import DenoJsRuntime

from trackport import ytdlp

info = DenoJsRuntime().info
print(info)
assert info is not None and info.supported, info
assert info.path.startswith(sysconfig.get_path("scripts")), info.path
assert ytdlp.find_js_runtime() == "deno"
EOF
echo "Instalador de uma linha ($kind): ok"
