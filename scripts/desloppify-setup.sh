#!/usr/bin/env bash
# One-time local setup for desloppify (https://github.com/peteromallet/desloppify).
# Run from the repo root:  npm run slop:setup   (or: bash scripts/desloppify-setup.sh)
# Needs Python 3.11+ and internet access. Safe to re-run.
set -euo pipefail

cd "$(dirname "$0")/.."

PY="${PYTHON:-python3}"
if ! "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
  echo "desloppify needs Python 3.11 or newer. Found: $("$PY" --version 2>&1 || echo 'no python')" >&2
  exit 1
fi

echo "==> 1/4  Installing desloppify (full extras)"
"$PY" -m pip install "desloppify[full]==1.0" # same pinned version as .github/workflows/desloppify.yml; bump both together

echo "==> 2/4  Excluding generated / vendored folders"
# Only the obvious ones. Questionable candidates (see docs/DESLOPPIFY.md) are left for a human decision.
for dir in node_modules dist coverage .wrangler .vite playwright-report test-results; do
  if [ -e "$dir" ]; then desloppify exclude "$dir" || true; fi
done

echo "==> 3/4  Installing the Claude Code skill for this project"
desloppify update-skill claude

echo "==> 4/4  First scan"
desloppify scan --path .

echo
echo "Done. Next: 'npm run slop:next' (or ask Claude Code to run the desloppify loop, see CLAUDE.md)."
