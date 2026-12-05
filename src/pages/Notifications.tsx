import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, startAfter, updateDoc, where, writeBatch, type QueryDocumentSnapshot } from 'firebase/firestore'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ar } from '../i18n/ar'
import { db } from '../lib/firebase'
import { fmtDate } from '../lib/format'
import { CATEGORY_LABEL, mapNotif, notifChanged, notifLink, type Notif, type NotifCategory } from '../lib/notif'
import { usePageMeta } from '../lib/seo'
import { Empty, ErrorBox, Spinner } from '../components/ui'
import { NotifPrefs } from '../components/NotifPrefs'
import { PushSettings } from '../components/PushSettings'

const PAGE = 30
type Filter = 'all' | 'unread' | NotifCategory
const FILTERS: Filter[] = ['all', 'unread', 'rentals', 'ads', 'favorites', 'search', 'invites', 'account']
const label = (f: Filter): string => (f === 'all' ? 'الكل' : f === 'unread' ? 'غير المقروء' : CATEGORY_LABEL[f])

/** /notifications: the whole inbox. Filter by kind, mark read, delete, and (below) phone notifications and what to receive. */
export default function Notifications() {
  usePageMeta({ title: 'الإشعارات', noindex: true })
  const { user } = useAuth()
  const toast = useToast()
  const [items, setItems] = useState<Notif[] | null>(null)
  const [last, setLast] = useState<QueryDocumentSnapshot | null>(null)
  const [more, setMore] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (append: boolean, from: QueryDocumentSnapshot | null) => {
    if (!user) return
    setErr(null)
    try {
      const base = collection(db, 'users', user.uid, 'notifications')
      const s = await getDocs(from && append ? query(base, orderBy('createdAt', 'desc'), startAfter(from), limit(PAGE)) : query(base, orderBy('createdAt', 'desc'), limit(PAGE)))
      const rows = s.docs.map((d) => mapNotif(d.id, d.data()))
      setItems((p) => (append ? [...(p ?? []), ...rows] : rows))
      setLast(s.docs[s.docs.length - 1] ?? null)
      setMore(s.docs.length === PAGE)
    } catch (e) { setErr(e) }
  }, [user])
  useEffect(() => { void load(false, null) }, [load])

  const shown = useMemo(() => (items ?? []).filter((n) => (filter === 'all' ? true : filter === 'unread' ? !n.read : n.category === filter)), [items, filter])
  const unreadLoaded = (items ?? []).filter((n) => !n.read).length

  async function markRead(n: Notif) {
    if (n.read) return
    await updateDoc(doc(db, 'users', user!.uid, 'notifications', n.id), { read: true }).catch(() => undefined)
    setItems((p) => p?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null); notifChanged()
  }
  async function remove(n: Notif) {
    try { await deleteDoc(doc(db, 'users', user!.uid, 'notifications', n.id)); setItems((p) => p?.filter((x) => x.id !== n.id) ?? null); notifChanged() } catch { toast.err(ar.errors.generic) }
  }
  /** Marks EVERY unread notification (not just the ones on screen): up to 450 per tap, one batch. */
  async function readAll() {
    setBusy(true)
    try {
      const s = await getDocs(query(collection(db, 'users', user!.uid, 'notifications'), where('read', '==', false), limit(450)))
      for (let i = 0; i < s.docs.length; i += 225) { const b = writeBatch(db); s.docs.slice(i, i + 225).forEach((d) => b.update(d.ref, { read: true })); await b.commit() }
      setItems((p) => p?.map((x) => ({ ...x, read: true })) ?? null); notifChanged()
      toast.ok(s.size ? 'اتحدّدت كلها كمقروءة' : 'مفيش إشعارات جديدة')
    } catch { toast.err(ar.errors.generic) } finally { setBusy(false) }
  }
  async function clearRead() {
    const rows = (items ?? []).filter((n) => n.read)
    if (!rows.length || !window.confirm(`مسح ${rows.length} إشعار مقروء؟`)) return
    setBusy(true)
    try {
      for (let i = 0; i < rows.length; i += 225) { const b = writeBatch(db); rows.slice(i, i + 225).forEach((n) => b.delete(doc(db, 'users', user!.uid, 'notifications', n.id))); await b.commit() }
      setItems((p) => p?.filter((x) => !x.read) ?? null); notifChanged()
    } catch { toast.err(ar.errors.generic) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl">الإشعارات</h1>
        <div className="flex flex-wrap gap-2 text-sm">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void readAll()}>تحديد الكل كمقروء</button>
          <button type="button" className="btn-ghost text-danger" disabled={busy || !(items ?? []).some((n) => n.read)} onClick={() => void clearRead()}>مسح المقروء</button>
        </div>
      </div>

      <div role="tablist" aria-label="تصنيف الإشعارات" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f} role="tab" type="button" aria-selected={filter === f} onClick={() => setFilter(f)} className={`btn !py-1.5 text-sm ${filter === f ? 'bg-nile-dark text-white dark:text-paper' : 'border border-line bg-surface'}`}>
            {label(f)}{f === 'unread' && unreadLoaded > 0 ? ` (${unreadLoaded})` : ''}
          </button>
        ))}
      </div>

      {err ? <ErrorBox error={err} onRetry={() => void load(false, null)} /> : items === null ? <Spinner /> : shown.length === 0 ? (
        <Empty title={items.length === 0 ? ar.account.notifEmpty : 'مفيش إشعارات في التصنيف ده.'} hint={items.length === 0 ? 'أي حاجة تخص عقودك وإعلاناتك ومفضلتك هتظهر هنا.' : more ? 'في إشعارات أقدم، اضغط «عرض الأقدم».' : undefined} />
      ) : (
        <ul className="space-y-3">
          {shown.map((n) => {
            const to = notifLink(n)
            return (
              <li key={n.id} className={`panel flex gap-3 p-4 ${n.read ? 'opacity-70' : 'border-nile'}`}>
                <span aria-hidden="true" className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-nile'}`} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{n.title}</p>
                  <p className="text-mute">{n.body}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute">
                    <span>{CATEGORY_LABEL[n.category]}</span><span>{fmtDate(n.createdAt)}</span>
                    {to && <Link className="text-nile underline" to={to} onClick={() => void markRead(n)}>فتح</Link>}
                    {!n.read && <button type="button" className="underline" onClick={() => void markRead(n)}>تحديد كمقروء</button>}
                    <button type="button" className="text-danger underline" onClick={() => void remove(n)}>{ar.common.delete}</button>
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {more && items && <div className="text-center"><button type="button" className="btn-ghost" onClick={() => void load(true, last)}>عرض الأقدم</button></div>}

      <PushSettings />
      <NotifPrefs />
    </div>
  )
}
