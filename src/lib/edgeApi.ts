import { Timestamp } from './firestore'

/**
 * Helpers for the public, edge-cached endpoints (/api/units, /api/settings).
 * These endpoints exist to save the free Firestore read quota. They must NEVER make the site slower or less reliable, so:
 *  - every call has a short timeout,
 *  - after one failure the browser stops trying the API for 2 minutes and reads Firestore directly (the previous behaviour),
 *  - callers always keep their direct-Firestore fallback.
 */
const TIMEOUT_MS = 4000
const COOL_OFF_MS = 120_000
let downUntil = 0

export const edgeAvailable = (): boolean => Date.now() >= downUntil
export const markEdgeDown = (): void => { downUntil = Date.now() + COOL_OFF_MS }

/** A dropped connection is the only thing worth a second try: fetch itself fails (a TypeError) before the server said anything, which on a phone often just means the network was switching. */
const isConnectionDrop = (e: unknown): boolean => e instanceof TypeError
/** One retry, after a short random pause (300-600 ms) so many phones recovering at once do not all hit the server in the same instant. */
const retryPause = (random: () => number): Promise<void> => new Promise((r) => setTimeout(r, 300 + Math.floor(random() * 300)))

/**
 * Not retried on purpose: a timeout (already slow, the Firestore fallback is next), and any 4xx / 5xx answer (the server did answer; asking again
 * could add database reads, and the whole point of these endpoints is to save them).
 */
export async function fetchEdge<T>(path: string, timeoutMs = TIMEOUT_MS, random: () => number = Math.random): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await fetch(path, { signal: ctl.signal })
      if (!res.ok) throw new Error(`edge ${res.status}`)
      return (await res.json()) as T
    } catch (e) {
      if (attempt === 0 && isConnectionDrop(e)) { await retryPause(random); continue }
      throw e
    } finally { clearTimeout(timer) }
  }
}

/** The server sends dates as { __ts: epochMillis }; turn them back into Firestore Timestamps so existing mappers keep working unchanged. */
export function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive)
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (typeof o.__ts === 'number' && Object.keys(o).length === 1) return Timestamp.fromMillis(o.__ts)
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]))
  }
  return v
}
