/**
 * Free stock photos for articles, from Pexels (a free key from pexels.com/api; the Pexels licence allows free use, and its API terms ask for a visible
 * credit, which every article prints under the picture and in its structured data).
 *
 * A chosen photo is COPIED into our own Cloudinary account, so an article never depends on Pexels being up and no visitor's browser talks to a third party.
 * Everything here fails soft: no key, a slow answer or an error simply means "no stock photos"; it must never fail an article.
 */
import type { ArticleImage } from './articleText'
import type { Env } from './env'
import { cloudinarySignature } from './logic'
import { GOVS } from './seo'

export interface StockHit { id: number; thumb: string; full: string; width: number; height: number; photographer: string; pageUrl: string }

/** Only these shapes are ever accepted from the API answer: the picture must live on Pexels' image host and the credit link on Pexels itself. */
const PEXELS_IMG = /^https:\/\/images\.pexels\.com\/photos\/\d+\/[A-Za-z0-9_.\-%]+(\?[A-Za-z0-9=&_.\-%]*)?$/
const PEXELS_PAGE = /^https:\/\/www\.pexels\.com\/photo\/[A-Za-z0-9_\-%/]+$/
const MIN_WIDTH = 1000

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>"]/g, '').trim().slice(0, max) : '')

/** One photo object of the API answer -> a StockHit, or null when anything about it is off (wrong host, too small, portrait...). */
export function toHit(v: unknown): StockHit | null {
  const p = (v ?? {}) as Record<string, unknown>
  const src = (p.src ?? {}) as Record<string, unknown>
  const full = typeof src.large2x === 'string' ? src.large2x : typeof src.large === 'string' ? src.large : ''
  const thumb = typeof src.medium === 'string' ? src.medium : full
  if (typeof p.id !== 'number' || !Number.isInteger(p.id) || p.id <= 0) return null
  if (!PEXELS_IMG.test(full) || !PEXELS_IMG.test(thumb)) return null
  if (typeof p.url !== 'string' || !PEXELS_PAGE.test(p.url)) return null
  const width = Number(p.width), height = Number(p.height)
  if (!(width >= MIN_WIDTH) || !(height > 0) || height > width) return null // landscape and big enough for a 1200 px cover
  return { id: p.id, thumb, full, width, height, photographer: str(p.photographer, 60) || 'Pexels', pageUrl: p.url }
}

type Fetcher = typeof fetch

export async function searchPexels(env: Env, query: string, perPage = 15, fetcher: Fetcher = fetch): Promise<StockHit[]> {
  const key = env.PEXELS_API_KEY
  const q = query.trim().slice(0, 100)
  if (!key || !q) return []
  try {
    const res = await fetcher(`https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=${Math.min(Math.max(perPage, 1), 40)}&orientation=landscape&size=large`, { headers: { Authorization: key }, signal: AbortSignal.timeout(6000) })
    if (!res.ok) return []
    const j = (await res.json()) as { photos?: unknown }
    return (Array.isArray(j.photos) ? j.photos : []).flatMap((p) => { const h = toHit(p); return h ? [h] : [] })
  } catch { return [] }
}

export async function getPexelsPhoto(env: Env, id: number, fetcher: Fetcher = fetch): Promise<StockHit | null> {
  if (!env.PEXELS_API_KEY || !Number.isInteger(id) || id <= 0) return null
  try {
    const res = await fetcher(`https://api.pexels.com/v1/photos/${id}`, { headers: { Authorization: env.PEXELS_API_KEY }, signal: AbortSignal.timeout(6000) })
    return res.ok ? toHit(await res.json()) : null
  } catch { return null }
}

