// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequestPost as adminDeleteUser } from '../api/admin-delete-user'
import { ADMIN, OTHER, OWNER, TENANT, UNIT, as, call, seedUnit, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const del = (uid: string, token = as(ADMIN)) => call(adminDeleteUser, w.env, { token, body: { uid } })
function populate(uid: string) {
  seedUser(w.db, uid, { email: `${uid}@example.com` })
  w.db.seed(`users/${uid}/payout/main`, { method: 'bank', account: '123' })
  w.db.seed(`idImages/${uid}`, { front: 'ENCRYPTED', back: '', at: new Date() })
  w.db.seed(`idVerifications/${uid}`, { uid, status: 'approved', hasImages: true, userEmail: `${uid}@example.com` })
  w.db.seed(`referralStats/${uid}`, { code: 'ABCD2345', credits: 2, invited: 0, rewarded: 0, pendingCount: 0 })
  w.db.seed('referralCodes/ABCD2345', { uid })
  for (const [c, id] of [['favorites', 'f1'], ['favorites', 'f2'], ['savedSearches', 's1'], ['notifications', 'n1'], ['notifications', 'n2']]) w.db.seed(`users/${uid}/${c}/${id}`, { x: 1 })
}

describe('POST /api/admin-delete-user: personal data does not outlive the account', () => {
  it('removes ID photos and the verification record, invitation data, payout details, favourites, saved searches and notifications', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT)
    w.db.seed('payments/keep1', { tenantId: TENANT, amount: 5 }); w.db.seed('promoRequests/keep2', { uid: TENANT, amount: 100 })
    const r = await del(TENANT)
    expect(r.status).toBe(200)
    for (const p of [`users/${TENANT}`, `users/${TENANT}/payout/main`, `idImages/${TENANT}`, `idVerifications/${TENANT}`, `referralStats/${TENANT}`, 'referralCodes/ABCD2345',
      `users/${TENANT}/favorites/f1`, `users/${TENANT}/favorites/f2`, `users/${TENANT}/savedSearches/s1`, `users/${TENANT}/notifications/n1`, `users/${TENANT}/notifications/n2`]) expect(w.db.get(p)).toBeUndefined()
    expect(w.db.get('payments/keep1')).toBeDefined() // the books stay
    expect(w.db.get('promoRequests/keep2')).toBeDefined()
    expect(w.db.list('auditLogs')[0].data).toMatchObject({ action: 'user.delete', targetId: TENANT })
  })

  it('does not touch another member\'s data', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT); populate(OTHER)
    w.db.seed('referralCodes/WXYZ2345', { uid: OTHER })
    await del(TENANT)
    for (const p of [`users/${OTHER}`, `idImages/${OTHER}`, `idVerifications/${OTHER}`, `referralStats/${OTHER}`, `users/${OTHER}/favorites/f1`, `users/${OTHER}/notifications/n2`]) expect(w.db.get(p)).toBeDefined()
  })

  it('a still-waiting invitation of the deleted member stops counting against the inviter', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT); seedUser(w.db, OWNER)
    w.db.seed(`referralStats/${OWNER}`, { code: 'OWNR2345', credits: 0, invited: 1, rewarded: 0, pendingCount: 1 })
    w.db.seed(`referrals/${TENANT}`, { referrerUid: OWNER, status: 'pending', open: true })
    await del(TENANT)
    expect(w.db.get(`referrals/${TENANT}`)).toBeUndefined()
    expect(w.db.get(`referralStats/${OWNER}`)).toMatchObject({ pendingCount: 0, invited: 1 })
  })

  it('an already-rewarded invitation does not change the inviter\'s counters', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT); seedUser(w.db, OWNER)
    w.db.seed(`referralStats/${OWNER}`, { code: 'OWNR2345', credits: 1, invited: 1, rewarded: 1, pendingCount: 0 })
    w.db.seed(`referrals/${TENANT}`, { referrerUid: OWNER, status: 'rewarded', open: false })
    await del(TENANT)
    expect(w.db.get(`referralStats/${OWNER}`)).toMatchObject({ pendingCount: 0, credits: 1, rewarded: 1 })
  })

  it('still refuses to delete a member with a live lease, and deletes nothing in that case', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT); seedUnit(w.db, { id: UNIT })
    w.db.seed('leases/live1', { tenantId: TENANT, ownerId: OWNER, status: 'active', depositStatus: 'none' })
    const r = await del(TENANT)
    expect(r.status).toBe(409)
    expect(w.db.get(`idImages/${TENANT}`)).toBeDefined()
    expect(w.db.get(`users/${TENANT}/favorites/f1`)).toBeDefined()
  })

  it('can be run again after a partial failure: an account that is already gone from Auth is not an error', async () => {
    seedUser(w.db, ADMIN, { role: 'admin' }); populate(TENANT)
    w.db.external = () => new Response(JSON.stringify({ error: { message: 'USER_NOT_FOUND' } }), { status: 400 })
    expect((await del(TENANT)).status).toBe(200)
    expect(w.db.get(`idImages/${TENANT}`)).toBeUndefined()
  })
})
