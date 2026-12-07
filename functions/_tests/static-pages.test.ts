// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ar } from '../../src/i18n/ar'
import { BRAND } from '../../src/lib/brand'
import { onRequestGet as about } from '../about'
import { onRequestGet as contact } from '../contact'
import { onRequestGet as home } from '../index'
import { onRequestGet as privacy } from '../privacy'
import { onRequestGet as safety } from '../safety'
import { onRequestGet as search } from '../search'
import { onRequestGet as terms } from '../terms'
import { siteUrl } from '../_lib/env'
import { escapeHtml } from '../_lib/logic'
import { call, useWorld } from './harness'
import { FakeHTMLRewriter } from './htmlRewriter'

vi.mock('../_lib/google', () => import('./fakeGoogle'))

const w = useWorld()
// Same setup as seo.test.ts: HTMLRewriter only exists in the Cloudflare runtime, so the tests install the project's stand-in (and an in-memory edge cache for the home page).
beforeEach(() => {
  const s = new Map<string, { res: Response; until: number }>()
  vi.stubGlobal('caches', { default: {
    match: async (r: Request) => { const e = s.get(r.url); return e && e.until > Date.now() ? e.res.clone() : undefined },
    put: async (r: Request, x: Response) => { s.set(r.url, { res: x, until: Date.now() + Number(/max-age=(\d+)/.exec(x.headers.get('Cache-Control') ?? '')?.[1] ?? 0) * 1000 }) },
    delete: async (r: Request) => s.delete(r.url),
  } })
  vi.stubGlobal('HTMLRewriter', FakeHTMLRewriter)
})
afterEach(() => { vi.unstubAllGlobals() })
const get = (h: Parameters<typeof call>[0], path: string, query = '') => call(h, w.env, { method: 'GET', path, query })
const head = (html: string, re: RegExp): string => re.exec(html)?.[1] ?? ''
const title = (html: string) => head(html, /<title>([^<]*)<\/title>/)
const description = (html: string) => head(html, /<meta name="description" content="([^"]*)"/)
const pages = [['about', about], ['terms', terms], ['privacy', privacy], ['safety', safety], ['contact', contact]] as const

describe('the static pages are served with their own head and text (not the homepage shell)', () => {
  for (const [key, handler] of pages) {
    it(`/${key}: own title, description, canonical, robots, heading and first paragraph in the HTML`, async () => {
      const p = ar.static[key]
      const r = await get(handler, `/${key}`)
      expect(r.status).toBe(200)
      expect(r.res.headers.get('content-type')).toContain('text/html')
      expect(title(r.text)).toBe(`${p.title} | ${BRAND}`)
      expect(description(r.text).length).toBeGreaterThan(20)
      expect(description(r.text).length).toBeLessThanOrEqual(160)
      expect(r.text).toContain(`<link rel="canonical" href="${siteUrl(w.env)}/${key}" />`)
      expect(r.text).toContain('content="index,follow,max-image-preview:large"')
      expect(r.text).toContain(`<h1>${escapeHtml(p.title)}</h1>`)
      expect(r.text).toContain(escapeHtml(p.body[0]))
    })
  }
  it('no two of them (or the homepage) share a title or a description: they are different pages to a crawler', async () => {
    const all = [await get(home, '/'), ...(await Promise.all(pages.map(([k, h]) => get(h, `/${k}`)))), await get(search, '/search')]
    const titles = all.map((r) => title(r.text)), descs = all.map((r) => description(r.text))
    expect(new Set(titles).size).toBe(all.length)
    expect(new Set(descs).size).toBe(all.length)
  })
  it('/search: own title and description, links into every governorate, and ONE canonical for every filtered address', async () => {
    const plain = await get(search, '/search')
    const filtered = await get(search, '/search', '?gov=cairo&sort=newest')
    for (const r of [plain, filtered]) {
      expect(r.status).toBe(200)
      expect(title(r.text)).toBe(`${ar.search.title} | ${BRAND}`)
      expect(r.text).toContain(`<link rel="canonical" href="${siteUrl(w.env)}/search" />`)
      expect(r.text).toContain('href="/rent/cairo"')
      expect(r.text).toContain('href="/rent/giza"')
    }
  })
})

describe('every page the static sitemap lists is routed to a Function (so it gets its own head)', () => {
  const routes = JSON.parse(readFileSync('public/_routes.json', 'utf8')) as { include: string[] }
  it('_routes.json includes the six new routes', () => {
    for (const r of ['/about', '/terms', '/privacy', '/safety', '/contact', '/search']) expect(routes.include).toContain(r)
  })
  it('public/sitemap-pages.xml has no page that would still be served as the bare app shell', () => {
    const xml = readFileSync('public/sitemap-pages.xml', 'utf8')
    const paths = [...xml.matchAll(/<loc>https:\/\/[^/<]+(\/[^<]*)<\/loc>/g)].map((m) => m[1])
    expect(paths.length).toBeGreaterThan(5)
    for (const p of paths) expect(routes.include, `${p} is in the sitemap but not routed to a Function`).toContain(p)
  })
})
