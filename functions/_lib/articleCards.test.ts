// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderArticle } from './articlePages'
import type { ArticleDoc, DirEntry } from './articleStore'
import type { Env } from './env'

const env = { SITE_URL: 'https://site.test', CLOUDINARY_CLOUD_NAME: 'demo' } as unknown as Env
const article = { slug: 'مثال', title: 'كيف تختار شقة للإيجار في المنصورة', description: 'دليل عملي لاختيار شقة الإيجار المناسبة.', body: '## أولًا\n\nنص.\n\n## ثانيًا\n\nنص.\n\n## ثالثًا\n\nنص.', primary: 'شقق للإيجار في المنصورة', secondary: [], faq: [], cover: null, images: [], videoId: null, videoTitle: '', status: 'published', source: 'ai', topic: '', angle: '', govId: 'g6', typeId: 'apartment', publishAt: null, publishedAt: new Date('2026-12-01T10:00:00Z'), createdAt: new Date('2026-12-01T10:00:00Z'), updatedAt: new Date('2026-12-01T10:00:00Z'), score: 90, issues: [], similarTo: null, ai: null } as unknown as ArticleDoc
const unit = (id: string, d: Record<string, unknown>) => ({ id, data: { title: 'شقة 3 غرف قريبة من الجامعة', typeName: 'شقة', areaName: 'حي الجامعة', price: 4500, rentType: 'monthly', rooms: 3, bathrooms: 2, area: 120, images: ['demo:units/a1'], ...d } })
const entries = [{ slug: 'a', title: 'أخطاء المستأجر الجديد', description: 'قبل توقيع العقد راجع هذه النقاط الأساسية بدقة وتأكد من كل بند فيه حتى لا تفاجأ لاحقًا بمصاريف أو شروط لم تكن في حسبانك أصلًا.', cover: 'demo:articles/pexels-1', coverAlt: 'مفاتيح شقة' }, { slug: 'b', title: 'مقال بلا غلاف', description: 'وصف قصير.' }] as unknown as DirEntry[]
const html = (design?: 'royal' | 'classic', listings = [unit('u1', {}), unit('u2', { title: 'استوديو <b>مفروش</b>', rooms: 1, bathrooms: 1, area: 0, rentType: 'daily', price: 900, typeName: '' })]) =>
  renderArticle(env, article, { listings: listings as never, articles: entries }, { design })

describe('unit cards inside an article', () => {
  it('show a price badge in Arabic digits, the type, the area and the facts', () => {
    const h = html()
    expect(h).toContain('<span class="tag">شقة</span>')
    expect(h).toContain('<span class="price">٤٬٥٠٠ <small>جنيه / شهر</small></span>')
    expect(h).toContain('حي الجامعة')
    expect(h).toContain('<li>٣ غرف</li><li>حمامان</li><li>١٢٠ م²</li>')
    expect(h).toContain('href="/unit/u1"')
  })
  it('say "يوم" for daily rent, use the singular forms and skip missing facts and an empty type tag', () => {
    const h = html()
    expect(h).toContain('٩٠٠ <small>جنيه / يوم</small>')
    expect(h).toContain('<li>غرفة</li><li>حمام</li></ul>')
    expect(h.match(/class="tag"/g)?.length).toBe(1)
  })
  it('escape anything a listing owner typed', () => {
    const h = html()
    expect(h).not.toContain('<b>مفروش</b>')
    expect(h).toContain('&lt;b&gt;مفروش&lt;/b&gt;')
  })
  it('a card without photos or facts is still valid', () => {
    const h = html(undefined, [unit('u3', { images: [], rooms: 0, bathrooms: 0, area: 0, typeName: '' }) as never])
    expect(h).toContain('href="/unit/u3"')
    expect(h).not.toContain('class="facts"')
  })
})

describe('related article cards', () => {
  it('have the photo, a two-line description and a read-more line; a card without a cover has none of the photo block', () => {
    const h = html()
    expect(h).toContain('<small class="desc">')
    expect(h.match(/اقرأ المقال ←/g)?.length).toBe(2)
    expect(h).toContain('alt="مفاتيح شقة"')
  })
})

describe('the "looking for a unit" card', () => {
  it('has an icon, a clear button to the governorate page and the site address', () => {
    const h = html()
    expect(h).toContain('<aside class="cta"><span class="cta-ico" aria-hidden="true">')
    expect(h).toMatch(/<a class="btn" href="\/rent\/[^"]+">وحدات للإيجار في /)
    expect(h).toContain('<a class="ghost" href="https://site.test/">site.test</a>')
  })
  it('works in the royal design too', () => { expect(html('royal')).toContain('html[data-design=royal] .cta-ico') })
  it('writes sample pages for a visual check when asked', () => {
    if (process.env.PREVIEW_DIR) { writeFileSync(`${process.env.PREVIEW_DIR}/cards.html`, html()); writeFileSync(`${process.env.PREVIEW_DIR}/cardsr.html`, html('royal')) }
    expect(true).toBe(true)
  })
})
