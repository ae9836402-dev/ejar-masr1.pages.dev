// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Every file in functions/api is an address anyone on the internet can call. This test makes "what protects it" an explicit, reviewed decision:
 * a NEW endpoint fails here until it is put in exactly one group below, and each group has a minimum it must do. It cannot prove an endpoint is correct (the
 * per-endpoint tests do that), but it makes it impossible to ship one with no check at all by forgetting.
 */
const PUBLIC_READ = ['blog-latest', 'health', 'settings', 'units', 'view'] // no login; must be cached or rate-limited
const SIGNED_CALLBACK = ['pay-webhook'] // called by Paymob; must verify the signature
const SCHEDULED = ['article-cron', 'sweep'] // called by the scheduler with a secret (or by an admin)
const ADMIN_ONLY = ['admin-delete-user', 'admin-health', 'admin-notify', 'articles-admin', 'articles-generate', 'paymob-selftest', 'refund-record']
// Signed-in members. Some actions inside are admin-only (checked by the endpoint's own tests): id-verify, promo, deposit-action, referral.
const SIGNED_IN = ['deposit-action', 'id-verify', 'index-ping', 'lease-request', 'lease-respond', 'pay-create', 'promo', 'push', 'referral', 'reveal', 'sign-upload']

const dir = 'functions/api'
const names = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3)).sort()
const src = (n: string): string => readFileSync(`${dir}/${n}.ts`, 'utf8')

describe('every API endpoint is classified, and does at least what its group requires', () => {
  it('no endpoint is unclassified, and none is listed twice or missing from disk', () => {
    const all = [...PUBLIC_READ, ...SIGNED_CALLBACK, ...SCHEDULED, ...ADMIN_ONLY, ...SIGNED_IN].sort()
    expect(new Set(all).size).toBe(all.length)
    const unclassified = names.filter((n) => !all.includes(n))
    expect(unclassified, `New endpoint(s) in functions/api with no protection decided: ${unclassified.join(', ')}. Add each to ONE group in functions/_tests/endpoint-inventory.test.ts.`).toEqual([])
    expect(all.filter((n) => !names.includes(n)), 'listed here but the file is gone').toEqual([])
  })
  it('public reads are cached or rate-limited (a free endpoint must not be a free way to drain the database quota)', () => {
    for (const n of PUBLIC_READ) expect(/edgeCached\(|overLimit\(/.test(src(n)), n).toBe(true)
  })
  it('the payment callback verifies the gateway signature', () => {
    for (const n of SIGNED_CALLBACK) expect(src(n), n).toContain('verifyCallbackHmac(')
  })
  it('scheduled endpoints compare the secret in constant time', () => {
    for (const n of SCHEDULED) { expect(src(n), n).toContain('CRON_SECRET'); expect(src(n), n).toContain('timingSafeEqual(') }
  })
  it('admin-only endpoints demand an admin', () => {
    for (const n of ADMIN_ONLY) expect(src(n), n).toMatch(/requireUser\([^)]*\{\s*admin:\s*true\s*\}\)/)
  })
  it('every other endpoint demands a signed-in member', () => {
    for (const n of SIGNED_IN) expect(src(n), n).toContain('requireUser(')
  })
  it('an endpoint that creates notifications hands their phone delivery to waitUntil (backgroundCommits), so the person is not kept waiting for the push services', () => {
    // Scheduled jobs (sweep, article-cron) run with nobody waiting for an answer, so they may deliver inline.
    const sends = names.filter((n) => !SCHEDULED.includes(n) && /notifyWrite\(|closeLeaseWrites\(|notifications\//.test(src(n)))
    expect(sends.length).toBeGreaterThan(5) // the pattern still finds them (so this test cannot pass by matching nothing)
    for (const n of sends) expect(src(n), `${n} creates notifications but does not use backgroundCommits(ctx)`).toContain('backgroundCommits(')
  })
  it('only public reads may answer without logging in: nothing outside that group skips the login check', () => {
    for (const n of names.filter((x) => !PUBLIC_READ.includes(x) && !SIGNED_CALLBACK.includes(x) && !SCHEDULED.includes(x))) expect(src(n), n).toContain('requireUser(')
  })
})
