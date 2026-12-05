// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequestPost as pushApi } from '../api/push'
import { onRequestPost as referral } from '../api/referral'
import { commit } from '../_lib/firestore'
import { MAX_DEVICES, subIdOf, urlForNotification } from '../_lib/push'
import { resetReferralCache } from '../_lib/referral'
import { notifyWrite } from '../_lib/rentdb'
import { OTHER, OWNER, TENANT, as, call, seedUser, useWorld } from './harness'
import { decryptPush, phone, vapid, type Phone } from './pushHelpers'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const DAY = 86_400_000

/** What the fake push services received: the request and, when we know the phone, what it would read. */
let delivered: { url: string; headers: Record<string, string>; body: ArrayBuffer }[] = []
let pushStatus = 201
function setup(withKeys = true) {
  delivered = []; pushStatus = 201
  if (withKeys) Object.assign(w.env, vapid())
  else { delete w.env.VAPID_PUBLIC_KEY; delete w.env.VAPID_PRIVATE_KEY }
  seedUser(w.db, OWNER, { displayName: 'منى السيد', email: 'mona@example.com' })
  seedUser(w.db, TENANT, { displayName: 'كريم حسن', email: 'karim@example.com', createdAt: new Date(Date.now() - DAY) })
  seedUser(w.db, OTHER, { displayName: 'سلمى أحمد', email: 'salma@example.com' })
  w.db.external = (url, init) => {
    if (/(fcm\.googleapis|mozilla|apple|windows)/.test(new URL(url).host)) { delivered.push({ url, headers: init?.headers as Record<string, string>, body: init?.body as ArrayBuffer }); return new Response(null, { status: pushStatus }) }
    return new Response('{}')
  }
}
const api = (uid: string | null, body: Record<string, unknown>) => call(pushApi, w.env, { token: uid ? as(uid) : undefined, body })
const subscribe = (uid: string, p: Phone) => api(uid, { action: 'subscribe', subscription: p.sub, ua: 'Chrome Android' })
const subsOf = (uid: string) => w.db.list('pushSubs').filter((d) => d.data.uid === uid)

describe('POST /api/push: config', () => {
  it('says push is off (and gives no key) until the VAPID keys are set', async () => {
    setup(false)
    expect((await api(OWNER, { action: 'config' })).json).toEqual({ enabled: false, publicKey: null, devices: 0 })
  })
  it('gives the public key and how many of MY devices are subscribed', async () => {
    setup()
    await subscribe(OWNER, phone()); await subscribe(TENANT, phone())
    const r = await api(OWNER, { action: 'config' })
    expect(r.json).toEqual({ enabled: true, publicKey: w.env.VAPID_PUBLIC_KEY, devices: 1 })
    expect(JSON.stringify(r.json)).not.toContain(String(w.env.VAPID_PRIVATE_KEY))
  })
  it('needs a signed-in member', async () => {
    setup(); expect((await api(null, { action: 'config' })).status).toBe(401)
  })
})

