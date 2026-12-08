#!/bin/sh
# Instala o TrackPort no macOS e no Linux, com uma linha no Terminal:
#
#   curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh
#
# 1. instala o que faltar: o uv (instalador oficial da Astral) e o FFmpeg (Homebrew no macOS; apt,
#    dnf, pacman ou zypper no Linux, com sudo);
# 2. baixa o pacote Python da última release e confere o SHA-256 dele no SHA256SUMS.txt da release;
# 3. instala o TrackPort como comando com o uv, junto com o Deno do PyPI (o runtime JS que o
#    YouTube exige);
# 4. põe a pasta do comando no PATH dos próximos terminais.
#
# Só sh POSIX (no Ubuntu, o sh é o dash). Tudo roda de dentro de main, chamada na última linha: se a
# conexão cair no meio do download, o sh não executa um script pela metade.
# TRACKPORT_RELEASES troca o endereço das releases (os testes do CI usam um servidor local).

set -eu

RELEASES="${TRACKPORT_RELEASES:-https://github.com/1Kibe/trackport/releases}"
WHEEL_LINE='^[0-9a-fA-F]{64} [ *]trackport-[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}-py3-none-any\.whl$'

say() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m  !\033[0m %s\n' "$*" >&2; }
fail() {
  printf '\033[1;31m  x\033[0m %s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

# baixa uma URL; redirecionamentos só para https
fetch() { curl -fsSL --proto-redir '=https' -o "$2" "$1" || fail "Falha ao baixar $1"; }

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif has sudo; then
    sudo "$@"
  else
    return 1
  fi
}

sha256() {
  if has sha256sum; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif has shasum; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "Falta o sha256sum (ou o shasum) para conferir o pacote."
  fi
}

# o FFmpeg pelo gerenciador de pacotes do sistema; falhar aqui não impede o resto
install_ffmpeg() {
  case "$OS" in
    Darwin)
      if ! has brew; then
        warn "Falta o Homebrew (https://brew.sh) para instalar o FFmpeg."
        return 1
      fi
      say "Instalando o FFmpeg (Homebrew)"
      brew install ffmpeg </dev/null
      ;;
    Linux)
      say "Instalando o FFmpeg (pode pedir a senha do sudo)"
      if has apt-get; then
        as_root apt-get update -qq </dev/null &&
          as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg </dev/null
      elif has dnf; then
        # no Fedora sem o RPM Fusion, o pacote se chama ffmpeg-free
        as_root dnf install -y ffmpeg </dev/null || as_root dnf install -y ffmpeg-free </dev/null
      elif has pacman; then
        as_root pacman -S --needed --noconfirm ffmpeg </dev/null
      elif has zypper; then
        as_root zypper --non-interactive install ffmpeg </dev/null
      else
        return 1
      fi
      ;;
  esac
}

main() {
  OS=$(uname -s)
  case "$OS" in
    Darwin | Linux) ;;
    MINGW* | MSYS* | CYGWIN*)
      fail "No Windows, use o PowerShell: irm https://1kibe.github.io/trackport/instalar.ps1 | iex"
      ;;
    *) fail "Sistema não suportado: $OS" ;;
  esac
  has curl || fail "Falta o curl."
  original_path=$PATH

  printf '\n\033[1mTrackPort: instalando\033[0m\n'

  # 1. uv e FFmpeg
  PATH="${XDG_BIN_HOME:-$HOME/.local/bin}:$HOME/.cargo/bin:$PATH"
  if ! has uv; then
    say "Instalando o uv (gerenciador de Python da Astral)"
    curl -LsSf --proto-redir '=https' https://astral.sh/uv/install.sh | sh ||
      fail "O instalador do uv falhou."
    has uv || fail "O uv foi instalado, mas o comando uv não apareceu. Abra outro terminal e rode esta linha de novo."
  fi
  if ! has ffmpeg; then
    install_ffmpeg || warn "Não deu para instalar o FFmpeg; o TrackPort vai ser instalado mesmo assim."
  fi

  # 2. pacote Python da última release, conferido pelo SHA-256
  tmp=$(mktemp -d 2>/dev/null || mktemp -d -t trackport)
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM

  say "Baixando o TrackPort"
  fetch "$RELEASES/latest/download/SHA256SUMS.txt" "$tmp/SHA256SUMS.txt"
  tr -d '\r' <"$tmp/SHA256SUMS.txt" >"$tmp/sums"
  [ "$(grep -cE "$WHEEL_LINE" "$tmp/sums" || true)" = 1 ] ||
    fail "Falta o pacote Python na release mais recente do TrackPort."
  found=$(grep -E "$WHEEL_LINE" "$tmp/sums")
  expected=$(printf '%s' "$found" | cut -c 1-64 | tr 'A-F' 'a-f')
  name=$(printf '%s' "$found" | cut -c 67-)
  version=${name#trackport-}
  version=${version%-py3-none-any.whl}

  fetch "$RELEASES/download/v$version/$name" "$tmp/$name"
  actual=$(sha256 "$tmp/$name")
  [ "$actual" = "$expected" ] ||
    fail "O SHA-256 do pacote baixado ($actual) difere do publicado na release. Nada foi instalado."

  # 3. o comando trackport, com o Deno do PyPI ao lado (sem Deno para este sistema, vai sem ele)
  say "Instalando o TrackPort $version"
  if ! uv tool install --force --with 'yt-dlp[deno]' "$tmp/$name" </dev/null; then
    warn "Sem o Deno do PyPI para este sistema; instalando o TrackPort sem ele."
    uv tool install --force "$tmp/$name" </dev/null || fail "O uv falhou ao instalar o TrackPort."
  fi

  # 4. PATH dos próximos terminais (este script não muda o do terminal que o chamou)
  bin=$(uv tool dir --bin)
  "$bin/trackport" --version || fail "O comando trackport foi instalado, mas falhou ao abrir."
  new_terminal=
  case ":$original_path:" in
    *":$bin:"*) ;;
    *)
      PATH=$original_path "$(command -v uv)" tool update-shell >/dev/null 2>&1 || true
      new_terminal=1
      ;;
  esac

  if ! has ffmpeg; then
    warn "Falta o FFmpeg: o TrackPort precisa dele para gravar as músicas."
  fi
  printf '\n\033[1;32mPronto!\033[0m'
  if [ -n "$new_terminal" ]; then
    printf ' Abra um novo terminal e use:\n'
  else
    printf ' Use:\n'
  fi
  printf '  trackport                  abre o TrackPort no navegador\n'
  printf '  trackport "link"           baixa uma playlist pela linha de comando\n\n'
}

main "$@"
