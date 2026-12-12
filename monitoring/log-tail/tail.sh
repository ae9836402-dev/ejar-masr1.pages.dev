#!/bin/sh
# Streams the Pages Functions logs of the production deployment into /logs/functions.ndjson (one minimised JSON object per line).
# The token is read from a mounted secret file; it never appears in an image, an environment definition of the compose file or a log line.
set -eu

: "${CF_PAGES_PROJECT:?CF_PAGES_PROJECT is required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required}"
TOKEN_FILE=/run/secrets/cloudflare_api_token
[ -r "$TOKEN_FILE" ] || { echo "secret $TOKEN_FILE is missing" >&2; exit 1; }
CLOUDFLARE_API_TOKEN=$(tr -d '\r\n ' < "$TOKEN_FILE")
[ -n "$CLOUDFLARE_API_TOKEN" ] || { echo "secret $TOKEN_FILE is empty" >&2; exit 1; }
export CLOUDFLARE_API_TOKEN

OUT=${OUT:-/logs/functions.ndjson}
MAX_BYTES=${MAX_LOG_BYTES:-52428800}      # the file is only a hand-over buffer to Alloy: cap it at 50 MB
SESSION_SECONDS=${SESSION_SECONDS:-1800}  # restart the tail every 30 min so a NEW deployment is picked up (a tail stays on the deployment it started on)

mkdir -p "${HOME:-/tmp/home}" "$(dirname "$OUT")"
touch "$OUT"

# Keeps the hand-over file from growing without bound if Alloy is down.
(
  while :; do
    sleep 300
    size=$(wc -c < "$OUT" 2>/dev/null || echo 0)
    if [ "$size" -gt "$MAX_BYTES" ]; then : > "$OUT"; echo "log buffer passed ${MAX_BYTES} bytes and was truncated" >&2; fi
  done
) &

trap 'kill 0' TERM INT

delay=5
while :; do
  started=$(date +%s)
  echo "tail session start: project=$CF_PAGES_PROJECT" >&2
  # stdout = events (filtered by normalize.mjs); stderr = wrangler's own messages (go to `docker compose logs log-tail`, not to Loki).
  timeout "$SESSION_SECONDS" wrangler pages deployment tail --project-name "$CF_PAGES_PROJECT" --environment production --format json \
    | node /app/normalize.mjs >> "$OUT" || true
  # A session that dies at once (bad token, no permission) must not hammer the API: back off up to 5 minutes. A normal long session resets the delay.
  if [ $(( $(date +%s) - started )) -lt 20 ]; then delay=$(( delay * 2 )); [ "$delay" -gt 300 ] && delay=300; else delay=5; fi
  echo "tail session ended, next attempt in ${delay}s" >&2
  sleep "$delay"
done