describe('POST /api/push: subscribe / unsubscribe', () => {
  it('stores the device under a hash of its address (never the address itself as an id), once, keeping the first creation date', async () => {
    setup(); const p = phone()
    expect((await subscribe(OWNER, p)).status).toBe(200)
    const id = await subIdOf(p.sub.endpoint)
    expect(id).toMatch(/^[0-9a-f]{40}$/); expect(id).not.toContain('fcm')
    const first = w.db.get(`pushSubs/${id}`) as Record<string, unknown>
    expect(first).toMatchObject({ uid: OWNER, endpoint: p.sub.endpoint, p256dh: p.sub.keys.p256dh, auth: p.sub.keys.auth, ua: 'Chrome Android' })
    await subscribe(OWNER, p)
    expect(w.db.list('pushSubs')).toHaveLength(1)
    expect((w.db.get(`pushSubs/${id}`) as Record<string, unknown>).createdAt).toEqual(first.createdAt)
  })

  it('a device belongs to whoever subscribed last: signing in as somebody else on a shared phone moves it, so the first person stops receiving there', async () => {
    setup(); const p = phone()
    await subscribe(OWNER, p); await subscribe(TENANT, p)
    expect(subsOf(OWNER)).toHaveLength(0); expect(subsOf(TENANT)).toHaveLength(1)
  })

  it.each([
    ['an address that is not a push service', { endpoint: 'https://evil.example.com/steal', keys: {} }],
    ['an internal address', { endpoint: 'https://169.254.169.254/latest', keys: {} }],
    ['plain http', { endpoint: 'http://fcm.googleapis.com/fcm/send/x', keys: {} }],
    ['nothing', {}],
  ])('refuses %s (the server must never POST to an address a stranger chose)', async (_n, bad) => {
    setup(); const p = phone()
    const sub = { endpoint: (bad as { endpoint?: string }).endpoint, keys: p.sub.keys }
    const r = await api(OWNER, { action: 'subscribe', subscription: sub })
    expect([r.status, r.json.error]).toEqual([400, 'bad-subscription'])
    expect(w.db.list('pushSubs')).toHaveLength(0)
  })
  it('refuses broken keys, and is unavailable while push is off', async () => {
    setup(); const p = phone()
    for (const keys of [{ p256dh: 'x', auth: p.sub.keys.auth }, { p256dh: p.sub.keys.p256dh, auth: 'short' }, {}]) expect((await api(OWNER, { action: 'subscribe', subscription: { endpoint: p.sub.endpoint, keys } })).status).toBe(400)
    setup(false); expect((await subscribe(OWNER, p)).json.error).toBe('push-off')
  })

  it(`keeps at most ${MAX_DEVICES} devices per person: the oldest goes when a new one arrives`, async () => {
    setup(); const phones = Array.from({ length: MAX_DEVICES + 1 }, () => phone())
    for (const [i, p] of phones.entries()) { vi.setSystemTime(new Date(Date.now() + 1000 * (i + 1))); await subscribe(OWNER, p) }
    const left = subsOf(OWNER).map((d) => d.data.endpoint)
    expect(left).toHaveLength(MAX_DEVICES)
    expect(left).not.toContain(phones[0].sub.endpoint); expect(left).toContain(phones[MAX_DEVICES].sub.endpoint)
  })

  it('unsubscribe forgets the device, by its address, even when somebody else is signed in on it now', async () => {
    setup(); const p = phone(), keep = phone()
    await subscribe(OWNER, p); await subscribe(OWNER, keep)
    expect((await api(TENANT, { action: 'unsubscribe', endpoint: p.sub.endpoint })).status).toBe(200)
    expect(subsOf(OWNER).map((d) => d.data.endpoint)).toEqual([keep.sub.endpoint])
    expect((await api(OWNER, { action: 'unsubscribe', endpoint: 'https://evil.example.com/x' })).status).toBe(400)
    expect((await api(OWNER, { action: 'unsubscribe', endpoint: p.sub.endpoint })).status).toBe(200) // already gone: still fine
  })
})

