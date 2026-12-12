// Reads the JSON events printed by `wrangler pages deployment tail --format json` on stdin and writes ONE small JSON object per line on stdout.
//
// Why this step exists (data minimisation, BEFORE anything touches the disk or Loki):
//   * the raw event carries every request header (Authorization, Cookie, ...) and the Cloudflare `cf` block: none of it is needed to monitor the site, so it is dropped;
//   * the query string is dropped from the URL (tokens and signatures travel there);
//   * the event can be pretty-printed over many lines or several objects can arrive back to back: a tiny streaming parser copes with both;
//   * a few fields are computed here (status class, "has exception", security event names) so the Alloy side stays simple.
// Masking of passwords/tokens that remain inside log MESSAGES is done afterwards by Alloy (alloy/config.alloy), which is the control that is tested.
import { pathToFileURL } from 'node:url'

const MAX_OBJECT_CHARS = 1_000_000
const MAX_MESSAGE_CHARS = 2000
const MAX_LOGS = 20
const MAX_EXCEPTIONS = 5

/** Splits a text stream into top-level `{...}` objects. Anything outside an object (banners, blank lines) is ignored. */
export class ObjectSplitter {
  #buf = ''
  #depth = 0
  #inString = false
  #escaped = false

  push(chunk) {
    const out = []
    for (const ch of chunk) {
      if (this.#depth === 0) {
        if (ch === '{') { this.#depth = 1; this.#buf = '{'; this.#inString = false; this.#escaped = false }
        continue
      }
      this.#buf += ch
      if (this.#buf.length > MAX_OBJECT_CHARS) { this.#depth = 0; this.#buf = ''; continue } // runaway: give up on this object
      if (this.#inString) {
        if (this.#escaped) this.#escaped = false
        else if (ch === '\\') this.#escaped = true
        else if (ch === '"') this.#inString = false
        continue
      }
      if (ch === '"') this.#inString = true
      else if (ch === '{') this.#depth++
      else if (ch === '}' && --this.#depth === 0) { out.push(this.#buf); this.#buf = '' }
    }
    return out
  }
}

const clip = (s) => (s.length > MAX_MESSAGE_CHARS ? `${s.slice(0, MAX_MESSAGE_CHARS)}…[truncated]` : s)
const asText = (v) => (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v))

function pathOf(url) {
  try { return new URL(String(url)).pathname.slice(0, 200) } catch { return '' }
}

/** Names of the `{"security":"<event>"}` lines the site writes with console.warn (functions/_lib/http.ts), comma separated and de-duplicated. */
function securityEvents(logs) {
  const found = new Set()
  for (const l of logs) {
    for (const m of Array.isArray(l?.message) ? l.message : []) {
      if (typeof m !== 'string' || !m.startsWith('{')) continue
      try {
        const name = JSON.parse(m)?.security
        if (typeof name === 'string' && /^[a-z0-9-]{1,64}$/.test(name)) found.add(name)
      } catch { /* not JSON */ }
    }
  }
  return [...found].sort().join(',')
}

export function normalize(ev) {
  const logs = (Array.isArray(ev?.logs) ? ev.logs : []).slice(0, MAX_LOGS)
  const exceptions = (Array.isArray(ev?.exceptions) ? ev.exceptions : []).slice(0, MAX_EXCEPTIONS)
  const status = ev?.event?.response?.status
  const hasStatus = Number.isInteger(status) && status >= 100 && status <= 599
  return {
    outcome: typeof ev?.outcome === 'string' && /^[A-Za-z]{1,40}$/.test(ev.outcome) ? ev.outcome : 'unknown',
    status_class: hasStatus ? `${String(status)[0]}xx` : '0xx',
    has_exception: exceptions.length > 0 ? 'yes' : 'no',
    has_error_log: logs.some((l) => l?.level === 'error') ? 'yes' : 'no',
    security: securityEvents(logs),
    ts: Number.isFinite(ev?.eventTimestamp) ? ev.eventTimestamp : null,
    method: typeof ev?.event?.request?.method === 'string' ? ev.event.request.method.slice(0, 10) : null,
    path: pathOf(ev?.event?.request?.url),
    status: hasStatus ? status : null,
    exceptions: exceptions.map((e) => ({ name: clip(asText(e?.name ?? '')), message: clip(asText(e?.message ?? '')) })),
    logs: logs.map((l) => ({ level: typeof l?.level === 'string' ? l.level : 'log', message: (Array.isArray(l?.message) ? l.message : [l?.message]).map((m) => clip(asText(m))) })),
  }
}

// Run as a filter when executed directly: node normalize.mjs < tail-output
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const splitter = new ObjectSplitter()
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    for (const raw of splitter.push(chunk)) {
      try { process.stdout.write(`${JSON.stringify(normalize(JSON.parse(raw)))}\n`) } catch { /* a malformed object is skipped, never forwarded raw */ }
    }
  })
}
