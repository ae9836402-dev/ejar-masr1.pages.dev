import { DEFAULT_SETTINGS } from '../src/lib/defaultSettings'
import type { Env } from './_lib/env'
import { siteUrl } from './_lib/env'
import { getDocument, runQuery } from './_lib/firestore'
import { loadDirectory } from './_lib/articleStore'
import { getSnapshot, type WireDoc } from './_lib/listings'
import { cloudinaryUrls, escapeHtml, isExpiredDate } from './_lib/logic'
import { GOVS, changedAt } from './_lib/seo'
import { sitemapRequest } from './_lib/sitemapCache'
import { fromWire } from './_lib/wire'

const STATIC = ['/', '/search', '/features', '/about', '/terms', '/privacy', '/safety', '/contact']
interface Entry { loc: string; lastmod?: string; images?: string[] }

/**
 * /sitemap.xml - only pages that deserve to be indexed: the static pages, every unit that is live, and a governorate / governorate+type page ONLY
 * once it has at least one listing (empty ones are noindex, see rent/[[path]].ts). Built from the shared listings snapshot, so it costs about one read
 * instead of the 500 it used to. Cached 6 h.
 */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const cache = caches.default
  const hit = await cache.match(sitemapRequest(env)) // one fixed key, so publishing an article can drop it (see sitemapCache.ts)
  if (hit) return hit
  const base = siteUrl(env)
  const entries: Entry[] = STATIC.map((p) => ({ loc: `${base}${p}` }))
  let complete = true // false when a part could not be read: such a sitemap is served, but only cached briefly (see below)
  try { // blog: the index plus every published article (a failure here must never take the rest of the sitemap down)
    const published = (await loadDirectory(env)).entries.filter((e) => e.status === 'published')
    if (published.length) {
      entries.push({ loc: `${base}/blog`, lastmod: new Date(Math.max(...published.map((e) => e.updatedAt))).toISOString().slice(0, 10) })
      for (const e of published) entries.push({ loc: `${base}/blog/${encodeURIComponent(e.slug)}`, lastmod: new Date(e.updatedAt).toISOString().slice(0, 10), images: e.cover ? cloudinaryUrls([e.cover]) : [] })
    }
  } catch { complete = false /* no articles yet, or the database is unavailable */ }
  let types = DEFAULT_SETTINGS.unitTypes.map((t) => t.id)
  try {
    const s = await getDocument(env, 'settings/app')
    if (Array.isArray(s?.data.unitTypes) && s.data.unitTypes.length) types = (s.data.unitTypes as { id: string }[]).map((t) => t.id)
  } catch { complete = false /* defaults */ }

  try {
    const snap = await getSnapshot(env)
    let units: WireDoc[] = snap.units
    if (snap.truncated) { // more than the snapshot holds: read the newest 500 directly
      const rows = await runQuery(env, { collection: 'units', where: [{ field: 'status', op: 'EQUAL', value: 'active' }], orderBy: { field: 'createdAt', dir: 'DESCENDING' }, limit: 500 })
      units = rows.map((r) => ({ id: r.id, data: JSON.parse(JSON.stringify(r.data)) as Record<string, unknown> }))
    }
    const live = units.filter((u) => !isExpiredDate(fromWire(u.data.expiresAt)))
    // One pass over the listings (not one filtered-and-sorted pass per governorate and per type, ~270 of them): this runs on a Worker that is stopped after
    // 10 ms of CPU on Cloudflare's free plan, and a sitemap that does not answer is what Search Console reports as "Couldn't fetch".
    const newest = new Map<string, number>() // "gov" and "gov|type" -> when the newest live listing there last changed
    const note = (key: string, at: number) => { if ((newest.get(key) ?? -1) < at) newest.set(key, at) }
    for (const u of live) {
      const gov = u.data.governorateId
      if (typeof gov !== 'string') continue
      const at = changedAt(u)
      note(gov, at)
      if (typeof u.data.typeId === 'string') note(`${gov}|${u.data.typeId}`, at)
    }
    const day = (at: number | undefined): string | undefined => (at ? new Date(at).toISOString().slice(0, 10) : undefined)
    for (const g of GOVS) {
      if (!newest.has(g.id) && !snap.truncated) continue
      entries.push({ loc: `${base}/rent/${g.slug}`, lastmod: day(newest.get(g.id)) })
      for (const t of types) if (newest.has(`${g.id}|${t}`) || snap.truncated) entries.push({ loc: `${base}/rent/${g.slug}/${t}`, lastmod: day(newest.get(`${g.id}|${t}`)) })
    }
    for (const u of live) {
      const changed = changedAt(u)
      const imgs = cloudinaryUrls(u.data.images) // only real photo addresses: a damaged id is skipped, never listed as a broken image
      entries.push({ loc: `${base}/unit/${u.id}`, lastmod: changed ? new Date(changed).toISOString().slice(0, 10) : undefined, images: imgs })
    }
  } catch { complete = false /* still serve the static part if Firestore quota is exhausted */ }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${entries
    .map((u) => `<url><loc>${escapeHtml(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}${(u.images ?? []).map((i) => `<image:image><image:loc>${escapeHtml(i)}</image:loc></image:image>`).join('')}</url>`).join('\n')}\n</urlset>`
  // A sitemap that is missing its listings (the database was briefly unavailable) must NOT stay cached for an hour: Google would keep seeing a site that "lost" its pages.
  const res = new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': complete ? 'public, max-age=600, s-maxage=3600' : 'public, max-age=60, s-maxage=120' } })
  await cache.put(sitemapRequest(env), res.clone())
  return res
}
