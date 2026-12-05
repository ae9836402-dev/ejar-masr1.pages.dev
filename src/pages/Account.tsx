import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { collection, deleteDoc, doc, getDocs, updateDoc } from 'firebase/firestore'
import { ar } from '../i18n/ar'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { db } from '../lib/firebase'
import { usePageMeta } from '../lib/seo'
import { getUnits } from '../lib/units'
import type { AccountType, Unit } from '../lib/types'
import { UnitCard } from '../components/UnitCard'
import { Empty, ErrorBox, Field, Spinner } from '../components/ui'
import { PayoutForm } from '../components/PayoutForm'
import { IdVerification } from '../components/IdVerification'
import { rt } from '../i18n/rent'

type Tab = 'favorites' | 'saved' | 'notifications' | 'profile' | 'identity' | 'payout'
const TABS: Tab[] = ['favorites', 'saved', 'notifications', 'profile', 'identity', 'payout']
/** A phone notification opens /account?tab=notifications (or identity): land on that tab. Anything else is ignored. */
const initialTab = (): Tab => TABS.find((t) => t === new URLSearchParams(window.location.search).get('tab')) ?? 'favorites'
interface Saved { id: string; query: string }

export default function Account() {
  usePageMeta({ title: ar.account.title, noindex: true })
  const { user, profile, favorites, refreshProfile } = useAuth()
  const toast = useToast()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [favUnits, setFavUnits] = useState<Unit[] | null>(null)
  const [saved, setSaved] = useState<Saved[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [name, setName] = useState(profile?.displayName ?? '')
  const [type, setType] = useState<AccountType>(profile?.accountType ?? 'owner')

  const load = useCallback(async () => {
    if (!user) return
    setErr(null)
    try {
      if (tab === 'favorites') setFavUnits(await getUnits([...favorites]))
      if (tab === 'saved') {
        const s = await getDocs(collection(db, 'users', user.uid, 'savedSearches'))
        setSaved(s.docs.map((d) => ({ id: d.id, query: String(d.data().query ?? '') })))
      }
    } catch (e) { setErr(e) }
  }, [tab, user, favorites])

  useEffect(() => { void load() }, [load])

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    try {
      await updateDoc(doc(db, 'users', user.uid), { displayName: name.trim().slice(0, 60), accountType: type })
      await refreshProfile()
      toast.ok(ar.account.profileSaved)
    } catch { toast.err(ar.errors.generic) }
  }

  if (tab === 'notifications') return <Navigate to="/notifications" replace /> // the inbox has its own page now (phone notifications and preferences live there too)

  const tabs: [Tab, string][] = [['favorites', ar.account.favorites], ['saved', ar.account.saved], ['notifications', ar.account.notifications], ['profile', ar.account.profile], ['identity', 'توثيق الهوية'], ['payout', rt.payoutTab]]

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="font-display text-3xl">{ar.account.title}</h1>
      <div role="tablist" className="mt-5 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)} className={`btn ${tab === k ? 'bg-nile-dark text-white dark:text-paper' : 'border border-line bg-surface'}`}>{label}</button>
        ))}
      </div>
      <div className="mt-6">
        {err ? <ErrorBox error={err} onRetry={() => void load()} /> : (
          <>
            {tab === 'favorites' && (favUnits === null ? <Spinner /> : favUnits.length === 0 ? <Empty title={ar.account.favEmpty} /> : (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{favUnits.map((u) => <UnitCard key={u.id} unit={u} />)}</div>
            ))}
            {tab === 'saved' && (saved === null ? <Spinner /> : saved.length === 0 ? <Empty title={ar.account.savedEmpty} /> : (
              <ul className="space-y-3">
                {saved.map((s) => (
                  <li key={s.id} className="panel flex items-center justify-between gap-3 p-4">
                    <Link className="text-nile underline" to={`/search?${s.query}`}>{ar.account.open}</Link>
                    <code className="truncate text-xs text-mute" dir="ltr">{s.query || '(all)'}</code>
                    <button type="button" className="text-danger underline" onClick={() => { deleteDoc(doc(db, 'users', user!.uid, 'savedSearches', s.id)).then(() => setSaved((p) => p?.filter((x) => x.id !== s.id) ?? null)).catch(() => toast.err(ar.errors.generic)) }}>{ar.common.delete}</button>
                  </li>
                ))}
              </ul>
            ))}
            {tab === 'payout' && <PayoutForm />}
            {tab === 'identity' && <IdVerification />}
            {tab === 'profile' && (
              <form className="panel max-w-md space-y-4 p-5" onSubmit={(e) => void saveProfile(e)}>
                <Field label={ar.auth.name}><input className="field" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
                <Field label={ar.account.accountType}>
                  <select className="field" value={type} onChange={(e) => setType(e.target.value as AccountType)}>
                    <option value="owner">{ar.auth.typeOwner}</option>
                    <option value="broker">{ar.auth.typeBroker}</option>
                  </select>
                </Field>
                <button className="btn-primary" type="submit">{ar.account.saveProfile}</button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  )
}
