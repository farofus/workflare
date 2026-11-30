#!/usr/bin/env bash
# PostToolUse hook: formats + lints ONLY the edited file (oxfmt + oxlint --fix).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

file=$(jq -r '.tool_input.file_path // empty')
[ -n "$file" ] || exit 0
[ -f "$file" ] || exit 0

case "$file" in
*.js | *.ts | *.cjs | *.mjs | *.d.cts | *.d.mts | *.jsx | *.tsx | *.json | *.jsonc | *.css)
  mise exec -- "$ROOT/node_modules/.bin/oxfmt" "$file" >/dev/null 2>&1 || true
  ;;
esac

case "$file" in
*.js | *.ts | *.cjs | *.mjs | *.jsx | *.tsx)
  if ! out=$("$ROOT/node_modules/.bin/oxlint" --deny-warnings --fix "$file" 2>&1); then
    if [[ "$out" == *"No files found to lint"* ]]; then
      exit 0
    fi
    echo "oxlint found issues in $file:" >&2
    echo "$out" >&2
    exit 2
  fi
  ;;
esac

exit 0
