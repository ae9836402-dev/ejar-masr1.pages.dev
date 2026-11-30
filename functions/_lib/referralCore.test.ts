import { describe, expect, it } from 'vitest'
import { CODE_ALPHABET, DEFAULT_REFERRAL, codeFromBytes, emailKey, isOpen, maskName, normalizeCode, normalizeReferral, referralLink, withinClaimWindow } from './referralCore'

describe('normalizeReferral', () => {
  it('turns nothing / garbage into the defaults', () => {
    expect(normalizeReferral(undefined)).toEqual(DEFAULT_REFERRAL)
    expect(normalizeReferral({ referrerCredits: 'x', milestone: 'nope', holdHours: NaN })).toEqual(DEFAULT_REFERRAL)
  })
  it('clamps every number into a sane range, so a typo in the admin form can never open a hole', () => {
    const s = normalizeReferral({ referrerCredits: 9999, refereeCredits: -5, holdHours: -1, maxRewardsPerReferrer: 0, maxOpenPerReferrer: 1e9, claimWindowDays: 0 })
    expect(s).toMatchObject({ referrerCredits: 10, refereeCredits: 0, holdHours: 0, maxRewardsPerReferrer: 1, maxOpenPerReferrer: 500, claimWindowDays: 1 })
  })
  it('only the explicit value false turns it off, and only the three known milestones are accepted', () => {
    expect(normalizeReferral({ enabled: false }).enabled).toBe(false)
    expect(normalizeReferral({ enabled: 0 }).enabled).toBe(true)
    expect(normalizeReferral({ milestone: 'paid' }).milestone).toBe('paid')
    expect(normalizeReferral({ milestone: 'idVerified' }).milestone).toBe('idVerified')
    expect(normalizeReferral({ milestone: 'anything' }).milestone).toBe('listing')
  })
})

describe('codes', () => {
  it('accepts exactly 8 symbols from the alphabet, case and spaces tolerated', () => {
    expect(normalizeCode(' abcd2345 ')).toBe('ABCD2345')
    for (const bad of ['', 'ABC', 'ABCD23456', 'ABCD234O', 'ABCD2341', 'ABCD234I', 'ABCD234L', 'ABCD-234', 'ABCD234ا', null, undefined, 12345678, {}]) expect(normalizeCode(bad)).toBe('')
  })
  it('never contains the look-alike symbols 0 O 1 I L', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/)
    expect(CODE_ALPHABET).toHaveLength(31)
  })
  it('builds a code from random bytes with every symbol equally likely (bytes that would bias the result are skipped)', () => {
    expect(codeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]))).toBe('ABCDEFGH')
    expect(codeFromBytes(new Uint8Array([255, 248, 0, 1, 2, 3, 4, 5, 6, 7]))).toBe('ABCDEFGH') // 255 and 248 are >= 248 (8 * 31) and skipped
    expect(() => codeFromBytes(new Uint8Array([255, 255, 255]))).toThrow()
  })
  it('treats every symbol the same: feeding each unbiased byte value once gives every symbol exactly the same count', () => {
    const counts = new Map<string, number>()
    const unbiased = Array.from({ length: 248 }, (_, i) => i) // 248 = 8 * 31, the biggest multiple of 31 below 256
    for (let i = 0; i < unbiased.length; i += 8) for (const ch of codeFromBytes(new Uint8Array(unbiased.slice(i, i + 8)))) counts.set(ch, (counts.get(ch) ?? 0) + 1)
    expect(counts.size).toBe(31)
    expect([...new Set(counts.values())]).toEqual([8])
  })
  it('builds the share link', () => {
    expect(referralLink('https://site.test/', 'ABCD2345')).toBe('https://site.test/?ref=ABCD2345')
  })
})

describe('emailKey (the same mailbox typed different ways)', () => {
  it('ignores +tags, case and (Gmail only) dots', () => {
    expect(emailKey('A.B+promo@Gmail.com')).toBe('ab@gmail.com')
    expect(emailKey('ab@googlemail.com')).toBe('ab@gmail.com')
    expect(emailKey('a.b+x@example.com')).toBe('a.b@example.com') // dots matter on other providers
    expect(emailKey(' USER@Example.COM ')).toBe('user@example.com')
  })
  it('returns an empty key for anything that is not an address', () => {
    for (const bad of ['', 'nope', '@x.com', null, undefined, 5]) expect(emailKey(bad)).toBe('')
  })
})

describe('maskName', () => {
  it('shows the first word only', () => {
    expect(maskName('أحمد محمد علي')).toBe('أحمد ***')
    expect(maskName('  ')).toBe('عضو جديد')
    expect(maskName(undefined)).toBe('عضو جديد')
    expect(maskName('x'.repeat(50))).toBe(`${'x'.repeat(12)} ***`)
  })
})

describe('state helpers', () => {
  it('an invitation can progress by itself only while pending or qualified and not held for review', () => {
    expect(isOpen('pending', false)).toBe(true)
    expect(isOpen('qualified', false)).toBe(true)
    expect(isOpen('pending', true)).toBe(false)
    for (const s of ['rewarded', 'rejected', 'capped'] as const) expect(isOpen(s, false)).toBe(false)
  })
  it('the claim window counts from sign-up, tolerates a minute of clock skew, and refuses unknown dates', () => {
    const now = new Date('2027-03-10T10:00:00Z')
    expect(withinClaimWindow(new Date('2027-03-09T10:00:00Z'), now, 7)).toBe(true)
    expect(withinClaimWindow(new Date('2027-03-02T09:00:00Z'), now, 7)).toBe(false)
    expect(withinClaimWindow(new Date('2027-03-10T10:00:30Z'), now, 7)).toBe(true) // 30 s "in the future" = clock skew
    expect(withinClaimWindow(new Date('2027-03-10T11:00:00Z'), now, 7)).toBe(false)
    expect(withinClaimWindow(null, now, 7)).toBe(false)
    expect(withinClaimWindow('2027-03-09', now, 7)).toBe(false)
  })
})
