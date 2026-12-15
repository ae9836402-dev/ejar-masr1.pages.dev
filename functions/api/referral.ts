import type { Env } from '../_lib/env'
import { siteUrl } from '../_lib/env'
import { ConflictError, backgroundCommits, getDocument, runQuery, type Write } from '../_lib/firestore'
import { HttpError, errorResponse, json, readJson, requireUser } from '../_lib/http'
import { overLimit } from '../_lib/edgeLimit'
import { isExpiredDate } from '../_lib/logic'
import { extendUntil, loadPromo } from '../_lib/promo'
import {
  MILESTONE_LABEL, approveReferral, emailKey, ensureStats, evaluateReferral, ipHashOf, isOpen, loadReferral, maskName, normalizeCode, referralLink, rejectReferral,
  withinClaimWindow, type ReferralFlag,
} from '../_lib/referral'
import { newId, notifyWrite } from '../_lib/rentdb'

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null)
const UID = /^[A-Za-z0-9_-]{6,128}$/
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : '')

const adminShape = (id: string, d: Record<string, unknown>) => ({
  uid: id, referrerUid: d.referrerUid, referrerName: d.referrerName, referrerEmail: d.referrerEmail, refereeName: d.refereeName, refereeEmail: d.refereeEmail,
  status: d.status, needsReview: d.needsReview === true, flags: Array.isArray(d.flags) ? d.flags : [], milestone: d.milestone ?? null, note: d.note ?? '',
  createdAt: iso(d.createdAt), qualifiedAt: iso(d.qualifiedAt), rewardAfter: iso(d.rewardAfter), rewardedAt: iso(d.rewardedAt),
})

/**
 * POST /api/referral   (see docs/REFERRAL.md)
 *   member: { action: 'me' }                      -> my code, link, credits, my invitations (and how I was invited); also moves my open invitations forward
 *           { action: 'claim', code }             -> "I was invited by this code" (a new member, once, within the claim window)
 *           { action: 'redeem', unitId }          -> spend one credit: a featured period on one of my own ads
 *   admin:  { action: 'list' } | { action: 'approve', uid } | { action: 'reject', uid, note? }
 * Every reward is decided here, on the server, from stored data. The browser says what it wants; it can never say how much it earned.
 */
