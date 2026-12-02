import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto'
import { bytesToB64url } from '../_lib/webpush'

/** A pretend phone: its own key pair and auth secret, the way pushManager.subscribe() produces them. */
export interface Phone { ecdh: ReturnType<typeof createECDH>; auth: Buffer; sub: { endpoint: string; keys: { p256dh: string; auth: string } } }
export function phone(endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString('hex')}`): Phone {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys()
  const auth = randomBytes(16)
  return { ecdh, auth, sub: { endpoint, keys: { p256dh: bytesToB64url(ecdh.getPublicKey()), auth: bytesToB64url(auth) } } }
}

/** What a phone does with a push body (RFC 8291/8188), written with node:crypto and independent of the sender's WebCrypto code. */
export function decryptPush(body: ArrayBuffer | Uint8Array, p: Phone): { title: string; body: string; url: string; tag: string } {
  const b = Buffer.from(body instanceof Uint8Array ? body : new Uint8Array(body))
  const salt = b.subarray(0, 16), idlen = b[20], asPublic = b.subarray(21, 21 + idlen), cipher = b.subarray(21 + idlen)
  const ikm = Buffer.from(hkdfSync('sha256', p.ecdh.computeSecret(asPublic), p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.ecdh.getPublicKey(), asPublic]), 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const d = createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(cipher.subarray(cipher.length - 16))
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()])
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'))
}

export function vapid() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string; y: string }
  return { VAPID_PUBLIC_KEY: bytesToB64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])), VAPID_PRIVATE_KEY: jwk.d }
}