describe('phone notifications: every notification the server writes also reaches the phone', () => {
  it('end to end: an invitation makes the inviter\'s phone show a notification only that phone can read', async () => {
    setup(); resetReferralCache(); w.db.seed('settings/referral', {})
    const ownerPhone = phone(), ownerLaptop = phone(), strangerPhone = phone()
    await subscribe(OWNER, ownerPhone); await subscribe(OWNER, ownerLaptop); await subscribe(OTHER, strangerPhone)
    const code = (await call(referral, w.env, { token: as(OWNER), body: { action: 'me' } })).json.code
    delivered = []
    expect((await call(referral, w.env, { token: as(TENANT), body: { action: 'claim', code } })).status).toBe(200)

    expect(delivered.map((d) => d.url).sort()).toEqual([ownerPhone.sub.endpoint, ownerLaptop.sub.endpoint].sort()) // both of the owner's devices, nobody else's
    const toPhone = delivered.find((d) => d.url === ownerPhone.sub.endpoint)!
    expect(decryptPush(toPhone.body, ownerPhone)).toEqual({ title: 'عضو جديد بدعوتك', body: expect.stringContaining('كريم ***'), url: '/invite', tag: `ref_${TENANT}_join` })
    expect(() => decryptPush(toPhone.body, strangerPhone)).toThrow() // another phone cannot read it
    expect(toPhone.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '86400' })
    expect(toPhone.headers.Authorization).toMatch(/^vapid t=.+, k=/)
  })

  it('a person with no subscribed device costs one lookup and sends nothing; with push off nothing is even looked up', async () => {
    setup(); await commit(w.env, [notifyWrite(OWNER, 'lease_1_req', 'طلب', 'نص', null)])
    expect(delivered).toHaveLength(0)
    setup(false); const p = phone(); w.db.seed(`pushSubs/${await subIdOf(p.sub.endpoint)}`, { uid: OWNER, endpoint: p.sub.endpoint, p256dh: p.sub.keys.p256dh, auth: p.sub.keys.auth })
    w.db.resetCounters(); await commit(w.env, [notifyWrite(OWNER, 'lease_1_req', 'طلب', 'نص', null)])
    expect(delivered).toHaveLength(0)
    expect(w.db.counters.fetches).toBe(1) // just the commit itself
  })

  it('a push service that says "gone" (app uninstalled) makes us forget that device; an outage keeps it; neither fails the action', async () => {
    setup(); const p = phone(); await subscribe(OWNER, p)
    pushStatus = 500; await commit(w.env, [notifyWrite(OWNER, 'pay_1_o', 'دفعة', 'x', null)])
    expect(subsOf(OWNER)).toHaveLength(1)
    pushStatus = 410; await commit(w.env, [notifyWrite(OWNER, 'pay_2_o', 'دفعة', 'x', null)])
    expect(subsOf(OWNER)).toHaveLength(0)
    expect(w.db.get(`users/${OWNER}/notifications/pay_2_o`)).toBeDefined() // the in-app notification was saved regardless
  })

  it('a crash while sending cannot break the request that caused the notification', async () => {
    setup(); const p = phone(); await subscribe(OWNER, p)
    w.db.external = () => { throw new Error('boom') }
    await expect(commit(w.env, [notifyWrite(OWNER, 'pay_3_o', 'دفعة', 'x', null)])).resolves.toBeUndefined()
    expect(w.db.get(`users/${OWNER}/notifications/pay_3_o`)).toBeDefined()
  })

  it('pushes once per person per action, only for real notifications, and never for already-read ones or other writes', async () => {
    setup(); const p = phone(); await subscribe(OWNER, p); delivered = []
    await commit(w.env, [
      notifyWrite(OWNER, 'lease_9_a', 'الأولى', 'a', null), notifyWrite(OWNER, 'lease_9_b', 'التانية', 'b', null),
      { kind: 'upsert', path: 'units/u1', data: { title: 'ليس إشعارًا' } },
      { kind: 'upsert', path: `users/${OWNER}/notifications/old`, data: { type: 'system', title: 'قديم', body: '', read: true } },
      { kind: 'upsert', path: `users/${OWNER}/favorites/f1`, data: { title: 'مفضلة' } },
    ])
    expect(delivered).toHaveLength(1)
    expect(decryptPush(delivered[0].body, p).title).toBe('الأولى')
  })

  it('pushes to at most 6 people per action (a Worker may make only 50 outbound requests)', async () => {
    setup(); const people = Array.from({ length: 10 }, (_v, i) => `crowdUid${String(i).padStart(4, '0')}`)
    for (const uid of people) { seedUser(w.db, uid); const p = phone(); w.db.seed(`pushSubs/${await subIdOf(p.sub.endpoint)}`, { uid, endpoint: p.sub.endpoint, p256dh: p.sub.keys.p256dh, auth: p.sub.keys.auth }) }
    delivered = []
    await commit(w.env, people.map((uid) => notifyWrite(uid, 'lease_5_rej', 'الوحدة اتأجرت', 'x', null)))
    expect(delivered).toHaveLength(6)
  })

  it('opens the right page when tapped: rentals for leases, payments, deposits and refunds, the invitation page for rewards, otherwise the notifications list', () => {
    expect(urlForNotification('lease_abc_req')).toBe('/rentals'); expect(urlForNotification('pay_abc_t')).toBe('/rentals'); expect(urlForNotification('dep_abc_set')).toBe('/rentals')
    expect(urlForNotification('ref_abc_t')).toBe('/rentals'); expect(urlForNotification('ref_abc_o')).toBe('/rentals')
    for (const k of ['ref_uid_join', 'ref_uid_won', 'ref_uid_gift']) expect(urlForNotification(k)).toBe('/invite')
    expect(urlForNotification('idv_abc_1')).toBe('/account?tab=identity'); expect(urlForNotification('promo_abc_ok')).toBe('/plans'); expect(urlForNotification('something_else')).toBe('/account?tab=notifications')
  })
})