export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const { request, env } = ctx
  const { commit, commitGuarded } = backgroundCommits(ctx) // phone notifications go out after the reply
  try {
    const user = await requireUser(request, env)
    const body = await readJson<Record<string, unknown>>(request)
    const S = await loadReferral(env)
    const now = new Date()

    if (body.action === 'me') {
      const [mineRows, asInvitee] = await Promise.all([
        runQuery(env, { collection: 'referrals', where: [{ field: 'referrerUid', op: 'EQUAL', value: user.uid }], limit: 50 }),
        getDocument(env, `referrals/${user.uid}`),
      ])
      if (S.enabled) { // a switched-off system grants nothing new; what was earned stays spendable
        for (const r of [...mineRows.filter((x) => x.data.open === true).slice(0, 5), ...(asInvitee?.data.open === true ? [asInvitee] : [])]) {
          try { r.data = await evaluateReferral(env, S, r, now) } catch (e) { if (!(e instanceof ConflictError)) console.error('referral evaluate failed', r.id, e) }
        }
      }
      const { code, doc } = await ensureStats(env, user.uid)
      const ipHash = await ipHashOf(env, request.headers.get('CF-Connecting-IP'))
      if (ipHash && doc.data.lastIpHash !== ipHash) await commit(env, [{ kind: 'upsert', path: `referralStats/${user.uid}`, data: { lastIpHash: ipHash } }])
      const promo = await loadPromo(env)
      const st = doc.data
      // The latest stats (a reward may have just been granted above).
      const fresh = (await getDocument(env, `referralStats/${user.uid}`))?.data ?? st
      return json({
        enabled: S.enabled, code, link: referralLink(siteUrl(env), code),
        credits: Math.max(0, Number(fresh.credits ?? 0)), creditsUsed: Math.max(0, Number(fresh.creditsUsed ?? 0)), invited: Math.max(0, Number(fresh.invited ?? 0)),
        rewarded: Math.max(0, Number(fresh.rewarded ?? 0)), pending: Math.max(0, Number(fresh.pendingCount ?? 0)),
        rewards: { referrer: S.referrerCredits, referee: S.refereeCredits, milestone: S.milestone, milestoneLabel: MILESTONE_LABEL[S.milestone], holdHours: S.holdHours, max: S.maxRewardsPerReferrer, featuredDays: promo.featured.days, featuredEnabled: promo.featured.enabled && promo.enabled },
        // A held invitation looks like a waiting one: members are never told what makes an invitation suspicious.
        referrals: mineRows.slice().sort((a, b) => (b.data.createdAt instanceof Date ? b.data.createdAt.getTime() : 0) - (a.data.createdAt instanceof Date ? a.data.createdAt.getTime() : 0))
          .map((r) => ({ name: maskName(r.data.refereeName), status: r.data.status, createdAt: iso(r.data.createdAt) })),
        myReferral: asInvitee ? { status: asInvitee.data.status, createdAt: iso(asInvitee.data.createdAt), referrer: maskName(asInvitee.data.referrerName) } : null,
      })
    }

    if (body.action === 'claim') {
      if (!S.enabled) throw new HttpError(503, 'referral-off', 'نظام الدعوات متوقف مؤقتًا')
      const code = normalizeCode(body.code)
      if (!code) throw new HttpError(400, 'bad-code', 'كود الدعوة غير صحيح')
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
      if (await overLimit(`refclaim:${user.uid}`, 6, 3600) || await overLimit(`refclaim-ip:${ip}`, 20, 3600)) throw new HttpError(429, 'rate', 'محاولات كتير، جرّب بعد شوية')
      if (!withinClaimWindow(user.data.createdAt, now, S.claimWindowDays)) throw new HttpError(409, 'too-late', `كود الدعوة بيتسجّل في أول ${S.claimWindowDays} أيام من إنشاء الحساب`)
      if (await getDocument(env, `referrals/${user.uid}`)) throw new HttpError(409, 'already', 'حسابك اتسجّل بدعوة قبل كده')

      const codeDoc = await getDocument(env, `referralCodes/${code}`)
      const referrerUid = String(codeDoc?.data.uid ?? '')
      if (referrerUid === user.uid) throw new HttpError(400, 'self', 'مينفعش تستخدم كود الدعوة بتاعك')
      const [referrer, stats] = await Promise.all([referrerUid ? getDocument(env, `users/${referrerUid}`) : null, referrerUid ? getDocument(env, `referralStats/${referrerUid}`) : null])
      if (!codeDoc || !referrer || !stats || referrer.data.banned === true) throw new HttpError(404, 'bad-code', 'كود الدعوة غير صحيح')
      const mine = emailKey(user.data.email)
      if (mine && mine === emailKey(referrer.data.email)) throw new HttpError(400, 'self', 'مينفعش تستخدم كود الدعوة بتاعك')
      if (Math.max(0, Number(stats.data.pendingCount ?? 0)) >= S.maxOpenPerReferrer) throw new HttpError(409, 'full', 'الكود ده وصل للحد الأقصى حاليًا. جرّب بعد شوية')

      // Signals of one person with several accounts do not block the invitation; they hold it for an admin instead of paying it automatically.
      const ipHash = await ipHashOf(env, request.headers.get('CF-Connecting-IP'))
      const flags: ReferralFlag[] = []
      if (ipHash) {
        if (stats.data.lastIpHash === ipHash) flags.push('same-ip-as-referrer')
        const same = await runQuery(env, { collection: 'referrals', where: [{ field: 'referrerUid', op: 'EQUAL', value: referrerUid }, { field: 'ipHash', op: 'EQUAL', value: ipHash }], limit: 1 })
        if (same.length) flags.push('ip-repeat')
      }
      const needsReview = flags.length > 0
      const refereeName = clip(user.data.displayName, 60)
      await commitGuarded(env, [
        { kind: 'create', path: `referrals/${user.uid}`, data: {
          referrerUid, code, status: 'pending', open: !needsReview, needsReview, flags, ipHash,
          referrerName: clip(referrer.data.displayName, 60), referrerEmail: String(referrer.data.email ?? '').toLowerCase(), refereeName, refereeEmail: String(user.data.email ?? '').toLowerCase(),
          createdAt: now, qualifiedAt: null, rewardAfter: null, rewardedAt: null, note: '',
        } },
        // Guarded on the inviter's counters: simultaneous claims for one code go one after the other, so the waiting-invitations cap cannot be raced.
        { kind: 'upsert', path: `referralStats/${referrerUid}`, data: { updatedAt: now }, increments: { invited: 1, pendingCount: 1 } },
        notifyWrite(referrerUid, `ref_${user.uid}_join`, 'عضو جديد بدعوتك', `${maskName(refereeName)} سجّل بكود الدعوة بتاعك. المكافأة بتتضاف لما يبقى عضو نشط.`, null),
      ], { [`referralStats/${referrerUid}`]: stats.updateTime })
      return json({ ok: true, referrer: maskName(referrer.data.displayName) })
    }

    if (body.action === 'redeem') { // spend one credit on a featured period for one of my own ads
      const promo = await loadPromo(env)
      if (!promo.enabled || !promo.featured.enabled) throw new HttpError(400, 'featured-off', 'الإعلانات المميزة متوقفة حاليًا')
      const unitId = typeof body.unitId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(body.unitId) ? body.unitId : ''
      if (!unitId) throw new HttpError(400, 'bad-request', 'الإعلان غير صحيح')
      const stats = await getDocument(env, `referralStats/${user.uid}`)
      const credits = Math.max(0, Math.floor(Number(stats?.data.credits ?? 0)))
      if (!stats || credits < 1) throw new HttpError(400, 'no-credit', 'مفيش تمييزات مجانية متاحة')
      const unit = await getDocument(env, `units/${unitId}`)
      if (!unit || unit.data.ownerId !== user.uid) throw new HttpError(404, 'not-found', 'الإعلان غير موجود في حسابك')
      if (unit.data.status !== 'active' || isExpiredDate(unit.data.expiresAt)) throw new HttpError(400, 'not-active', 'الإعلان لازم يكون منشور وساري عشان تميّزه')
      const current = unit.data.featuredUntil instanceof Date && unit.data.featuredUntil.getTime() > now.getTime() ? unit.data.featuredUntil : null
      const until = extendUntil(current, promo.featured.days, now)
      const scope = current && unit.data.featuredScope === 'all' ? 'all' : 'gov' // a credit buys the governorate placement and never lowers a wider one already running
      await commitGuarded(env, [
        { kind: 'upsert', path: `referralStats/${user.uid}`, data: { credits: credits - 1, creditsUsed: Math.max(0, Number(stats.data.creditsUsed ?? 0)) + 1, updatedAt: now } },
        { kind: 'upsert', path: `units/${unitId}`, data: { featuredUntil: until, featuredScope: scope } },
        { kind: 'create', path: `promoRequests/${newId()}`, data: { uid: user.uid, userName: String(user.data.displayName ?? ''), userEmail: String(user.data.email ?? ''), kind: 'featured', unitId, unitTitle: String(unit.data.title ?? '').slice(0, 120), scope, days: promo.featured.days, amount: 0, method: 'referral', reference: 'referral-credit', status: 'approved', createdAt: now, decidedAt: now, decidedBy: 'referral-credit', note: '' } },
      ], { [`referralStats/${user.uid}`]: stats.updateTime })
      return json({ ok: true, featuredUntil: until.toISOString(), creditsLeft: credits - 1 })
    }

    // ---------- admin ----------
    if (!user.isAdmin) throw new HttpError(403, 'forbidden', 'مش مسموح')

    if (body.action === 'list') {
      const rows = await runQuery(env, { collection: 'referrals', orderBy: { field: 'createdAt', dir: 'DESCENDING' }, limit: 100 })
      return json({ referrals: rows.map((r) => adminShape(r.id, r.data)) })
    }

    if (body.action === 'approve' || body.action === 'reject') {
      const uid = typeof body.uid === 'string' && UID.test(body.uid) ? body.uid : ''
      if (!uid) throw new HttpError(400, 'bad-id', 'الدعوة غير صحيحة')
      const audit = (action: string): Write => ({ kind: 'create', path: `auditLogs/ref_${uid}_${Date.now()}`, data: { adminId: user.uid, adminEmail: String(user.data.email ?? ''), action, targetType: 'referral', targetId: uid, details: {}, createdAt: now } })
      if (body.action === 'approve') {
        const cur = await getDocument(env, `referrals/${uid}`)
        if (!cur) throw new HttpError(404, 'not-found', 'الدعوة مش موجودة')
        if (!isOpen(cur.data.status as never, false) && !['pending', 'qualified'].includes(String(cur.data.status))) throw new HttpError(409, 'decided', 'الدعوة دي اتقفلت قبل كده')
        const out = await approveReferral(env, S, uid, user.uid, now)
        await commit(env, [audit('referral.approve')])
        return json({ ok: true, status: out?.status ?? cur.data.status })
      }
      const cur = await getDocument(env, `referrals/${uid}`)
      if (!cur) throw new HttpError(404, 'not-found', 'الدعوة مش موجودة')
      if (['rejected', 'capped'].includes(String(cur.data.status))) throw new HttpError(409, 'decided', 'الدعوة دي اتقفلت قبل كده')
      await rejectReferral(env, uid, user.uid, clip(body.note, 300), now)
      await commit(env, [audit('referral.reject')])
      return json({ ok: true, status: 'rejected' })
    }

    throw new HttpError(400, 'bad-action', 'إجراء غير معروف')
  } catch (e) { return errorResponse(e) }
}
