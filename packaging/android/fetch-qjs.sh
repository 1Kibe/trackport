#!/usr/bin/env bash
# Baixa o QuickJS-ng (binário oficial para Linux arm64, estático), confere o SHA-256 e coloca em
# jniLibs como libqjs.so. O yt-dlp usa o QuickJS para o JavaScript do YouTube.
#
#   packaging/android/fetch-qjs.sh
set -euo pipefail
export LC_ALL=C

# Ao trocar a versão, atualize também packaging/android/THIRD-PARTY.txt.
readonly QJS_VERSION=v0.18.0
readonly QJS_FILE=qjs-linux-aarch64
readonly QJS_URL="https://github.com/quickjs-ng/quickjs/releases/download/$QJS_VERSION/$QJS_FILE"
# o mesmo "digest" que o GitHub publica para o arquivo no release
readonly QJS_SHA256=2c005c7171424a598d31c53c8dc4a0ae2e4958eb6fbb37908c885a307c78187c

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
readonly OUTPUT="$SCRIPT_DIR/../../android/app/src/main/jniLibs/arm64-v8a/libqjs.so"

WORK=""   # pasta temporária criada por este script
STAGED="" # cópia ainda não promovida, ao lado do destino

die() {
  printf 'erro: %s\n' "$*" >&2
  exit 1
}

# apaga somente o que este script criou
cleanup() {
  if [[ -n "$STAGED" ]]; then rm -f -- "$STAGED"; fi
  if [[ -n "$WORK" ]]; then rm -rf -- "$WORK"; fi
}

sha256_of() {
  local got
  got="$(sha256sum <"$1")"
  printf '%s' "${got%% *}"
}

[[ $# -eq 0 ]] || die "uso: fetch-qjs.sh (sem argumentos)"
[[ -n "$QJS_SHA256" ]] ||
  die "QJS_SHA256 está vazio. Nada foi baixado. Preencha com o digest oficial do release $QJS_VERSION."
[[ "$QJS_SHA256" =~ ^[0-9a-f]{64}$ ]] ||
  die "QJS_SHA256 não é um SHA-256 (64 caracteres de 0-9 e a-f). Nada foi baixado."
for tool in curl sha256sum mktemp; do
  command -v "$tool" >/dev/null 2>&1 || die "falta a ferramenta $tool no PATH"
done

if [[ -f "$OUTPUT" && "$(sha256_of "$OUTPUT")" == "$QJS_SHA256" ]]; then
  echo "o QuickJS $QJS_VERSION já está no lugar: $OUTPUT"
  exit 0
fi

trap cleanup EXIT
WORK="$(mktemp -d "${TMPDIR:-/tmp}/trackport-qjs.XXXXXX")"

curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  --tlsv1.2 --retry 3 --output "$WORK/$QJS_FILE" "$QJS_URL"

got="$(sha256_of "$WORK/$QJS_FILE")"
[[ "$got" == "$QJS_SHA256" ]] ||
  die "SHA-256 de $QJS_FILE não confere (esperado $QJS_SHA256, veio $got). O destino não foi alterado."

# só depois de conferido o arquivo vai para o destino, e de uma vez
mkdir -p "$(dirname "$OUTPUT")"
STAGED="$OUTPUT.parcial.$$"
cp "$WORK/$QJS_FILE" "$STAGED"
chmod 755 "$STAGED"
mv -f "$STAGED" "$OUTPUT"
STAGED=""

echo "QuickJS $QJS_VERSION conferido: $OUTPUT"
