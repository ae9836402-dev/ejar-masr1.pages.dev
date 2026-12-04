import { createDecipheriv, createECDH, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, verify } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_PLAINTEXT, b64urlToBytes, bytesToB64url, encryptPayload, isAllowedEndpoint, sendWebPush, validKeys, vapidAuthorization } from './webpush'

/** A phone: its own P-256 key pair and 16-byte auth secret (what pushManager.subscribe() hands to the website). */
function phone() {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys()
  const auth = randomBytes(16)
  return { ecdh, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: bytesToB64url(ecdh.getPublicKey()), auth: bytesToB64url(auth) } }
}

/** The RECEIVING side of RFC 8291 / RFC 8188, written separately with node:crypto (not WebCrypto) so a misreading of the spec on the sending side cannot cancel out. */
function decrypt(body: Uint8Array, p: ReturnType<typeof phone>): string {
  const b = Buffer.from(body)
  const salt = b.subarray(0, 16)
  const rs = b.readUInt32BE(16)
  const idlen = b[20]
  const asPublic = b.subarray(21, 21 + idlen)
  const cipher = b.subarray(21 + idlen)
  expect(rs).toBe(4096)
  const secret = p.ecdh.computeSecret(asPublic)
  const ikm = Buffer.from(hkdfSync('sha256', secret, p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.ecdh.getPublicKey(), asPublic]), 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const d = createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(cipher.subarray(cipher.length - 16))
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()])
  let end = plain.length
  while (end > 0 && plain[end - 1] === 0) end--
  expect(plain[end - 1]).toBe(2) // the "last record" delimiter
  return plain.subarray(0, end - 1).toString('utf8')
}

function vapidKeys() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string; y: string }
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])
  return { publicKey: bytesToB64url(pub), privateKey: jwk.d, subject: 'https://site.test', jwk }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('encryptPayload (RFC 8291, aes128gcm)', () => {
  it('a phone that follows the spec can read exactly what we sent, Arabic included', async () => {
    const p = phone()
    for (const text of ['', 'x', 'تم استلام ٥٠٠٠ جنيه، الفلوس محجوزة في الموقع', JSON.stringify({ title: 'طلب إيجار جديد', body: 'a'.repeat(1500), url: '/account' }), 'z'.repeat(MAX_PLAINTEXT)]) {
      const body = await encryptPayload(p.sub, new TextEncoder().encode(text))
      expect(decrypt(body, p)).toBe(text)
    }
  })
  it('writes the RFC 8188 header: 16-byte salt, record size 4096, key id = our 65-byte uncompressed public key', async () => {
    const body = await encryptPayload(phone().sub, new TextEncoder().encode('hi'))
    expect(Buffer.from(body).readUInt32BE(16)).toBe(4096)
    expect(body[20]).toBe(65)
    expect(body[21]).toBe(4)
    expect(body.length).toBe(16 + 4 + 1 + 65 + 2 + 1 + 16) // header + (data + delimiter) + GCM tag
  })
  it('is different every time (fresh salt and fresh sender key), and only the intended phone can open it', async () => {
    const p = phone(), other = phone()
    const a = await encryptPayload(p.sub, new TextEncoder().encode('same')), b = await encryptPayload(p.sub, new TextEncoder().encode('same'))
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
    expect(() => decrypt(a, { ...other, sub: p.sub } as ReturnType<typeof phone>)).toThrow()
    expect(() => decrypt(a, { ...p, auth: randomBytes(16) })).toThrow() // a wrong auth secret fails the integrity check
  })
  it('refuses a message that does not fit in one record', async () => {
    await expect(encryptPayload(phone().sub, new Uint8Array(MAX_PLAINTEXT + 1))).rejects.toThrow()
  })
})

describe('vapidAuthorization (RFC 8292)', () => {
  it('is a valid ES256 token for the push service origin, good for under a day, that the public key verifies', async () => {
    const v = vapidKeys()
    const now = 1_800_000_000
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/xyz', v, now)
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header)
    expect(m).not.toBeNull()
    const [, h, c, s, k] = m!
    expect(k).toBe(v.publicKey)
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' })
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString())
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: now + 12 * 3600, sub: 'https://site.test' })
    const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: v.jwk.x, y: v.jwk.y }, format: 'jwk' })
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true)
    expect(Buffer.from(s, 'base64url')).toHaveLength(64)
  })
})

