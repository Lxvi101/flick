#!/bin/sh
# flick installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/Lxvi101/flick/main/install.sh | sh
#
# Options (environment variables):
#   FLICK_VERSION=v0.1.0         install a specific release (default: latest)
#   FLICK_INSTALL_DIR=~/bin      where to put the binary (default: ~/.local/bin)
#   FLICK_NO_SKILL=1             don't install the Claude Code skill
set -eu

REPO="Lxvi101/flick"
VERSION="${FLICK_VERSION:-latest}"
INSTALL_DIR="${FLICK_INSTALL_DIR:-$HOME/.local/bin}"

say() { printf 'flick: %s\n' "$*"; }
fail() { printf 'flick: error: %s\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
  Linux) os="unknown-linux-gnu" ;;
  Darwin) os="apple-darwin" ;;
  *) fail "unsupported OS $(uname -s). On Windows run: irm https://raw.githubusercontent.com/$REPO/main/install.ps1 | iex" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch="x86_64" ;;
  arm64 | aarch64) arch="aarch64" ;;
  *) fail "unsupported CPU $(uname -m). Build from source: cargo install --git https://github.com/$REPO" ;;
esac

asset="flick-$arch-$os.tar.gz"
if [ "$VERSION" = "latest" ]; then
  url="https://github.com/$REPO/releases/latest/download/$asset"
else
  url="https://github.com/$REPO/releases/download/$VERSION/$asset"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

say "downloading $asset ($VERSION)"
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$url" -o "$tmp/$asset" || fail "download failed: $url"
elif command -v wget >/dev/null 2>&1; then
  wget -q "$url" -O "$tmp/$asset" || fail "download failed: $url"
else
  fail "needs curl or wget"
fi

tar -xzf "$tmp/$asset" -C "$tmp"
mkdir -p "$INSTALL_DIR"
mv -f "$tmp/flick" "$INSTALL_DIR/flick"
chmod 755 "$INSTALL_DIR/flick"
say "installed $INSTALL_DIR/flick ($("$INSTALL_DIR/flick" --version))"

case ":$PATH:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    say "$INSTALL_DIR is not on your PATH. Add this to your shell profile:"
    printf '\n    export PATH="%s:$PATH"\n\n' "$INSTALL_DIR"
    ;;
esac

# Agents: Claude Code picks up skills from ~/.claude/skills
if [ -z "${FLICK_NO_SKILL:-}" ] && [ -d "$HOME/.claude" ]; then
  "$INSTALL_DIR/flick" skill install || true
fi

echo
"$INSTALL_DIR/flick" doctor || true
echo
say "done. Try: flick new scene.js && flick scene.js"
