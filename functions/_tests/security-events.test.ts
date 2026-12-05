// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost as webhook } from '../api/pay-webhook'
import { onRequestPost as adminNotify } from '../api/admin-notify'
import { onRequestPost as signUpload } from '../api/sign-upload'
import { ADMIN, OTHER, OWNER, TENANT, as, call, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
// Only what the tests read from the spy (its recorded calls), so no dependence on vitest's generic spy types.
let warn: { mock: { calls: unknown[][] } } = { mock: { calls: [] } }
const events = (): Record<string, unknown>[] =>
  warn.mock.calls.map((c) => { try { return JSON.parse(String(c[0])) as Record<string, unknown> } catch { return {} } }).filter((e) => typeof e.security === 'string')
const spy = () => { warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined) }
afterEach(() => vi.restoreAllMocks())

describe('suspicious activity is logged (Cloudflare logs, one JSON line each)', () => {
  it('a forged or garbage token is logged as auth-rejected, with the client address, and never with the token itself', async () => {
    spy(); seedUser(w.db, TENANT)
    await call(signUpload, w.env, { path: '/api/sign-upload', token: 'garbage-token-value-123', headers: { 'CF-Connecting-IP': '203.0.113.9' } })
    const e = events().find((x) => x.security === 'auth-rejected')
    expect(e).toMatchObject({ ip: '203.0.113.9', path: '/api/sign-upload' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('garbage-token-value-123')
  })
  it('an ordinary expired token is not logged (it happens to every honest user)', async () => {
    spy(); seedUser(w.db, TENANT)
    await call(signUpload, w.env, { token: 'expired' })
    expect(events()).toHaveLength(0)
  })
  it('a signed-in member calling an admin endpoint is logged as admin-denied with their uid', async () => {
    spy(); seedUser(w.db, OTHER)
    const r = await call(adminNotify, w.env, { token: as(OTHER), body: { kind: 'user-banned', items: [{ uid: OWNER }] } })
    expect(r.status).toBe(403)
    expect(events().find((x) => x.security === 'admin-denied')).toMatchObject({ uid: OTHER })
  })
  it('an admin using an admin endpoint is not logged', async () => {
    spy(); seedUser(w.db, ADMIN, { role: 'admin' }); seedUser(w.db, OWNER)
    await call(adminNotify, w.env, { token: as(ADMIN), body: { kind: 'user-banned', items: [{ uid: OWNER }] } })
    expect(events()).toHaveLength(0)
  })
  it('a banned account that keeps calling the API is logged', async () => {
    spy(); seedUser(w.db, TENANT, { banned: true })
    await call(signUpload, w.env, { token: as(TENANT) })
    expect(events().find((x) => x.security === 'banned-user-request')).toMatchObject({ uid: TENANT })
  })
  it('a payment callback with a wrong signature is logged as webhook-bad-signature', async () => {
    spy()
    const r = await call(webhook, w.env, { path: '/api/pay-webhook', query: '?hmac=deadbeef', body: { type: 'TRANSACTION', obj: { id: 1, amount_cents: 100, success: true } } })
    expect(r.status).toBe(401)
    expect(events().find((x) => x.security === 'webhook-bad-signature')).toBeDefined()
  })
  it('a normal valid request is unaffected and logs nothing', async () => {
    spy(); seedUser(w.db, TENANT)
    expect((await call(signUpload, w.env, { token: as(TENANT) })).status).toBe(200)
    expect(events()).toHaveLength(0)
  })
})
