import { useCallback, useEffect, useState } from 'react'
import { Timestamp, collection, doc, getCountFromServer, getDoc, query, setDoc, where, type DocumentData } from 'firebase/firestore'
import { db } from './firebase'
import { categoryOf, MUTABLE, type NotifCategory } from '../../functions/_lib/notifCategory'
import type { AppNotification } from './types'

export { CATEGORY_LABEL, MUTABLE, categoryOf, type NotifCategory } from '../../functions/_lib/notifCategory'

export interface Notif extends AppNotification { category: NotifCategory }

export function mapNotif(id: string, x: DocumentData): Notif {
  const type = (typeof x.type === 'string' ? x.type : 'system') as AppNotification['type']
  return {
    id, type, title: String(x.title ?? ''), body: String(x.body ?? ''), unitId: typeof x.unitId === 'string' ? x.unitId : null, read: x.read === true,
    createdAt: x.createdAt instanceof Timestamp ? x.createdAt.toDate() : null, category: categoryOf(id, String(x.type ?? '')),
  }
}

/** Where a notification leads when tapped. Same rules as the phone notification (functions/_lib/push.ts), so both open the same page. */
export function notifLink(n: Pick<Notif, 'id' | 'unitId' | 'category'>): string | null {
  if (/^ref_[^_]+_(join|won|gift)$/.test(n.id)) return '/invite'
  if (/^(lease|pay|dep|ref|mov|rem)_/.test(n.id)) return '/rentals'
  if (n.id.startsWith('promo_')) return '/plans'
  if (n.id.startsWith('idv_')) return '/account?tab=identity'
  if (n.id.startsWith('adm_user')) return '/account'
  if (n.id.startsWith('exp_') || n.id.startsWith('lim_') || n.id.startsWith('adm_unit') || n.id.startsWith('adm_duration')) return '/dashboard'
  if (n.unitId) return `/unit/${n.unitId}`
  return null
}

/** Tells every mounted bell that the unread number may have changed (after reading, deleting, or when something new arrives). */
const EVT = 'ejar:notif-changed'
export const notifChanged = (): void => { window.dispatchEvent(new Event(EVT)) }

/** The red number on the bell. One cheap count query (about one read), refreshed when the tab comes back to the front, every few minutes while it stays open, and after any change. Also sets the badge on the installed app's icon where the browser supports it. */
export function useUnreadCount(uid: string | undefined): number {
  const [n, setN] = useState(0)
  const refresh = useCallback(async () => {
    if (!uid) { setN(0); return }
    try {
      const c = (await getCountFromServer(query(collection(db, 'users', uid, 'notifications'), where('read', '==', false)))).data().count
      setN(c)
      const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
      if (c > 0) void nav.setAppBadge?.(c).catch(() => undefined); else void nav.clearAppBadge?.().catch(() => undefined)
    } catch { /* offline or quota: keep the last number */ }
  }, [uid])
  useEffect(() => {
    void refresh()
    let last = Date.now()
    const soon = () => { if (document.visibilityState === 'visible' && Date.now() - last > 60_000) { last = Date.now(); void refresh() } }
    const again = () => { last = Date.now(); void refresh() }
    document.addEventListener('visibilitychange', soon)
    window.addEventListener(EVT, again)
    const t = window.setInterval(soon, 120_000)
    return () => { document.removeEventListener('visibilitychange', soon); window.removeEventListener(EVT, again); window.clearInterval(t) }
  }, [refresh])
  return n
}

const prefsRef = (uid: string) => doc(db, 'users', uid, 'prefs', 'notifications')

/** Kinds this person turned off. Missing document = everything on. */
export async function loadMuted(uid: string): Promise<NotifCategory[]> {
  const off = (await getDoc(prefsRef(uid))).data()?.off
  return Array.isArray(off) ? (off as unknown[]).filter((x): x is NotifCategory => MUTABLE.includes(x as NotifCategory)) : []
}
/** True when this person switched that kind off. A failed read counts as "not muted" (the notice is only an in-site convenience). */
export async function isMuted(uid: string, c: NotifCategory): Promise<boolean> {
  try { return (await loadMuted(uid)).includes(c) } catch { return false }
}
export async function saveMuted(uid: string, off: NotifCategory[]): Promise<void> {
  await setDoc(prefsRef(uid), { off: off.filter((x) => MUTABLE.includes(x)) })
}
