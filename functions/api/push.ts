import type { Env } from '../_lib/env'
import { commit, getDocument, runQuery, type Write } from '../_lib/firestore'
import { HttpError, errorResponse, json, readJson, requireUser } from '../_lib/http'
import { overLimit } from '../_lib/edgeLimit'
import { MAX_DEVICES, pushEnabled, pushToUser, subIdOf, vapidOf } from '../_lib/push'
import { isAllowedEndpoint, validKeys } from '../_lib/webpush'

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : '')

/**
 * POST /api/push   (see docs/PUSH.md)   signed-in members only
 *   { action: 'config' }                                  -> { enabled, publicKey, devices }   (devices = how many of MY devices get phone notifications)
 *   { action: 'subscribe', subscription, ua? }            -> saves this device's subscription for me (replaces whoever had it on this device)
 *   { action: 'unsubscribe', endpoint }                   -> forgets that device (also used when somebody else signs in on a shared phone)
 *   { action: 'test' }                                    -> sends me a test notification
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const user = await requireUser(request, env)
    const body = await readJson<Record<string, unknown>>(request)
    const vapid = vapidOf(env)

    if (body.action === 'config') {
      const mine = vapid ? await runQuery(env, { collection: 'pushSubs', where: [{ field: 'uid', op: 'EQUAL', value: user.uid }], limit: MAX_DEVICES }) : []
      return json({ enabled: pushEnabled(env), publicKey: vapid?.publicKey ?? null, devices: mine.length })
    }

    if (body.action === 'subscribe') {
      if (!vapid) throw new HttpError(503, 'push-off', 'إشعارات الهاتف مش متفعّلة على الموقع حاليًا')
      if (await overLimit(`pushsub:${user.uid}`, 20, 3600)) throw new HttpError(429, 'rate', 'محاولات كتير، جرّب بعد شوية')
      const sub = (body.subscription ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      const p256dh = sub.keys?.p256dh, auth = sub.keys?.auth
      // The endpoint is an address OUR SERVER will POST to: only the real push services are accepted, never an arbitrary URL.
      if (!isAllowedEndpoint(sub.endpoint) || !validKeys(p256dh, auth)) throw new HttpError(400, 'bad-subscription', 'بيانات الاشتراك غير صحيحة')
      const id = await subIdOf(sub.endpoint)
      const now = new Date()
      const existing = await getDocument(env, `pushSubs/${id}`)
      await commit(env, [{ kind: 'upsert', path: `pushSubs/${id}`, data: { uid: user.uid, endpoint: sub.endpoint, p256dh: String(p256dh), auth: String(auth), ua: clip(body.ua, 120), updatedAt: now, ...(existing ? {} : { createdAt: now }) } }])
      // At most MAX_DEVICES per person: the oldest others are dropped.
      const mine = await runQuery(env, { collection: 'pushSubs', where: [{ field: 'uid', op: 'EQUAL', value: user.uid }], limit: 20 })
      const extra = mine.filter((d) => d.id !== id).sort((a, b) => ts(a.data.createdAt) - ts(b.data.createdAt)).slice(0, Math.max(0, mine.length - MAX_DEVICES))
      if (extra.length) await commit(env, extra.map((d): Write => ({ kind: 'delete', path: `pushSubs/${d.id}` })))
      return json({ ok: true })
    }

    if (body.action === 'unsubscribe') {
      // Whoever holds the endpoint (a long unguessable address only that browser knows) may remove it. That is what lets the next person to sign in on a shared phone stop the previous person's notifications from arriving there.
      if (!isAllowedEndpoint(body.endpoint)) throw new HttpError(400, 'bad-subscription', 'بيانات الاشتراك غير صحيحة')
      await commit(env, [{ kind: 'delete', path: `pushSubs/${await subIdOf(body.endpoint)}` }])
      return json({ ok: true })
    }

    if (body.action === 'test') {
      if (!vapid) throw new HttpError(503, 'push-off', 'إشعارات الهاتف مش متفعّلة على الموقع حاليًا')
      if (await overLimit(`pushtest:${user.uid}`, 5, 3600)) throw new HttpError(429, 'rate', 'محاولات كتير، جرّب بعد شوية')
      const out = await pushToUser(env, user.uid, { title: 'إشعارات الهاتف شغّالة ✅', body: 'كده هيوصلك أي تحديث يخص حسابك حتى لو الموقع مقفول.', url: '/account?tab=notifications', tag: 'test' })
      return json({ ok: true, ...out })
    }

    throw new HttpError(400, 'bad-action', 'إجراء غير معروف')
  } catch (e) { return errorResponse(e) }
}

const ts = (v: unknown): number => (v instanceof Date ? v.getTime() : 0)
