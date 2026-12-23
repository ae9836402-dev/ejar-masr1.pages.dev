// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderArticle } from './articlePages'
import type { ArticleDoc } from './articleStore'
import type { Env } from './env'

const env = { SITE_URL: 'https://site.test', CLOUDINARY_CLOUD_NAME: 'demo' } as unknown as Env
const section = (n: number) => `## القسم رقم ${n} من الدليل\n\nفقرة قصيرة تشرح النقطة رقم ${n} بوضوح وبأمثلة من الواقع.`
const article = (sections: number): ArticleDoc => ({
  slug: 'مثال', title: 'كيف تختار شقة للإيجار في المنصورة', description: 'دليل عملي لاختيار شقة الإيجار المناسبة وما تتأكد منه قبل التوقيع.',
  body: Array.from({ length: sections }, (_, i) => section(i + 1)).join('\n\n'), primary: 'شقق للإيجار في المنصورة', secondary: [], faq: [],
  cover: null, images: [], videoId: null, videoTitle: '', status: 'published', source: 'ai', topic: '', angle: '', govId: 'g6', typeId: 'apartment', publishAt: null,
  publishedAt: new Date('2026-12-01T10:00:00Z'), createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-01T10:00:00Z'), score: 90, issues: [], similarTo: null, ai: null,
} as unknown as ArticleDoc)
const html = (n: number, design?: 'royal' | 'classic') => renderArticle(env, article(n), { listings: [], articles: [] }, { design })

describe('the "في المقال" card', () => {
  it('is a collapsible card, open by default, with a numbered list of links to the sections and a count', () => {
    const h = html(4)
    expect(h).toContain('<details class="toc" open>')
    expect(h).toContain('في المقال')
    expect(h).toContain('<nav aria-label="محتوى المقال"><ol>')
    expect(h.match(/<li><a href="#/g)?.length).toBe(4)
    expect(h).toContain('٤ أقسام')
  })
  it('uses two columns from six sections, and says "قسمًا" above ten', () => {
    expect(html(6)).toContain('<ol class="two">')
    expect(html(4)).not.toContain('class="two"')
    expect(html(11)).toContain('١١ قسمًا')
  })
  it('is left out for a short article (fewer than three sections)', () => {
    expect(html(2)).not.toContain('class="toc"')
  })
  it('works without JavaScript and respects reduced motion', () => {
    const h = html(5)
    expect(h).not.toMatch(/<script(?![^>]*ld\+json)/) // only the structured data for Google, no running code
    expect(h).toContain('prefers-reduced-motion:reduce')
  })
  it('writes sample pages for a visual check when asked', () => {
    if (process.env.PREVIEW_DIR) { writeFileSync(`${process.env.PREVIEW_DIR}/toc3.html`, html(3)); writeFileSync(`${process.env.PREVIEW_DIR}/toc7.html`, html(7)); writeFileSync(`${process.env.PREVIEW_DIR}/toc7r.html`, html(7, 'royal')) }
    expect(true).toBe(true)
  })
})
