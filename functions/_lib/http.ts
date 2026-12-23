import type { Env } from './env'
import { overLimit } from './edgeLimit'
import { ConflictError, getDocument } from './firestore'
import { verifyIdToken } from './google'

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

/**
 * One structured line per suspicious event (bad or forged token, admin endpoint hit by a non-admin, rate limit tripped, banned account still calling, forged payment callback).
 * Read them in Cloudflare: Workers & Pages > your project > Logs (or `wrangler pages deployment tail`), and filter on `"security"`.
 * Deliberately NOT written to Firestore: an attacker could otherwise burn the free daily write quota just by tripping it. Never logs tokens, passwords or request bodies.
 */
export function securityEvent(request: Request | null, event: string, extra: Record<string, string | number | boolean | null> = {}): void {
  try {
    console.warn(JSON.stringify({ security: event, ip: request?.headers.get('CF-Connecting-IP') ?? null, path: request ? new URL(request.url).pathname : null, ...extra }))
  } catch { /* logging must never break a request */ }
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } })

/** Does an If-None-Match header (one tag, a list, "*", or weak "W/" tags) name this ETag? Weak comparison: the body is what matters, not how it was compressed. */
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false
  const strip = (t: string) => t.trim().replace(/^W\//, '')
  return header.trim() === '*' || header.split(',').some((t) => strip(t) === strip(etag))
}

/**
 * A public, cacheable JSON answer with an ETag (a fingerprint of the body). A browser that already holds this exact answer asks "has it changed?"
 * and gets a tiny 304 with no body, instead of downloading the same list again once its max-age has run out. Only for GET answers that are safe to share.
 */
export async function jsonWithEtag(request: Request, data: unknown, cacheControl: string): Promise<Response> {
  const body = JSON.stringify(data)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))
  const etag = `"${Array.from(digest.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')}"`
  const headers = { 'Cache-Control': cacheControl, ETag: etag }
  if (etagMatches(request.headers.get('If-None-Match'), etag)) return new Response(null, { status: 304, headers })
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } })
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status)
  if (e instanceof ConflictError) return json({ error: 'conflict', message: 'حصل تغيير في نفس اللحظة. حدّث الصفحة وجرّب تاني.' }, 409)
  console.error(e)
  return json({ error: 'server', message: 'حصل خطأ في السيرفر، حاول مرة تانية' }, 500)
}

interface AuthedUser { uid: string; data: Record<string, unknown>; isAdmin: boolean }

/** Verifies the Firebase ID token and loads the user profile. Banned or profile-less users are rejected. */
export async function requireUser(request: Request, env: Env, opts: { admin?: boolean } = {}): Promise<AuthedUser> {
  const h = request.headers.get('Authorization') ?? ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : ''
  if (!token) throw new HttpError(401, 'unauthenticated', 'سجّل دخولك الأول')
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_SERVICE_ACCOUNT) {
    console.error('Missing FIREBASE_PROJECT_ID / FIREBASE_SERVICE_ACCOUNT in Cloudflare env')
    throw new HttpError(500, 'server-misconfigured', 'الخدمة غير متاحة مؤقتًا، جرّب بعد شوية')
  }
  let uid: string
  try { uid = await verifyIdToken(token, env.FIREBASE_PROJECT_ID) } catch (e) {
    const name = e instanceof Error ? e.name : 'unknown'
    console.error('verifyIdToken failed:', name, e instanceof Error ? e.message : e)
    if (name === 'JWTExpired') throw new HttpError(401, 'token-expired', 'انتهت الجلسة، سجّل دخولك تاني')
    securityEvent(request, 'auth-rejected', { reason: name }) // an expired token is normal; anything else (bad signature, wrong project, garbage) is worth seeing
    if (name === 'JWTClaimValidationFailed') throw new HttpError(401, 'project-mismatch', 'تعذر التحقق من الجلسة، سجّل دخولك تاني')
    throw new HttpError(401, 'bad-token', 'تعذر التحقق من الجلسة، سجّل دخولك تاني')
  }
  // Free sign-up means anyone can own accounts; stop one account from draining the database quota through our API (no database cost for this check).
  if (await overLimit(`api:${uid}`, 120, 600)) { securityEvent(request, 'rate-limited', { uid }); throw new HttpError(429, 'rate', 'طلبات كتير في وقت قصير، استنى شوية وجرّب تاني') }
  const profile = await getDocument(env, `users/${uid}`)
  if (!profile) throw new HttpError(403, 'no-profile', 'الحساب غير مكتمل')
  if (profile.data.banned === true) { securityEvent(request, 'banned-user-request', { uid }); throw new HttpError(403, 'banned', 'حسابك محظور') }
  const isAdmin = profile.data.role === 'admin'
  if (opts.admin && !isAdmin) { securityEvent(request, 'admin-denied', { uid }); throw new HttpError(403, 'forbidden', 'مش مسموح') }
  return { uid, data: profile.data, isAdmin }
}

/** Largest request body any endpoint accepts (the biggest legitimate one is the pair of ID photos, a few hundred KB each). */
const MAX_BODY = 6_000_000

export async function readJson<T extends Record<string, unknown>>(request: Request, maxBytes = MAX_BODY): Promise<T> {
  // Reject oversized bodies before parsing them: parsing a huge JSON burns the Function's CPU budget (10 ms on the free plan) for nothing.
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) throw new HttpError(413, 'too-large', 'الطلب كبير جدًا')
  let text: string
  try { text = await request.text() } catch { throw new HttpError(400, 'bad-json', 'طلب غير صالح') }
  if (text.length > maxBytes) throw new HttpError(413, 'too-large', 'الطلب كبير جدًا')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new HttpError(400, 'bad-json', 'طلب غير صالح') }
  // `null`, a number or an array parses fine but every handler reads fields off the result: without this check they threw a TypeError (HTTP 500) instead of a clean 400.
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new HttpError(400, 'bad-json', 'طلب غير صالح')
  return parsed as T
}
