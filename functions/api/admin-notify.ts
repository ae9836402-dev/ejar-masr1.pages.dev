import type { Env } from '../_lib/env'
import { backgroundCommits } from '../_lib/firestore'
import { HttpError, errorResponse, json, readJson, requireUser } from '../_lib/http'
import { notifyWrite } from '../_lib/rentdb'

const ID = /^[A-Za-z0-9_-]{6,128}$/
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : '')
/** One call may notify this many people: each one can cost a few outbound requests (a lookup + one per phone) and a Worker may only make 50. */
const MAX_ITEMS = 5
const KINDS = ['unit-hidden', 'unit-unhidden', 'unit-removed', 'user-banned', 'user-unbanned', 'duration', 'duration-bulk'] as const
type Kind = (typeof KINDS)[number]

function message(kind: Kind, title: string, until: string, count: number): { title: string; body: string } {
  switch (kind) {
    case 'unit-hidden': return { title: 'اتخفى إعلانك', body: `الإدارة أخفت إعلان "${title}". لو شايف إن ده بالخطأ تواصل معنا.` }
    case 'unit-unhidden': return { title: 'رجع إعلانك للعرض', body: `إعلان "${title}" رجع ظاهر للناس.` }
    case 'unit-removed': return { title: 'اتحذف إعلانك', body: `الإدارة حذفت إعلان "${title}". لو شايف إن ده بالخطأ تواصل معنا.` }
    case 'user-banned': return { title: 'اتوقف حسابك', body: 'الإدارة أوقفت حسابك. لو شايف إن ده بالخطأ تواصل معنا.' }
    case 'user-unbanned': return { title: 'اتفعّل حسابك تاني', body: 'الإدارة رجّعت حسابك. تقدر تستخدم الموقع عادي.' }
    case 'duration': return { title: 'تغيّرت مدة إعلانك', body: until ? `"${title}": الإعلان ساري حتى ${until}` : `"${title}": الإعلان بقى بدون تاريخ انتهاء` }
    case 'duration-bulk': return { title: 'تغيّرت مدة إعلاناتك', body: count > 1 ? `اتحدّثت مدة ${count} من إعلاناتك (منها "${title}"). شوفها من لوحة المعلن.` : `"${title}": ${until ? `الإعلان ساري حتى ${until}` : 'الإعلان بقى بدون تاريخ انتهاء'}` }
  }
}

/**
 * POST /api/admin-notify  (admin only)  { kind, items: [{ uid, unitId?, title?, until?, count? }] }  (at most 5 items)
 * The admin pages used to write these notices from the browser, so they reached the inbox but never the phone. Written here with the service account
 * they also go out as phone notifications (see _lib/push.ts). The texts are fixed per kind; only the ad title and a date text are filled in.
 */
export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx
  const { commit } = backgroundCommits(ctx) // phone notifications go out after the reply
  try {
    await requireUser(request, env, { admin: true })
    const b = await readJson<Record<string, unknown>>(request)
    const kind = KINDS.find((k) => k === b.kind)
    if (!kind) throw new HttpError(400, 'bad-request', 'نوع الإشعار غير صحيح')
    const items = Array.isArray(b.items) ? (b.items as unknown[]) : []
    if (!items.length || items.length > MAX_ITEMS) throw new HttpError(400, 'bad-request', `من 1 إلى ${MAX_ITEMS} أشخاص في المرة`)
    const minute = Math.floor(Date.now() / 60000)
    const writes = items.map((raw) => {
      const it = (raw ?? {}) as Record<string, unknown>
      if (typeof it.uid !== 'string' || !ID.test(it.uid)) throw new HttpError(400, 'bad-id', 'الحساب غير صحيح')
      const unitId = typeof it.unitId === 'string' && ID.test(it.unitId) ? it.unitId : null
      const count = Math.min(9999, Math.max(1, Math.floor(Number(it.count) || 1)))
      const m = message(kind, clip(it.title, 60), clip(it.until, 40), count)
      // The minute in the id makes a repeat of the same action a minute later a new notice, while a double click inside one minute is a single one.
      return notifyWrite(it.uid, `adm_${kind}_${unitId ?? it.uid}_${minute}`, m.title, m.body, unitId)
    })
    await commit(env, writes)
    return json({ ok: true, sent: writes.length })
  } catch (e) { return errorResponse(e) }
}
