// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequestPost as indexPing } from '../api/index-ping'
import { GOVS } from '../_lib/seo'
import { resetSystemCache } from '../_lib/systemSettings'
import { ADMIN, OTHER, OWNER, as, call, makeEnv, seedUnit, seedUser, useWorld } from './harness'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
const CAIRO = GOVS.find((g) => g.slug === 'cairo')!
const ID = 'unitPing000001'
const KEY = 'abcdef1234567890'
const sent: { url: string; body: { host: string; key: string; keyLocation: string; urlList: string[] } }[] = []

function ready(over: Record<string, unknown> = {}, key: string | null = KEY) {
  sent.length = 0; resetSystemCache()
  seedUser(w.db, OWNER); seedUser(w.db, OTHER); seedUser(w.db, ADMIN, { role: 'admin' })
  seedUnit(w.db, { id: ID, governorateId: CAIRO.id, typeId: 'apartment', ...over })
  w.db.external = (url, init) => { if (url.includes('bing.com/indexnow')) { sent.push({ url, body: JSON.parse(String(init?.body)) }); return new Response(null, { status: 200 }) } return new Response('{}') }
  return makeEnv({ INDEXNOW_KEY: key ?? undefined })
}
const ping = (env: ReturnType<typeof makeEnv>, uid: string | null, body: Record<string, unknown> = { unitId: ID }) => call(indexPing, env, { token: uid ? as(uid) : undefined, body })

describe('POST /api/index-ping', () => {
  it('announces the new ad and the governorate pages that list it (to Bing and the engines that follow it), on this site only', async () => {
    const r = await ping(ready(), OWNER)
    expect(r.json).toEqual({ ok: true, status: 200 })
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toEqual({ host: 'site.test', key: KEY, keyLocation: 'https://site.test/indexnow-key.txt', urlList: [`https://site.test/unit/${ID}`, 'https://site.test/rent/cairo', 'https://site.test/rent/cairo/apartment'] })
  })

  it('works with the key typed in the admin panel too (no Cloudflare variable needed)', async () => {
    const env = ready({}, null)
    w.db.seed('settings/system', { indexNowKey: 'panelkey12345678' })
    const r = await ping(env, OWNER)
    expect(r.json.status).toBe(200)
    expect(sent[0].body.key).toBe('panelkey12345678')
  })

  it('does nothing (and says so) without a key', async () => {
    const r = await ping(ready({}, null), OWNER)
    expect(r.json).toEqual({ ok: true, status: null }); expect(sent).toHaveLength(0)
  })

  it('only announces ads that are really public: not hidden, rented, hidden by an admin or expired', async () => {
    for (const over of [{ status: 'hidden' }, { status: 'rented' }, { hiddenByAdmin: true }, { expiresAt: new Date(Date.now() - 86_400_000) }]) {
      const env = ready(over); const r = await ping(env, OWNER)
      expect(r.json).toEqual({ ok: true, status: null }); expect(sent).toHaveLength(0)
    }
  })

  it('a member can only announce their own ads; an admin can announce any', async () => {
    const env = ready()
    expect((await ping(env, OTHER)).status).toBe(404); expect(sent).toHaveLength(0)
    expect((await ping(env, ADMIN)).json.status).toBe(200); expect(sent).toHaveLength(1)
  })

  it('refuses a malformed or unknown ad id and a visitor who is not signed in', async () => {
    const env = ready()
    for (const unitId of [undefined, '', 'x', '../../etc', 'a'.repeat(60), 5, `${ID}/../x`]) expect((await ping(env, OWNER, { unitId })).status).toBe(400)
    expect((await ping(env, OWNER, { unitId: 'doesNotExist01' })).status).toBe(404)
    expect((await ping(env, null)).status).toBe(401)
    expect(sent).toHaveLength(0)
  })

  it('an IndexNow outage never turns into an error for the member', async () => {
    const env = ready()
    w.db.external = () => new Response('busy', { status: 429 })
    const r = await ping(env, OWNER)
    expect(r.status).toBe(200); expect(r.json).toEqual({ ok: true, status: 429 })
    w.db.external = () => { throw new Error('network down') }
    const r2 = await ping(env, OWNER)
    expect(r2.status).toBe(200); expect(r2.json.status).toBeNull()
  })

  it('a listing without a known governorate announces just its own page', async () => {
    await ping(ready({ governorateId: 'nowhere', typeId: undefined }), OWNER)
    expect(sent[0].body.urlList).toEqual([`https://site.test/unit/${ID}`])
  })
})
