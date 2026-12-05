import { setDoc, doc, serverTimestamp } from 'firebase/firestore'
import { db } from './firebase'
import { isExpired } from './format'
import { loadMuted } from './notif'
import { getUnit } from './units'

const EVERY_MS = 6 * 3600 * 1000
const MAX_UNITS = 20
interface Snap { p: number; s: string; x: boolean }

const read = <T,>(k: string, fallback: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : fallback } catch { return fallback } }
const write = (k: string, v: unknown): void => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode: the check just repeats */ } }

/**
 * In-site notifications about ads in the member's favourites: price dropped, rented or no longer available, deleted.
 * Runs when the site is opened (at most every 6 hours, at most 20 ads = 20 reads) and compares with what this browser saw last time, so the first run only
 * remembers. The server cannot do this for everybody on the free plan (finding who saved an ad needs a read per member), so it lives here.
 * A notification has a fixed id per event: seen from two devices, the second write is refused by the rules and nothing is duplicated.
 */
export async function checkFavorites(uid: string, favoriteIds: string[]): Promise<void> {
  const tKey = `ejar:fav-check:${uid}`, sKey = `ejar:fav-snap:${uid}`
  if (!favoriteIds.length || Date.now() - read<number>(tKey, 0) < EVERY_MS) return
  write(tKey, Date.now())
  if ((await loadMuted(uid).catch(() => [])).includes('favorites')) return
  const before = read<Record<string, Snap>>(sKey, {})
  const after: Record<string, Snap> = {}
  const notify = (key: string, title: string, body: string, unitId: string) =>
    setDoc(doc(db, 'users', uid, 'notifications', key), { type: 'favorite', title, body, unitId, read: false, createdAt: serverTimestamp() }).catch(() => undefined)

  for (const id of favoriteIds.slice(0, MAX_UNITS)) {
    let u
    try { u = await getUnit(id) } catch { if (before[id]) after[id] = before[id]; continue } // offline or quota: keep what we knew
    const prev = before[id]
    if (!u) { if (prev) await notify(`fav_del_${id}`, 'وحدة من مفضلتك اتحذفت', 'الإعلان اللي كان في مفضلتك مبقاش موجود.', id); continue }
    const gone = u.status !== 'active' || isExpired(u.expiresAt)
    after[id] = { p: u.price, s: u.status, x: gone }
    if (!prev) continue
    if (u.price < prev.p) await notify(`fav_price_${id}_${u.price}`, 'سعر وحدة في مفضلتك نزل', `${u.title}: من ${prev.p} لـ ${u.price} جنيه.`, id)
    if (gone && !prev.x) await notify(`fav_gone_${id}_${u.status}`, u.status === 'rented' ? 'وحدة من مفضلتك اتأجرت' : 'وحدة من مفضلتك مبقتش متاحة', `${u.title} مبقتش معروضة دلوقتي.`, id)
  }
  write(sKey, after)
}
