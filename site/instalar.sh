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

# a biblioteca que o Qt 6 pede para abrir janelas no X11; falhar aqui não impede o resto
install_window_libs() {
  [ "$OS" = Linux ] || return 0
  if has ldconfig && ldconfig -p 2>/dev/null | grep -q 'libxcb-cursor\.so\.0'; then
    return 0
  fi
  say "Instalando a biblioteca da janela (libxcb-cursor)"
  if has apt-get; then
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libxcb-cursor0 </dev/null
  elif has dnf; then
    as_root dnf install -y xcb-util-cursor </dev/null
  elif has pacman; then
    as_root pacman -S --needed --noconfirm xcb-util-cursor </dev/null
  elif has zypper; then
    as_root zypper --non-interactive install libxcb-cursor0 </dev/null
  else
    return 1
  fi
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
  install_window_libs || warn "Não deu para instalar a biblioteca da janela; ela pode não abrir no X11."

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

  # 3. o comando trackport com a janela própria (no Linux, com o Qt) e o Deno do PyPI ao lado. As mesmas
  # listas estão em src/trackport/update.py (tool_requirements), que atualiza pela janela.
  case "$OS" in
    Linux) window='pywebview[qt]>=5.3' ;;
    *) window='pywebview>=5.3' ;;
  esac
  say "Instalando o TrackPort $version"
  if [ "$OS" = Linux ]; then
    say "A janela própria baixa uns 200 MB a mais (o motor do Qt)"
  fi
  tool() { uv tool install --force "$@" "$tmp/$name" </dev/null; }
  with_window=
  if tool --with 'yt-dlp[deno]' --with "$window"; then
    with_window=1
  elif tool --with "$window"; then
    with_window=1
    warn "Sem o Deno do PyPI para este sistema; instalando o TrackPort sem ele."
  elif tool --with 'yt-dlp[deno]'; then
    warn "Não deu para instalar a janela própria; o TrackPort vai abrir no navegador."
  else
    tool || fail "O uv falhou ao instalar o TrackPort."
    warn "Sem a janela própria e sem o Deno do PyPI para este sistema."
  fi

  # 4. PATH dos próximos terminais (este script não muda o do terminal que o chamou)
  bin=$(uv tool dir --bin)
  "$bin/trackport" --version || fail "O comando trackport foi instalado, mas falhou ao abrir."
  shortcut=
  if [ -n "$with_window" ]; then
    if "$bin/trackport" --install-shortcut >/dev/null; then
      shortcut=1
    else
      warn "Não deu para criar o ícone do TrackPort; abra pelo terminal."
    fi
  fi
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
  if [ -n "$shortcut" ]; then
    case "$OS" in
      Darwin) printf ' Abra o TrackPort pela pasta Aplicativos (ou pelo Launchpad).\n' ;;
      *) printf ' Abra o TrackPort pelo menu de aplicativos.\n' ;;
    esac
    printf 'Pelo terminal'
  fi
  if [ -n "$new_terminal" ]; then
    printf ' (abra um novo terminal):\n'
  else
    printf ' Use:\n'
  fi
  if [ -n "$with_window" ]; then
    printf '  trackport --app            abre o TrackPort na janela própria\n'
  fi
  printf '  trackport                  abre o TrackPort no navegador\n'
  printf '  trackport "link"           baixa uma playlist pela linha de comando\n\n'
}

main "$@"
