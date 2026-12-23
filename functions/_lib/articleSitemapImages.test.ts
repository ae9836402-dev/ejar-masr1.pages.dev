// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sitemapImages, toEntry } from './articleStore'
import type { ArticleDoc } from './articleStore'

const doc = (o: Record<string, unknown> = {}): ArticleDoc => ({
  slug: 's', title: 't', description: 'd', body: 'نص المقال', primary: 'p', secondary: [], faq: [], cover: { id: 'demo:articles/c', alt: 'غلاف' },
  images: [{ id: 'demo:articles/i1', alt: 'أ' }, { id: 'demo:articles/i2', alt: 'ب' }], videoId: null, videoTitle: '', status: 'published', source: 'ai', topic: '', angle: '',
  govId: '', typeId: '', publishAt: null, publishedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), score: 90, issues: [], similarTo: null, ai: null, ...o,
}) as unknown as ArticleDoc

describe('article pictures in the image sitemap', () => {
  it('the directory entry keeps the ids of the pictures inside the article (at most 5)', () => {
    expect(toEntry(doc()).images).toEqual(['demo:articles/i1', 'demo:articles/i2'])
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `demo:articles/m${i}`, alt: 'x' }))
    expect(toEntry(doc({ images: many })).images).toHaveLength(5)
  })
  it('lists the cover first, then the other pictures, as full addresses', () => {
    const urls = sitemapImages(toEntry(doc()))
    expect(urls).toHaveLength(3)
    expect(urls[0]).toContain('articles/c')
    expect(urls[1]).toContain('articles/i1')
    expect(urls.every((u) => u.startsWith('https://res.cloudinary.com/demo/'))).toBe(true)
  })
  it('does not repeat a picture that is both the cover and in the text', () => {
    expect(sitemapImages({ cover: 'demo:a/x', images: ['demo:a/x', 'demo:a/y'] })).toHaveLength(2)
  })
  it('an older entry without the list still gives its cover, and nothing at all when there is no picture', () => {
    expect(sitemapImages({ cover: 'demo:a/x' })).toHaveLength(1)
    expect(sitemapImages({ cover: '' })).toEqual([])
  })
  it('skips damaged ids and never lists more than six', () => {
    expect(sitemapImages({ cover: 'demo:a/x', images: ['not an id!', 'demo:a/y'] })).toHaveLength(2)
    expect(sitemapImages({ cover: 'demo:a/0', images: Array.from({ length: 9 }, (_, i) => `demo:a/${i + 1}`) })).toHaveLength(6)
  })
})
