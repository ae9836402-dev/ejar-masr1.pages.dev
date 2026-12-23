import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { collection, deleteDoc, doc, getDoc, getDocs, query, updateDoc, where, writeBatch } from '../lib/firestore'
import { ar } from '../i18n/ar'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { db } from '../lib/firebase'
import { fmtDate, fmtNum, fmtPrice, isExpired } from '../lib/format'
import { usePageMeta } from '../lib/seo'
import { ownerUnits } from '../lib/units'
import type { Unit, UnitStatus } from '../lib/types'
import { Badge, Empty, ErrorBox } from '../components/ui'
import { RowsSkeleton } from '../components/UnitSkeleton'
import { OwnerLeases } from '../components/OwnerLeases'
import { OwnerOverview } from '../components/OwnerOverview'
import { rt } from '../i18n/rent'
import { adLimit, isFeaturedUnit } from '../lib/promo'
import { loadPromoSettings } from '../lib/promoStore'
import { fmtYmd, loadRentals, type RentalsData } from '../lib/rentals'

interface Stats { views: number; reveals: number }

export default function Dashboard() {
  usePageMeta({ title: ar.dash.title, noindex: true })
  const { user, profile, banned } = useAuth()
  const toast = useToast()
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [stats, setStats] = useState<Record<string, Stats>>({})
  const [err, setErr] = useState<unknown>(null)
  const [rentals, setRentals] = useState<RentalsData>({ leases: [], payments: {} })
  const [hasPayout, setHasPayout] = useState(true)

  const load = useCallback(async () => {
    if (!user) return
    setErr(null)
    try {
      // Everything the page needs starts at once. The statistics come in ONE query (all of this owner's unitStats documents), not one request per ad.
      const statsReq = getDocs(query(collection(db, 'unitStats'), where('ownerId', '==', user.uid))).catch(() => null)
      const rentalsReq = loadRentals(user.uid, 'ownerId').catch(() => ({ leases: [], payments: {} }) as RentalsData)
      const payoutReq = getDoc(doc(db, 'users', user.uid, 'payout', 'main')).catch(() => null)
      const list = await ownerUnits(user.uid)
      setUnits(list) // the list shows as soon as it is here; the rest fills in behind it
      const statSnap = await statsReq
      const byId: Record<string, Stats> = Object.fromEntries(list.map((u) => [u.id, { views: 0, reveals: 0 }])) // an ad with no statistics document yet counts 0
      statSnap?.forEach((d) => { byId[d.id] = { views: Number(d.data().views ?? 0), reveals: Number(d.data().reveals ?? 0) } })
      setStats(byId)
      setRentals(await rentalsReq)
      setHasPayout((await payoutReq)?.exists() ?? true)
    } catch (e) { setErr(e) }
  }, [user])
  useEffect(() => { void load() }, [load])

  async function setStatus(u: Unit, status: UnitStatus) {
    try {
      // Putting an ad back on show counts against the plan's limit exactly like publishing a new one (the server also hides any excess each day, see docs/PROMO.md).
      if (status === 'active' && u.status !== 'active' && profile?.role !== 'admin') {
        const cap = adLimit(profile, await loadPromoSettings())
        const live = (units ?? []).filter((x) => x.status === 'active' && !isExpired(x.expiresAt)).length
        if (cap > 0 && live >= cap) { toast.err(`وصلت للحد الأقصى (${cap} إعلانات نشطة). اشترك في باقة سمسار عشان تعرض أكتر، أو أخفِ إعلان تاني الأول.`); return }
      }
      await updateDoc(doc(db, 'units', u.id), { status })
      setUnits((p) => p?.map((x) => (x.id === u.id ? { ...x, status } : x)) ?? null)
    } catch { toast.err(ar.errors.generic) }
  }
  async function remove(u: Unit) {
    if (!window.confirm(ar.dash.confirmDelete)) return
    try {
      const b = writeBatch(db)
      b.delete(doc(db, 'contacts', u.id))
      b.delete(doc(db, 'units', u.id))
      await b.commit()
      setUnits((p) => p?.filter((x) => x.id !== u.id) ?? null)
    } catch {
      // The batch fails when the ad never had a contact document (the rule cannot read a missing one). Delete the ad alone, and the contact separately if there is one,
      // so a phone number is never left behind with no ad.
      try {
        await deleteDoc(doc(db, 'units', u.id))
        await deleteDoc(doc(db, 'contacts', u.id)).catch(() => undefined)
        setUnits((p) => p?.filter((x) => x.id !== u.id) ?? null)
      } catch { toast.err(ar.errors.generic) }
    }
  }

  const statusLabel = (u: Unit) => u.status === 'active' ? ar.dash.active : u.status === 'hidden' ? ar.dash.hidden : u.status === 'rented' ? ar.dash.rented : ar.dash.removed

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl">{ar.dash.title}</h1>
        <Link to="/dashboard/new" className="btn-primary" aria-disabled={banned}>{ar.dash.add}</Link>
      </div>
      {units && <div className="mt-6"><OwnerOverview units={units} data={rentals} /></div>}
      <OwnerLeases data={rentals} hasPayout={hasPayout} reload={load} />
      <p className="mt-2 text-xs text-mute">{ar.dash.statsNote}</p>
      <div className="mt-6">
        {err ? <ErrorBox error={err} onRetry={() => void load()} /> : units === null ? <RowsSkeleton /> : units.length === 0 ? (
          <Empty title={ar.dash.empty} action={<Link to="/dashboard/new" className="btn-primary">{ar.dash.add}</Link>} />
        ) : (
          <ul className="space-y-3">
            {units.map((u) => {
              const s = stats[u.id]
              const expired = isExpired(u.expiresAt)
              const locked = !!u.lockedUntil && u.lockedUntil.getTime() > Date.now()
              const lease = rentals.leases.find((l) => l.unitId === u.id && l.status === 'active')
              return (
                <li key={u.id} className="panel flex flex-col gap-3 p-4 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <Link to={`/unit/${u.id}`} className="font-semibold hover:text-nile">{u.title}</Link>
                    <p className="text-sm text-mute">{fmtPrice(u.price, u.rentType)} · {u.governorateName} — {u.areaName}</p>
                    <p className="mt-1 flex flex-wrap gap-2 text-xs">
                      <Badge tone={u.status === 'active' && !expired ? 'nile' : 'plain'}>{expired ? ar.dash.expired : statusLabel(u)}</Badge>
                      {isFeaturedUnit(u) && u.featuredUntil && <Badge tone="sand">⭐ مميز حتى {fmtDate(u.featuredUntil)}</Badge>}
                      {u.hiddenByAdmin && <Badge tone="sand">{ar.dash.hiddenByAdmin}</Badge>}
                      {u.rentedUntil && u.status === 'rented' && <Badge tone="sand">{rt.rentedUntil} {fmtYmd(u.rentedUntil)}</Badge>}
                      <span className="text-mute">{u.expiresAt ? `${ar.dash.validUntil} ${fmtDate(u.expiresAt)}` : ar.dash.noExpiry}</span>
                    </p>
                    {locked && <p className="mt-1 text-xs text-mute">{rt.lockedNote} {rt.backOn}{lease ? ` · ${rt.tenantLabel}: ${lease.tenantName}` : ''}</p>}
                  </div>
                  <dl className="flex gap-5 text-sm">
                    <div><dt className="text-mute">{ar.dash.views}</dt><dd className="font-medium">{s ? fmtNum(s.views) : '—'}</dd></div>
                    <div><dt className="text-mute">{ar.dash.reveals}</dt><dd className="font-medium">{s ? fmtNum(s.reveals) : '—'}</dd></div>
                  </dl>
                  <div className="flex flex-wrap gap-2 text-sm">
                    <Link className="btn-ghost !py-1.5" to={`/dashboard/units/${u.id}/edit`}>{ar.common.edit}</Link>
                    {u.status === 'active' && !expired && <Link className="btn-ghost !py-1.5" to={`/plans?unit=${u.id}`}>{isFeaturedUnit(u) ? '⭐ جدّد التمييز' : '⭐ ميّز الإعلان'}</Link>}
                    {!locked && u.status === 'active' && <button type="button" className="btn-ghost !py-1.5" onClick={() => void setStatus(u, 'hidden')}>{ar.dash.hide}</button>}
                    {!locked && u.status === 'hidden' && !u.hiddenByAdmin && <button type="button" className="btn-ghost !py-1.5" onClick={() => void setStatus(u, 'active')}>{ar.dash.show}</button>}
                    {!locked && u.status !== 'rented' && u.status !== 'removed' && <button type="button" className="btn-ghost !py-1.5" onClick={() => void setStatus(u, 'rented')}>{ar.dash.markRented}</button>}
                    {!locked && u.status === 'rented' && !u.hiddenByAdmin && <button type="button" className="btn-ghost !py-1.5" onClick={() => void setStatus(u, 'active')}>{ar.dash.markActive}</button>}
                    {!locked && <button type="button" className="btn-ghost !py-1.5 text-danger" onClick={() => void remove(u)}>{ar.common.delete}</button>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
