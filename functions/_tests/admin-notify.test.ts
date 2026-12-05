// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequestPost } from '../api/admin-notify'
import { ADMIN, OTHER, OWNER, TENANT, as, call, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const post = (uid: string | null, body: Record<string, unknown>) => call(onRequestPost, w.env, { token: uid ? as(uid) : undefined, body })
const notes = (uid: string) => w.db.list(`users/${uid}/notifications`)
function base() { seedUser(w.db, ADMIN, { role: 'admin' }); seedUser(w.db, OWNER); seedUser(w.db, TENANT); seedUser(w.db, OTHER) }

describe('POST /api/admin-notify', () => {
  it('is for admins only', async () => {
    base()
    expect((await post(null, { kind: 'user-banned', items: [{ uid: OWNER }] })).status).toBe(401)
    expect((await post(OTHER, { kind: 'user-banned', items: [{ uid: OWNER }] })).status).toBe(403)
    expect(notes(OWNER)).toHaveLength(0)
  })
  it('tells the owner their ad was hidden, with fixed wording and the ad title', async () => {
    base()
    const r = await post(ADMIN, { kind: 'unit-hidden', items: [{ uid: OWNER, unitId: 'unit0001', title: 'شقة بالمعادي' }] })
    expect(r.status).toBe(200); expect(r.json).toMatchObject({ ok: true, sent: 1 })
    const n = notes(OWNER)
    expect(n).toHaveLength(1)
    expect(n[0].data).toMatchObject({ title: 'اتخفى إعلانك', unitId: 'unit0001', read: false })
    expect(String(n[0].data.body)).toContain('شقة بالمعادي')
    expect(n[0].id.startsWith('adm_unit-hidden_unit0001_')).toBe(true)
  })
  it('a double click inside one minute is one notice', async () => {
    base()
    await post(ADMIN, { kind: 'user-banned', items: [{ uid: OWNER }] }); await post(ADMIN, { kind: 'user-banned', items: [{ uid: OWNER }] })
    expect(notes(OWNER)).toHaveLength(1)
  })
  it('one bulk notice per owner says how many ads changed', async () => {
    base()
    await post(ADMIN, { kind: 'duration-bulk', items: [{ uid: OWNER, unitId: 'unit0001', title: 'أ', until: '١ يناير', count: 7 }, { uid: TENANT, unitId: 'unit0002', title: 'ب', until: '', count: 1 }] })
    expect(String(notes(OWNER)[0].data.body)).toContain('7'); expect(String(notes(TENANT)[0].data.body)).toContain('بدون تاريخ')
  })
  it('refuses unknown kinds, empty or oversized lists, and malformed account ids', async () => {
    base()
    expect((await post(ADMIN, { kind: 'free-text', items: [{ uid: OWNER }] })).status).toBe(400)
    expect((await post(ADMIN, { kind: 'user-banned', items: [] })).status).toBe(400)
    expect((await post(ADMIN, { kind: 'user-banned', items: Array.from({ length: 6 }, () => ({ uid: OWNER })) })).status).toBe(400)
    expect((await post(ADMIN, { kind: 'user-banned', items: [{ uid: '../users/x' }] })).status).toBe(400)
    expect(notes(OWNER)).toHaveLength(0)
  })
  it('strips markup and control characters from the ad title', async () => {
    base()
    await post(ADMIN, { kind: 'unit-removed', items: [{ uid: OWNER, unitId: 'unit0001', title: '<b>شقة</b>\u0000' }] })
    const body = String(notes(OWNER)[0].data.body)
    expect(body).not.toContain('<'); expect(body).not.toContain('\u0000')
  })
})
