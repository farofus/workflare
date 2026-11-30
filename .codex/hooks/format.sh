#!/usr/bin/env bash
# Delegates to the shared format hook in .claude/hooks/format.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec "$ROOT/.claude/hooks/format.sh"
