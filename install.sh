#!/data/data/com.termux/files/usr/bin/env bash
# Install FreeChat TUI: put a `freechat-tui` launcher on PATH so it runs from
# any directory. Re-run this after moving the checkout (the repo path is baked
# into the launcher).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "error: node not found — install it first: pkg install nodejs" >&2
  exit 1
fi

if [ ! -d "$REPO/node_modules/@earendil-works/pi-tui" ]; then
  echo "Installing dependencies…"
  ( cd "$REPO" && npm install --omit=dev --no-audit --no-fund )
fi

BIN="${PREFIX:-$HOME/.local}/bin"
mkdir -p "$BIN"
DEST="$BIN/freechat-tui"

cat > "$DEST" <<EOF
#!/data/data/com.termux/files/usr/bin/env bash
exec node "$REPO/src/index.js" "\$@"
EOF
chmod +x "$DEST"

echo "Installed: $DEST"
echo "Run: freechat-tui"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) echo "note: $BIN is not on PATH — add it to use the plain command." ;;
esac
