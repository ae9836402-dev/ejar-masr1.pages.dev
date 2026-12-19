/** Pure helpers shared by the Pages Functions and the browser app (no environment, no network). */

async function sha1Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Cloudinary signature: sorted "k=v" pairs joined by "&", secret appended, SHA-1 hex. */
export async function cloudinarySignature(params: Record<string, string | number>, secret: string): Promise<string> {
  const str = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&')
  return sha1Hex(str + secret)
}

/** YYYY-MM-DD in Africa/Cairo, used as the daily quota bucket. */
export function cairoDayKey(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export const isValidDocId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9]{10,40}$/.test(s)

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export const safeJsonLd = (o: unknown): string => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')

export function isExpiredDate(d: unknown, now: Date = new Date()): boolean {
  return d instanceof Date && d.getTime() <= now.getTime()
}

/**
 * An image id is "cloudName:publicId" as written by our own uploader. Listings are written straight to the database by their owners, so the stored
 * ids are NOT trusted: only this exact shape is turned into a URL (no `..` segments, no `?`/`#`, no other characters), so a crafted id can never
 * point somewhere other than an ordinary image path on Cloudinary.
 */
const IMAGE_ID = /^[A-Za-z0-9_-]{2,60}:[A-Za-z0-9_\-./:]{1,200}$/
export const isValidImageId = (id: unknown): id is string => typeof id === 'string' && IMAGE_ID.test(id) && !id.slice(id.indexOf(':') + 1).split('/').some((seg) => seg === '..' || seg === '.')
/** What a malformed id turns into: an address that is always a 404 on Cloudinary (a broken-image icon, never someone else's picture). */
export const NO_IMAGE_URL = 'https://res.cloudinary.com/invalid/image/upload/missing'

export function cloudinaryUrl(id: string, w = 1200, h = 630): string {
  if (!isValidImageId(id)) return NO_IMAGE_URL
  const [cloud, ...rest] = id.split(':')
  return `https://res.cloudinary.com/${cloud}/image/upload/f_auto,q_auto,w_${w},h_${h},c_fill/${rest.join(':')}`
}

/** Photo addresses for a list of stored ids (at most `max`): ids that are not in our own shape are DROPPED, so a page or a sitemap never lists a picture that cannot load. */
export function cloudinaryUrls(ids: unknown, max = 5, w = 1200, h = 630): string[] {
  return Array.isArray(ids) ? ids.filter(isValidImageId).slice(0, max).map((id) => cloudinaryUrl(id, w, h)) : []
}
