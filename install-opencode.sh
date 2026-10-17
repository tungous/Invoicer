#!/usr/bin/env bash
#
# Install the OpenCode integration: the MCP server, the invoice skill and the
# /invoice command. Safe to re-run.
#
#   ./install-opencode.sh
#
# Environment:
#   INVOICER_DATA          the data repo (default ~/TUNG/FAKTURY)
#   OPENCODE_CONFIG_DIR    the OpenCode config dir (default ~/.config/opencode)

set -euo pipefail

APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_ROOT="${INVOICER_DATA:-$HOME/TUNG/FAKTURY}"
CONFIG_DIR="${OPENCODE_CONFIG_DIR:-$HOME/.config/opencode}"

if ! command -v opencode >/dev/null 2>&1; then
  echo "error: opencode is not on PATH" >&2
  exit 1
fi

if [ ! -x "$APP_ROOT/node_modules/.bin/tsx" ]; then
  echo "error: dependencies are not installed; run: npm --prefix \"$APP_ROOT\" install" >&2
  exit 1
fi

if [ ! -f "$DATA_ROOT/profile.yaml" ]; then
  echo "warning: $DATA_ROOT/profile.yaml is missing" >&2
  echo "         cp \"$APP_ROOT/profile.example.yaml\" \"$DATA_ROOT/profile.yaml\" and fill it in" >&2
fi

# 1. The MCP server, registered globally so it is available from any session.
#    The paths are absolute: the server is spawned from whatever directory the
#    session happens to be in.
opencode mcp remove invoicer >/dev/null 2>&1 || true
opencode mcp add invoicer --global -- \
  "$APP_ROOT/node_modules/.bin/tsx" "$APP_ROOT/src/cli/mcp.ts" \
  --data "$DATA_ROOT"

# 2. The skill and the /invoice command.
install -d "$CONFIG_DIR/skills/invoice" "$CONFIG_DIR/commands"
install -m 644 "$APP_ROOT/opencode/skills/invoice/SKILL.md" "$CONFIG_DIR/skills/invoice/SKILL.md"
install -m 644 "$APP_ROOT/opencode/commands/invoice.md" "$CONFIG_DIR/commands/invoice.md"

echo
echo "installed:"
echo "  mcp server  invoicer --data $DATA_ROOT"
echo "  skill       $CONFIG_DIR/skills/invoice/SKILL.md"
echo "  command     $CONFIG_DIR/commands/invoice.md"
echo
echo "restart opencode, then try:  /invoice"
