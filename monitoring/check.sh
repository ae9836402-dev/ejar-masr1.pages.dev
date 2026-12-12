#!/usr/bin/env bash
# Validates the whole stack BEFORE starting it. Offline tests always run; the official-tool checks run in throw-away containers (need Docker).
set -euo pipefail
cd "$(dirname "$0")"

fail=0
step() { echo; echo "── $*"; }
run()  { "$@" || { echo "✗ FAILED: $*" >&2; fail=1; }; }
img()  { grep -E "^\s+image: $1" docker-compose.yml | head -n1 | awk '{print $2}'; }

step "offline tests (masking rules, static security/consistency checks, log normaliser)"
run python3 tests/test_masking.py
run python3 tests/test_static.py
if command -v node >/dev/null 2>&1; then run node --test log-tail/normalize.test.mjs; else echo "! node not found, skipping the log normaliser tests"; fi

if ! command -v docker >/dev/null 2>&1; then
  echo; echo "! Docker not found: skipped promtool / amtool / Loki / Alloy / compose checks"; exit "$fail"
fi
[ -f prometheus/prometheus.yml ] && [ -f alertmanager/alertmanager.yml ] || { echo "✗ run ./setup.sh first" >&2; exit 1; }

PROM=$(img prom/prometheus); AM=$(img prom/alertmanager); LOKI=$(img grafana/loki); ALLOY=$(img grafana/alloy)

step "docker compose config"
run docker compose config -q

step "promtool: Prometheus config and alert rules ($PROM)"
run docker run --rm --entrypoint promtool -v "$PWD/prometheus:/etc/prometheus:ro" "$PROM" check config /etc/prometheus/prometheus.yml
run docker run --rm --entrypoint sh -v "$PWD/prometheus:/etc/prometheus:ro" "$PROM" -c 'promtool check rules /etc/prometheus/rules/*.yml'

step "amtool: Alertmanager config ($AM)"
run docker run --rm --entrypoint amtool -v "$PWD/alertmanager:/etc/alertmanager:ro" -v "$PWD/secrets/smtp_password:/run/secrets/smtp_password:ro" "$AM" check-config /etc/alertmanager/alertmanager.yml

step "Loki: config ($LOKI)"
run docker run --rm -v "$PWD/loki/loki-config.yml:/etc/loki/loki-config.yml:ro" "$LOKI" -config.file=/etc/loki/loki-config.yml -verify-config

step "Alloy: syntax ($ALLOY)"
run sh -c "docker run --rm -v '$PWD/alloy/config.alloy:/etc/alloy/config.alloy:ro' '$ALLOY' fmt /etc/alloy/config.alloy > /dev/null"

echo
if [ "$fail" -eq 0 ]; then echo "✓ all checks passed"; else echo "✗ some checks failed (see above)"; fi
exit "$fail"
