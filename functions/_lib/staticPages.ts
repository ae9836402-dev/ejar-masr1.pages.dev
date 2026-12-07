import locationsRaw from '../../src/data/locations.json'
import { ar } from '../../src/i18n/ar'
import { BRAND } from '../../src/lib/brand'
import { slugify } from '../../src/lib/slug'
import type { Env } from './env'
import { renderShell } from './pages'
import { bodyHtml } from './seoBody'

export type StaticKey = 'about' | 'terms' | 'privacy' | 'safety' | 'contact'

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`)

/**
 * /about /terms /privacy /safety /contact, served with their OWN title, description, canonical and text in the HTML.
 * Before this, these addresses returned the bare app shell: the homepage's title and description, no canonical, and the real text only after JavaScript ran,
 * so a crawler's first look was five copies of the homepage. The wording is the React page's own (src/pages/StaticPage.tsx), so what Google reads and what visitors see agree.
 */
export function renderStaticPage(key: StaticKey, request: Request, env: Env): Promise<Response> {
  const p = ar.static[key]
  const paragraphs = [...p.body]
  if (key === 'contact' && ar.contactEmail) paragraphs.push(ar.contactEmail)
  return renderShell(request, env, {
    title: `${p.title} | ${BRAND}`,
    description: clip(p.body.slice(0, 2).join(' ') || p.title, 160), // two paragraphs: the first alone can be a single short sentence (e.g. the terms page)
    path: `/${key}`,
    bodyHtml: bodyHtml({ h1: p.title, paragraphs }),
    cacheControl: 'public, max-age=300, s-maxage=3600',
  })
}

interface Loc { governorates: { name: string; nameEn: string }[] }
const govs = (locationsRaw as Loc).governorates.map((g) => ({ name: g.name, slug: slugify(g.nameEn) }))

/** /search: its own title and description, and plain links into every governorate page (the results themselves need JavaScript, so the crawler gets a way in instead of an empty page). */
export function renderSearchPage(request: Request, env: Env): Promise<Response> {
  return renderShell(request, env, {
    title: `${ar.search.title} | ${BRAND}`,
    description: ar.search.description,
    path: '/search', // every filtered address (/search?gov=...) names the plain page as its canonical
    bodyHtml: bodyHtml({
      h1: ar.search.title,
      paragraphs: [ar.search.description],
      sections: [{ h2: ar.home.popular, links: govs.map((g) => ({ href: `/rent/${g.slug}`, text: ar.landing.titleGov(g.name) })) }],
    }),
    cacheControl: 'public, max-age=300, s-maxage=1800',
  })
}
