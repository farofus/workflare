#!/usr/bin/env bash
# First start of the local test server. Stalwart keeps every setting except the
# data store pointer (config.json) inside the data store, and binds a new
# listener only when it starts. So the first start applies settings.json to a
# server running in the background, stops it, and leaves a marker in the volume
# that keeps later starts from doing it again.
set -euo pipefail

readonly CONFIG=/etc/stalwart/config.json
readonly SETTINGS=/opt/stalwart-dev/settings.json
readonly MARKER=/var/lib/stalwart/.workflare-configured
readonly API=http://127.0.0.1:8080

configure() {
  /usr/local/bin/stalwart --config "$CONFIG" &
  local pid=$!

  local tries=0
  until curl -fs -o /dev/null "$API/healthz/live"; do
    tries=$((tries + 1))
    if [[ $tries -gt 60 ]]; then
      echo "stalwart-dev: the server never answered on $API" >&2
      exit 1
    fi
    sleep 1
  done

  local response
  response=$(curl -fsS -u "$STALWART_RECOVERY_ADMIN" -H 'Content-Type: application/json' --data-binary "@$SETTINGS" "$API/jmap")
  if grep -qE '"(notCreated|notUpdated)":\{"|"error"' <<<"$response"; then
    echo "stalwart-dev: settings.json was refused: $response" >&2
    exit 1
  fi

  kill "$pid"
  wait "$pid" || true
  touch "$MARKER"
  echo "stalwart-dev: plain-text IMAP (143) and submission (587) configured"
}

if [[ ! -e $MARKER ]]; then
  configure
fi

exec /usr/local/bin/stalwart --config "$CONFIG"
