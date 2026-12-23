import { useEffect, useRef, useState } from 'react'
import { ar } from '../i18n/ar'
import { fmtNum } from '../lib/format'
import { useSettings } from '../contexts/SettingsContext'
import { categoryFilterCount } from '../lib/units'
import type { SearchFilters } from '../lib/types'
import { Field } from './ui'
import { LocationSelect } from './LocationSelect'

interface Props { filters: SearchFilters; onChange: (f: SearchFilters) => void; onReset: () => void }

const numOrUndef = (v: string): number | undefined => (v === '' ? undefined : Number(v))

/**
 * A number box that reports to the search only after the visitor stops typing (350 ms) or leaves the box: typing "4000" used to start four searches.
 * It always reports through the LATEST onCommit, so a select changed in the meantime is never overwritten with an old copy of the filters.
 */
function NumField({ value, onCommit, min = 0, inputMode }: { value: number | undefined; onCommit: (v: number | undefined) => void; min?: number; inputMode?: 'numeric' }) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  const latest = useRef(onCommit)
  latest.current = onCommit
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // A change that did not come from typing (reset button, shared link) is shown; our own commit leaves what was typed alone.
  useEffect(() => { setText((t) => (numOrUndef(t) === value ? t : value === undefined ? '' : String(value))) }, [value])
  useEffect(() => () => clearTimeout(timer.current), [])
  const commit = (t: string) => { clearTimeout(timer.current); if (numOrUndef(t) !== value) latest.current(numOrUndef(t)) }
  return (
    <input className="field" type="number" min={min} inputMode={inputMode} value={text}
      onChange={(e) => { const t = e.target.value; setText(t); clearTimeout(timer.current); timer.current = setTimeout(() => commit(t), 350) }}
      onBlur={() => commit(text)} />
  )
}

export function FiltersPanel({ filters: f, onChange, onReset }: Props) {
  const { settings } = useSettings()
  const set = (patch: Partial<SearchFilters>) => onChange({ ...f, ...patch })
  return (
    <form className="panel space-y-4 p-4" onSubmit={(e) => e.preventDefault()} aria-label={ar.search.filters}>
      <div className="grid gap-3">
        <LocationSelect govId={f.governorateId ?? ''} areaId={f.areaId ?? ''} onChange={(v) => set({ governorateId: v.govId || undefined, areaId: v.areaId || undefined })} />
        <Field label={ar.search.type}>
          <select className="field" value={f.typeId ?? ''} onChange={(e) => set({ typeId: e.target.value || undefined })}>
            <option value="">{ar.home.anyType}</option>
            {settings.unitTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={ar.search.priceMin}><NumField inputMode="numeric" value={f.priceMin} onCommit={(v) => set({ priceMin: v })} /></Field>
        <Field label={ar.search.priceMax}><NumField inputMode="numeric" value={f.priceMax} onCommit={(v) => set({ priceMax: v })} /></Field>
        <Field label={ar.search.rooms}><NumField value={f.roomsMin} onCommit={(v) => set({ roomsMin: v })} /></Field>
        <Field label={ar.search.baths}><NumField value={f.bathroomsMin} onCommit={(v) => set({ bathroomsMin: v })} /></Field>
        <Field label={ar.search.size}><NumField value={f.areaMin} onCommit={(v) => set({ areaMin: v })} /></Field>
        <Field label={ar.search.furnished}>
          <select className="field" value={f.furnished ?? ''} onChange={(e) => set({ furnished: (e.target.value || undefined) as SearchFilters['furnished'] })}>
            <option value="">{ar.common.all}</option>
            <option value="yes">{ar.search.furnishedYes}</option>
            <option value="no">{ar.search.furnishedNo}</option>
          </select>
        </Field>
      </div>
      <CategorySection f={f} set={set} />
      <fieldset>
        <legend className="label">{ar.search.amenities}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {settings.amenities.map((a) => (
            <label key={a.id} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={f.amenities?.includes(a.id) ?? false}
                onChange={(e) => { const cur = new Set(f.amenities ?? []); if (e.target.checked) cur.add(a.id); else cur.delete(a.id); set({ amenities: cur.size ? [...cur] : undefined }) }} /> {a.label}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="button" className="btn-ghost w-full" onClick={onReset}>{ar.search.reset}</button>
    </form>
  )
}

/**
 * "تصنيف": the filters about WHO is advertising and WHO the unit suits, folded away until needed.
 * It opens by itself when one of them is active (a shared link, a saved search) so a hidden filter can never silently shape the list.
 */
function CategorySection({ f, set }: { f: SearchFilters; set: (patch: Partial<SearchFilters>) => void }) {
  const active = categoryFilterCount(f)
  const [open, setOpen] = useState(active > 0)
  useEffect(() => { if (active > 0) setOpen(true) }, [active])
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-field border border-line">
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 font-medium">
        <span>{ar.search.category}</span>
        {active > 0 && <span className="inline-flex min-w-5 justify-center rounded-full bg-nile-dark px-1.5 text-xs font-semibold text-white dark:text-paper" aria-label={`${fmtNum(active)} فلتر شغّال`}>{fmtNum(active)}</span>}
      </summary>
      <div className="space-y-3 border-t border-line p-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={ar.search.by}>
            <select className="field" value={f.ownerType ?? ''} onChange={(e) => set({ ownerType: (e.target.value || undefined) as SearchFilters['ownerType'] })}>
              <option value="">{ar.common.all}</option>
              <option value="owner">{ar.search.byOwner}</option>
              <option value="broker">{ar.search.byBroker}</option>
            </select>
          </Field>
          <Field label={ar.search.audience}>
            <select className="field" value={f.audience ?? ''} onChange={(e) => set({ audience: (e.target.value || undefined) as SearchFilters['audience'] })}>
              <option value="">{ar.common.all}</option>
              <option value="families">{ar.search.audFamilies}</option>
              <option value="singles">{ar.search.audSingles}</option>
            </select>
          </Field>
          <Field label={ar.search.rent}>
            <select className="field" value={f.rentType ?? ''} onChange={(e) => set({ rentType: (e.target.value || undefined) as SearchFilters['rentType'] })}>
              <option value="">{ar.home.anyRent}</option>
              <option value="monthly">{ar.search.monthly}</option>
              <option value="daily">{ar.search.daily}</option>
            </select>
          </Field>
          <Field label={ar.search.depositLabel}>
            <select className="field" value={f.deposit ?? ''} onChange={(e) => set({ deposit: (e.target.value || undefined) as SearchFilters['deposit'] })}>
              <option value="">{ar.common.all}</option>
              <option value="none">{ar.search.depositNone}</option>
              <option value="held">{ar.search.depositHeld}</option>
            </select>
          </Field>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!f.verified} onChange={(e) => set({ verified: e.target.checked || undefined })} /> {ar.search.verifiedOnly}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!f.student} onChange={(e) => set({ student: e.target.checked || undefined })} /> {ar.search.student}</label>
      </div>
    </details>
  )
}