describe('what a subscription is allowed to be', () => {
  it.each([
    ['https://fcm.googleapis.com/fcm/send/abc', true], ['https://updates.push.services.mozilla.com/wpush/v2/abc', true], ['https://web.push.apple.com/QAbc', true],
    ['https://wns2-par02p.notify.windows.com/w/?token=x', true], ['https://android.googleapis.com/gcm/send/x', true],
    ['http://fcm.googleapis.com/fcm/send/abc', false], ['https://evil.com/fcm.googleapis.com', false], ['https://fcm.googleapis.com.evil.com/x', false],
    ['https://evilfcm.googleapis.com.evil.io/x', false], ['https://notfcm.googleapis.com/x', false], ['https://user:pw@fcm.googleapis.com/x', false], ['https://fcm.googleapis.com:8443/x', false],
    ['https://127.0.0.1/x', false], ['https://localhost/x', false], ['https://169.254.169.254/latest', false], ['javascript:alert(1)', false], ['', false], [null, false], [5, false], [`https://fcm.googleapis.com/${'a'.repeat(1000)}`, false],
  ])('endpoint %j -> %s', (endpoint, ok) => { expect(isAllowedEndpoint(endpoint)).toBe(ok) })
  it('accepts a real-looking 65-byte key with a 16-byte secret and nothing else', () => {
    const p = phone()
    expect(validKeys(p.sub.p256dh, p.sub.auth)).toBe(true)
    expect(validKeys(p.sub.p256dh, bytesToB64url(randomBytes(15)))).toBe(false)
    expect(validKeys(p.sub.p256dh, bytesToB64url(randomBytes(17)))).toBe(false)
    expect(validKeys(bytesToB64url(randomBytes(64)), p.sub.auth)).toBe(false)
    expect(validKeys(bytesToB64url(Buffer.concat([Buffer.from([3]), randomBytes(64)])), p.sub.auth)).toBe(false) // compressed/other point formats
    for (const bad of [null, undefined, 5, '', '***', 'a'.repeat(200)]) expect(validKeys(bad, p.sub.auth)).toBe(false)
  })
  it('base64url survives a round trip', () => { for (let n = 0; n < 70; n++) { const b = randomBytes(n); expect(Buffer.from(b64urlToBytes(bytesToB64url(b))).equals(b)).toBe(true) } })
})

describe('sendWebPush', () => {
  const v = vapidKeys()
  const stubFetch = (res: Response | Error) => { const calls: { url: string; init: RequestInit }[] = []; vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); if (res instanceof Error) throw res; return res }); return calls }
  it('sends the encrypted body with the VAPID, encoding and TTL headers, and reports success on 201', async () => {
    const p = phone(); const calls = stubFetch(new Response(null, { status: 201 }))
    expect(await sendWebPush(p.sub, { title: 'مرحبا' }, v)).toBe('sent')
    expect(calls).toHaveLength(1)
    const h = calls[0].init.headers as Record<string, string>
    expect(calls[0].url).toBe(p.sub.endpoint)
    expect(h.Authorization).toMatch(/^vapid t=.+, k=/); expect(h['Content-Encoding']).toBe('aes128gcm'); expect(h.TTL).toBe('86400'); expect(h['Content-Type']).toBe('application/octet-stream')
    expect(JSON.parse(decrypt(new Uint8Array(calls[0].init.body as ArrayBuffer), p))).toEqual({ title: 'مرحبا' })
  })
  it('404 and 410 mean the person removed the app: "gone"; other answers and network errors are just "failed"; it never throws', async () => {
    const p = phone()
    stubFetch(new Response(null, { status: 410 })); expect(await sendWebPush(p.sub, {}, v)).toBe('gone')
    stubFetch(new Response(null, { status: 404 })); expect(await sendWebPush(p.sub, {}, v)).toBe('gone')
    stubFetch(new Response(null, { status: 500 })); expect(await sendWebPush(p.sub, {}, v)).toBe('failed')
    stubFetch(new Response(null, { status: 429 })); expect(await sendWebPush(p.sub, {}, v)).toBe('failed')
    stubFetch(new Error('network down')); expect(await sendWebPush(p.sub, {}, v)).toBe('failed')
    stubFetch(new Response(null, { status: 201 })); expect(await sendWebPush({ ...p.sub, p256dh: 'not-a-key' }, {}, v)).toBe('failed')
    expect(await sendWebPush(p.sub, {}, { ...v, privateKey: 'broken' })).toBe('failed')
  })
})