describe('POST /api/push: test', () => {
  it('sends a test notification to my devices and says how many received it', async () => {
    setup(); const p = phone(), q = phone(); await subscribe(OWNER, p); await subscribe(OWNER, q)
    const r = await api(OWNER, { action: 'test' })
    expect(r.json).toEqual({ ok: true, devices: 2, sent: 2 })
    expect(decryptPush(delivered[0].body, delivered[0].url === p.sub.endpoint ? p : q).tag).toBe('test')
  })
  it('says so when there is no device, and when push is off', async () => {
    setup(); expect((await api(OWNER, { action: 'test' })).json).toEqual({ ok: true, devices: 0, sent: 0 })
    setup(false); expect((await api(OWNER, { action: 'test' })).json.error).toBe('push-off')
  })
  it('refuses an unknown action', async () => { setup(); expect((await api(OWNER, { action: 'x' })).status).toBe(400) })
})

describe('the daily job (POST /api/sweep) and phone notifications', () => {
  const lastDay = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10)
  async function leasesEnded(n: number, devicesEach: number) {
    const { seedLease } = await import('./harness')
    for (let i = 0; i < n; i++) {
      const t = `tenantUid${String(i).padStart(4, '0')}`, o = `ownerUid${String(i).padStart(5, '0')}`
      seedUser(w.db, t); seedUser(w.db, o)
      seedLease(w.db, { id: `lease${String(i).padStart(4, '0')}`, unitId: `unitSw${i}`, status: 'active', tenantId: t, ownerId: o, endDate: lastDay(-1) })
      for (const uid of [t, o]) for (let k = 0; k < devicesEach; k++) { const p = phone(); w.db.seed(`pushSubs/${await subIdOf(p.sub.endpoint)}`, { uid, endpoint: p.sub.endpoint, p256dh: p.sub.keys.p256dh, auth: p.sub.keys.auth }) }
    }
  }
  const sweep = async () => { const { onRequestPost } = await import('../api/sweep'); const { CRON_SECRET } = await import('./harness'); return call(onRequestPost, w.env, { path: '/api/sweep', token: CRON_SECRET }) }

  it('phones get the "contract ended" notification, and the run stays inside the 50-request limit', async () => {
    setup(); await leasesEnded(1, 2)
    w.db.resetCounters()
    const r = await sweep()
    expect(r.json).toMatchObject({ ok: true, ended: 1 })
    expect(delivered).toHaveLength(4) // 2 devices for the tenant + 2 for the owner
    expect(w.db.counters.fetches).toBeLessThanOrEqual(50)
  })

  it('with many leases and many devices a run still never exceeds 50 outbound requests: it stops early and says there is more', async () => {
    setup(); await leasesEnded(12, 5)
    w.db.resetCounters()
    const r = await sweep()
    expect(r.json.more).toBe(true)
    expect(w.db.counters.fetches).toBeLessThanOrEqual(50)
    const done = r.json.ended as number
    expect(done).toBeGreaterThan(0)
    // the rest is picked up by the next runs (the workflow keeps calling until `more` is false)
    let total = done, guard = 0
    for (let more = true; more && guard < 10; guard++) { w.db.resetCounters(); const n = await sweep(); expect(w.db.counters.fetches).toBeLessThanOrEqual(50); total += n.json.ended as number; more = n.json.more as boolean }
    expect(total).toBe(12)
  })

  it('without VAPID keys the daily job behaves exactly as before: no reserve, no push requests', async () => {
    setup(false); await leasesEnded(1, 1)
    await sweep()
    expect(delivered).toHaveLength(0)
  })
})

