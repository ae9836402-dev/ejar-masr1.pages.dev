/** Server side of invitations. Everything pure (settings, codes, states) lives in referralCore.ts (shared with the browser). See docs/REFERRAL.md. */
import type { Env } from './env'
import { ConflictError, commitGuarded, getDocument, runQuery, type Doc, type Write } from './firestore'
import { accessToken } from './google'
import { isExpiredDate } from './logic'
import { notifyWrite } from './rentdb'
import { addHours, codeFromBytes, normalizeCode, normalizeReferral, type ReferralSettings } from './referralCore'

export * from './referralCore'

type Obj = Record<string, unknown>

let cache: { at: number; value: ReferralSettings } | null = null
export async function loadReferral(env: Env): Promise<ReferralSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value
  const doc = await getDocument(env, 'settings/referral')
  const value = normalizeReferral(doc?.data)
  cache = { at: Date.now(), value }
  return value
}
export const resetReferralCache = (): void => { cache = null }

/** A one-way fingerprint of a network address (never the address itself): enough to notice "same network", useless to anyone who gets the database. */
export async function ipHashOf(env: Env, ip: string | null | undefined): Promise<string> {
  if (!ip) return ''
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.REFERRAL_SALT || env.FIREBASE_PROJECT_ID}|${ip}`))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)
}

/**
 * Is this member's email address verified? Asked of Firebase Auth itself (not read from a token, which can be an hour stale and which the member
 * controls the timing of). Anything unclear counts as NOT verified: a reward is never granted on a guess.
 */
export async function emailVerifiedOf(env: Env, uid: string): Promise<boolean> {
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:lookup`, {
      method: 'POST', headers: { Authorization: `Bearer ${await accessToken(env)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: [uid] }),
    })
    if (!res.ok) { console.error('referral: accounts:lookup failed', res.status); return false }
    const d = (await res.json()) as { users?: { emailVerified?: unknown }[] }
    return d.users?.[0]?.emailVerified === true
  } catch (e) { console.error('referral: accounts:lookup error', e); return false }
}

const VERIFIED_TTL_MS = 10 * 60_000
const VERIFIED_MAX = 2000
const verifiedSeen = new Map<string, number>()
export const resetVerifiedCache = (): void => verifiedSeen.clear()

/**
 * emailVerifiedOf() with a short memory of POSITIVE answers only, for the hot path (revealing a phone number). It is a network call to Firebase Auth, and a member whose
 * address is verified stays verified, so asking again on every reveal only adds waiting. "Not verified" and any error are never remembered (the member opens the link and
 * retries at once), and the invitation rewards keep using the uncached emailVerifiedOf: a reward is never granted on a remembered answer.
 */
export async function emailVerifiedRecently(env: Env, uid: string): Promise<boolean> {
  const at = verifiedSeen.get(uid)
  if (at !== undefined && Date.now() - at < VERIFIED_TTL_MS) return true
  const ok = await emailVerifiedOf(env, uid)
  if (ok) {
    if (verifiedSeen.size >= VERIFIED_MAX) verifiedSeen.delete(verifiedSeen.keys().next().value as string) // oldest first: the map keeps insertion order
    verifiedSeen.set(uid, Date.now())
  }
  return ok
}

/** The member's invitation code and counters (created on first use). Safe to call in parallel: the code is created atomically and a loser simply reads the winner's. */
export async function ensureStats(env: Env, uid: string): Promise<{ code: string; doc: Doc }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await getDocument(env, `referralStats/${uid}`)
    const have = normalizeCode(cur?.data.code)
    if (cur && have) return { code: have, doc: cur }
    const code = codeFromBytes(crypto.getRandomValues(new Uint8Array(64)))
    const now = new Date()
    try {
      await commitGuarded(env, [
        { kind: 'create', path: `referralCodes/${code}`, data: { uid, createdAt: now } },
        cur
          ? { kind: 'upsert', path: `referralStats/${uid}`, data: { code, updatedAt: now } }
          : { kind: 'create', path: `referralStats/${uid}`, data: { code, credits: 0, creditsUsed: 0, invited: 0, rewarded: 0, pendingCount: 0, lastIpHash: '', createdAt: now, updatedAt: now } },
      ], { [`referralStats/${uid}`]: cur?.updateTime })
    } catch (e) { if (e instanceof ConflictError) continue; throw e }
    const fresh = await getDocument(env, `referralStats/${uid}`)
    if (fresh) return { code, doc: fresh }
  }
  throw new Error('could not allocate a referral code')
}

/** Has the invited member done the thing the admin chose as "a real member"? */
async function milestoneMet(env: Env, S: ReferralSettings, uid: string): Promise<boolean> {
  if (S.milestone === 'idVerified') return (await getDocument(env, `users/${uid}`))?.data.verified === true
  if (S.milestone === 'paid') {
    const rows = await runQuery(env, { collection: 'promoRequests', where: [{ field: 'uid', op: 'EQUAL', value: uid }, { field: 'status', op: 'EQUAL', value: 'approved' }], limit: 20 })
    return rows.some((r) => r.data.method !== 'credit' && r.data.method !== 'referral') // free periods are not payments
  }
  const units = await runQuery(env, { collection: 'units', where: [{ field: 'ownerId', op: 'EQUAL', value: uid }], limit: 10 })
  return units.some((u) => u.data.status === 'active' && u.data.hiddenByAdmin !== true && !isExpiredDate(u.data.expiresAt))
}

/** Rough cost of evaluating one invitation (outbound requests), for the daily job's budget. */
const EVAL_COST = 7

const guardOf = (refereeUid: string, updateTime: string | undefined, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({ [`referrals/${refereeUid}`]: updateTime, ...extra })
const when = (v: unknown): Date | null => (v instanceof Date ? v : null)

/**
 * Moves one invitation as far forward as it can go right now: pending -> qualified (milestone + verified email) -> rewarded (after the hold).
 * Idempotent and safe to run twice at once: every state change is guarded, the loser gets ConflictError and the caller ignores it.
 * Returns the invitation's data after whatever happened.
 */
export async function evaluateReferral(env: Env, S: ReferralSettings, ref: Doc, now: Date): Promise<Obj> {
  let d = ref.data
  let updateTime = ref.updateTime
  const refereeUid = ref.id
  if (d.open !== true) return d

  if (d.status === 'pending') {
    if (!(await milestoneMet(env, S, refereeUid))) return d
    if (!(await emailVerifiedOf(env, refereeUid))) return d
    const patch = { status: 'qualified', qualifiedAt: now, rewardAfter: addHours(now, S.holdHours), milestone: S.milestone }
    await commitGuarded(env, [{ kind: 'upsert', path: `referrals/${refereeUid}`, data: patch }], guardOf(refereeUid, updateTime))
    d = { ...d, ...patch }
    updateTime = (await getDocument(env, `referrals/${refereeUid}`))?.updateTime
  }

  if (d.status === 'qualified') {
    const after = when(d.rewardAfter) ?? now
    if (after.getTime() > now.getTime()) return d
    return grant(env, S, refereeUid, d, updateTime, now)
  }
  return d
}

async function grant(env: Env, S: ReferralSettings, refereeUid: string, d: Obj, updateTime: string | undefined, now: Date): Promise<Obj> {
  const referrerUid = String(d.referrerUid ?? '')
  const [referrer, referee, stR] = await Promise.all([getDocument(env, `users/${referrerUid}`), getDocument(env, `users/${refereeUid}`), getDocument(env, `referralStats/${referrerUid}`)])
  const close = async (status: 'rejected' | 'capped', note: string): Promise<Obj> => {
    const patch = { status, open: false, decidedAt: now, decidedBy: 'system', note }
    const w: Write[] = [{ kind: 'upsert', path: `referrals/${refereeUid}`, data: patch }]
    if (stR) w.push({ kind: 'upsert', path: `referralStats/${referrerUid}`, data: { updatedAt: now }, increments: { pendingCount: -1 } })
    await commitGuarded(env, w, guardOf(refereeUid, updateTime))
    return { ...d, ...patch }
  }

  if (!referrer || referrer.data.banned === true || !referee || referee.data.banned === true || !stR) return close('rejected', 'account-unavailable')
  if (Number(stR.data.rewarded ?? 0) >= S.maxRewardsPerReferrer) return close('capped', 'referrer-limit')

  // The milestone is checked AGAIN now that the hold is over: publishing a junk ad and deleting it the next day must not pay.
  if (!(await milestoneMet(env, S, refereeUid))) {
    const patch = { status: 'pending', qualifiedAt: null, rewardAfter: null }
    await commitGuarded(env, [{ kind: 'upsert', path: `referrals/${refereeUid}`, data: patch }], guardOf(refereeUid, updateTime))
    return { ...d, ...patch }
  }
  if (!(await emailVerifiedOf(env, referrerUid)) || !(await emailVerifiedOf(env, refereeUid))) return d // nobody is blamed: it simply waits until both addresses are verified

  const rc = S.referrerCredits, ec = S.refereeCredits
  const writes: Write[] = [
    { kind: 'upsert', path: `referrals/${refereeUid}`, data: { status: 'rewarded', open: false, rewardedAt: now, referrerCredits: rc, refereeCredits: ec, decidedBy: 'system' } },
    // Counters move by increments (atomic); the guard on the inviter's counters makes two rewards for one inviter go one after the other, so the cap cannot be raced.
    { kind: 'upsert', path: `referralStats/${referrerUid}`, data: { updatedAt: now }, increments: { credits: rc, rewarded: 1, pendingCount: -1 } },
  ]
  if (ec > 0) writes.push({ kind: 'upsert', path: `referralStats/${refereeUid}`, data: { updatedAt: now }, increments: { credits: ec } })
  if (rc > 0) writes.push(notifyWrite(referrerUid, `ref_${refereeUid}_won`, 'مكافأة دعوة', `العضو اللي دعيته نشط دلوقتي. اتضاف لك ${rc} تمييز مجاني. استخدمه من صفحة «ادعو صحابك».`, null))
  if (ec > 0) writes.push(notifyWrite(refereeUid, `ref_${refereeUid}_gift`, 'هدية الدعوة', `اتضاف لك ${ec} تمييز مجاني لإعلانك. استخدمه من صفحة «ادعو صحابك».`, null))
  await commitGuarded(env, writes, guardOf(refereeUid, updateTime, { [`referralStats/${referrerUid}`]: stR.updateTime }))
  return { ...d, status: 'rewarded', open: false, rewardedAt: now, referrerCredits: rc, refereeCredits: ec }
}

/** Runs evaluateReferral on a list, ignoring races (someone else is already processing that invitation). Returns how many were looked at. */
async function evaluateMany(env: Env, S: ReferralSettings, refs: Doc[], now: Date): Promise<number> {
  let n = 0
  for (const r of refs) {
    if (r.data.open !== true) continue
    n++
    try { await evaluateReferral(env, S, r, now) } catch (e) { if (!(e instanceof ConflictError)) console.error('referral evaluate failed', r.id, e) }
  }
  return n
}

/** For the daily job: looks at up to `max` invitations that can progress by themselves. */
export async function processOpenReferrals(env: Env, max: number, now: Date): Promise<{ done: number; cost: number }> {
  if (max <= 0) return { done: 0, cost: 0 }
  const S = await loadReferral(env)
  if (!S.enabled) return { done: 0, cost: 1 }
  const rows = await runQuery(env, { collection: 'referrals', where: [{ field: 'open', op: 'EQUAL', value: true }], limit: max })
  const done = await evaluateMany(env, S, rows, now)
  return { done, cost: 2 + done * EVAL_COST }
}

/** Admin: "this invitation is genuine". Clears the review hold and moves it forward immediately. */
export async function approveReferral(env: Env, S: ReferralSettings, refereeUid: string, adminUid: string, now: Date): Promise<Obj | null> {
  const ref = await getDocument(env, `referrals/${refereeUid}`)
  if (!ref) return null
  if (!['pending', 'qualified'].includes(String(ref.data.status))) return ref.data
  const patch: Obj = { needsReview: false, open: true, approvedBy: adminUid, approvedAt: now }
  if (ref.data.status === 'qualified') patch.rewardAfter = now // the admin's approval IS the review the hold was for
  await commitGuarded(env, [{ kind: 'upsert', path: `referrals/${refereeUid}`, data: patch }], guardOf(refereeUid, ref.updateTime))
  const fresh = await getDocument(env, `referrals/${refereeUid}`)
  return fresh ? evaluateReferral(env, S, fresh, now) : null
}

/**
 * Admin: "this invitation is not genuine". Nothing rewarded yet -> it is closed. Already rewarded -> the credits are taken back
 * (never below zero: credits already spent stay spent) and the inviter's reward counter goes down so the inviter is not penalised twice.
 */
export async function rejectReferral(env: Env, refereeUid: string, adminUid: string, note: string, now: Date): Promise<Obj | null> {
  const ref = await getDocument(env, `referrals/${refereeUid}`)
  if (!ref) return null
  const status = String(ref.data.status)
  if (status === 'rejected' || status === 'capped') return ref.data
  const referrerUid = String(ref.data.referrerUid ?? '')
  const patch = { status: 'rejected', open: false, decidedAt: now, decidedBy: adminUid, note }
  const writes: Write[] = [{ kind: 'upsert', path: `referrals/${refereeUid}`, data: patch }]
  const guards: Record<string, string | undefined> = guardOf(refereeUid, ref.updateTime)
  if (status === 'rewarded') {
    const [stR, stE] = await Promise.all([getDocument(env, `referralStats/${referrerUid}`), getDocument(env, `referralStats/${refereeUid}`)])
    const rc = Number(ref.data.referrerCredits ?? 0), ec = Number(ref.data.refereeCredits ?? 0)
    if (stR) { writes.push({ kind: 'upsert', path: `referralStats/${referrerUid}`, data: { credits: Math.max(0, Number(stR.data.credits ?? 0) - rc), rewarded: Math.max(0, Number(stR.data.rewarded ?? 0) - 1), updatedAt: now } }); guards[`referralStats/${referrerUid}`] = stR.updateTime }
    if (stE && ec > 0) { writes.push({ kind: 'upsert', path: `referralStats/${refereeUid}`, data: { credits: Math.max(0, Number(stE.data.credits ?? 0) - ec), updatedAt: now } }); guards[`referralStats/${refereeUid}`] = stE.updateTime }
  } else {
    writes.push({ kind: 'upsert', path: `referralStats/${referrerUid}`, data: { updatedAt: now }, increments: { pendingCount: -1 } })
  }
  await commitGuarded(env, writes, guards)
  return { ...ref.data, ...patch }
}
