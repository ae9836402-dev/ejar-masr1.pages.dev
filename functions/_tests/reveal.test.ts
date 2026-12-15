// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { cairoDayKey } from '../_lib/logic'
import { onRequestPost } from '../api/reveal'
import { OWNER, TENANT, UNIT, as, call, seedUnit, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const reveal = (uid = TENANT, unitId: unknown = UNIT) => call(onRequestPost, w.env, { token: as(uid), body: { unitId } })
function ready(limit?: number) {
  seedUser(w.db, TENANT); seedUser(w.db, OWNER)
  seedUnit(w.db)
  w.db.seed(`contacts/${UNIT}`, { ownerId: OWNER, phone: '01099998888', whatsapp: '01099998888' })
  if (limit !== undefined) w.db.seed('settings/app', { dailyRevealLimit: limit })
}

describe('POST /api/reveal (contact details are only given out through this endpoint)', () => {
  it('returns the contacts and the remaining daily quota, and logs the reveal', async () => {
    ready()
    const r = await reveal()
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ phone: '01099998888', whatsapp: '01099998888', remaining: 19 })
    const day = cairoDayKey()
    expect(w.db.get(`revealLogs/${TENANT}_${UNIT}_${day}`)).toMatchObject({ uid: TENANT, unitId: UNIT, ownerId: OWNER })
    expect(w.db.get(`revealCounts/${TENANT}_${day}`)?.count).toBe(1)
    expect(w.db.get(`unitStats/${UNIT}`)?.reveals).toBe(1)
  })
  it('revealing the same unit again the same day does not use more quota', async () => {
    ready()
    await reveal()
    const r = await reveal()
    expect(r.json.remaining).toBe(19)
    expect(w.db.get(`revealCounts/${TENANT}_${cairoDayKey()}`)?.count).toBe(1)
    expect(w.db.get(`unitStats/${UNIT}`)?.reveals).toBe(1)
  })
  it('enforces the per-user daily limit from admin settings (429) but still re-serves already revealed units', async () => {
    ready(2)
    for (const id of ['unitBBBBBB0001', 'unitBBBBBB0002']) {
      seedUnit(w.db, { id }); w.db.seed(`contacts/${id}`, { ownerId: OWNER, phone: '0100000000' + id.slice(-1), whatsapp: '' })
      expect((await reveal(TENANT, id)).status).toBe(200)
    }
    const blocked = await reveal(TENANT, UNIT)
    expect([blocked.status, blocked.json.error]).toEqual([429, 'limit'])
    expect((await reveal(TENANT, 'unitBBBBBB0001')).status).toBe(200)
  })
  it('an account younger than 24 h gets a smaller allowance (8), which stops mass sign-ups from scraping numbers', async () => {
    seedUser(w.db, TENANT, { createdAt: new Date(Date.now() - 3600_000) }); seedUser(w.db, OWNER); seedUnit(w.db)
    w.db.seed(`contacts/${UNIT}`, { ownerId: OWNER, phone: '01099998888', whatsapp: '' })
    for (let i = 0; i < 8; i++) { seedUnit(w.db, { id: `unitNew00000${i}` }); w.db.seed(`contacts/unitNew00000${i}`, { ownerId: OWNER, phone: '0100000000' + i, whatsapp: '' }); expect((await reveal(TENANT, `unitNew00000${i}`)).status).toBe(200) }
    expect((await reveal(TENANT, UNIT)).json.error).toBe('limit')
  })
  it('the same account gets the normal allowance once it is a day old', async () => {
    seedUser(w.db, TENANT, { createdAt: new Date(Date.now() - 25 * 3600_000) }); seedUser(w.db, OWNER); seedUnit(w.db)
    w.db.seed(`contacts/${UNIT}`, { ownerId: OWNER, phone: '01099998888', whatsapp: '' })
    expect((await reveal()).json.remaining).toBe(19)
  })
  it('a burst of PARALLEL requests cannot slip past the daily limit (the counter is written atomically)', async () => {
    ready(5)
    w.db.seed(`revealCounts/${TENANT}_${cairoDayKey()}`, { count: 1 }) // already used one today: exercises the update path, not just first-time creation
    const unitIds = Array.from({ length: 30 }, (_, i) => `unitBurst${String(i).padStart(5, '0')}`)
    for (const id of unitIds) { seedUnit(w.db, { id }); w.db.seed(`contacts/${id}`, { ownerId: OWNER, phone: '01011112222', whatsapp: '' }) }
    const rs = await Promise.all(unitIds.map((id) => reveal(TENANT, id)))
    const ok = rs.filter((r) => r.status === 200).length
    expect(ok).toBeGreaterThanOrEqual(1)
    expect(ok).toBeLessThanOrEqual(4) // limit 5, one already used
    expect(Number(w.db.get(`revealCounts/${TENANT}_${cairoDayKey()}`)?.count)).toBe(1 + ok) // what was handed out is exactly what was counted
    expect(w.db.list('revealLogs')).toHaveLength(ok)
    expect(rs.every((r) => [200, 409, 429].includes(r.status))).toBe(true)
  })
  it('quota is per user', async () => {
    ready(1)
    seedUser(w.db, 'otherUser001')
    expect((await reveal(TENANT)).status).toBe(200)
    expect((await reveal('otherUser001')).status).toBe(200)
  })
  it('refuses hidden, removed, rented and expired units', async () => {
    ready()
    for (const [id, over, status] of [['unitCCCCCC0001', { status: 'hidden' }, 404], ['unitCCCCCC0002', { status: 'removed' }, 404], ['unitCCCCCC0003', { status: 'rented' }, 404], ['unitCCCCCC0004', { expiresAt: new Date(Date.now() - 1000) }, 410]] as const) {
      seedUnit(w.db, { id, ...over }); w.db.seed(`contacts/${id}`, { ownerId: OWNER, phone: '01011112222', whatsapp: '' })
      expect((await reveal(TENANT, id)).status).toBe(status)
    }
    expect(w.db.list('revealLogs')).toHaveLength(0)
  })
  it('404 when the unit has no contact record, and does not charge quota for it', async () => {
    seedUser(w.db, TENANT); seedUnit(w.db)
    expect((await reveal()).json.error).toBe('no-contact')
    expect(w.db.get(`revealCounts/${TENANT}_${cairoDayKey()}`)).toBeUndefined()
  })
  it('needs a logged-in user', async () => {
    ready()
    expect((await call(onRequestPost, w.env, { body: { unitId: UNIT } })).status).toBe(401)
  })
})

