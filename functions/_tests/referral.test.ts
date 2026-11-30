// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequestPost as referral } from '../api/referral'
import { resetPromoCache } from '../_lib/promo'
import { resetReferralCache } from '../_lib/referral'
import { ADMIN, OTHER, OWNER, TENANT, as, call, seedUnit, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const HOUR = 3_600_000
const DAY = 24 * HOUR
const INVITEE_UNIT = 'unitInvitee0001'
const PROMO = { vodafoneCash: '01012345678', instapay: 'ejar@instapay', payeeName: 'إيجار مصر', featured: { enabled: true, days: 7, priceGov: 100, priceAll: 250 }, plans: [], freeMaxAds: { owner: 0, broker: 5 } }

/** uids whose email Firebase Auth reports as verified (the fake answers Identity Toolkit lookups from this set). */
let verified = new Set<string>()
function ready(settings: Record<string, unknown> | null = {}) {
  verified = new Set([OWNER, TENANT, OTHER])
  seedUser(w.db, OWNER, { displayName: 'منى السيد', email: 'mona@example.com' })
  seedUser(w.db, TENANT, { displayName: 'كريم حسن', email: 'karim@example.com', createdAt: new Date(Date.now() - DAY) })
  seedUser(w.db, OTHER, { displayName: 'سلمى أحمد', email: 'salma@example.com', createdAt: new Date(Date.now() - DAY) })
  seedUser(w.db, ADMIN, { role: 'admin', email: 'admin@example.com' })
  w.db.seed('settings/promo', PROMO)
  if (settings) w.db.seed('settings/referral', settings)
  resetReferralCache(); resetPromoCache()
  w.db.external = (url, init) => {
    if (url.includes('accounts:lookup')) { const uid = (JSON.parse(String(init?.body)) as { localId: string[] }).localId[0]; return new Response(JSON.stringify({ users: [{ localId: uid, emailVerified: verified.has(uid) }] })) }
    return new Response('{}')
  }
}
const ask = (uid: string, body: Record<string, unknown>, ip?: string) => call(referral, w.env, { token: as(uid), body, headers: ip ? { 'CF-Connecting-IP': ip } : undefined })
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))
const publishFor = (uid: string, over: Record<string, unknown> = {}) => seedUnit(w.db, { id: INVITEE_UNIT, ownerId: uid, status: 'active', ...over })
async function codeOf(uid: string): Promise<string> { return (await ask(uid, { action: 'me' })).json.code as string }
/** OWNER invites TENANT; returns the invitation's data. */
async function invite(opts: { code?: string; ip?: string; by?: string; who?: string } = {}) {
  const code = opts.code ?? await codeOf(opts.by ?? OWNER)
  const r = await ask(opts.who ?? TENANT, { action: 'claim', code }, opts.ip)
  expect(r.status).toBe(200)
  return w.db.get(`referrals/${opts.who ?? TENANT}`) as Record<string, unknown>
}
const stats = (uid: string) => w.db.get(`referralStats/${uid}`) ?? {}

describe('POST /api/referral: my code', () => {
  it('creates an unambiguous 8-symbol code once, and always returns the same one, with the share link', async () => {
    ready()
    const a = await ask(OWNER, { action: 'me' })
    expect(a.status).toBe(200)
    expect(a.json.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/)
    expect(a.json.link).toBe(`https://site.test/?ref=${a.json.code}`)
    expect((await ask(OWNER, { action: 'me' })).json.code).toBe(a.json.code)
    expect(w.db.get(`referralCodes/${a.json.code}`)).toMatchObject({ uid: OWNER })
    expect((await ask(OTHER, { action: 'me' })).json.code).not.toBe(a.json.code)
  })

  it('two requests at the same moment still end with exactly one code per member', async () => {
    ready()
    const [a, b] = await Promise.all([ask(OWNER, { action: 'me' }), ask(OWNER, { action: 'me' })])
    expect(a.status).toBe(200); expect(b.status).toBe(200)
    expect(a.json.code).toBe(b.json.code)
    expect(w.db.list('referralCodes').filter((c) => c.data.uid === OWNER)).toHaveLength(1)
  })

  it('needs a signed-in member', async () => {
    ready()
    expect((await call(referral, w.env, { body: { action: 'me' } })).status).toBe(401)
  })

  it('never shows an inviter anything private about the people they invited', async () => {
    ready()
    await invite({ ip: '1.1.1.1' })
    const me = await ask(OWNER, { action: 'me' })
    const text = JSON.stringify(me.json)
    expect(text).not.toContain('karim@example.com')
    expect(text).not.toContain('ipHash'); expect(text).not.toContain('flags'); expect(text).not.toContain('needsReview')
    expect(me.json.referrals).toEqual([{ name: 'كريم ***', status: 'pending', createdAt: expect.any(String) }])
  })
})

