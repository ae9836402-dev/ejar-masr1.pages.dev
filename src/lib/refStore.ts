/**
 * Remembers an invitation code from a share link (https://site/?ref=CODE) until the visitor has an account to attach it to.
 * No Firebase here on purpose (pure + testable). Storage can be blocked (private mode, strict settings): every function is best-effort and never throws.
 * The code is validated BEFORE it is stored and again when read, so nothing but a well-formed code can ever end up in the page.
 */
import { normalizeCode } from '../../functions/_lib/referralCore'

const KEY = 'ejar_ref'
export const REF_KEEP_MS = 30 * 86_400_000

export function captureRef(search: string = typeof window === 'undefined' ? '' : window.location.search, now: number = Date.now()): void {
  try {
    const code = normalizeCode(new URLSearchParams(search).get('ref'))
    if (code) localStorage.setItem(KEY, JSON.stringify({ code, at: now }))
  } catch { /* storage unavailable */ }
}

export function storedRef(now: number = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { code?: unknown; at?: unknown }
    const code = normalizeCode(v.code)
    if (!code || typeof v.at !== 'number' || now - v.at > REF_KEEP_MS || v.at - now > 86_400_000) { localStorage.removeItem(KEY); return null }
    return code
  } catch { return null }
}

export function clearRef(): void {
  try { localStorage.removeItem(KEY) } catch { /* storage unavailable */ }
}
