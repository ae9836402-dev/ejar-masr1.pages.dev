import { describe, expect, it } from 'vitest'
import { categoryOf, isMutable } from '../../functions/_lib/notifCategory'
import { mapNotif, notifLink } from './notif'

describe('notification kinds', () => {
  it('sorts server notices by their id prefix', () => {
    expect(categoryOf('lease_1_req')).toBe('rentals'); expect(categoryOf('pay_1_t')).toBe('rentals'); expect(categoryOf('dep_1_x')).toBe('rentals')
    expect(categoryOf('mov_1_2027-03-10')).toBe('rentals'); expect(categoryOf('rem_p1_3')).toBe('rentals'); expect(categoryOf('ref_5_t')).toBe('rentals')
    expect(categoryOf('ref_u1_join')).toBe('invites'); expect(categoryOf('ref_u1_won')).toBe('invites'); expect(categoryOf('ref_u1_gift')).toBe('invites')
    expect(categoryOf('exp_u1_2027-03-12')).toBe('ads'); expect(categoryOf('lim_u1_2027-03-10')).toBe('ads'); expect(categoryOf('adm_unit-hidden_u1_9')).toBe('ads'); expect(categoryOf('adm_duration_u1_9')).toBe('ads')
    expect(categoryOf('adm_user-banned_u1_9')).toBe('account'); expect(categoryOf('promo_1_ok')).toBe('account'); expect(categoryOf('idv_1_ok')).toBe('account')
    expect(categoryOf('fav_price_u1_4000')).toBe('favorites'); expect(categoryOf('whatever')).toBe('account')
  })
  it('sorts the ones the browser writes by their type', () => {
    expect(categoryOf('Zr8Qk', 'saved-search')).toBe('search'); expect(categoryOf('Zr8Qk', 'favorite')).toBe('favorites'); expect(categoryOf('Zr8Qk', 'duration')).toBe('ads'); expect(categoryOf('Zr8Qk', 'report')).toBe('ads')
  })
  it('lets people mute ad, favourite, search and invitation notices, never money, identity, promotion or admin actions', () => {
    for (const k of ['exp_u1_2027-03-12', 'fav_gone_u1_rented', 'ref_u1_join']) expect(isMutable(k)).toBe(true)
    expect(isMutable('Zr8Qk', 'saved-search')).toBe(true)
    for (const k of ['lease_1_req', 'pay_1_t', 'dep_1_x', 'rem_p1_3', 'idv_1_ok', 'promo_1_ok', 'adm_unit-hidden_u1_9', 'adm_duration_u1_9', 'adm_user-banned_u1_9', 'lim_u1_2027-03-10']) expect(isMutable(k)).toBe(false)
    expect(isMutable('Zr8Qk', 'duration')).toBe(true) // the legacy browser-written "duration" notices were ad notices; admin ones now come from the server as adm_*
  })
  it('opens the same page the phone notification does', () => {
    const n = (id: string, unitId: string | null = null) => { const x = mapNotif(id, { title: 't', body: 'b', unitId, read: false }); return notifLink(x) }
    expect(n('lease_1_req')).toBe('/rentals'); expect(n('ref_u1_join')).toBe('/invite'); expect(n('promo_1_ok')).toBe('/plans'); expect(n('idv_1_ok')).toBe('/account?tab=identity')
    expect(n('exp_u1_2027-03-12', 'u1')).toBe('/dashboard'); expect(n('lim_u1_2027-03-10', 'u1')).toBe('/dashboard'); expect(n('fav_price_u1_9', 'u1abcdef')).toBe('/unit/u1abcdef'); expect(n('Zr8Qk')).toBeNull()
  })
  it('reads a stored notification safely', () => {
    const x = mapNotif('Zr8Qk', { type: 'saved-search', title: 'وحدات جديدة', body: '3', unitId: 5, read: 'yes' })
    expect(x).toMatchObject({ category: 'search', read: false, unitId: null, createdAt: null })
  })
})