describe('POST /api/referral: claiming an invitation', () => {
  it('records a new member as invited (code typed in any case, with spaces) and tells the inviter', async () => {
    ready()
    const code = await codeOf(OWNER)
    const r = await ask(TENANT, { action: 'claim', code: ` ${code.toLowerCase()} ` })
    expect(r.status).toBe(200)
    expect(r.json.referrer).toBe('منى ***')
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ referrerUid: OWNER, code, status: 'pending', open: true, needsReview: false })
    expect(stats(OWNER)).toMatchObject({ invited: 1, pendingCount: 1 })
    expect(w.db.list(`users/${OWNER}/notifications`)).toHaveLength(1)
  })

  it.each([
    ['a code with the wrong shape', { code: 'ABC' }, 400, 'bad-code'],
    ['a code that does not exist', { code: 'ABCD2345' }, 404, 'bad-code'],
    ['no code at all', {}, 400, 'bad-code'],
  ])('refuses %s', async (_n, extra, status, code) => {
    ready()
    const r = await ask(TENANT, { action: 'claim', ...extra })
    expect([r.status, r.json.error]).toEqual([status, code])
    expect(w.db.get(`referrals/${TENANT}`)).toBeUndefined()
  })

  it('refuses your own code, and the same mailbox written another way (Gmail dots and +tags)', async () => {
    ready()
    seedUser(w.db, 'selfUid00001', { email: 'self@example.com', createdAt: new Date(Date.now() - DAY) })
    expect((await ask('selfUid00001', { action: 'claim', code: await codeOf('selfUid00001') })).json.error).toBe('self')
    seedUser(w.db, 'sneakyUid001', { email: 'm.o.n.a+promo@gmail.com', createdAt: new Date(Date.now() - DAY) })
    seedUser(w.db, 'realUid00001', { email: 'mona@gmail.com' })
    verified.add('sneakyUid001'); verified.add('realUid00001')
    const code = await codeOf('realUid00001')
    const r = await ask('sneakyUid001', { action: 'claim', code })
    expect([r.status, r.json.error]).toEqual([400, 'self'])
  })

  it('only works in the first days after sign-up, and only once', async () => {
    ready({ claimWindowDays: 7 })
    seedUser(w.db, 'oldTimer0001', { email: 'old@example.com', createdAt: new Date(Date.now() - 30 * DAY) })
    const code = await codeOf(OWNER)
    const old = await ask('oldTimer0001', { action: 'claim', code })
    expect([old.status, old.json.error]).toEqual([409, 'too-late'])
    expect((await ask(TENANT, { action: 'claim', code })).status).toBe(200)
    const again = await ask(TENANT, { action: 'claim', code: await codeOf(OTHER) })
    expect([again.status, again.json.error]).toEqual([409, 'already'])
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ referrerUid: OWNER }) // the first inviter keeps it
  })

  it('is refused while the system is off, for a banned inviter, and when the inviter already has too many waiting', async () => {
    ready({ enabled: false })
    const code = await codeOf(OWNER)
    expect((await ask(TENANT, { action: 'claim', code })).json.error).toBe('referral-off')
    ready({ maxOpenPerReferrer: 2 })
    const code2 = await codeOf(OWNER)
    w.db.seed(`referralStats/${OWNER}`, { code: code2, credits: 0, creditsUsed: 0, invited: 2, rewarded: 0, pendingCount: 2, lastIpHash: '' })
    const full = await ask(TENANT, { action: 'claim', code: code2 })
    expect([full.status, full.json.error]).toEqual([409, 'full'])
    ready()
    const code3 = await codeOf(OWNER)
    w.db.seed(`users/${OWNER}`, { ...(w.db.get(`users/${OWNER}`) as Record<string, unknown>), banned: true })
    expect((await ask(TENANT, { action: 'claim', code: code3 })).status).toBe(404)
  })

  it('holds an invitation for review (instead of rewarding it) when it comes from the inviter\'s own network, or the inviter keeps inviting from one network', async () => {
    ready()
    expect(await ask(OWNER, { action: 'me' }, '9.9.9.9')).toBeTruthy() // the inviter\'s network is remembered (as a one-way fingerprint)
    const code = await codeOf(OWNER)
    expect(JSON.stringify(stats(OWNER))).not.toContain('9.9.9.9')
    await ask(TENANT, { action: 'claim', code }, '9.9.9.9')
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ needsReview: true, open: false, flags: ['same-ip-as-referrer'] })
    expect(JSON.stringify(w.db.get(`referrals/${TENANT}`))).not.toContain('9.9.9.9')

    await ask(OTHER, { action: 'claim', code }, '9.9.9.9')
    expect(w.db.get(`referrals/${OTHER}`)).toMatchObject({ needsReview: true })
    expect(w.db.get(`referrals/${OTHER}`)?.flags).toEqual(['same-ip-as-referrer', 'ip-repeat'])
  })

  it('does not hold invitations from different networks', async () => {
    ready()
    await ask(OWNER, { action: 'me' }, '9.9.9.9')
    await invite({ ip: '5.5.5.5' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ needsReview: false, open: true, flags: [] })
  })
})

