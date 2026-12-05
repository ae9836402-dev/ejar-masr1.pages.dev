import type { Env } from '../_lib/env'
import { sendEmail } from '../_lib/email'
import { siteUrl } from '../_lib/env'
import { commit, getDocument, runQuery, type Doc, type Write } from '../_lib/firestore'
import { errorResponse, json, requireUser } from '../_lib/http'
import { closeLeaseWrites } from '../_lib/leasing'
import { purgeExpiredIdImages } from '../_lib/idretention'
import { pushEnabled, takePushCost } from '../_lib/push'
import { processOpenReferrals } from '../_lib/referral'
import { cairoDayKey, isExpiredDate } from '../_lib/logic'
import { loadPromo, maxAdsFor } from '../_lib/promo'
import { daysBetween } from '../_lib/rent'
import { notifyWrite, paySettings } from '../_lib/rentdb'
import { timingSafeEqual } from '../_lib/paymob'

// Cloudflare's free plan allows ~50 subrequests per invocation, so each run stops at a budget and reports `more: true`.
// The scheduled workflow keeps calling until `more` is false. Dedupe markers live on the lease/payment docs (no extra reads).
const BUDGET = 42

/**
 * POST /api/sweep  (Authorization: Bearer <CRON_SECRET>, or an admin's Firebase ID token)
 *  1. ends leases whose agreed period is over and re-lists their unit
 *  2. asks tenants "did you receive the unit?" daily until they answer (money stays held until they do)
 *  3. reminds tenants about upcoming / due / overdue installments (in-app + email), using the days the owner chose
 *  4. tells owners their ad ends within 3 days (in-app + phone)
 *  5. hides the newest ads above an owner's plan limit (see the block below)
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
    const cronOk = !!env.CRON_SECRET && !!token && timingSafeEqual(token, env.CRON_SECRET)
    if (!cronOk) await requireUser(request, env, { admin: true })

    const S = await paySettings(env)
    const today = cairoDayKey()
    const link = `${siteUrl(env)}/rentals`
    let used = 4
    // With phone notifications on, an item that notifies people can cost up to ~14 more outbound requests (a lookup + one per device, for two people), so each run stops earlier.
    const reserve = pushEnabled(env) ? 14 : 0
    takePushCost() // forget pushes other requests made on this server: only this run's count against this run's budget
    const stats = { ended: 0, moveInReminders: 0, installmentReminders: 0, expiryNotices: 0, adLimitHidden: 0, emails: 0 }
    let more = false
    const emails = new Map<string, string>()
    const emailOf = async (uid: string): Promise<string> => {
      if (!emails.has(uid)) { used++; emails.set(uid, String((await getDocument(env, `users/${uid}`))?.data.email ?? '')) }
      return emails.get(uid)!
    }
    const tell = async (uid: string, key: string, title: string, body: string, unitId: string, extra: Write[]) => {
      await commit(env, [notifyWrite(uid, key, title, body, unitId), ...extra]); used++
      used += takePushCost() // phone notifications sent by that commit (a few requests per device) count against the budget too
      const to = await emailOf(uid)
      if (to && (await sendEmail(env, to, title, body, link))) { stats.emails++; used++ }
    }

    const active = await runQuery(env, { collection: 'leases', where: [{ field: 'status', op: 'EQUAL', value: 'active' }], limit: 500 }); used++
    const live = new Map<string, Doc>()

    for (const l of active) {
      if (used + 4 + reserve > BUDGET) { more = true; break }
      if (String(l.data.endDate) < today) {
        const pays = await runQuery(env, { collection: 'payments', where: [{ field: 'leaseId', op: 'EQUAL', value: l.id }], limit: 100 })
        const unit = await getDocument(env, `units/${String(l.data.unitId)}`)
        const title = String(l.data.unitTitle ?? '').slice(0, 60)
        await commit(env, [
          ...closeLeaseWrites(l.id, l.data, 'ended', pays, unit, today, S, { uid: String(l.data.tenantId), title: 'انتهى العقد', body: `انتهت مدة العقد على "${title}".` }),
          notifyWrite(String(l.data.ownerId), `lease_${l.id}_endo`, 'انتهى العقد', `انتهت مدة العقد على "${title}" والوحدة رجعت متاحة للعرض.`, String(l.data.unitId)),
        ])
        used += 3 + takePushCost(); stats.ended++
        continue
      }
      live.set(l.id, l)
      const needsMoveIn = !!l.data.firstPaidAt && !l.data.moveInConfirmedAt && String(l.data.startDate) <= today
      if (needsMoveIn && l.data.moveInRemindedOn !== today && daysBetween(String(l.data.startDate), today) <= S.moveInReminderDays) {
        if (used + 4 + reserve > BUDGET) { more = true; break }
        const title = String(l.data.unitTitle ?? '').slice(0, 60)
        await tell(String(l.data.tenantId), `mov_${l.id}_${today}`, 'هل استلمت الوحدة؟', `لو استلمت "${title}" أكّد الاستلام من صفحة إيجاراتي عشان الفلوس المحجوزة تتحول للمالك. لو لسه ما استلمتش بلّغنا من نفس الصفحة.`, String(l.data.unitId), [{ kind: 'upsert', path: `leases/${l.id}`, data: { moveInRemindedOn: today } }])
        stats.moveInReminders++
      }
    }

    if (!more) {
      for (const st of ['due', 'failed']) {
        if (used + 2 > BUDGET) { more = true; break }
        const pays = await runQuery(env, { collection: 'payments', where: [{ field: 'status', op: 'EQUAL', value: st }], limit: 500 }); used++
        for (const p of pays) {
          const lease = live.get(String(p.data.leaseId))
          if (!lease) continue
          const dl = daysBetween(today, String(p.data.dueDate))
          const rd = Number(lease.data.reminderDays ?? S.defaultReminderDays)
          const over = -dl
          const hit = dl === rd || dl === 1 || dl === 0 || (over > 0 && over <= 13 && over % 3 === 1)
          const mark = `${today}`
          if (!hit || p.data.remindedOn === mark) continue
          if (used + 4 + reserve > BUDGET) { more = true; break }
          const title = String(lease.data.unitTitle ?? '').slice(0, 60)
          const when = dl > 0 ? `باقي ${dl} يوم على قسط الإيجار` : dl === 0 ? 'قسط الإيجار مستحق النهارده' : `قسط الإيجار متأخر ${over} يوم`
          await tell(String(p.data.tenantId), `rem_${p.id}_${dl}`, `${when} — ${title}`, `${when} بقيمة ${String(p.data.amount)} جنيه. ادفع من صفحة إيجاراتي.`, String(p.data.unitId), [{ kind: 'upsert', path: `payments/${p.id}`, data: { remindedOn: mark } }])
          stats.installmentReminders++
        }
        if (more) break
      }
    }
    // Ads that end within 3 days: tell the owner once per expiry date (the marker `expiryNoticeFor` on the ad stops repeats; an admin extending the date makes a new notice possible).
    // Only `expiresAt` is filtered, so no composite index is needed; status and the marker are checked here.
    if (!more && used + 3 + reserve <= BUDGET) {
      const nowD = new Date()
      const soon = await runQuery(env, { collection: 'units', where: [{ field: 'expiresAt', op: 'GREATER_THAN', value: nowD }, { field: 'expiresAt', op: 'LESS_THAN_OR_EQUAL', value: new Date(nowD.getTime() + 3 * 86400000) }], orderBy: { field: 'expiresAt', dir: 'ASCENDING' }, limit: 100 }); used++
      for (const u of soon) {
        const exp = u.data.expiresAt
        const ownerId = String(u.data.ownerId ?? '')
        if (!(exp instanceof Date) || !ownerId || u.data.status !== 'active' || u.data.hiddenByAdmin === true) continue
        const mark = exp.toISOString()
        if (u.data.expiryNoticeFor === mark) continue
        if (used + 3 + reserve > BUDGET) { more = true; break }
        const days = Math.max(0, Math.ceil((exp.getTime() - nowD.getTime()) / 86400000))
        const title = String(u.data.title ?? '').slice(0, 60)
        const when = days <= 1 ? 'خلال يوم' : `بعد ${days} أيام`
        await commit(env, [
          notifyWrite(ownerId, `exp_${u.id}_${mark.slice(0, 10)}`, `إعلانك هينتهي ${when}`, `إعلان "${title}" هينتهي ${when} وبعدها بيتخفى من البحث. لو عايز تمدّده كلّم الإدارة.`, u.id),
          { kind: 'upsert', path: `units/${u.id}`, data: { expiryNoticeFor: mark } },
        ])
        used += 1 + takePushCost(); stats.expiryNotices++
      }
    }
    // Plan ad limits. The browser checks them when publishing or re-showing an ad, but anybody can write to Firestore directly, so the limit is also enforced here:
    // an owner above the number their plan allows has the NEWEST ads over it hidden (status 'hidden' + hiddenByLimit) and is told once a day. Also covers a plan that just ended.
    // Cost: one query over the 300 most recent ads, then (at most 5 owners per run, only those with 2+ recent active ads) a profile read and an exact count each.
    // Admins are exempt, like in the publish form. Set AD_LIMIT_ENFORCEMENT=off in Cloudflare to switch this off.
    if (!more && env.AD_LIMIT_ENFORCEMENT !== 'off' && used + 6 + reserve <= BUDGET) {
      const recent = await runQuery(env, { collection: 'units', orderBy: { field: 'createdAt', dir: 'DESCENDING' }, limit: 300 }); used++
      const perOwner = new Map<string, number>()
      for (const u of recent) {
        const o = String(u.data.ownerId ?? '')
        if (o && u.data.status === 'active' && !isExpiredDate(u.data.expiresAt)) perOwner.set(o, (perOwner.get(o) ?? 0) + 1)
      }
      const suspects = [...perOwner].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([o]) => o)
      const promo = suspects.length ? await loadPromo(env) : null
      if (suspects.length) used++
      for (const ownerId of suspects) {
        if (used + 6 + reserve > BUDGET) { more = true; break }
        const owner = await getDocument(env, `users/${ownerId}`); used++
        if (!owner || owner.data.role === 'admin') continue
        const limit = maxAdsFor(owner.data, promo!)
        if (limit <= 0) continue // 0 = unlimited
        const mine = await runQuery(env, { collection: 'units', where: [{ field: 'ownerId', op: 'EQUAL', value: ownerId }], limit: 300 }); used++
        const time = (d: Doc) => (d.data.createdAt instanceof Date ? d.data.createdAt.getTime() : 0)
        const live = mine.filter((u) => u.data.status === 'active' && !isExpiredDate(u.data.expiresAt)).sort((a, b) => time(a) - time(b)) // oldest first: those keep showing
        if (live.length <= limit) continue
        const over = live.slice(limit).slice(0, 25)
        const titles = over.slice(0, 2).map((u) => `"${String(u.data.title ?? '').slice(0, 40)}"`).join(' و')
        await commit(env, [
          ...over.map((u): Write => ({ kind: 'upsert', path: `units/${u.id}`, data: { status: 'hidden', hiddenByLimit: true } })),
          notifyWrite(ownerId, `lim_${ownerId}_${today}`, `اتخفّى ${over.length} من إعلاناتك`, `باقتك الحالية بتسمح بـ ${limit} إعلان نشط. أخفينا الأحدث (${titles}). لو عايز تعرض أكتر اشترك في باقة، أو أخفِ إعلان قديم وبعدين أظهر ده.`, over[0].id),
        ])
        used += 1 + takePushCost(); stats.adLimitHidden += over.length
      }
    }
    // The query windows are capped (500). If one is full, some leases may never be seen: say so loudly instead of silently ignoring them.
    const truncated = active.length >= 500
    if (truncated) console.error('sweep: 500 active leases returned, some may be skipped. Time to move to a paid plan or page this query.')
    // Invitations (docs/REFERRAL.md): rewards that are due are granted even if nobody opens the page. A few per run, inside the same budget.
    let referrals = 0
    if (!more) {
      const room = BUDGET - used - 6 // keep room for the ID-photo step below
      if (room >= 9 + reserve) { const r = await processOpenReferrals(env, Math.min(3, Math.floor((room - 2) / (7 + reserve))), new Date()); used += r.cost + takePushCost(); referrals = r.done }
    }
    // Optional retention for ID photos (only when the admin set a number of months); a few per run, within the subrequest budget.
    const idPurged = await purgeExpiredIdImages(env, new Date(), Math.min(10, Math.floor((BUDGET - used - 3) / 1)))
    return json({ ok: true, today, more, truncated, used, idPurged, referrals, ...stats })
  } catch (e) { return errorResponse(e) }
}
