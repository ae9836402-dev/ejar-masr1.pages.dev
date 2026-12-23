import { memo } from 'react'
import { Link } from 'react-router-dom'
import { ar } from '../i18n/ar'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { fmtPrice } from '../lib/format'
import { images } from '../lib/images'
import { toggleCompare, useCompareIds } from '../lib/compare'
import type { Unit } from '../lib/types'
import { isFeaturedUnit, showVerified } from '../lib/promo'
import { Badge } from './ui'

/** Long result lists (after several "load more"): the browser skips drawing cards that are far off screen (the cheap cousin of list virtualization; `auto` remembers the real height once seen). */
const OFFSCREEN_SKIP = { contentVisibility: 'auto', containIntrinsicSize: 'auto 430px' } as const

/** memo: when the list page re-renders for something else ("loading more", a toast) the cards whose unit did not change are not drawn again. */
export const UnitCard = memo(function UnitCard({ unit }: { unit: Unit }) {
  const { user, favorites, toggleFavorite } = useAuth()
  const toast = useToast()
  const compare = useCompareIds()
  const fav = favorites.has(unit.id)
  const cover = unit.images[0]
  return (
    <article className="panel overflow-hidden" style={OFFSCREEN_SKIP}>
      <Link to={`/unit/${unit.id}`} className="block">
        <div className="aspect-[4/3] bg-line/50">
          {cover && <img src={images.url(cover, { w: 320, h: 240 })} srcSet={`${images.url(cover, { w: 320, h: 240 })} 320w, ${images.url(cover, { w: 480, h: 360 })} 480w, ${images.url(cover, { w: 640, h: 480 })} 640w`} sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw" alt={unit.title} loading="lazy" width={480} height={360} className="h-full w-full object-cover" />}
        </div>
      </Link>
      <div className="space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {isFeaturedUnit(unit) && <Badge tone="sand">⭐ مميز</Badge>}
          <Badge tone="nile">{unit.typeName}</Badge>
          {unit.ownerType === 'broker' && <Badge tone="sand">{ar.unit.broker}</Badge>}
          {showVerified(unit) && <Badge tone="sand">{ar.unit.verified}</Badge>}
        </div>
        <h3 className="line-clamp-2 text-base font-semibold"><Link to={`/unit/${unit.id}`}>{unit.title}</Link></h3>
        <p className="text-lg font-bold text-nile">{fmtPrice(unit.price, unit.rentType)}</p>
        <p className="text-sm text-mute">{unit.governorateName} — {unit.areaName}</p>
        <p className="text-sm text-mute">{unit.rooms} {ar.unit.rooms} · {unit.bathrooms} {ar.unit.baths} · {unit.area} {ar.unit.size}</p>
        <div className="flex gap-2 pt-1">
          <button
            type="button" className="btn-ghost !px-3 !py-1.5 text-sm" aria-pressed={fav}
            onClick={() => { if (!user) { toast.err(ar.auth.loginRequired); return } toggleFavorite(unit.id).catch(() => toast.err(ar.errors.generic)) }}
          >{fav ? '♥' : '♡'} <span className="sr-only">{fav ? ar.unit.unfavorite : ar.unit.favorite}</span></button>
          <button
            type="button" className="btn-ghost !px-3 !py-1.5 text-sm" aria-pressed={compare.includes(unit.id)}
            onClick={() => { const r = toggleCompare(unit.id); if (r === 'full') toast.err(ar.compare.max); else toast.ok(r === 'added' ? ar.unit.addedCompare : ar.unit.removedCompare) }}
          >
            {compare.includes(unit.id) ? `✕ ${ar.unit.removeCompare}` : ar.unit.compare}
          </button>
        </div>
      </div>
    </article>
  )
})