/** Copies the photo into our Cloudinary (signed upload by address) and returns our image id ("cloud:public_id"), or null. Safe to repeat: the same photo keeps one id. */
export async function importToCloudinary(env: Env, hit: StockHit, fetcher: Fetcher = fetch): Promise<string | null> {
  const cloud = env.CLOUDINARY_CLOUD_NAME, apiKey = env.CLOUDINARY_API_KEY, secret = env.CLOUDINARY_API_SECRET
  if (!cloud || !apiKey || !secret || !PEXELS_IMG.test(hit.full)) return null
  try {
    const publicId = `articles/pexels-${hit.id}`
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = await cloudinarySignature({ overwrite: 'false', public_id: publicId, timestamp }, secret)
    const fd = new FormData()
    fd.set('file', hit.full); fd.set('api_key', apiKey); fd.set('timestamp', String(timestamp)); fd.set('public_id', publicId); fd.set('overwrite', 'false'); fd.set('signature', signature)
    const res = await fetcher(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/upload`, { method: 'POST', body: fd, signal: AbortSignal.timeout(20000) })
    if (!res.ok) return null
    const j = (await res.json()) as { public_id?: unknown }
    return typeof j.public_id === 'string' && /^[A-Za-z0-9_\-./]{1,200}$/.test(j.public_id) ? `${cloud}:${j.public_id}` : null
  } catch { return null }
}

export const creditFor = (hit: StockHit): { credit: string; creditUrl: string } => ({ credit: `صورة بواسطة ${hit.photographer} على Pexels`, creditUrl: hit.pageUrl })

// ---------- what to search for ----------
/** What a picture shows, in Arabic: the honest alt text of a stock photo (it is a stand-in for the topic, so we describe the picture, not the listing). */
const KIND_AR = {
  living: 'غرفة معيشة داخل شقة', building: 'مبنى سكني', bedroom: 'غرفة نوم مرتبة', studio: 'استوديو صغير', kitchen: 'مطبخ شقة', villa: 'فيلا بحديقة', shop: 'واجهة محل تجاري', office: 'مكتب حديث',
  keys: 'مفاتيح شقة', contract: 'توقيع عقد إيجار', money: 'حساب مصاريف الإيجار', student: 'غرفة طالب فيها مكتب للمذاكرة', couple: 'شقة هادئة للعرسان', beach: 'شقة بإطلالة على البحر',
  city: 'مبانٍ في مدينة مصرية', sign: 'لافتة إيجار', inspect: 'معاينة شقة قبل الإيجار', landlord: 'تسليم مفاتيح الشقة',
} as const
type Kind = keyof typeof KIND_AR
interface Q { q: string; kind: Kind }
export const altFor = (kind: Kind): string => KIND_AR[kind]

const TYPE_Q: Record<string, Q[]> = {
  apartment: [{ q: 'modern apartment living room interior', kind: 'living' }, { q: 'apartment building exterior residential', kind: 'building' }, { q: 'bright apartment bedroom interior', kind: 'bedroom' }],
  studio: [{ q: 'small studio apartment interior', kind: 'studio' }, { q: 'compact apartment kitchen', kind: 'kitchen' }],
  room: [{ q: 'cozy bedroom interior desk', kind: 'bedroom' }, { q: 'student room desk study', kind: 'student' }],
  villa: [{ q: 'villa house exterior garden', kind: 'villa' }, { q: 'luxury house living room', kind: 'living' }],
  floor: [{ q: 'residential apartment building balcony', kind: 'building' }, { q: 'apartment door keys', kind: 'keys' }],
  commercial: [{ q: 'shop storefront retail', kind: 'shop' }, { q: 'modern office interior', kind: 'office' }],
}
const TOPIC_Q: { re: RegExp; qs: Q[] }[] = [
  { re: /عقد|توقيع|قانون|إيجار قديم|التزام/, qs: [{ q: 'signing rental contract keys', kind: 'contract' }, { q: 'landlord tenant agreement handshake', kind: 'contract' }, { q: 'apartment door keys', kind: 'keys' }] },
  { re: /تأمين|دفع|مصروف|سعر|تسعير|فلوس|تكلف/, qs: [{ q: 'calculator money rent budget', kind: 'money' }, { q: 'house keys and coins', kind: 'money' }, { q: 'modern apartment living room interior', kind: 'living' }] },
  { re: /طلاب|طلبة|جامع/, qs: [{ q: 'student bedroom desk study', kind: 'student' }, { q: 'university student apartment', kind: 'student' }, { q: 'cozy bedroom interior desk', kind: 'bedroom' }] },
  { re: /عرسان|زواج/, qs: [{ q: 'cozy couple living room apartment', kind: 'couple' }, { q: 'bright apartment bedroom interior', kind: 'bedroom' }, { q: 'apartment door keys', kind: 'keys' }] },
  { re: /صيف|يومي|ساحل|شاطئ|مصيف/, qs: [{ q: 'apartment balcony sea view', kind: 'beach' }, { q: 'vacation rental living room sea view', kind: 'beach' }, { q: 'beach buildings summer', kind: 'building' }] },
  { re: /معاين|تعاين|فحص/, qs: [{ q: 'apartment viewing inspection', kind: 'inspect' }, { q: 'empty apartment interior', kind: 'living' }, { q: 'apartment door keys', kind: 'keys' }] },
  { re: /أعلن|إعلان|تؤجر|ملاك|مالك|تأجير/, qs: [{ q: 'landlord handing over keys', kind: 'landlord' }, { q: 'for rent sign apartment', kind: 'sign' }, { q: 'modern apartment living room interior', kind: 'living' }] },
]
const GENERIC_Q: Q[] = [{ q: 'modern apartment living room interior', kind: 'living' }, { q: 'apartment door keys', kind: 'keys' }, { q: 'apartment building exterior residential', kind: 'building' }]

/**
 * Candidate searches per picture: [0] is the cover, the rest are body pictures. Each entry is a list tried in order until one finds a photo.
 * Pexels understands English far better than Arabic, so queries are English (the governorate comes from its English name).
 */
export function planStock(input: { primary: string; govId: string; typeId: string }): Q[][] {
  const gov = GOVS.find((g) => g.id === input.govId)
  const list = TYPE_Q[input.typeId] ?? TOPIC_Q.find((t) => t.re.test(input.primary))?.qs ?? GENERIC_Q
  const city: Q[] = gov ? [{ q: `${gov.nameEn} Egypt`, kind: 'city' }, { q: 'Egypt city street buildings', kind: 'city' }] : []
  const cover = [...city, list[0]]
  const body = gov ? [list.slice(0, 2), list.slice(1, 3)] : [list.slice(1, 3), list.slice(2, 4).concat(list[0])]
  return [cover, ...body.filter((b) => b.length)]
}

const hashStr = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }

/**
 * The stock pictures for one article: [cover, body, body]. Photos differ inside an article, and differ between articles on the same subject
 * (the pick starts at a point that depends on the topic), so ten articles about apartments do not all wear the same picture.
 */
export async function stockForArticle(env: Env, input: { primary: string; govId: string; typeId: string }, opts: { seed?: string; fetcher?: Fetcher } = {}): Promise<ArticleImage[]> {
  if (!env.PEXELS_API_KEY || !env.CLOUDINARY_API_SECRET) return []
  const fetcher = opts.fetcher ?? fetch
  const seed = hashStr(opts.seed ?? input.primary)
  const used = new Set<number>()
  const picked: { hit: StockHit; kind: Kind }[] = []
  for (const slot of planStock(input)) {
    for (const cand of slot) {
      const hits = (await searchPexels(env, cand.q, 15, fetcher)).filter((h) => !used.has(h.id))
      if (!hits.length) continue
      const hit = hits[(seed + picked.length * 7) % hits.length]
      used.add(hit.id); picked.push({ hit, kind: cand.kind }); break
    }
  }
  const ids = await Promise.all(picked.map((p) => importToCloudinary(env, p.hit, fetcher)))
  return picked.flatMap((p, i) => (ids[i] ? [{ id: ids[i] as string, alt: altFor(p.kind), ...creditFor(p.hit) }] : []))
}