describe('POST /api/referral: earning the reward', () => {
  it('rewards BOTH members only after the invited one publishes, both emails are verified, and the hold is over; and only once', async () => {
    ready({ holdHours: 48, referrerCredits: 2, refereeCredits: 1 })
    await invite()
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending') // nothing published yet: no reward

    publishFor(TENANT)
    const q = await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'qualified', milestone: 'listing' })
    expect(q.json.credits).toBe(0) // qualified is not rewarded: the hold comes first

    later(47 * HOUR)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('qualified')

    later(2 * HOUR)
    const r = await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'rewarded', open: false, referrerCredits: 2, refereeCredits: 1 })
    expect(r.json).toMatchObject({ credits: 2, rewarded: 1, pending: 0, invited: 1 })
    expect(stats(TENANT).credits).toBe(1)
    expect(w.db.list(`users/${TENANT}/notifications`).length).toBeGreaterThan(0)

    await ask(OWNER, { action: 'me' }); await ask(TENANT, { action: 'me' }) // asking again never pays again
    expect(stats(OWNER)).toMatchObject({ credits: 2, rewarded: 1 })
    expect(stats(TENANT).credits).toBe(1)
  })

  it('the invited member sees how they were invited, and can trigger the check too', async () => {
    ready({ holdHours: 0 })
    await invite()
    publishFor(TENANT)
    const mine = await ask(TENANT, { action: 'me' })
    expect(mine.json.myReferral).toMatchObject({ status: 'rewarded', referrer: 'منى ***' })
    expect(mine.json.credits).toBe(1)
    expect(stats(OWNER).credits).toBe(1)
  })

  it('waits (and blames nobody) while either email is unverified, then pays once both are', async () => {
    ready({ holdHours: 0 })
    await invite(); publishFor(TENANT)
    verified.delete(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    verified.add(TENANT); verified.delete(OWNER)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('qualified')
    expect(stats(OWNER).credits).toBe(0)
    verified.add(OWNER)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rewarded')
  })

  it('treats a failing identity lookup as "not verified": a reward is never granted on a guess', async () => {
    ready({ holdHours: 0 })
    await invite(); publishFor(TENANT)
    w.db.external = () => new Response('{"error":"down"}', { status: 503 })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    expect(stats(OWNER).credits).toBe(0)
  })

  it('checks the milestone again after the hold: publishing a junk ad and removing it does not pay', async () => {
    ready({ holdHours: 24 })
    await invite(); publishFor(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('qualified')
    w.db.seed(`units/${INVITEE_UNIT}`, { ...(w.db.get(`units/${INVITEE_UNIT}`) as Record<string, unknown>), status: 'removed' })
    later(25 * HOUR)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'pending', qualifiedAt: null })
    expect(stats(OWNER).credits).toBe(0)
  })

  it('a hidden-by-admin ad or an expired ad does not count as the milestone', async () => {
    ready({ holdHours: 0 })
    await invite()
    publishFor(TENANT, { hiddenByAdmin: true })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    publishFor(TENANT, { id: 'unitInvitee0002', hiddenByAdmin: false, expiresAt: new Date(Date.now() - DAY) })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
  })

  it('stops paying an inviter who reached the lifetime limit, and frees the waiting slot', async () => {
    ready({ holdHours: 0, maxRewardsPerReferrer: 1 })
    const code = await codeOf(OWNER)
    w.db.seed(`referralStats/${OWNER}`, { ...stats(OWNER), code, rewarded: 1, pendingCount: 0 })
    await invite({ code }); publishFor(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'capped', open: false })
    expect(stats(OWNER)).toMatchObject({ credits: 0, pendingCount: 0 })
    expect(stats(TENANT).credits ?? 0).toBe(0)
  })

  it('closes the invitation when either account is banned, and pays nothing', async () => {
    ready({ holdHours: 0 })
    await invite(); publishFor(TENANT)
    w.db.seed(`users/${TENANT}`, { ...(w.db.get(`users/${TENANT}`) as Record<string, unknown>), banned: true })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'rejected', note: 'account-unavailable', open: false })
    expect(stats(OWNER)).toMatchObject({ credits: 0, pendingCount: 0 })
  })

  it('a held invitation is not touched by page loads, even when the invited member qualifies', async () => {
    ready({ holdHours: 0 })
    await ask(OWNER, { action: 'me' }, '4.4.4.4')
    await invite({ ip: '4.4.4.4' }); publishFor(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'pending', needsReview: true })
    expect(stats(OWNER).credits).toBe(0)
  })

  it('other milestones: verified ID, or a real payment (free periods and credits are not payments)', async () => {
    ready({ holdHours: 0, milestone: 'idVerified' })
    await invite()
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    w.db.seed(`users/${TENANT}`, { ...(w.db.get(`users/${TENANT}`) as Record<string, unknown>), verified: true })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rewarded')

    ready({ holdHours: 0, milestone: 'paid' })
    w.db.docs.clear(); w.db.times.clear(); ready({ holdHours: 0, milestone: 'paid' })
    await invite()
    w.db.seed('promoRequests/free1', { uid: TENANT, status: 'approved', method: 'referral', kind: 'featured' })
    w.db.seed('promoRequests/free2', { uid: TENANT, status: 'approved', method: 'credit', kind: 'featured' })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    w.db.seed('promoRequests/paid1', { uid: TENANT, status: 'approved', method: 'vodafone', kind: 'featured' })
    await ask(OWNER, { action: 'me' })
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rewarded')
  })

  it('a switched-off system grants nothing new, but credits already earned stay spendable', async () => {
    ready({ holdHours: 0 })
    await invite(); publishFor(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(stats(OWNER).credits).toBe(1)
    w.db.seed('settings/referral', { holdHours: 0, enabled: false }); resetReferralCache()
    seedUser(w.db, 'lateUid00001', { email: 'late@example.com' })
    expect((await ask(OWNER, { action: 'me' })).json).toMatchObject({ enabled: false, credits: 1 })
    publishFor(OWNER, { id: 'ownerUnit00001', ownerId: OWNER })
    expect((await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' })).status).toBe(200)
  })
})

describe('POST /api/referral: spending a credit', () => {
  const withCredit = (uid: string, n = 1) => { w.db.seed(`referralStats/${uid}`, { code: 'ABCD2345', credits: n, creditsUsed: 0, invited: 0, rewarded: 0, pendingCount: 0, lastIpHash: '' }) }

  it('turns one credit into one featured period on my own live ad, and leaves an audit record', async () => {
    ready(); withCredit(OWNER); publishFor(OWNER, { id: 'ownerUnit00001' })
    const r = await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' })
    expect(r.status).toBe(200)
    expect(r.json.creditsLeft).toBe(0)
    const u = w.db.get('units/ownerUnit00001') as Record<string, unknown>
    expect((u.featuredUntil as Date).getTime()).toBe(Date.now() + 7 * DAY)
    expect(u.featuredScope).toBe('gov')
    expect(stats(OWNER)).toMatchObject({ credits: 0, creditsUsed: 1 })
    expect(w.db.list('promoRequests')[0].data).toMatchObject({ uid: OWNER, method: 'referral', amount: 0, status: 'approved', unitId: 'ownerUnit00001' })
  })

  it('extends a running period instead of replacing it, and never lowers a wider placement', async () => {
    ready(); withCredit(OWNER)
    const until = new Date(Date.now() + 3 * DAY)
    publishFor(OWNER, { id: 'ownerUnit00001', featuredUntil: until, featuredScope: 'all' })
    await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' })
    const u = w.db.get('units/ownerUnit00001') as Record<string, unknown>
    expect((u.featuredUntil as Date).getTime()).toBe(until.getTime() + 7 * DAY)
    expect(u.featuredScope).toBe('all')
  })

  it('refuses without a credit, for someone else\'s ad, for an ad that is not live, and while featured ads are off', async () => {
    ready(); publishFor(OWNER, { id: 'ownerUnit00001' }); publishFor(OTHER, { id: 'otherUnit00001', ownerId: OTHER }); publishFor(OWNER, { id: 'ownerHidden001', status: 'hidden' })
    expect((await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' })).json.error).toBe('no-credit')
    withCredit(OWNER)
    expect((await ask(OWNER, { action: 'redeem', unitId: 'otherUnit00001' })).status).toBe(404)
    expect((await ask(OWNER, { action: 'redeem', unitId: 'ownerHidden001' })).json.error).toBe('not-active')
    expect((await ask(OWNER, { action: 'redeem', unitId: '../x' })).status).toBe(400)
    w.db.seed('settings/promo', { ...PROMO, featured: { ...PROMO.featured, enabled: false } }); resetPromoCache(); later(61_000)
    expect((await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' })).json.error).toBe('featured-off')
    expect(stats(OWNER).credits).toBe(1) // every refusal left the credit alone
  })

  it('one credit can never be spent twice, even by two requests at the same moment', async () => {
    ready(); withCredit(OWNER); publishFor(OWNER, { id: 'ownerUnit00001' }); publishFor(OWNER, { id: 'ownerUnit00002' })
    const rs = await Promise.all([ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001' }), ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00002' })])
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1)
    expect(stats(OWNER)).toMatchObject({ credits: 0, creditsUsed: 1 })
    expect(w.db.list('promoRequests')).toHaveLength(1)
  })

  it('a browser cannot invent credits: the only thing it can send is which ad', async () => {
    ready(); publishFor(OWNER, { id: 'ownerUnit00001' })
    const r = await ask(OWNER, { action: 'redeem', unitId: 'ownerUnit00001', credits: 99, amount: 99 })
    expect(r.json.error).toBe('no-credit')
    expect(stats(OWNER).credits ?? 0).toBe(0)
  })
})

describe('POST /api/referral: admin', () => {
  it('only an admin can list, approve or reject', async () => {
    ready(); await invite()
    for (const body of [{ action: 'list' }, { action: 'approve', uid: TENANT }, { action: 'reject', uid: TENANT }]) expect((await ask(OWNER, body)).status).toBe(403)
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
  })

  it('lists invitations with what an admin needs to judge them (and a member never sees it)', async () => {
    ready(); await ask(OWNER, { action: 'me' }, '8.8.8.8'); await invite({ ip: '8.8.8.8' })
    const r = await ask(ADMIN, { action: 'list' })
    expect(r.json.referrals).toEqual([expect.objectContaining({ uid: TENANT, referrerEmail: 'mona@example.com', refereeEmail: 'karim@example.com', needsReview: true, flags: ['same-ip-as-referrer'] })])
  })

  it('approving a held invitation lets it proceed straight away, and is logged', async () => {
    ready({ holdHours: 48 }); await ask(OWNER, { action: 'me' }, '8.8.8.8'); await invite({ ip: '8.8.8.8' }); publishFor(TENANT)
    const r = await ask(ADMIN, { action: 'approve', uid: TENANT })
    expect(r.status).toBe(200)
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ needsReview: false, approvedBy: ADMIN, status: 'qualified' })
    await ask(ADMIN, { action: 'approve', uid: TENANT }) // the admin's approval is the review, so no extra waiting once qualified
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rewarded')
    expect(stats(OWNER).credits).toBe(1)
    expect(w.db.list('auditLogs').map((l) => l.data.action)).toContain('referral.approve')
  })

  it('rejecting a waiting invitation closes it and frees the inviter\'s slot', async () => {
    ready(); await invite()
    expect((await ask(ADMIN, { action: 'reject', uid: TENANT, note: 'حسابات وهمية' })).status).toBe(200)
    expect(w.db.get(`referrals/${TENANT}`)).toMatchObject({ status: 'rejected', open: false, note: 'حسابات وهمية', decidedBy: ADMIN })
    expect(stats(OWNER).pendingCount).toBe(0)
    expect((await ask(ADMIN, { action: 'reject', uid: TENANT })).status).toBe(409)
    expect(w.db.list('auditLogs').map((l) => l.data.action)).toContain('referral.reject')
  })

  it('rejecting an already-rewarded invitation takes the credits back, never below zero', async () => {
    ready({ holdHours: 0 }); await invite(); publishFor(TENANT)
    await ask(OWNER, { action: 'me' })
    expect(stats(OWNER)).toMatchObject({ credits: 1, rewarded: 1 }); expect(stats(TENANT).credits).toBe(1)
    w.db.seed(`referralStats/${TENANT}`, { ...stats(TENANT), credits: 0, creditsUsed: 1 }) // the invited member already spent theirs
    await ask(ADMIN, { action: 'reject', uid: TENANT })
    expect(stats(OWNER)).toMatchObject({ credits: 0, rewarded: 0 })
    expect(stats(TENANT).credits).toBe(0)
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rejected')
  })

  it('answers 404 / 400 for an invitation that does not exist or an id that is not an id', async () => {
    ready()
    expect((await ask(ADMIN, { action: 'approve', uid: 'nobodyUid0001' })).status).toBe(404)
    expect((await ask(ADMIN, { action: 'reject', uid: '../../x' })).status).toBe(400)
    expect((await ask(ADMIN, { action: 'wat' })).status).toBe(400)
  })
})

