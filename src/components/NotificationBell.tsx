import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { collection, doc, getDocs, limit, orderBy, query, updateDoc, writeBatch } from 'firebase/firestore'
import { useAuth } from '../contexts/AuthContext'
import { db } from '../lib/firebase'
import { fmtDate, fmtNum } from '../lib/format'
import { mapNotif, notifChanged, notifLink, useUnreadCount, type Notif } from '../lib/notif'

/** The bell in the header: the unread number, and a quick list of the latest notifications (8 reads, only when opened). */
export function NotificationBell() {
  const { user } = useAuth()
  const unread = useUnreadCount(user?.uid)
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Notif[] | null>(null)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (!user) return
    setFailed(false)
    try {
      const s = await getDocs(query(collection(db, 'users', user.uid, 'notifications'), orderBy('createdAt', 'desc'), limit(8)))
      setItems(s.docs.map((d) => mapNotif(d.id, d.data())))
    } catch { setFailed(true) }
  }, [user])

  useEffect(() => { if (open) void load() }, [open, load])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!user) return null

  async function tap(n: Notif) {
    setOpen(false)
    if (!n.read) { await updateDoc(doc(db, 'users', user!.uid, 'notifications', n.id), { read: true }).catch(() => undefined); notifChanged() }
    const to = notifLink(n)
    nav(to ?? '/notifications')
  }
  async function readAll() {
    const unreadItems = (items ?? []).filter((n) => !n.read)
    if (!unreadItems.length) return
    try {
      const b = writeBatch(db)
      unreadItems.forEach((n) => b.update(doc(db, 'users', user!.uid, 'notifications', n.id), { read: true }))
      await b.commit()
      setItems((p) => p?.map((x) => ({ ...x, read: true })) ?? null)
      notifChanged()
    } catch { /* the full page offers the same action with an error message */ }
  }

  return (
    <div ref={box} className="relative">
      <button type="button" className="btn-ghost relative !px-2.5" aria-label={unread > 0 ? `الإشعارات، ${fmtNum(unread)} جديد` : 'الإشعارات'} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread > 0 && <span className="absolute -top-0.5 -end-0.5 inline-flex min-w-5 justify-center rounded-full bg-danger px-1.5 text-xs font-semibold text-white dark:text-paper">{unread > 99 ? '99+' : fmtNum(unread)}</span>}
      </button>
      {open && (
        <div role="menu" className="panel absolute end-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] p-2 shadow-lg">
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="font-semibold">الإشعارات</p>
            <button type="button" className="text-xs text-nile underline disabled:opacity-40" disabled={!items?.some((n) => !n.read)} onClick={() => void readAll()}>تحديد الكل كمقروء</button>
          </div>
          {failed ? <p className="px-2 py-3 text-sm text-danger">ماقدرناش نحمّل الإشعارات دلوقتي.</p>
            : items === null ? <p className="px-2 py-3 text-sm text-mute">بنحمّل…</p>
            : items.length === 0 ? <p className="px-2 py-3 text-sm text-mute">مفيش إشعارات.</p> : (
              <ul className="max-h-80 divide-y divide-line overflow-y-auto">
                {items.map((n) => (
                  <li key={n.id}>
                    <button type="button" role="menuitem" className={`flex w-full items-start gap-2 rounded-field px-2 py-2.5 text-start hover:bg-line/60 ${n.read ? 'opacity-70' : ''}`} onClick={() => void tap(n)}>
                      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-nile'}`} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{n.title}</span>
                        <span className="line-clamp-2 block text-xs text-mute">{n.body}</span>
                        <span className="block text-xs text-mute">{fmtDate(n.createdAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          <Link to="/notifications" className="mt-1 block rounded-field px-2 py-2 text-center text-sm text-nile hover:bg-line/60" onClick={() => setOpen(false)}>عرض كل الإشعارات</Link>
        </div>
      )}
    </div>
  )
}
