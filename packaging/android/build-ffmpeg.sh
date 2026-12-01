#!/usr/bin/env bash
# Compila o LAME e o ffmpeg do app Android: um executável PIE arm64 (API 30), LGPL, com só o que o
# TrackPort usa e ligado apenas à libc, à libm e à libdl do Android.
#
# Roda em Linux x86_64, com um NDK já instalado (o script não baixa o NDK).
#
#   packaging/android/build-ffmpeg.sh <pasta do NDK>           compila, confere e instala
#   packaging/android/build-ffmpeg.sh --verificar <binário>    só confere um executável pronto
#   packaging/android/build-ffmpeg.sh --conferir-hashes        só confere se os hashes estão preenchidos
set -euo pipefail
export LC_ALL=C # as saídas do file e do readelf são lidas pelo script

# ---------------------------------------------------------------------------------------------------
# Versões fixas. Ao trocar qualquer uma, atualize também packaging/android/THIRD-PARTY.txt.
# ---------------------------------------------------------------------------------------------------
readonly ANDROID_API=30
readonly NDK_REVISION=30.0.16248370 # r30 (LTS)

readonly LAME_VERSION=3.100
readonly LAME_URL="https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz"
# publicado na página de arquivos do projeto: https://sourceforge.net/projects/lame/files/lame/3.100/
readonly LAME_SHA256=ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e

readonly FFMPEG_VERSION=9.0.3
readonly FFMPEG_URL="https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz"
# O ffmpeg.org não publica SHA-256, só assinaturas PGP. Este valor foi calculado depois de conferir a
# assinatura do 9.0.3 (assinada em 2026-11-28, "Good signature" pela chave com a impressão digital
# FCF9 86EA 15E6 E293 A564  4F10 B432 2F04 D676 58D8, a de https://ffmpeg.org/download.html).
# Ao trocar FFMPEG_VERSION, refaça isto com um chaveiro temporário (gpg --homedir <pasta nova>):
#   1. baixe $FFMPEG_URL, $FFMPEG_URL.asc e https://ffmpeg.org/ffmpeg-devel.asc
#   2. gpg --homedir <pasta> --import ffmpeg-devel.asc, e confira a impressão digital acima
#   3. gpg --homedir <pasta> --verify ffmpeg-<versão>.tar.xz.asc ffmpeg-<versão>.tar.xz
#      A resposta precisa ser "Good signature" e o VALIDSIG precisa trazer essa impressão digital
#   4. sha256sum ffmpeg-<versão>.tar.xz, e copie o resultado para a linha abaixo
readonly FFMPEG_SHA256=ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da

# ---------------------------------------------------------------------------------------------------
# Componentes do ffmpeg. Tudo começa desligado (--disable-everything); a lista abaixo é o que o
# TrackPort e o yt-dlp usam, e o script confere um por um depois do configure.
# ---------------------------------------------------------------------------------------------------
readonly PROTOCOLS=(file pipe)
# matroska lê WebM; mov lê MP4 e M4A; mpegts cobre o caso de o yt-dlp receber HLS
readonly DEMUXERS=(matroska mov ogg mp3 aac flac mpegts)
# mp3: a saída. mp4: o yt-dlp põe "-movflags +faststart" em toda saída, opção que só existe com o
# muxer mov (sem ele o ffmpeg para com "Unrecognized option"), e conserta M4A com "-f mp4".
# null: o volume é medido com "-f null -" (src/trackport/loudness.py)
readonly MUXERS=(mp3 mp4 null)
# mjpeg e png: a medição de volume lê o MP3 já com a capa, e o ffmpeg decodifica a imagem junto
readonly DECODERS=(opus vorbis aac mp3 mp3float flac mjpeg png)
# pcm_s16le e wrapped_avframe são as saídas de áudio e de imagem do muxer null
readonly ENCODERS=(libmp3lame pcm_s16le wrapped_avframe)
readonly PARSERS=(opus vorbis aac mpegaudio flac mjpeg png)
readonly BSFS=(aac_adtstoasc)
readonly FILTERS=(ebur128 aresample aformat anull)

