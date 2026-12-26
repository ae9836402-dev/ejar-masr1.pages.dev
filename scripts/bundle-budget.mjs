// Fails when what a first-time visitor must download (the files index.html loads) grows past the budget, or any single file does.
// Run after `npm run build`:  npm run budget      (the CI runs it too)
// Sizes are gzip level 6 of the built files in dist/ (the site is served compressed). Budgets sit ~10% above today's numbers: a real feature may need a bump,
// but then it is a decision somebody sees in a pull request, not a surprise. To raise one, change the number below and say why in the commit.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

const KB = 1024
// Re-baselined in December 2026 after the React 18 -> 19 and Firebase 11 -> 13 upgrades. Measured on the built site: first load 191.0 KB (React 18 + Firebase 13)
// -> 212.8 KB (React 19 + Firebase 13): react-dom 19 is about 23 KB gzip bigger. Lighthouse (mobile, 3 runs each) showed no score change (93-99 vs 97-99) and
// about +60 ms on first paint, so the upgrade was accepted. Budgets again sit ~8% above today's numbers.
const FIRST_LOAD_TOTAL_KB = 230 // JS + CSS that index.html loads  (today ~213)
const INITIAL_FILE_KB = 90      // any single file of those           (today: react ~81, firebase ~77)
const LAZY_FILE_KB = 60         // any other chunk (a page / the map)  (today: the map library ~44)

if (!existsSync('dist/index.html')) { console.error('dist/ not found: run `npm run build` first'); process.exit(2) }
const gz = (p) => gzipSync(readFileSync(p), { level: 6 }).length
const html = readFileSync('dist/index.html', 'utf8')
const initial = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))]
let total = 0
const problems = []
console.log('First load (what index.html needs):')
for (const f of initial) {
  const s = gz(join('dist', f)); total += s
  console.log(`  ${f.padEnd(44)} ${(s / KB).toFixed(1).padStart(6)} KB`)
  if (s > INITIAL_FILE_KB * KB) problems.push(`${f} is ${(s / KB).toFixed(1)} KB (limit ${INITIAL_FILE_KB} KB for a file every visitor downloads)`)
}
console.log(`  ${'TOTAL'.padEnd(44)} ${(total / KB).toFixed(1).padStart(6)} KB   (budget ${FIRST_LOAD_TOTAL_KB} KB)`)
if (total > FIRST_LOAD_TOTAL_KB * KB) problems.push(`first load is ${(total / KB).toFixed(1)} KB gzip, budget ${FIRST_LOAD_TOTAL_KB} KB`)

const lazy = readdirSync('dist/assets').filter((f) => f.endsWith('.js') && !initial.includes(`/assets/${f}`))
for (const f of lazy) { const s = gz(join('dist/assets', f)); if (s > LAZY_FILE_KB * KB) problems.push(`lazy chunk ${f} is ${(s / KB).toFixed(1)} KB (limit ${LAZY_FILE_KB} KB)`) }
console.log(`Lazy chunks: ${lazy.length}, largest ${(Math.max(0, ...lazy.map((f) => gz(join('dist/assets', f)))) / KB).toFixed(1)} KB (limit ${LAZY_FILE_KB} KB)`)

if (problems.length) { console.error('\nBUNDLE BUDGET EXCEEDED:\n - ' + problems.join('\n - ')); process.exit(1) }
console.log('Bundle budget OK')
