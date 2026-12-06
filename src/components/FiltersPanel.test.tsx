import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, firebaseConfigured: true, googleProvider: {} }))
vi.mock('../lib/settingsStore', async () => {
  const { DEFAULT_SETTINGS } = await import('../lib/defaultSettings')
  return { loadSettings: vi.fn().mockResolvedValue({ settings: DEFAULT_SETTINGS, locations: [] }) }
})

import { FiltersPanel } from './FiltersPanel'
import { SettingsProvider } from '../contexts/SettingsContext'
import { ar } from '../i18n/ar'
import { fmtNum } from '../lib/format'
import type { SearchFilters } from '../lib/types'

const show = (filters: SearchFilters = {}, onChange = vi.fn()) => {
  render(<SettingsProvider><FiltersPanel filters={filters} onChange={onChange} onReset={vi.fn()} /></SettingsProvider>)
  return { onChange, section: () => screen.getByText(ar.search.category).closest('details') as HTMLDetailsElement }
}
const option = (text: string) => screen.getByRole('option', { name: text, hidden: true }).closest('select') as HTMLSelectElement

describe('FiltersPanel: the folded "تصنيف" section', () => {
  it('is closed by default, with no number on it', () => {
    const { section } = show()
    expect(section()).not.toHaveAttribute('open')
    expect(screen.queryByLabelText(/فلتر شغّال/)).toBeNull()
  })
  it('keeps the everyday filters outside it (price, rooms, furnished), and puts rent type, advertiser, audience and deposit inside', () => {
    const { section } = show()
    for (const label of [ar.search.priceMin, ar.search.rooms, ar.search.furnished]) expect(section().contains(screen.getByText(label))).toBe(false)
    for (const label of [ar.search.by, ar.search.audience, ar.search.rent, ar.search.depositLabel, ar.search.verifiedOnly, ar.search.student]) expect(section().contains(screen.getByText(label, { exact: false }))).toBe(true)
  })
  it('opens by itself, showing how many are active, when a link or saved search brings one in', () => {
    const { section } = show({ ownerType: 'broker', verified: true })
    expect(section()).toHaveAttribute('open')
    expect(screen.getByLabelText(/فلتر شغّال/).textContent).toBe(fmtNum(2))
  })
  it('does not count the everyday filters in that number', () => {
    show({ priceMax: 4000, roomsMin: 2 })
    expect(screen.getByText(ar.search.category).closest('details')).not.toHaveAttribute('open')
  })
  it('choosing an option reports it without losing the others', () => {
    const { onChange } = show({ priceMax: 4000 })
    fireEvent.change(option(ar.search.depositHeld), { target: { value: 'held' } })
    expect(onChange).toHaveBeenLastCalledWith({ priceMax: 4000, deposit: 'held' })
    fireEvent.change(option(ar.search.byBroker), { target: { value: 'broker' } })
    expect(onChange).toHaveBeenLastCalledWith({ priceMax: 4000, ownerType: 'broker' })
    fireEvent.click(screen.getByLabelText(ar.search.verifiedOnly, { exact: false }))
    expect(onChange).toHaveBeenLastCalledWith({ priceMax: 4000, verified: true })
  })
  it('clearing an option removes it from the filters', () => {
    const { onChange } = show({ deposit: 'none' })
    fireEvent.change(option(ar.search.depositNone), { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ deposit: undefined })
  })
})
