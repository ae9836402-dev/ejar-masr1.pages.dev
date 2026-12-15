// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { OWNER, TENANT, UNIT, as, call, lastBackgroundCount, seedUnit, seedUser, useWorld } from './harness'
import { backgroundCommits, commit, type Write } from '../_lib/firestore'
import { onRequestPost as leaseRequest } from '../api/lease-request'

/** The phone-notification delivery is replaced by one that only finishes when the test says so, to see WHO waits for it. */
const gate = vi.hoisted(() => ({ release: (): void => undefined, calls: 0, auto: false }))
vi.mock('../_lib/google', () => import('./fakeGoogle'))
vi.mock('../_lib/push', async (orig) => ({
  ...(await orig<typeof import('../_lib/push')>()),
  pushForWrites: vi.fn(() => { gate.calls++; return gate.auto ? Promise.resolve() : new Promise<void>((res) => { gate.release = res }) }),
}))

const w = useWorld()
const note: Write = { kind: 'create', path: `users/${OWNER}/notifications/n1`, data: { title: 'x', body: 'y', read: false, type: 'lease_request' } }

describe('phone notifications must not delay the reply', () => {
  it('without a background runner commit() waits for the delivery (the old behaviour, still the safe fallback)', async () => {
    gate.calls = 0
    let finished = false
    const p = commit(w.env, [note]).then(() => { finished = true })
    await new Promise((r) => setTimeout(r, 20))
    expect(gate.calls).toBe(1)
    expect(finished).toBe(false) // still waiting for the push
    gate.release(); await p
    expect(finished).toBe(true)
  })

  it('with a background runner commit() returns at once and the delivery continues afterwards', async () => {
    gate.calls = 0
    const background: Promise<unknown>[] = []
    await commit(w.env, [{ ...note, path: `users/${OWNER}/notifications/n2` }], (p) => background.push(p)) // resolves although the push is still pending
    expect(gate.calls).toBe(1)
    expect(background).toHaveLength(1)
    expect(w.db.get(`users/${OWNER}/notifications/n2`)).toBeDefined() // the notification itself is saved before the reply
    gate.release(); await Promise.all(background)
  })

  it('backgroundCommits(ctx) uses ctx.waitUntil as a METHOD (so a runtime that needs `this` works) and falls back to waiting when there is none', async () => {
    gate.calls = 0
    const seen: Promise<unknown>[] = []
    const ctx = { calls: 0, waitUntil(this: { calls: number }, p: Promise<unknown>) { this.calls++; seen.push(p) } }
    await backgroundCommits(ctx).commit(w.env, [{ ...note, path: `users/${OWNER}/notifications/n3` }])
    expect(ctx.calls).toBe(1)
    gate.release(); await Promise.all(seen)

    let finished = false
    const p = backgroundCommits({}).commit(w.env, [{ ...note, path: `users/${OWNER}/notifications/n4` }]).then(() => { finished = true })
    await new Promise((r) => setTimeout(r, 20))
    expect(finished).toBe(false)
    gate.release(); await p
  })

  it('a real endpoint (lease request) hands the delivery to waitUntil, and the owner still gets the notification', async () => {
    gate.calls = 0; gate.auto = true
    seedUser(w.db, TENANT); seedUser(w.db, OWNER); seedUnit(w.db)
    const r = await call(leaseRequest, w.env, { token: as(TENANT), body: { unitId: UNIT, startDate: '2027-03-20', durationMonths: 6, cycleMonths: 3, phone: '01012345678', acceptedPolicy: '2027-03-01' } })
    gate.auto = false
    expect(r.status).toBe(200)
    expect(w.db.list(`users/${OWNER}/notifications`)).toHaveLength(1) // saved before the reply
    expect(gate.calls).toBe(1)
    expect(lastBackgroundCount).toBe(1) // ... and its phone delivery was handed to waitUntil, not awaited inside the request
  })
})
