#!/usr/bin/env bash
# One-time (and re-runnable) setup: validates .env, prepares the secrets folder, renders the two config templates.
# It never prints a secret. Run from this folder:  ./setup.sh
set -euo pipefail
cd "$(dirname "$0")"

die()  { echo "✗ $*" >&2; exit 1; }
ok()   { echo "✓ $*"; }
warn() { echo "! $*" >&2; }

[ -f .env ] || { cp .env.example .env; chmod 600 .env; die ".env was created from .env.example. Fill it in, then run ./setup.sh again."; }

# .env is READ, not sourced: sourcing would execute any shell code placed in the file.
getenv() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" -e 's/[[:space:]]*$//'; }
# Every value is checked against a strict pattern before it is substituted into a config file (no `|`, `&`, `\`, quotes or newlines can get through).
need() { # name  regex  hint
  local v; v=$(getenv "$1")
  [ -n "$v" ] || die "$1 is empty in .env ($3)"
  [[ "$v" =~ $2 ]] || die "$1 has an invalid value ($3)"
  printf '%s' "$v"
}

EMAIL_RE='^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
SITE_URL=$(need SITE_URL '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$' "e.g. https://ejar-masr1.pages.dev, https only, no path"); SITE_URL=${SITE_URL%/}
CF_PAGES_PROJECT=$(need CF_PAGES_PROJECT '^[a-z0-9][a-z0-9-]*$' "the Cloudflare Pages project name, lowercase letters, digits and hyphens")
CLOUDFLARE_ACCOUNT_ID=$(need CLOUDFLARE_ACCOUNT_ID '^[0-9a-f]{32}$' "32 hex characters, from the Cloudflare dashboard")
GCP_PROJECT_ID=$(need GCP_PROJECT_ID '^[a-z][a-z0-9-]{4,28}[a-z0-9]$' "Google Cloud / Firebase project id")
ALERT_EMAIL_TO=$(need ALERT_EMAIL_TO "$EMAIL_RE" "one e-mail address")
ALERT_EMAIL_FROM=$(need ALERT_EMAIL_FROM "$EMAIL_RE" "one e-mail address (must be allowed by your SMTP provider)")
SMTP_HOST=$(need SMTP_HOST '^[A-Za-z0-9.-]+$' "host name only")
SMTP_PORT=$(need SMTP_PORT '^[0-9]{2,5}$' "587 (STARTTLS) or 465")
SMTP_USER=$(need SMTP_USER '^[A-Za-z0-9._@+-]+$' "SMTP user name")
GRAFANA_ADMIN_USER=$(need GRAFANA_ADMIN_USER '^[A-Za-z0-9_.-]{3,32}$' "3-32 characters")
GRAFANA_PORT=$(need GRAFANA_PORT '^[0-9]{4,5}$' "a free local port, e.g. 3000")
ok ".env values are valid"

# ---------------------------------------------------------------- secrets
umask 077
mkdir -p secrets && chmod 700 secrets

if [ ! -s secrets/grafana_admin_password ]; then
  pw=$( (openssl rand -base64 48 2>/dev/null || head -c 48 /dev/urandom | base64) | tr -dc 'A-Za-z0-9' | head -c 28 )
  [ "${#pw}" -ge 24 ] || die "could not generate a Grafana password"
  printf '%s' "$pw" > secrets/grafana_admin_password
  ok "generated secrets/grafana_admin_password (read it with: cat secrets/grafana_admin_password)"
fi

missing=0
for f in smtp_password cloudflare_api_token gcp_monitoring_sa.json; do
  if [ ! -s "secrets/$f" ]; then warn "missing secrets/$f  (see secrets/README.md)"; missing=1; fi
done
[ "$missing" -eq 0 ] || die "create the missing secret file(s) above, then run ./setup.sh again"

# A stray newline or space at the end of a pasted token is the most common reason for "authentication failed": strip it.
for f in grafana_admin_password smtp_password cloudflare_api_token; do
  v=$(tr -d '\r\n ' < "secrets/$f"); printf '%s' "$v" > "secrets/$f"
done
if command -v python3 >/dev/null 2>&1; then
  python3 - <<'PY' || die "secrets/gcp_monitoring_sa.json is not a service account key file"
import json, sys
d = json.load(open("secrets/gcp_monitoring_sa.json"))
sys.exit(0 if d.get("type") == "service_account" and d.get("private_key") and d.get("client_email") else 1)
PY
fi
# The containers run as unprivileged users and must be able to read the mounted files; the 700 folder keeps other users of this host out.
chmod 644 secrets/grafana_admin_password secrets/smtp_password secrets/cloudflare_api_token secrets/gcp_monitoring_sa.json
ok "secrets present (not shown)"

# ---------------------------------------------------------------- render
render() { # template output
  sed -e "s|@@SITE_URL@@|$SITE_URL|g" \
      -e "s|@@SMTP_HOST@@|$SMTP_HOST|g" -e "s|@@SMTP_PORT@@|$SMTP_PORT|g" -e "s|@@SMTP_USER@@|$SMTP_USER|g" \
      -e "s|@@ALERT_EMAIL_FROM@@|$ALERT_EMAIL_FROM|g" -e "s|@@ALERT_EMAIL_TO@@|$ALERT_EMAIL_TO|g" "$1" > "$2"
  if grep -qE '@@[A-Z_]+@@' "$2"; then die "$2 still contains an unreplaced placeholder"; fi
  chmod 644 "$2"
}
render prometheus/prometheus.yml.tmpl prometheus/prometheus.yml
render alertmanager/alertmanager.yml.tmpl alertmanager/alertmanager.yml
ok "rendered prometheus/prometheus.yml and alertmanager/alertmanager.yml"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  docker compose config -q && ok "docker-compose.yml is valid"
else
  warn "docker / docker compose v2 not found here: install Docker Engine with the Compose plugin on the host that will run the stack"
fi

cat <<NEXT

Next:
  1. ./check.sh                      validate every config with the official tools (promtool, amtool, Loki, Alloy) and run the offline tests
  2. docker compose up -d --build    start the stack (the first start builds the log-tail image)
  3. ssh -L ${GRAFANA_PORT}:127.0.0.1:${GRAFANA_PORT} <user>@<server>   from your computer, then open http://localhost:${GRAFANA_PORT}
     login: ${GRAFANA_ADMIN_USER}   password: cat secrets/grafana_admin_password
Nothing is reachable from the internet: the only published port is Grafana on 127.0.0.1.
NEXT
