#!/usr/bin/env bash
# GitHub MCP wrapper (Codex + Antigravity): reads token from runtime ENV without storing secrets on disk.
set -euo pipefail
export GITHUB_PERSONAL_ACCESS_TOKEN="${GITHUB_PERSONAL_ACCESS_TOKEN:-${GITHUB_TOKEN:-}}"
exec pnpm dlx @modelcontextprotocol/server-github
