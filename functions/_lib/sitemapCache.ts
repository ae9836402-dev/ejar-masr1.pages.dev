import type { Env } from './env'
import { siteUrl } from './env'

/**
 * The cached sitemap lives under ONE fixed address built from the configured site URL (not from whatever host the visitor typed), so that publishing an
 * article can drop it: otherwise a new article would stay out of sitemap.xml until the cached copy expired.
 */
export const sitemapRequest = (env: Env): Request => new Request(`${siteUrl(env)}/sitemap.xml`)

/** Drops the cached sitemap on this data center (the others expire within the cache time, one hour). Never throws. */
export async function purgeSitemap(env: Env): Promise<void> {
  if (typeof caches === 'undefined') return
  try { await caches.default.delete(sitemapRequest(env)) } catch { /* nothing cached, or no cache here */ }
}
