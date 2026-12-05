/**
 * Phone notifications (Web Push). A person turns it on once per device (the browser or the installed app) and from then on every in-app
 * notification the SERVER writes for them also arrives as a phone notification, even when the site is closed. See docs/PUSH.md.
 *
 * It hooks into commit() (firestore.ts): any write to users/{uid}/notifications/{id} made by the server is pushed after it is saved. So the ~25
 * places that already notify (lease requests, payments, deposits, refunds, ...) needed no change, and a failed push can never fail the action.
 */
import type { Env } from './env'
import { siteUrl } from './env'
import { commit, getDocument, runQuery, type Write } from './firestore'
import { categoryOf, isMutable } from './notifCategory'
import { sendWebPush } from './webpush'

/** Devices per person (a phone, a tablet, a laptop, ...). The oldest is dropped when a sixth subscribes. */
export const MAX_DEVICES = 5
/** People pushed per commit: one action can notify many (e.g. accepting a tenant rejects the others); each push costs outbound requests and a Worker may only make 50. */
const MAX_USERS_PER_COMMIT = 6
const NOTIF_PATH = /^users\/([A-Za-z0-9_-]{6,128})\/notifications\/([^/]{1,200})$/

export interface Vapid { publicKey: string; privateKey: string; subject: string }
export function vapidOf(env: Env): Vapid | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null
  return { publicKey: env.VAPID_PUBLIC_KEY.trim(), privateKey: env.VAPID_PRIVATE_KEY.trim(), subject: env.VAPID_SUBJECT?.trim() || siteUrl(env) }
}
export const pushEnabled = (env: Env): boolean => vapidOf(env) !== null

/** Document id of a subscription: a one-way hash of its endpoint (the endpoint itself is a capability to send to that device, so it is never used as an id or logged). */
export async function subIdOf(endpoint: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
}

let cost = 0
/** Outbound requests spent on pushes since the last call (the daily job adds this to its request budget). */
export function takePushCost(): number { const c = cost; cost = 0; return c }

export interface PushMessage { title: string; body: string; url: string; tag: string }

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '')

/** Where tapping a notification opens, by the kind of notification (its id starts with the kind). Always an address on this site. */
export function urlForNotification(key: string, unitId?: string | null): string {
  if (/^ref_[^_]+_(join|won|gift)$/.test(key)) return '/invite'
  if (/^(lease|pay|dep|ref|mov|rem)_/.test(key)) return '/rentals'
  if (key.startsWith('promo_')) return '/plans'
  if (key.startsWith('idv_')) return '/account?tab=identity'
  if (key.startsWith('exp_') || key.startsWith('lim_') || key.startsWith('adm_unit') || key.startsWith('adm_duration')) return '/dashboard'
  if (key.startsWith('adm_user')) return '/account'
  if (key.startsWith('fav_') && typeof unitId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(unitId)) return `/unit/${unitId}`
  return '/account?tab=notifications'
}

/** Kinds this person switched off (users/{uid}/prefs/notifications.off). Read only for notifications that may be muted, so money and contract notices cost nothing extra. */
export async function mutedCategories(env: Env, uid: string): Promise<string[]> {
  cost += 1
  const d = await getDocument(env, `users/${uid}/prefs/notifications`).catch(() => null)
  return Array.isArray(d?.data.off) ? (d!.data.off as unknown[]).filter((x): x is string => typeof x === 'string') : []
}

export interface PushOutcome { devices: number; sent: number }

/** Sends to every device of one person. Devices that were uninstalled or revoked (404/410) are forgotten. */
export async function pushToUser(env: Env, uid: string, msg: PushMessage): Promise<PushOutcome> {
  const v = vapidOf(env)
  if (!v) return { devices: 0, sent: 0 }
  const subs = await runQuery(env, { collection: 'pushSubs', where: [{ field: 'uid', op: 'EQUAL', value: uid }], limit: MAX_DEVICES })
  cost += 1
  if (!subs.length) return { devices: 0, sent: 0 }
  const results = await Promise.all(subs.map(async (s) => ({ id: s.id, r: await sendWebPush({ endpoint: String(s.data.endpoint ?? ''), p256dh: String(s.data.p256dh ?? ''), auth: String(s.data.auth ?? '') }, msg, v) })))
  cost += subs.length
  const dead: Write[] = results.filter((x) => x.r === 'gone').map((x) => ({ kind: 'delete', path: `pushSubs/${x.id}` }))
  if (dead.length) { await commit(env, dead); cost += 1 }
  return { devices: subs.length, sent: results.filter((x) => x.r === 'sent').length }
}

/** Called by commit() after a successful save. Never throws. */
export async function pushForWrites(env: Env, writes: Write[]): Promise<void> {
  if (!pushEnabled(env)) return
  try {
    const seen = new Set<string>()
    const jobs: Promise<unknown>[] = []
    for (const w of writes) {
      if (w.kind !== 'upsert' && w.kind !== 'create') continue
      const m = NOTIF_PATH.exec(w.path)
      if (!m || typeof w.data.title !== 'string' || w.data.read === true) continue
      const [, uid, key] = m
      if (seen.has(uid)) continue // two notices in one action must not buzz the phone twice
      if (seen.size >= MAX_USERS_PER_COMMIT) break
      seen.add(uid)
      const type = typeof w.data.type === 'string' ? w.data.type : ''
      const unitId = typeof w.data.unitId === 'string' ? w.data.unitId : null
      const msg: PushMessage = { title: clip(w.data.title, 80), body: clip(w.data.body, 200), url: urlForNotification(key, unitId), tag: key.slice(0, 80) }
      jobs.push((async () => {
        if (isMutable(key, type) && (await mutedCategories(env, uid)).includes(categoryOf(key, type))) return // the person turned this kind off: it stays in their inbox but never buzzes the phone
        await pushToUser(env, uid, msg)
      })())
    }
    await Promise.all(jobs.map((j) => j.catch((e) => console.error('push failed', e))))
  } catch (e) { console.error('push failed', e) }
}
