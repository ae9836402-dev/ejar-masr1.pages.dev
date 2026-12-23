import { describe, expect, it, vi } from 'vitest'
import type { Env } from './env'
import { altFor, creditFor, getPexelsPhoto, importToCloudinary, planStock, searchPexels, stockForArticle, toHit } from './stockPhotos'
import { mixImages } from './articleService'

const env = (o: Partial<Env> = {}) => ({ PEXELS_API_KEY: 'pk', CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'ck', CLOUDINARY_API_SECRET: 'cs', ...o }) as unknown as Env
const photo = (id: number, o: Record<string, unknown> = {}) => ({
  id, width: 4000, height: 2667, photographer: 'Ali Hassan', url: `https://www.pexels.com/photo/room-${id}/`,
  src: { large2x: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1880`, medium: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&h=350` }, ...o,
})
const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response

describe('toHit', () => {
  it('accepts a normal landscape photo and keeps the credit data', () => {
    const h = toHit(photo(11))
    expect(h).toMatchObject({ id: 11, photographer: 'Ali Hassan', pageUrl: 'https://www.pexels.com/photo/room-11/' })
    expect(creditFor(h!)).toEqual({ credit: 'صورة بواسطة Ali Hassan على Pexels', creditUrl: 'https://www.pexels.com/photo/room-11/' })
  })
  it('rejects portraits, small photos and pictures or pages hosted anywhere but Pexels', () => {
    expect(toHit(photo(1, { width: 800, height: 600 }))).toBeNull()
    expect(toHit(photo(2, { width: 2000, height: 3000 }))).toBeNull()
    expect(toHit(photo(3, { src: { large2x: 'https://evil.example/photos/3/x.jpg', medium: 'https://evil.example/photos/3/x.jpg' } }))).toBeNull()
    expect(toHit(photo(4, { url: 'https://evil.example/photo/x/' }))).toBeNull()
    expect(toHit({ id: 'x' })).toBeNull()
    expect(toHit(null)).toBeNull()
  })
  it('strips markup characters from the photographer name', () => {
    expect(toHit(photo(5, { photographer: '<b>Sam</b>"' }))?.photographer).toBe('bSam/b')
  })
})

describe('searchPexels / getPexelsPhoto', () => {
  it('returns [] without a key, and on any failure', async () => {
    const f = vi.fn()
    expect(await searchPexels(env({ PEXELS_API_KEY: '' }), 'x', 5, f as never)).toEqual([])
    expect(f).not.toHaveBeenCalled()
    expect(await searchPexels(env(), 'x', 5, (async () => json({}, false)) as never)).toEqual([])
    expect(await searchPexels(env(), 'x', 5, (async () => { throw new Error('down') }) as never)).toEqual([])
  })
  it('sends the key, asks for landscape, and drops unusable photos', async () => {
    const f = vi.fn(async () => json({ photos: [photo(1), photo(2, { width: 500 })] }))
    const hits = await searchPexels(env(), 'modern apartment', 15, f as never)
    expect(hits.map((h) => h.id)).toEqual([1])
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('orientation=landscape'); expect(url).toContain('modern%20apartment')
    expect((init.headers as Record<string, string>).Authorization).toBe('pk')
  })
  it('reads one photo by id and refuses a bad id', async () => {
    expect((await getPexelsPhoto(env(), 9, (async () => json(photo(9))) as never))?.id).toBe(9)
    expect(await getPexelsPhoto(env(), -1, (async () => json(photo(9))) as never)).toBeNull()
  })
})

describe('importToCloudinary', () => {
  it('uploads by address with a signature and returns our image id', async () => {
    const f = vi.fn(async () => json({ public_id: 'articles/pexels-11' }))
    const id = await importToCloudinary(env(), toHit(photo(11))!, f as never)
    expect(id).toBe('demo:articles/pexels-11')
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload')
    const fd = init.body as FormData
    expect(fd.get('public_id')).toBe('articles/pexels-11'); expect(String(fd.get('signature'))).toMatch(/^[0-9a-f]{40}$/); expect(fd.get('file')).toContain('images.pexels.com')
    expect(fd.get('api_key')).toBe('ck')
  })
  it('returns null without Cloudinary settings or when the upload fails', async () => {
    expect(await importToCloudinary(env({ CLOUDINARY_API_SECRET: '' }), toHit(photo(1))!, (async () => json({})) as never)).toBeNull()
    expect(await importToCloudinary(env(), toHit(photo(1))!, (async () => json({}, false)) as never)).toBeNull()
  })
})

describe('planStock', () => {
  it('a governorate article opens with that city, then shows the property type', () => {
    const [cover, b1] = planStock({ primary: 'شقق للإيجار في الدقهلية', govId: 'g6', typeId: 'apartment' })
    expect(cover[0].q).toBe('Dakahlia Egypt'); expect(cover[0].kind).toBe('city')
    expect(b1[0].q).toContain('apartment')
  })
  it('a general topic picks pictures by what it is about', () => {
    expect(planStock({ primary: 'أخطاء المستأجر الجديد قبل توقيع عقد الإيجار', govId: '', typeId: '' })[0][0].kind).toBe('contract')
    expect(planStock({ primary: 'سكن الطلاب وإيجار الغرف', govId: '', typeId: '' })[0][0].kind).toBe('student')
    expect(planStock({ primary: 'موضوع غير معروف', govId: '', typeId: '' })[0][0].kind).toBe('living')
  })
  it('every kind has Arabic alt text', () => { expect(altFor('living')).toContain('شقة') })
})

describe('stockForArticle', () => {
  it('returns [] with no keys and never calls the network', async () => {
    const f = vi.fn()
    expect(await stockForArticle(env({ PEXELS_API_KEY: '' }), { primary: 'x', govId: '', typeId: '' }, { fetcher: f as never })).toEqual([])
    expect(f).not.toHaveBeenCalled()
  })
  it('gives a cover and body pictures with alt and credit, all different', async () => {
    const f = vi.fn(async (url: string) => (String(url).includes('pexels.com/v1/search') ? json({ photos: Array.from({ length: 12 }, (_, i) => photo(100 + i)) }) : json({ public_id: `articles/pexels-${Math.random().toString(36).slice(2, 8)}` })))
    const out = await stockForArticle(env(), { primary: 'شقق للإيجار في القاهرة', govId: 'g1', typeId: 'apartment' }, { fetcher: f as never, seed: 's' })
    expect(out.length).toBe(3)
    for (const i of out) { expect(i.id).toMatch(/^demo:articles\//); expect(i.alt.length).toBeGreaterThan(3); expect(i.credit).toContain('Pexels'); expect(i.creditUrl).toContain('https://www.pexels.com/photo/') }
    expect(new Set(out.map((i) => i.creditUrl)).size).toBe(3)
  })
  it('keeps the pictures that worked when one upload fails', async () => {
    let n = 0
    const f = vi.fn(async (url: string) => (String(url).includes('/v1/search') ? json({ photos: Array.from({ length: 12 }, (_, i) => photo(200 + i)) }) : ++n === 2 ? json({}, false) : json({ public_id: `articles/p${n}` })))
    const out = await stockForArticle(env(), { primary: 'x', govId: '', typeId: '' }, { fetcher: f as never })
    expect(out.length).toBe(2)
  })
})

describe('mixImages', () => {
  it('alternates and keeps the leftovers', () => { expect(mixImages([1, 2, 3], ['a'])).toEqual([1, 'a', 2, 3]); expect(mixImages([], [1])).toEqual([1]) })
})