describe('POST /api/reveal: a verified email is required to see a phone number', () => {
  const lookup = (verified: boolean) => (url: string) => (url.includes('accounts:lookup') ? new Response(JSON.stringify({ users: [{ emailVerified: verified }] })) : new Response('{}'))
  it('refuses an unverified email (403 email-unverified), returns no number, and uses no quota', async () => {
    ready(); w.db.external = lookup(false)
    const r = await reveal()
    expect([r.status, r.json.error]).toEqual([403, 'email-unverified'])
    expect(JSON.stringify(r.json)).not.toContain('01099998888')
    expect(w.db.get(`revealCounts/${TENANT}_${cairoDayKey()}`)).toBeUndefined()
    expect(w.db.get(`revealLogs/${TENANT}_${UNIT}_${cairoDayKey()}`)).toBeUndefined()
  })
  it('lets the same member in once the email is verified', async () => {
    ready(); w.db.external = lookup(false)
    expect((await reveal()).status).toBe(403)
    w.db.external = lookup(true)
    expect((await reveal()).status).toBe(200)
  })
  it('treats a failing identity lookup as "not verified" (it never opens on a guess)', async () => {
    ready(); w.db.external = () => new Response('boom', { status: 503 })
    expect((await reveal()).status).toBe(403)
  })
  it('a member found verified is not looked up again on every new reveal (10 minutes), but IS asked again afterwards', async () => {
    const OTHER_UNIT = 'unitBBBBBB0002'
    ready(); seedUnit(w.db, { id: OTHER_UNIT }); w.db.seed(`contacts/${OTHER_UNIT}`, { ownerId: OWNER, phone: '01011112222', whatsapp: '' })
    const lookups = () => w.db.externalCalls.filter((c) => c.url.includes('accounts:lookup')).length
    expect((await reveal(TENANT, UNIT)).status).toBe(200)
    expect((await reveal(TENANT, OTHER_UNIT)).status).toBe(200) // a different, new reveal
    expect(lookups()).toBe(1) // the second one did not call Firebase Auth again
    vi.setSystemTime(new Date(Date.now() + 11 * 60_000))
    seedUnit(w.db, { id: 'unitCCCCCC0003' }); w.db.seed('contacts/unitCCCCCC0003', { ownerId: OWNER, phone: '01033334444', whatsapp: '' })
    expect((await reveal(TENANT, 'unitCCCCCC0003')).status).toBe(200)
    expect(lookups()).toBe(2) // after the memory expired it asks again
  })
  it('re-opening a number already revealed today needs no new lookup', async () => {
    ready(); expect((await reveal()).status).toBe(200)
    w.db.resetCounters(); w.db.external = lookup(false)
    expect((await reveal()).status).toBe(200)
    expect(w.db.externalCalls.filter((c) => c.url.includes('accounts:lookup'))).toHaveLength(0)
  })
})
