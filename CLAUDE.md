# Project notes for Claude Code

Arabic (RTL) rental marketplace. Vite + React + TS + Tailwind (`src/`), Cloudflare Pages Functions (`functions/`), Firebase Auth + Firestore.

## Checks (run before finishing any change)
```bash
npm run check   # typecheck + lint + tests + build + bundle budget + audit
```
Automatic guards (endpoint inventory, client/server import boundaries, rules<->form fields, Firestore gateway, bundle budget) are described in `docs/CHANGING-SAFELY.md`: read it before adding an endpoint, a listing field, a notification or a dependency.
Security rules tests: `npm run test:rules` (needs the Firebase emulator + Java).

## Code health: desloppify
Tool: https://github.com/peteromallet/desloppify (Python 3.11+). One-time setup: `npm run slop:setup`. Local state lives in `.desloppify/` and is git-ignored.

When asked to clean up the codebase:
1. `desloppify scan --path .` then `desloppify next`.
2. `next` names the issue, the file and the resolve command. Fix it properly (not minimally), resolve it, run `next` again. Repeat.
3. Follow the instructions printed by the scan output. Do not substitute your own analysis, and do not mark items `wontfix` just to raise the score.
4. After every batch of fixes run the Checks above. A fix that breaks typecheck, lint or tests is not a fix.
5. Before excluding any directory (`desloppify exclude <path>`), show me the candidate first. Only the obvious generated ones (node_modules, dist, coverage) are pre-excluded.

Do not hand-edit generated files: `src/data/locations.json` is produced by `npm run gen:data`.