describe('referral abuse: one person, many accounts', () => {
  it('a farm of fake accounts invited by one inviter is capped, held for review, and never auto-paid beyond the limit', async () => {
    ready({ holdHours: 0, maxRewardsPerReferrer: 2, maxOpenPerReferrer: 3 })
    await ask(OWNER, { action: 'me' }, '7.7.7.7')
    const code = await codeOf(OWNER)
    const fakes = ['fake00000001', 'fake00000002', 'fake00000003', 'fake00000004']
    const results: number[] = []
    for (const [i, f] of fakes.entries()) {
      seedUser(w.db, f, { email: `fake${i}@example.com`, displayName: `Fake ${i}`, createdAt: new Date(Date.now() - DAY) }); verified.add(f)
      results.push((await ask(f, { action: 'claim', code }, '7.7.7.7')).status) // all from the inviter's own network
    }
    expect(results).toEqual([200, 200, 200, 409]) // the 4th is refused: too many waiting
    for (const f of fakes.slice(0, 3)) seedUnit(w.db, { id: `unit${f}`, ownerId: f, status: 'active' })
    for (let i = 0; i < 3; i++) await ask(OWNER, { action: 'me' })
    expect(stats(OWNER).credits ?? 0).toBe(0) // every one of them came from the inviter's network: all held for a human
    expect(w.db.list('referrals').every((r) => r.data.needsReview === true)).toBe(true)
  })
})

describe('the daily job (POST /api/sweep) also moves invitations forward', () => {
  it('grants a due reward without anyone opening a page, stays inside the request budget, and does nothing while the system is off', async () => {
    const { onRequestPost: sweep } = await import('../api/sweep')
    const { CRON_SECRET } = await import('./harness')
    ready({ holdHours: 0 }); await invite(); publishFor(TENANT)
    const run = () => call(sweep, w.env, { headers: { Authorization: `Bearer ${CRON_SECRET}` }, path: '/api/sweep' })
    w.db.seed('settings/referral', { holdHours: 0, enabled: false }); resetReferralCache()
    expect((await run()).json.referrals).toBe(0)
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('pending')
    w.db.seed('settings/referral', { holdHours: 0, enabled: true }); resetReferralCache(); later(31_000)
    w.db.resetCounters()
    const r = await run()
    expect(r.status).toBe(200)
    expect(r.json.referrals).toBe(1)
    expect(w.db.get(`referrals/${TENANT}`)?.status).toBe('rewarded')
    expect(stats(OWNER).credits).toBe(1)
    expect(w.db.counters.fetches).toBeLessThanOrEqual(50)
  })
})