# páginas de 16 KB: o NDK r28+ já alinha assim; a opção fica explícita para não depender disso
readonly PAGE_FLAGS="-Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384"
readonly PAGE_SIZE=16384
# as únicas bibliotecas que o executável pode pedir ao Android
readonly ALLOWED_LIBS=" libc.so libm.so libdl.so "

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
readonly OUTPUT="$SCRIPT_DIR/../../android/app/src/main/jniLibs/arm64-v8a/libffmpeg.so"

WORK=""   # pasta temporária criada por este script
STAGED="" # cópia ainda não promovida, ao lado do destino

die() {
  printf 'erro: %s\n' "$*" >&2
  exit 1
}

step() {
  printf '\n== %s\n' "$*"
}

# apaga somente o que este script criou
cleanup() {
  if [[ -n "$STAGED" ]]; then rm -f -- "$STAGED"; fi
  if [[ -n "$WORK" ]]; then rm -rf -- "$WORK"; fi
}

usage() {
  cat >&2 <<'EOF'
uso: build-ffmpeg.sh <pasta do NDK>
     build-ffmpeg.sh --verificar <binário>
     build-ffmpeg.sh --conferir-hashes
EOF
  exit 2
}

need_tools() {
  local tool missing=()
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
  done
  [[ ${#missing[@]} -eq 0 ]] || die "faltam estas ferramentas no PATH: ${missing[*]}"
}

check_hashes() {
  local name
  for name in LAME_SHA256 FFMPEG_SHA256; do
    [[ -n "${!name}" ]] ||
      die "$name está vazio. Nada foi baixado. Preencha com o valor oficial no topo de ${BASH_SOURCE[0]} (os passos estão nos comentários)."
    [[ "${!name}" =~ ^[0-9a-f]{64}$ ]] ||
      die "$name não é um SHA-256 (64 caracteres de 0-9 e a-f). Nada foi baixado."
  done
}

# fetch <url> <destino>: só HTTPS, inclusive nos redirecionamentos
fetch() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --tlsv1.2 --retry 3 --output "$2" "$1"
}

# check_sha256 <arquivo> <esperado>: sempre antes de extrair
check_sha256() {
  local got
  got="$(sha256sum <"$1")"
  got="${got%% *}"
  [[ "$got" == "$2" ]] ||
    die "SHA-256 de ${1##*/} não confere (esperado $2, veio $got). Nada foi extraído."
}

verify_binary() {
  local binary="$1" info header dynamic segments lib align loads=0
  need_tools file readelf
  [[ -f "$binary" ]] || die "não achei o executável: $binary"

  info="$(file -b "$binary")"
  [[ "$info" == *"ELF 64-bit"* ]] || die "não é um ELF de 64 bits: $info"
  [[ "$info" == *"aarch64"* ]] || die "não é aarch64: $info"
  [[ "$info" == *"dynamically linked"* ]] || die "deveria ser ligado dinamicamente: $info"
  [[ "$info" == *"interpreter /system/bin/linker64"* ]] ||
    die "o interpretador não é /system/bin/linker64: $info"

  header="$(readelf -h "$binary")"
  grep -Eq 'Machine:[[:space:]]+AArch64' <<<"$header" || die "readelf -h não diz AArch64"
  grep -Eq 'Type:[[:space:]]+DYN' <<<"$header" || die "não é PIE (o tipo deveria ser DYN)"

  dynamic="$(readelf -d "$binary")"
  while IFS= read -r lib; do
    [[ -z "$lib" || "$ALLOWED_LIBS" == *" $lib "* ]] ||
      die "pede $lib; só são aceitas:$ALLOWED_LIBS"
  done < <(sed -n 's/.*(NEEDED).*\[\(.*\)\].*/\1/p' <<<"$dynamic")

  # todo segmento carregado precisa estar alinhado a 16 KB ou mais (aparelhos com páginas de 16 KB)
  segments="$(readelf -lW "$binary")"
  while IFS= read -r align; do
    loads=$((loads + 1))
    ((align >= PAGE_SIZE)) || die "segmento LOAD alinhado a $align; o mínimo é $PAGE_SIZE (16 KB)"
  done < <(awk '$1 == "LOAD" { print $NF }' <<<"$segments")
  ((loads > 0)) || die "readelf -lW não mostrou nenhum segmento LOAD"

  printf '%s\n' "$info"
  printf 'bibliotecas pedidas: %s\n' "$(sed -n 's/.*(NEEDED).*\[\(.*\)\].*/\1/p' <<<"$dynamic" | tr '\n' ' ')"
  printf 'segmentos LOAD alinhados a 16 KB ou mais: %d\n' "$loads"
}

# require_define <arquivo.h> <macro> <valor>
require_define() {
  grep -q "^#define $2 $3\$" "$1" || die "o configure não deixou $2 = $3 (veja ${1##*/})"
}

# ---------------------------------------------------------------------------------------------------

case "${1-}" in
  --verificar)
    [[ $# -eq 2 ]] || usage
    verify_binary "$2"
    exit 0
    ;;
  --conferir-hashes)
    [[ $# -eq 1 ]] || usage
    check_hashes
    echo "hashes preenchidos"
    exit 0
    ;;
  -*) usage ;;
esac
[[ $# -eq 1 && -n "$1" ]] || usage

[[ -d "$1" ]] || die "a pasta do NDK não existe: $1 (o script não baixa o NDK)"
NDK="$(cd "$1" && pwd)"
readonly NDK

host="$(uname -s)/$(uname -m)"
[[ "$host" == "Linux/x86_64" ]] || die "só compila em Linux x86_64 (esta máquina é $host)"

need_tools curl sha256sum tar xz make awk sed grep file readelf mktemp

[[ -f "$NDK/source.properties" ]] || die "isto não parece um NDK (falta source.properties): $NDK"
revision="$(sed -n 's/^Pkg\.Revision[[:space:]]*=[[:space:]]*//p' "$NDK/source.properties" | tr -d '\r')"
[[ "$revision" == "$NDK_REVISION" ]] ||
  die "o NDK precisa ser o $NDK_REVISION (o informado é o ${revision:-desconhecido})"

readonly TOOLCHAIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64"
for tool in "aarch64-linux-android$ANDROID_API-clang" "aarch64-linux-android$ANDROID_API-clang++" \
  llvm-ar llvm-nm llvm-ranlib llvm-strip; do
  [[ -x "$TOOLCHAIN/bin/$tool" ]] ||
    die "o NDK não tem o compilador para Linux x86_64 -> arm64: falta bin/$tool"
done
readonly STATIC_ZLIB="$TOOLCHAIN/sysroot/usr/lib/aarch64-linux-android/libz.a"
[[ -f "$STATIC_ZLIB" ]] || die "o NDK não tem a libz.a para arm64"

check_hashes

# o configure do ffmpeg e o do LAME não aceitam espaços nos caminhos que recebem
tmp_base="${TMPDIR:-/tmp}"
[[ "$tmp_base" != *[[:space:]]* ]] ||
  die "a pasta temporária tem espaços ($tmp_base); rode com TMPDIR apontando para uma sem espaços"

trap cleanup EXIT
WORK="$(mktemp -d "$tmp_base/trackport-ffmpeg.XXXXXX")"
readonly PREFIX="$WORK/prefix"
# o NDK pode estar numa pasta com espaços: o link dá um caminho sem eles
ln -s "$TOOLCHAIN" "$WORK/toolchain"
readonly CC="$WORK/toolchain/bin/aarch64-linux-android$ANDROID_API-clang"
readonly CXX="$WORK/toolchain/bin/aarch64-linux-android$ANDROID_API-clang++"
readonly AR="$WORK/toolchain/bin/llvm-ar"
readonly NM="$WORK/toolchain/bin/llvm-nm"
readonly RANLIB="$WORK/toolchain/bin/llvm-ranlib"
readonly STRIP="$WORK/toolchain/bin/llvm-strip"

JOBS="$(nproc 2>/dev/null || echo 2)"
readonly JOBS

step "Baixa os fontes e confere o SHA-256"
fetch "$LAME_URL" "$WORK/lame.tar.gz"
check_sha256 "$WORK/lame.tar.gz" "$LAME_SHA256"
fetch "$FFMPEG_URL" "$WORK/ffmpeg.tar.xz"
check_sha256 "$WORK/ffmpeg.tar.xz" "$FFMPEG_SHA256"
tar -xzf "$WORK/lame.tar.gz" -C "$WORK"
tar -xJf "$WORK/ffmpeg.tar.xz" -C "$WORK"

# a zlib entra estática: numa pasta só com a libz.a, o ligador não pega a libz.so do sistema
mkdir -p "$WORK/zlib"
cp "$STATIC_ZLIB" "$WORK/zlib/libz.a"

step "LAME $LAME_VERSION"
cd "$WORK/lame-$LAME_VERSION"
# --disable-decoder deixa de fora o mpglib, que o LAME avisa ser GPL
./configure \
  --host=aarch64-linux-android \
  --prefix="$PREFIX" \
  --disable-shared \
  --enable-static \
  --disable-frontend \
  --disable-decoder \
  --with-pic \
  CC="$CC" AR="$AR" NM="$NM" RANLIB="$RANLIB" STRIP="$STRIP" \
  CFLAGS="-O2 -fPIC"
if grep -q '^#define HAVE_MPGLIB' config.h; then
  die "o LAME incluiu o decoder mpglib (GPL)"
fi
make -j"$JOBS"
make install

step "ffmpeg $FFMPEG_VERSION"
cd "$WORK/ffmpeg-$FFMPEG_VERSION"

join_by_comma() {
  local IFS=,
  printf '%s' "$*"
}

# --disable-autodetect também desliga as threads, de que o programa ffmpeg precisa
./configure \
  --prefix="$PREFIX" \
  --target-os=android \
  --arch=aarch64 \
  --cpu=armv8-a \
  --enable-cross-compile \
  --cc="$CC" --cxx="$CXX" --ar="$AR" --nm="$NM" --ranlib="$RANLIB" --strip="$STRIP" \
  --pkg-config=false \
  --enable-pic \
  --enable-static \
  --disable-shared \
  --disable-autodetect \
  --disable-everything \
  --disable-debug \
  --disable-doc \
  --disable-network \
  --disable-avdevice \
  --disable-ffplay \
  --disable-ffprobe \
  --enable-ffmpeg \
  --enable-pthreads \
  --enable-zlib \
  --enable-libmp3lame \
  --enable-protocol="$(join_by_comma "${PROTOCOLS[@]}")" \
  --enable-demuxer="$(join_by_comma "${DEMUXERS[@]}")" \
  --enable-muxer="$(join_by_comma "${MUXERS[@]}")" \
  --enable-decoder="$(join_by_comma "${DECODERS[@]}")" \
  --enable-encoder="$(join_by_comma "${ENCODERS[@]}")" \
  --enable-parser="$(join_by_comma "${PARSERS[@]}")" \
  --enable-bsf="$(join_by_comma "${BSFS[@]}")" \
  --enable-filter="$(join_by_comma "${FILTERS[@]}")" \
  --extra-cflags="-I$PREFIX/include" \
  --extra-ldflags="-L$PREFIX/lib -L$WORK/zlib $PAGE_FLAGS" \
  --extra-libs=-lm

step "Confere a licença e os componentes"
require_define config.h CONFIG_GPL 0
require_define config.h CONFIG_NONFREE 0
require_define config.h CONFIG_VERSION3 0
require_define config.h CONFIG_FFMPEG 1
# o configure só avisa quando um nome não existe; aqui um componente que faltar derruba o build
require_components() {
  local kind="$1" name macro
  shift
  for name in "$@"; do
    macro="CONFIG_${name}_$kind"
    require_define config_components.h "${macro^^}" 1
  done
}
require_components protocol "${PROTOCOLS[@]}"
require_components demuxer "${DEMUXERS[@]}"
require_components muxer "${MUXERS[@]}"
require_components decoder "${DECODERS[@]}"
require_components encoder "${ENCODERS[@]}"
require_components parser "${PARSERS[@]}"
require_components bsf "${BSFS[@]}"
require_components filter "${FILTERS[@]}"
echo "LGPL 2.1 ou posterior, com todos os componentes pedidos"

make -j"$JOBS" ffmpeg
"$STRIP" ffmpeg

step "Confere o executável"
verify_binary ffmpeg

# só chega ao destino o que passou em tudo, e de uma vez (nunca um arquivo pela metade)
mkdir -p "$(dirname "$OUTPUT")"
STAGED="$OUTPUT.parcial.$$"
cp ffmpeg "$STAGED"
chmod 755 "$STAGED"
mv -f "$STAGED" "$OUTPUT"
STAGED=""

step "Pronto"
printf '%s\n' "$OUTPUT"
printf '%s bytes\n' "$(wc -c <"$OUTPUT" | tr -d ' ')"
sha256sum <"$OUTPUT"
