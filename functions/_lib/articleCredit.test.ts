// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderArticle } from './articlePages'
import type { ArticleDoc } from './articleStore'
import type { Env } from './env'

const env = { SITE_URL: 'https://site.test', CLOUDINARY_CLOUD_NAME: 'demo' } as unknown as Env
const credit = { credit: 'صورة بواسطة Ali Hassan على Pexels', creditUrl: 'https://www.pexels.com/photo/room-11/' }
const article = (o: Partial<ArticleDoc> = {}): ArticleDoc => ({
  slug: 'مثال', title: 'كيف تختار شقة للإيجار في المنصورة', description: 'دليل عملي لاختيار شقة الإيجار المناسبة: ماذا تعاين، وكيف تقارن الأسعار، وما الذي تتأكد منه قبل التوقيع.',
  body: '## ماذا تعاين قبل الإيجار؟\n\nابدأ بالمعاينة بنفسك في وقت النهار، وراجع الرطوبة والكهرباء والمياه، واسأل الجيران عن المبنى.\n\n{{image:1}}\n\n## كيف تقارن الأسعار؟\n\nقارن بين وحدات في نفس المنطقة والمساحة والدور قبل أي قرار.\n\n{{image:2}}\n\n## قبل التوقيع\n\nاقرأ العقد كاملًا وتأكد من مدة الإيجار وقيمة التأمين.',
  primary: 'شقق للإيجار في المنصورة', secondary: [], faq: [{ q: 'هل أدفع تأمينًا؟', a: 'غالبًا نعم، واتفق على قيمته وطريقة استرداده كتابةً.' }],
  cover: { id: 'demo:articles/pexels-1', alt: 'غرفة معيشة داخل شقة', ...credit }, images: [{ id: 'demo:articles/pexels-2', alt: 'مفاتيح شقة', ...credit }, { id: 'demo:articles/pexels-3', alt: 'مبنى سكني', credit: 'صورة بواسطة x على Pexels', creditUrl: 'http://evil.example/x' }],
  videoId: null, videoTitle: '', status: 'published', source: 'ai', topic: '', angle: '', govId: 'g6', typeId: 'apartment', publishAt: null, publishedAt: new Date('2026-12-01T10:00:00Z'),
  createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-20T10:00:00Z'), score: 90, issues: [], similarTo: null, ai: null, ...o,
} as unknown as ArticleDoc)

const html = (a = article()) => renderArticle(env, a, { listings: [], articles: [] })

describe('stock photo credits on the article page', () => {
  it('prints the credit under the cover and body pictures, as a safe link to Pexels', () => {
    const h = html()
    expect(h).toContain('<figcaption><small class="credit"><a href="https://www.pexels.com/photo/room-11/" target="_blank" rel="nofollow noopener">صورة بواسطة Ali Hassan على Pexels</a></small></figcaption>')
    expect(h).toContain('مفاتيح شقة <small class="credit">')
  })
  it('never turns a non-https credit address into a link', () => {
    const h = html()
    expect(h).not.toContain('evil.example')
    expect(h).toContain('<small class="credit">صورة بواسطة x على Pexels</small>')
  })
  it('describes the cover as an ImageObject with credit and licence in the structured data', () => {
    const h = html()
    expect(h).toContain('"creditText":"صورة بواسطة Ali Hassan على Pexels"')
    expect(h).toContain('"license":"https://www.pexels.com/license/"')
    expect(h).toContain('"acquireLicensePage":"https://www.pexels.com/photo/room-11/"')
  })
  it('our own photos (no credit) stay plain: no credit line, cover is a plain address', () => {
    const h = html(article({ cover: { id: 'demo:u/1', alt: 'شقة' }, images: [{ id: 'demo:u/2', alt: 'غرفة' }, { id: 'demo:u/3', alt: 'مطبخ' }] }))
    expect(h).not.toContain('class="credit"')
    expect(h).not.toContain('creditText')
  })
  it('shows when the article was last updated', () => {
    expect(html()).toContain('آخر تحديث')
    expect(html(article({ updatedAt: new Date('2026-12-01T12:00:00Z') }))).not.toContain('آخر تحديث')
  })
  it('writes a sample page for a visual check when asked', () => { if (process.env.PREVIEW_OUT) writeFileSync(process.env.PREVIEW_OUT, html()); expect(true).toBe(true) })
})