describe('what the person chose not to receive', () => {
  const prefs = `users/${OWNER}/prefs/notifications`
  const subscribed = async (uid: string) => { const p = phone(); await subscribe(uid, p); delivered = []; return p }

  it('does not buzz the phone for a kind that was switched off, but the notice is still saved in the inbox', async () => {
    setup(); await subscribed(OWNER); w.db.seed(prefs, { off: ['ads'] })
    await commit(w.env, [notifyWrite(OWNER, 'exp_unit0001_2027-03-12', 'إعلانك هينتهي خلال يوم', 'x', 'unit0001')])
    expect(delivered).toHaveLength(0)
    expect(w.db.get(`users/${OWNER}/notifications/exp_unit0001_2027-03-12`)).toBeDefined()
  })
  it('still buzzes for that kind when it was not switched off, and when only another kind was', async () => {
    setup(); const p = await subscribed(OWNER)
    await commit(w.env, [notifyWrite(OWNER, 'exp_unit0001_2027-03-12', 'إعلانك هينتهي خلال يوم', 'x', 'unit0001')])
    expect(delivered).toHaveLength(1); expect(decryptPush(delivered[0].body, p).url).toBe('/dashboard')
    w.db.seed(prefs, { off: ['invites'] }); delivered = []
    await commit(w.env, [notifyWrite(OWNER, 'exp_unit0002_2027-03-12', 'إعلانك هينتهي خلال يوم', 'x', 'unit0002')])
    expect(delivered).toHaveLength(1)
  })
  it('never silences contracts, money or admin notices, even if the preference lists them', async () => {
    setup(); await subscribed(OWNER); w.db.seed(prefs, { off: ['ads', 'favorites', 'search', 'invites', 'rentals', 'account'] })
    await commit(w.env, [notifyWrite(OWNER, 'pay_1_t', 'وصلتك دفعة', 'x', null)]); expect(delivered).toHaveLength(1)
    delivered = []
    await commit(w.env, [notifyWrite(OWNER, 'adm_unit-hidden_unit0001_5', 'اتخفى إعلانك', 'x', 'unit0001')]); expect(delivered).toHaveLength(1)
  })
  it('reads the preference only for kinds that can be switched off (money notices cost no extra request)', async () => {
    setup(); await subscribed(OWNER)
    const reads = () => w.db.counters.reads
    const before = reads()
    await commit(w.env, [notifyWrite(OWNER, 'lease_1_req', 'طلب جديد', 'x', null)])
    const money = reads() - before
    const mid = reads()
    await commit(w.env, [notifyWrite(OWNER, 'exp_unit0003_2027-03-12', 'x', 'x', 'unit0003')])
    expect(reads() - mid).toBeGreaterThan(money)
  })
  it('opens the page a notification is about: reminders to rentals, ad notices to the dashboard, a favourite to its ad', () => {
    expect(urlForNotification('mov_5_2027-03-10')).toBe('/rentals'); expect(urlForNotification('rem_p1_3')).toBe('/rentals')
    expect(urlForNotification('exp_u1_2027-03-12')).toBe('/dashboard'); expect(urlForNotification('lim_u1_2027-03-10')).toBe('/dashboard'); expect(urlForNotification('adm_unit-hidden_u1_9')).toBe('/dashboard'); expect(urlForNotification('adm_duration_u1_9')).toBe('/dashboard')
    expect(urlForNotification('adm_user-banned_u1_9')).toBe('/account')
    expect(urlForNotification('fav_price_unit0001_4000', 'unit0001')).toBe('/unit/unit0001')
    expect(urlForNotification('fav_price_x_1', '../evil')).toBe('/account?tab=notifications')
  })
})
