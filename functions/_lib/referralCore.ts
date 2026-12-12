/**
 * (Pure part: no network, no Firestore, so the browser can import it too.)
 * Invitations ("referrals"): a member shares a link, a new member signs up through it, and when the new member does something real on the site
 * (the "milestone") BOTH get free featured periods ("credits"). Nothing here moves money: a credit is spent on one of the member's own ads
 * through /api/referral { action: 'redeem' }, exactly like the free periods that come with a broker plan.
 *
 * Abuse model (accounts are free, so every reward is something an attacker will try to farm):
 *  - a reward needs the invited member to reach a real milestone AND to have a verified email, and the inviter to have a verified email;
 *  - rewards wait `holdHours` after the milestone, so an admin can review before anything is granted;
 *  - signals that look like one person with several accounts (same network, similar email, many invitations from one address)
 *    put the invitation on hold for a human decision instead of rewarding it;
 *  - one inviter can only ever earn `maxRewardsPerReferrer` rewards and have `maxOpenPerReferrer` invitations waiting;
 *  - an invited member can only be invited once, and only within `claimWindowDays` of signing up.
 */

export const MILESTONES = ['listing', 'idVerified', 'paid'] as const
export type Milestone = (typeof MILESTONES)[number]
export const MILESTONE_LABEL: Record<Milestone, string> = {
  listing: 'ينشر أول إعلان ويكون منشور',
  idVerified: 'يوثّق هويته (بعد موافقة الأدمن)',
  paid: 'يدفع أول ترويج أو باقة (بعد موافقة الأدمن)',
}

export interface ReferralSettings {
  /** Master switch for NEW invitations and NEW rewards. Credits already earned can still be spent. */
  enabled: boolean
  /** Free featured periods the INVITER gets for each invited member who reaches the milestone. */
  referrerCredits: number
  /** Free featured periods the INVITED member gets (a welcome gift). 0 = none. */
  refereeCredits: number
  milestone: Milestone
  /** Hours between the milestone and the reward (time for fraud review). */
  holdHours: number
  /** Lifetime rewards one inviter can earn. */
  maxRewardsPerReferrer: number
  /** Invitations one inviter can have waiting at the same time (not yet rewarded or rejected). */
  maxOpenPerReferrer: number
  /** A new member can enter an invitation code only within this many days of signing up. */
  claimWindowDays: number
}

export const DEFAULT_REFERRAL: ReferralSettings = {
  enabled: true, referrerCredits: 1, refereeCredits: 1, milestone: 'listing', holdHours: 48, maxRewardsPerReferrer: 20, maxOpenPerReferrer: 30, claimWindowDays: 7,
}

const num = (v: unknown, min: number, max: number, d: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d }

/** Whatever is stored (or nothing) -> a complete, bounded settings object. */
export function normalizeReferral(raw: unknown): ReferralSettings {
  const o = (raw ?? {}) as Record<string, unknown>
  const D = DEFAULT_REFERRAL
  return {
    enabled: o.enabled !== false,
    referrerCredits: num(o.referrerCredits, 0, 10, D.referrerCredits),
    refereeCredits: num(o.refereeCredits, 0, 10, D.refereeCredits),
    milestone: MILESTONES.find((m) => m === o.milestone) ?? D.milestone,
    holdHours: num(o.holdHours, 0, 720, D.holdHours),
    maxRewardsPerReferrer: num(o.maxRewardsPerReferrer, 1, 1000, D.maxRewardsPerReferrer),
    maxOpenPerReferrer: num(o.maxOpenPerReferrer, 1, 500, D.maxOpenPerReferrer),
    claimWindowDays: num(o.claimWindowDays, 1, 90, D.claimWindowDays),
  }
}

// ---------- codes ----------
/** No 0/O, 1/I/L: a code read out loud or typed from a screenshot must not be ambiguous. 31 symbols ^ 8 = ~8.5e11 codes, so guessing one is hopeless. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/

/** An uppercase, trimmed code if it has the right shape, otherwise ''. (Shape only: whether it exists is the server's decision.) */
export function normalizeCode(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  return CODE_RE.test(s) ? s : ''
}

/**
 * Builds a code from random bytes. Rejection sampling (bytes >= 248 are skipped) keeps every symbol equally likely:
 * a plain `byte % 31` would favour the first symbols. `bytes` must be cryptographically random and long enough (the caller passes plenty).
 */
export function codeFromBytes(bytes: Uint8Array): string {
  const limit = 256 - (256 % CODE_ALPHABET.length)
  let out = ''
  for (const b of bytes) {
    if (b >= limit) continue
    out += CODE_ALPHABET[b % CODE_ALPHABET.length]
    if (out.length === CODE_LENGTH) return out
  }
  throw new Error('not enough random bytes for a referral code')
}

export const referralLink = (base: string, code: string): string => `${base.replace(/\/+$/, '')}/?ref=${code}`

// ---------- identity of "the same person" ----------
/**
 * One address typed many ways: "A.B+promo@gmail.com" and "ab@gmail.com" are the same mailbox. Used to refuse an invitation a member sends to themselves
 * and to spot one person with several accounts. Lowercases, drops "+tag", and (Gmail only) ignores dots in the name.
 */
export function emailKey(email: unknown): string {
  const s = typeof email === 'string' ? email.trim().toLowerCase() : ''
  const at = s.lastIndexOf('@')
  if (at < 1) return ''
  let name = s.slice(0, at).split('+')[0]
  let host = s.slice(at + 1)
  if (host === 'googlemail.com') host = 'gmail.com'
  if (host === 'gmail.com') name = name.replace(/\./g, '')
  return name && host ? `${name}@${host}` : ''
}

/** First word only, so an inviter sees who joined without learning the full name of a stranger. */
export function maskName(name: unknown): string {
  const first = typeof name === 'string' ? name.trim().split(/\s+/)[0] ?? '' : ''
  return first ? `${first.slice(0, 12)} ***` : 'عضو جديد'
}

// ---------- invitation records ----------
// Exported although only used for its type: otherwise eslint (no-unused-vars) flags a value that is never read.
export const STATUSES = ['pending', 'qualified', 'rewarded', 'rejected', 'capped'] as const
export type ReferralStatus = (typeof STATUSES)[number]
export const FLAGS = ['same-ip-as-referrer', 'ip-repeat'] as const
export type ReferralFlag = (typeof FLAGS)[number]
export const FLAG_LABEL: Record<ReferralFlag, string> = {
  'same-ip-as-referrer': 'نفس الشبكة اللي بيستخدمها صاحب الكود',
  'ip-repeat': 'أكتر من دعوة من نفس الشبكة لنفس صاحب الكود',
}

/** Can the sweep / a page load make progress on this invitation without a human? (Held for review = no.) */
export const isOpen = (status: ReferralStatus, needsReview: boolean): boolean => (status === 'pending' || status === 'qualified') && !needsReview

export const addHours = (d: Date, hours: number): Date => new Date(d.getTime() + hours * 3_600_000)

/** True while a signed-up member may still enter an invitation code. */
export function withinClaimWindow(createdAt: unknown, now: Date, days: number): boolean {
  if (!(createdAt instanceof Date)) return false
  const age = now.getTime() - createdAt.getTime()
  return age >= -60_000 && age <= days * 86_400_000 // a minute of tolerance: Firestore's clock and the server's clock are never identical
}
