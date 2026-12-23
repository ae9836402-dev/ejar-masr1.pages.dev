import { ar } from '../i18n/ar'

/** The grey tone of every placeholder block (a bit stronger than the card border, so it shows on the cream page and in dark mode). */
const BONE = 'animate-pulse bg-line/70'

/** A grey placeholder shaped like a UnitCard (image, badges, title, price, details). Shown while listings load, so the page does not jump when they arrive. */
export function UnitCardSkeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`panel overflow-hidden ${className}`} aria-hidden="true">
      <div className={`aspect-[4/3] ${BONE}`} />
      <div className="space-y-2 p-4">
        <div className={`h-5 w-24 rounded-full ${BONE}`} />
        <div className={`h-5 w-4/5 rounded ${BONE}`} />
        <div className={`h-6 w-1/3 rounded ${BONE}`} />
        <div className={`h-4 w-1/2 rounded ${BONE}`} />
        <div className={`h-4 w-2/3 rounded ${BONE}`} />
      </div>
    </div>
  )
}

/**
 * A grid of UnitCardSkeleton with the same column classes as the real list, plus a screen-reader-only "loading" status.
 * On a phone (one column) only the first two are drawn: six stacked placeholders would push the whole page down for nothing.
 */
export function UnitGridSkeleton({ count = 6, className = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3' }: { count?: number; className?: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{ar.common.loading}</span>
      <div className={className}>{Array.from({ length: count }, (_, i) => <UnitCardSkeleton key={i} className={i >= 2 ? 'hidden sm:block' : ''} />)}</div>
    </div>
  )
}

/** The unit page while it loads: a big photo on one side, title / price / facts on the other (same two-column grid as the real page). */
export function UnitDetailSkeleton() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8" role="status" aria-busy="true">
      <span className="sr-only">{ar.common.loading}</span>
      <div className="grid gap-8 lg:grid-cols-5" aria-hidden="true">
        <div className="lg:col-span-3">
          <div className="panel overflow-hidden"><div className={`aspect-[4/3] ${BONE}`} /></div>
          <div className="mt-3 grid max-w-sm grid-cols-4 gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className={`h-16 rounded ${BONE}`} />)}</div>
        </div>
        <div className="space-y-3 lg:col-span-2">
          <div className={`h-6 w-28 rounded-full ${BONE}`} />
          <div className={`h-8 w-4/5 rounded ${BONE}`} />
          <div className={`h-8 w-2/5 rounded ${BONE}`} />
          <div className={`h-4 w-3/5 rounded ${BONE}`} />
          <div className={`h-4 w-1/2 rounded ${BONE}`} />
          <div className={`mt-4 h-12 w-full rounded-field ${BONE}`} />
        </div>
      </div>
    </div>
  )
}

/** Rows for the owner's own list (Dashboard) while it loads. */
export function RowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div role="status" aria-busy="true" className="space-y-3">
      <span className="sr-only">{ar.common.loading}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="panel flex items-center gap-4 p-4" aria-hidden="true">
          <div className={`h-16 w-24 shrink-0 rounded ${BONE}`} />
          <div className="flex-1 space-y-2"><div className={`h-5 w-2/3 rounded ${BONE}`} /><div className={`h-4 w-1/3 rounded ${BONE}`} /></div>
        </div>
      ))}
    </div>
  )
}
