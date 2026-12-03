// Production dependency audit. Fails on any high/critical advisory EXCEPT the ones reviewed in docs/SECURITY-REVIEW.md
// (they do not reach the deployed site). Any NEW vulnerable package still fails the build, and the exception list expires
// so it cannot be forgotten.
import { spawnSync } from 'node:child_process'

// Re-review date: after this the exceptions stop applying and the job fails until they are fixed or renewed on purpose.
const EXPIRES = '2027-03-01'

// Reviewed packages (see "نتيجة npm audit" in docs/SECURITY-REVIEW.md):
// - websocket-driver chain: only used by Realtime Database in Node; the site never imports firebase/database.
// - @grpc/grpc-js chain: loaded by Firestore in Node only (e.g. rules tests), the browser build uses the web transport.
// - react-router chain: the site does not use redirect() or react-router SSR; all navigate() targets are internal.
const ACCEPTED = new Set([
  'websocket-driver', 'faye-websocket', '@firebase/database', '@firebase/database-compat',
  '@grpc/grpc-js', '@firebase/firestore', '@firebase/firestore-compat',
  'firebase',
  'react-router', 'react-router-dom', '@remix-run/router',
])

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 }

const res = spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 })
let report
try { report = JSON.parse(res.stdout) } catch { report = null }
if (!report || !report.vulnerabilities) {
  console.error('npm audit did not return a report (network/registry problem?):')
  console.error(res.stdout || res.stderr)
  process.exit(1)
}

const expired = new Date() > new Date(`${EXPIRES}T23:59:59Z`)
const blocking = []
const accepted = []
for (const [name, v] of Object.entries(report.vulnerabilities)) {
  if (RANK[v.severity] < RANK.high) continue
  if (!expired && ACCEPTED.has(name)) accepted.push(`${name} (${v.severity})`)
  else blocking.push(`${name} (${v.severity})${v.fixAvailable && typeof v.fixAvailable === 'object' ? ` -> fix: ${v.fixAvailable.name}@${v.fixAvailable.version}` : ''}`)
}

if (accepted.length) console.log(`Reviewed & accepted until ${EXPIRES}:\n  - ${accepted.join('\n  - ')}`)
if (blocking.length) {
  console.error(`${expired ? 'Exception list expired - ' : ''}Blocking vulnerabilities:\n  - ${blocking.join('\n  - ')}`)
  process.exit(1)
}
console.log('Production audit OK: no new high/critical vulnerabilities.')
