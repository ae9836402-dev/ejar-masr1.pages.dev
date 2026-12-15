/**
 * Web Push from a Cloudflare Worker, with nothing but WebCrypto (no libraries):
 *  - RFC 8291 "Message Encryption for Web Push" + RFC 8188 (aes128gcm): the message is encrypted for the one device, so the push service
 *    (Google, Apple, Mozilla, Microsoft) can carry it but never read it;
 *  - RFC 8292 VAPID: our server proves who it is with an ES256 token, so only we can send to a device that subscribed to our site.
 * Pure of Firestore: everything here is deterministic given its inputs (tested against an independent decryptor).
 */

export interface PushSubscriptionKeys { endpoint: string; p256dh: string; auth: string }

const enc = new TextEncoder()

export function b64urlToBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')
  const bin = atob(b)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
export function bytesToB64url(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer

/**
 * Push services we accept subscriptions from. A subscription's endpoint is a URL our server will POST to, so an attacker must not be able to
 * register an arbitrary address. (Chrome/Edge/Opera/Brave/Samsung: Google FCM; Firefox: Mozilla; Safari and iPhone home-screen apps: Apple; Edge: Windows.)
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']
export function isAllowedEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false
  let u: URL
  try { u = new URL(endpoint) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const h = u.hostname.toLowerCase()
  return PUSH_HOSTS.some((p) => h === p || h.endsWith(`.${p}`))
}

/** The device's public key (65 bytes, uncompressed P-256) and its 16-byte auth secret, in the shape browsers give them. */
export function validKeys(p256dh: unknown, auth: unknown): p256dh is string {
  try {
    if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 120 || auth.length > 40) return false
    const k = b64urlToBytes(p256dh), a = b64urlToBytes(auth)
    return k.length === 65 && k[0] === 4 && a.length === 16
  } catch { return false }
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, bytes * 8))
}

/** Largest plaintext one record can carry (4096-byte record - 16-byte tag - 1 delimiter byte). We send a single record. */
export const MAX_PLAINTEXT = 4096 - 16 - 1

/**
 * Cloudflare's type definitions and the browser/Node ones disagree on three WebCrypto signatures (generateKey's return, exportKey('raw')'s return, and the
 * `public` property of the ECDH parameters, which their types spell `$public` while the runtime wants `public`). These helpers state what the runtime really
 * does, so the same code type-checks against either set of definitions.
 */
const newEcdhPair = async (): Promise<CryptoKeyPair> => (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
const exportRaw = async (key: CryptoKey): Promise<Uint8Array> => new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer)
const ecdhBits = async (theirs: CryptoKey, mine: CryptoKey): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0], mine, 256))

/** RFC 8291 encryption of `plaintext` for one device. Returns the complete request body (aes128gcm header + ciphertext). */
export async function encryptPayload(sub: Pick<PushSubscriptionKeys, 'p256dh' | 'auth'>, plaintext: Uint8Array, opts: { salt?: Uint8Array; senderKeys?: CryptoKeyPair } = {}): Promise<Uint8Array> {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error('push payload too large')
  const uaPublic = b64urlToBytes(sub.p256dh)
  const authSecret = b64urlToBytes(sub.auth)
  const sender = opts.senderKeys ?? (await newEcdhPair())
  const asPublic = await exportRaw(sender.publicKey)
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = await ecdhBits(uaKey, sender.privateKey)

  // RFC 8291 3.4: IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" 0x00 ua_public as_public, 32)
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32)
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16))
  // RFC 8188 2.2/2.3: content-encryption key and nonce from the salt
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)
  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt'])
  // One record: data, then the 0x02 delimiter that marks "last record".
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(concat(plaintext, new Uint8Array([2])))))

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, 4096, false) // record size
  header[20] = asPublic.length // key id length (65)
  header.set(asPublic, 21) // key id = our ephemeral public key
  return concat(header, cipher)
}

/** RFC 8292 token: audience = the push service's origin, valid 12 hours, signed ES256 (WebCrypto returns the raw r||s that JWT wants). */
export async function vapidAuthorization(endpoint: string, vapid: { publicKey: string; privateKey: string; subject: string }, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = b64urlToBytes(vapid.publicKey)
  const jwk = { kty: 'EC', crv: 'P-256', x: bytesToB64url(pub.slice(1, 33)), y: bytesToB64url(pub.slice(33, 65)), d: vapid.privateKey, ext: true }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const part = (o: unknown) => bytesToB64url(enc.encode(JSON.stringify(o)))
  const signingInput = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: vapid.subject })}`
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput)))
  return `vapid t=${signingInput}.${bytesToB64url(sig)}, k=${vapid.publicKey}`
}

export type PushResult = 'sent' | 'gone' | 'failed'

/**
 * Sends one message to one device. 'gone' (HTTP 404/410) means the person removed the app or revoked permission: the caller must forget the subscription.
 * Never throws: a push is a courtesy on top of the in-app notification, so any problem is just 'failed'.
 */
export async function sendWebPush(sub: PushSubscriptionKeys, message: unknown, vapid: { publicKey: string; privateKey: string; subject: string }, ttlSec = 86_400): Promise<PushResult> {
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(message)))
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 5000)
    try {
      const res = await fetch(sub.endpoint, {
        method: 'POST', signal: ctl.signal, body: buf(body), redirect: 'manual', // never follow a redirect: the host allow-list above applies to the address we were given, not to wherever it might point
        headers: { Authorization: await vapidAuthorization(sub.endpoint, vapid), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttlSec), Urgency: 'normal' },
      })
      if (res.status === 404 || res.status === 410) return 'gone'
      return res.status >= 200 && res.status < 300 ? 'sent' : 'failed'
    } finally { clearTimeout(timer) }
  } catch { return 'failed' }
}
