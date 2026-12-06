import { categoryFilterCount, filtersToParams, matchesFilters, mapUnit, paramsToFilters } from './units'
import type { Unit } from './types'

const base = (over: Partial<Unit> = {}): Unit => ({ ...mapUnit('abc', { status: 'active', price: 3000, rooms: 2, bathrooms: 1, area: 90, typeId: 'apartment', governorateId: 'g1', areaId: 'c1', rentType: 'monthly', amenities: ['elevator', 'ac'], audience: 'all', ownerType: 'owner' }), ...over })

describe('matchesFilters', () => {
  it('rejects non-active and expired units', () => {
    expect(matchesFilters(base({ status: 'hidden' }), {})).toBe(false)
    expect(matchesFilters(base({ expiresAt: new Date(Date.now() - 1000) }), {})).toBe(false)
    expect(matchesFilters(base({ expiresAt: new Date(Date.now() + 100000) }), {})).toBe(true)
  })
  it('applies numeric filters', () => {
    expect(matchesFilters(base(), { priceMin: 2000, priceMax: 3000 })).toBe(true)
    expect(matchesFilters(base(), { priceMax: 2999 })).toBe(false)
    expect(matchesFilters(base(), { roomsMin: 3 })).toBe(false)
    expect(matchesFilters(base(), { areaMin: 90 })).toBe(true)
  })
  it('requires all selected amenities', () => {
    expect(matchesFilters(base(), { amenities: ['elevator'] })).toBe(true)
    expect(matchesFilters(base(), { amenities: ['elevator', 'parking'] })).toBe(false)
  })
  it('treats audience "all" units as matching any audience filter', () => {
    expect(matchesFilters(base({ audience: 'all' }), { audience: 'families' })).toBe(true)
    expect(matchesFilters(base({ audience: 'singles' }), { audience: 'families' })).toBe(false)
  })
  it('handles furnished / student / owner type', () => {
    expect(matchesFilters(base({ furnished: true }), { furnished: 'no' })).toBe(false)
    expect(matchesFilters(base({ studentHousing: false }), { student: true })).toBe(false)
    expect(matchesFilters(base({ ownerType: 'broker' }), { ownerType: 'owner' })).toBe(false)
  })
})

describe('URL params', () => {
  it('round-trips filters, sort and view', () => {
    const f = { governorateId: 'g1', typeId: 'villa', priceMax: 5000, amenities: ['ac', 'gas'], student: true, furnished: 'yes' as const }
    const p = filtersToParams(f, 'priceAsc', 'map')
    const r = paramsToFilters(new URLSearchParams(p.toString()))
    expect(r.filters).toMatchObject(f)
    expect(r.sort).toBe('priceAsc')
    expect(r.view).toBe('map')
  })
  it('ignores junk values', () => {
    const r = paramsToFilters(new URLSearchParams('pmin=abc&sort=hack&rent=weekly&furn=maybe'))
    expect(r.filters.priceMin).toBeUndefined()
    expect(r.filters.rentType).toBeUndefined()
    expect(r.filters.furnished).toBeUndefined()
    expect(r.sort).toBe('newest')
  })
})

describe('"تصنيف" filters (who advertises, deposit)', () => {
  it('verified only keeps ads that show the verified badge: admin-verified, or a paid plan that is running', () => {
    expect(matchesFilters(base(), {})).toBe(true)
    expect(matchesFilters(base(), { verified: true })).toBe(false)
    expect(matchesFilters(base({ ownerVerified: true }), { verified: true })).toBe(true)
    expect(matchesFilters(base({ ownerPlanUntil: new Date(Date.now() + 86400000) }), { verified: true })).toBe(true)
    expect(matchesFilters(base({ ownerPlanUntil: new Date(Date.now() - 1000) }), { verified: true })).toBe(false)
  })
  it('deposit: "none" = agreed outside the site, "held" = held on the site in either mode', () => {
    expect(matchesFilters(base({ depositMode: 'none' }), { deposit: 'none' })).toBe(true)
    expect(matchesFilters(base({ depositMode: 'held-claim' }), { deposit: 'none' })).toBe(false)
    expect(matchesFilters(base({ depositMode: 'held-claim' }), { deposit: 'held' })).toBe(true)
    expect(matchesFilters(base({ depositMode: 'held-auto' }), { deposit: 'held' })).toBe(true)
    expect(matchesFilters(base({ depositMode: 'none' }), { deposit: 'held' })).toBe(false)
  })
  it('all classification filters work together with the older ones', () => {
    const u = base({ ownerType: 'broker', ownerVerified: true, depositMode: 'held-auto', audience: 'families', studentHousing: true })
    expect(matchesFilters(u, { ownerType: 'broker', verified: true, deposit: 'held', audience: 'families', student: true, priceMax: 3000 })).toBe(true)
    expect(matchesFilters(u, { ownerType: 'owner', verified: true })).toBe(false)
  })
  it('travels in the address and comes back the same (shared links and saved searches keep them)', () => {
    const f = { verified: true as const, deposit: 'held' as const, ownerType: 'broker' as const }
    const p = filtersToParams(f, 'newest', 'list')
    expect([p.get('ver'), p.get('dep'), p.get('by')]).toEqual(['true', 'held', 'broker'])
    expect(paramsToFilters(p).filters).toMatchObject(f)
  })
  it('ignores junk in the address', () => {
    const { filters } = paramsToFilters(new URLSearchParams('ver=yes&dep=whatever'))
    expect([filters.verified, filters.deposit]).toEqual([undefined, undefined])
  })
  it('counts only the filters inside the folded section', () => {
    expect(categoryFilterCount({})).toBe(0)
    expect(categoryFilterCount({ priceMax: 5000, roomsMin: 2, typeId: 'apartment' })).toBe(0)
    expect(categoryFilterCount({ audience: 'all' })).toBe(0)
    expect(categoryFilterCount({ ownerType: 'owner', verified: true, deposit: 'none', rentType: 'daily', student: true, audience: 'singles' })).toBe(6)
  })
})
