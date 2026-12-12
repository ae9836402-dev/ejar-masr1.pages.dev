/**
 * Phone notifications in the browser (Web Push). One device = one subscription, owned by the member who turned it on.
 * The server decides who gets what; this file only subscribes / unsubscribes this device and keeps it linked to the right member.
 *
 * Shared phones: the subscription is tied to the member who enabled it (stored on the device in OWNER_KEY). When somebody ELSE signs in on that
 * device, the old link is removed first, so the previous person's notifications can never show up on the next person's screen.
 */
import { apiPost } from './api'
import { decideOnLogin } from './pushDecision'

const OWNER_KEY = 'ejar_push_uid'

export const pushSupported = (): boolean => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const isIos = (): boolean => typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
export const isInstalledApp = (): boolean => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as { standalone?: boolean }).standalone === true)

const store = {
  get: (): string | null => { try { return localStorage.getItem(OWNER_KEY) } catch { return null } },
  set: (v: string) => { try { localStorage.setItem(OWNER_KEY, v) } catch { /* storage blocked */ } },
  clear: () => { try { localStorage.removeItem(OWNER_KEY) } catch { /* storage blocked */ } },
}

function keyToBytes(b64url: string): Uint8Array {
  const b = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=')
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0))
}
const sameKey = (sub: PushSubscription, publicKey: string): boolean => {
  const k = sub.options?.applicationServerKey
  if (!k) return false
  const have = new Uint8Array(k as ArrayBuffer), want = keyToBytes(publicKey)
  return have.length === want.length && have.every((v, i) => v === want[i])
}

export interface PushConfig { enabled: boolean; publicKey: string | null; devices: number }
export const pushConfig = (): Promise<PushConfig> => apiPost<PushConfig>('/api/push', { action: 'config' })

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return reg ? reg.pushManager.getSubscription() : null
}

/** Tells the server about this device's subscription (the same call is made on enable and on re-link at sign-in). */
const registerWithServer = (sub: PushSubscription): Promise<unknown> =>
  apiPost('/api/push', { action: 'subscribe', subscription: sub.toJSON(), ua: navigator.userAgent.slice(0, 120) })

/** Best effort: the server forgets the device, then the browser drops the subscription. A failure of either must not stop the other. */
async function dropSubscription(sub: PushSubscription): Promise<void> {
  await apiPost('/api/push', { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}

/** Is THIS device currently receiving this member's notifications? */
export async function isSubscribedHere(uid: string): Promise<boolean> {
  try { return store.get() === uid && Notification.permission === 'granted' && (await currentSubscription()) !== null } catch { return false }
}

export type EnableResult = 'ok' | 'denied' | 'unsupported' | 'off' | 'error'

/**
 * Turns notifications on for this device. MUST be called straight from a tap: browsers (Safari above all) only show the permission question
 * when it is asked inside the tap, so the permission is requested BEFORE any network call.
 */
export async function enablePush(uid: string, publicKey: string): Promise<EnableResult> {
  if (!pushSupported()) return 'unsupported'
  try {
    const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
    if (perm !== 'granted') return 'denied'
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (sub && !sameKey(sub, publicKey)) { await sub.unsubscribe(); sub = null } // subscribed under an older key: start again
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) as BufferSource })
    await registerWithServer(sub)
    store.set(uid)
    return 'ok'
  } catch { return 'error' }
}

/** Turns notifications off for this device (the server forgets it and the browser drops the subscription). */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription().catch(() => null)
  store.clear()
  if (!sub) return
  await dropSubscription(sub)
}

/** Sign-out: the server stops sending to this device at once. The browser keeps its subscription, so signing back in as the SAME member re-links it by itself. */
export async function detachForSignOut(): Promise<void> {
  try {
    if (!store.get()) return
    const sub = await currentSubscription()
    if (sub) await Promise.race([apiPost('/api/push', { action: 'unsubscribe', endpoint: sub.endpoint }), new Promise((r) => setTimeout(r, 3000))])
  } catch { /* signing out must never be blocked by this */ }
}

/** Run when a member is signed in: re-link this device for the member who enabled it, and cut it loose from anybody else. */
export async function syncOnLogin(uid: string): Promise<void> {
  try {
    const sub = await currentSubscription()
    const action = decideOnLogin({ deviceOwner: store.get(), uid, hasSubscription: sub !== null, permission: typeof Notification === 'undefined' ? 'denied' : Notification.permission })
    if (!sub || action === 'none') { if (store.get() === uid) store.clear(); return }
    if (action === 'release') {
      await dropSubscription(sub)
      store.clear()
    } else if (action === 'forget') store.clear()
    else await registerWithServer(sub)
  } catch { /* offline: next time */ }
}

export const sendTestPush = (): Promise<{ ok: boolean; devices: number; sent: number }> => apiPost('/api/push', { action: 'test' })
