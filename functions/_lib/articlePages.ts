/** Server-rendered blog pages: complete HTML in the response (best for search engines), tiny inline CSS, no JavaScript, no client bundle, so they are fast. */
import { BRAND } from '../../src/lib/brand'
import type { ArticleDoc, DirEntry } from './articleStore'
import { creditHtml, excerpt, readingMinutes, relinkSite, renderMarkdown } from './articleText'
import { normalizeDesign, type DesignId } from '../../src/lib/designIds'
import type { Env } from './env'
import { previousSiteUrls, siteUrl } from './env'
import { cloudinaryUrl, escapeHtml, isValidImageId, safeJsonLd } from './logic'
import type { WireDoc } from './listings'
import { GOVS } from './seo'

const CSS = `:root{--bg:#faf7f0;--fg:#14161d;--mute:#5b6070;--card:#fff;--line:#e6e0d2;--brand:#0b1b3a;--on:#fff;--gold:#8a6308}
@media(prefers-color-scheme:dark){:root{--bg:#0f0f10;--fg:#f0ede6;--mute:#a5a5ad;--card:#1a1a1c;--line:#3a3a3f;--brand:#e2b84e;--on:#14161d;--gold:#e2b84e}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--fg);font:18px/1.9 system-ui,"Segoe UI",Tahoma,"Noto Naskh Arabic",sans-serif}
a{color:var(--gold);text-underline-offset:3px}a:hover{text-decoration-thickness:2px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--card)}
.logo{font-weight:800;font-size:1.25rem;color:var(--fg);text-decoration:none}.top nav{display:flex;gap:16px;font-size:.95rem}
.wrap{max-width:760px;margin:0 auto;padding:20px 16px 48px}.crumbs{font-size:.85rem;color:var(--mute)}.crumbs a{color:var(--mute)}
h1{font-size:clamp(1.6rem,5vw,2.3rem);line-height:1.4;margin:.5rem 0}h2{font-size:1.5rem;line-height:1.5;margin:2.2rem 0 .4rem}h3{font-size:1.2rem;margin:1.6rem 0 .2rem}
p{margin:.8rem 0}ul,ol{padding-inline-start:1.4rem}li{margin:.3rem 0}blockquote{margin:1rem 0;padding:.2rem 1rem;border-inline-start:4px solid var(--gold);background:var(--card)}
.meta{color:var(--mute);font-size:.9rem}figure{margin:1.4rem 0}figure img,.cover img{width:100%;height:auto;border-radius:12px;display:block;background:var(--line)}figcaption{font-size:.85rem;color:var(--mute);margin-top:.3rem}.credit,.credit a{font-size:.8rem;color:var(--mute)}.credit{display:block}
html{scroll-behavior:smooth}h2,h3{scroll-margin-top:1rem}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.toc{padding:0;margin:1.4rem 0;border-radius:14px;overflow:hidden;box-shadow:inset -4px 0 0 var(--gold)}
.toc summary{display:flex;align-items:center;gap:.6rem;padding:12px 16px;list-style:none;font-weight:700}
.toc summary::-webkit-details-marker{display:none}
.toc summary::after{content:"";margin-inline-start:auto;flex:none;width:.5rem;height:.5rem;border:solid var(--mute);border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .2s}
.toc[open] summary::after{transform:rotate(-135deg)}
.toc .ico{flex:none;display:inline-grid;place-items:center;width:1.9rem;height:1.9rem;border-radius:50%;background:rgba(138,99,8,.13);color:var(--gold)}
.toc .cnt{font-weight:400;font-size:.8rem;color:var(--mute)}
.toc ol{list-style:none;counter-reset:t;margin:0;padding:0 10px 12px;display:grid;gap:2px}
.toc li{counter-increment:t}
.toc li a{display:flex;align-items:center;gap:.7rem;padding:.4rem .6rem;border-radius:8px;color:var(--fg);text-decoration:none;font-size:.98rem;line-height:1.6}
.toc li a::before{content:counter(t,arabic-indic);flex:none;width:1.7rem;height:1.7rem;display:inline-grid;place-items:center;border-radius:50%;border:1px solid var(--line);color:var(--gold);font-size:.8rem;font-weight:700}
.toc li a:hover,.toc li a:focus-visible{background:rgba(138,99,8,.1);outline:none}
.toc li a:hover::before,.toc li a:focus-visible::before{border-color:var(--gold)}
@media(min-width:760px){.toc ol.two{grid-template-columns:1fr 1fr;column-gap:10px}}
.video{position:relative;aspect-ratio:16/9;margin:1.4rem 0}.video iframe{position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:12px}
details{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:.6rem 0}summary{cursor:pointer;font-weight:700}
.cta{display:flex;gap:16px;align-items:center;background:var(--brand);color:var(--on);border-radius:16px;padding:20px 22px;margin:2rem 0;box-shadow:0 8px 22px rgba(0,0,0,.12)}
.cta-ico{flex:none;width:3.2rem;height:3.2rem;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.16)}
.cta-t{font-size:1.15rem}
.cta-actions{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin-top:.7rem}
.cta .btn{display:inline-block;background:var(--on);color:var(--brand);padding:.45rem 1.2rem;border-radius:10px;text-decoration:none;transition:transform .15s}
.cta .btn:hover,.cta .btn:focus-visible{transform:translateY(-2px)}
.cta .ghost{font-weight:400;opacity:.9}
@media(max-width:560px){.cta{flex-direction:column;align-items:flex-start}}.cta a{color:var(--on);font-weight:700}.cta p{margin:.2rem 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px;margin:1rem 0}.card{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;text-decoration:none;color:var(--fg);transition:transform .18s,box-shadow .18s,border-color .18s}
.card:hover,.card:focus-visible{transform:translateY(-3px);box-shadow:0 10px 24px rgba(0,0,0,.14);border-color:var(--gold);outline:none}
.card .ph{position:relative;display:block}
.card .tag{position:absolute;top:10px;inset-inline-start:10px;background:rgba(20,22,29,.74);color:#fff;font-size:.75rem;line-height:1.7;padding:1px 10px;border-radius:99px}
.card .price{position:absolute;bottom:10px;inset-inline-start:10px;background:var(--brand);color:var(--on);font-weight:700;font-size:1rem;line-height:1.7;padding:2px 12px;border-radius:10px}
.card .price small{display:inline;color:inherit;opacity:.85;font-weight:400;font-size:.75rem}
.facts{list-style:none;margin:8px 0 0;padding:8px 0 0;border-top:1px dashed var(--line);display:flex;flex-wrap:wrap;gap:2px 14px;font-size:.85rem;color:var(--mute)}
.facts li::before{content:"";display:inline-block;width:.35rem;height:.35rem;border-radius:50%;background:var(--gold);margin-inline-end:.4rem;vertical-align:middle}
.card .more{margin-top:auto;padding-top:8px;color:var(--gold);font-weight:700;font-size:.88rem}
@media(prefers-reduced-motion:reduce){.card,.cta .btn{transition:none}.card:hover,.cta .btn:hover{transform:none}}
.card img{width:100%;aspect-ratio:4/3;object-fit:cover;display:block;background:var(--line)}.card>div{padding:12px 14px 14px;font-size:.97rem;line-height:1.6;display:flex;flex-direction:column;gap:3px;flex:1}
.card strong{font-size:1rem}
.card .desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.card small{color:var(--mute);display:block}
.pager{display:flex;gap:12px;justify-content:center;margin:2rem 0}.draft{background:#b45309;color:#fff;padding:8px 14px;text-align:center;font-size:.9rem}
footer{border-top:1px solid var(--line);padding:20px 16px;text-align:center;color:var(--mute);font-size:.9rem}footer a{color:var(--mute);margin:0 8px}
html[data-design=classic]{--r:6px}html[data-design=classic]:not(.x){--bg:#f6f2e8}
@media(prefers-color-scheme:dark){html[data-design=classic]:not(.x){--bg:#0f0f10}}
html[data-design=royal]{color-scheme:dark;--bg:#061431;--fg:#f5f7fc;--mute:#a9bad6;--card:#0d2a57;--line:#2d4f86;--brand:#d9a441;--on:#2a1a00;--gold:#f0cf86}
html[data-design=royal] body{background-image:radial-gradient(ellipse 80% 420px at 50% 0,rgba(26,74,150,.35),transparent 70%);background-repeat:no-repeat}
html[data-design=royal] .top{background:rgba(6,20,49,.92);border-bottom:1px solid rgba(217,164,65,.3)}html[data-design=royal] .logo{font-weight:900;border-bottom:2px solid #d9a441;padding-bottom:2px}
html[data-design=royal] .card,html[data-design=royal] .toc,html[data-design=royal] details{border-color:rgba(217,164,65,.28)}
html[data-design=royal] .toc{box-shadow:inset -4px 0 0 var(--brand)}html[data-design=royal] .toc .ico,html[data-design=royal] .toc li a:hover,html[data-design=royal] .toc li a:focus-visible{background:rgba(217,164,65,.16)}
html[data-design=royal] .cta{background:linear-gradient(135deg,#f0cf86,#d9a441)}html[data-design=royal] .cta-ico{background:rgba(42,26,0,.12)}html[data-design=royal] .card .price{background:linear-gradient(135deg,#f0cf86,#d9a441)}html[data-design=royal] h1,html[data-design=royal] h2{font-weight:900}
html[data-design=royal] footer{border-top-color:rgba(217,164,65,.3)}`

const fmtDate = (d: Date): string => d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Africa/Cairo' })
const imageUrl = (id: string, w: number): string => cloudinaryUrl(id, w, Math.round((w * 2) / 3))
const blogUrl = (env: Env, slug?: string): string => `${siteUrl(env)}/blog${slug ? `/${encodeURIComponent(slug)}` : ''}`

interface Shell { design?: DesignId; title: string; description: string; canonical: string; body: string; jsonLd: unknown[]; image?: string; robots?: string; type?: 'website' | 'article'; published?: string; banner?: string }
function shell(env: Env, s: Shell): string {
  const base = siteUrl(env)
  const image = s.image ?? `${base}/og-default.png`
  return `<!doctype html>
<html lang="ar" dir="rtl" data-design="${normalizeDesign(s.design)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(s.title)} | ${escapeHtml(BRAND)}</title>
<meta name="description" content="${escapeHtml(s.description)}">
<meta name="robots" content="${s.robots ?? 'index,follow,max-image-preview:large'}">
<link rel="canonical" href="${escapeHtml(s.canonical)}">
<meta property="og:type" content="${s.type ?? 'website'}"><meta property="og:site_name" content="${escapeHtml(BRAND)}"><meta property="og:locale" content="ar_EG">
<meta property="og:title" content="${escapeHtml(s.title)}"><meta property="og:description" content="${escapeHtml(s.description)}"><meta property="og:url" content="${escapeHtml(s.canonical)}"><meta property="og:image" content="${escapeHtml(image)}">
${s.published ? `<meta property="article:published_time" content="${escapeHtml(s.published)}">` : ''}
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escapeHtml(s.title)}"><meta name="twitter:description" content="${escapeHtml(s.description)}"><meta name="twitter:image" content="${escapeHtml(image)}">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon-48.png" type="image/png" sizes="48x48"><link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192"><link rel="preconnect" href="https://res.cloudinary.com" crossorigin>
<style>${CSS}</style>
${s.jsonLd.map((j) => `<script type="application/ld+json">${safeJsonLd(j)}</script>`).join('\n')}
</head><body>
${s.banner ? `<div class="draft">${escapeHtml(s.banner)}</div>` : ''}
<header class="top"><a class="logo" href="/">${escapeHtml(BRAND)}</a><nav><a href="/search">ابحث عن وحدة</a><a href="/blog">المدونة</a></nav></header>
<main class="wrap">${s.body}</main>
<footer><a href="/">الرئيسية</a><a href="/search">البحث</a><a href="/blog">المدونة</a><a href="/about">من نحن</a><a href="/terms">الشروط</a><a href="/privacy">الخصوصية</a><p>© ${new Date().getFullYear()} ${escapeHtml(BRAND)}</p></footer>
</body></html>`
}

/** "غرفة / غرفتان / ٣ غرف / ١١ غرفة": the Arabic count forms. */
const countAr = (n: number, one: string, two: string, few: string, many: string): string => (n === 1 ? one : n === 2 ? two : `${n.toLocaleString('ar-EG')} ${n <= 10 ? few : many}`)
const posNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0 }

const listingCard = (l: WireDoc): string => {
  const d = l.data
  const title = String(d.title ?? '')
  const img = Array.isArray(d.images) && isValidImageId(d.images[0]) ? `<img src="${escapeHtml(cloudinaryUrl(String(d.images[0]), 400, 300))}" alt="${escapeHtml(title)}" width="400" height="300" loading="lazy">` : ''
  const kind = typeof d.typeName === 'string' && d.typeName ? `<span class="tag">${escapeHtml(d.typeName.slice(0, 24))}</span>` : ''
  const price = `<span class="price">${posNum(d.price).toLocaleString('ar-EG')} <small>جنيه / ${d.rentType === 'daily' ? 'يوم' : 'شهر'}</small></span>`
  const facts = [posNum(d.rooms) ? countAr(posNum(d.rooms), 'غرفة', 'غرفتان', 'غرف', 'غرفة') : '', posNum(d.bathrooms) ? countAr(posNum(d.bathrooms), 'حمام', 'حمامان', 'حمامات', 'حمامًا') : '', posNum(d.area) ? `${posNum(d.area).toLocaleString('ar-EG')} م²` : ''].filter(Boolean)
  return `<a class="card" href="/unit/${escapeHtml(l.id)}"><span class="ph">${img}${kind}${price}</span><div><strong>${escapeHtml(title.slice(0, 70))}</strong><small>${escapeHtml(String(d.areaName ?? ''))}</small>${facts.length ? `<ul class="facts">${facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>` : ''}</div></a>`
}
const articleCard = (env: Env, e: DirEntry): string => {
  const img = e.cover && isValidImageId(e.cover) ? `<span class="ph"><img src="${escapeHtml(cloudinaryUrl(e.cover, 400, 250))}" alt="${escapeHtml(e.coverAlt || e.title)}" width="400" height="250" loading="lazy"></span>` : ''
  return `<a class="card" href="/blog/${escapeHtml(encodeURIComponent(e.slug))}">${img}<div><strong>${escapeHtml(e.title)}</strong><small class="desc">${escapeHtml(e.description.slice(0, 110))}</small><span class="more">اقرأ المقال ←</span></div></a>`.replace('href="/blog', `href="${escapeHtml(new URL(blogUrl(env)).pathname)}`)
}

/** The stock-photo licence the credit line points to (Pexels licence: free use, no permission needed). */
const PHOTO_LICENSE = 'https://www.pexels.com/license/'

export function renderArticle(env: Env, a0: ArticleDoc, rel: { listings: WireDoc[]; articles: DirEntry[] }, opts: { preview?: boolean; design?: DesignId } = {}): string {
  const base = siteUrl(env)
  const a: ArticleDoc = { ...a0, body: relinkSite(a0.body, base, previousSiteUrls(env)) } // {{site}} and old domains in the text follow the current domain
  const url = blogUrl(env, a.slug)
  const videoHtml = a.videoId ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${escapeHtml(a.videoId)}" title="${escapeHtml(a.videoTitle || a.title)}" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>` : ''
  let md = a.body
  if (a.videoId && !/\{\{video\}\}/.test(md)) { const at = md.lastIndexOf('\n## '); md = at > 0 ? `${md.slice(0, at)}\n\n{{video}}\n${md.slice(at)}` : `${md}\n\n{{video}}` } // video goes before the last section unless the editor placed it
  const { html, headings } = renderMarkdown(md, { images: a.images, imageUrl, videoHtml, siteBase: base })
  const g = GOVS.find((x) => x.id === a.govId)
  const published = a.publishedAt ?? a.createdAt
  const cover = a.cover ?? a.images[0] ?? null
  const coverUrl = cover && isValidImageId(cover.id) ? imageUrl(cover.id, 1200) : undefined
  const crumbs = [{ name: BRAND, url: `${base}/` }, { name: 'المدونة', url: blogUrl(env) }, { name: a.title, url }]
  const toc = headings.filter((h) => h.level === 2)
  const body = `<nav class="crumbs" aria-label="مسار التنقل"><a href="/">${escapeHtml(BRAND)}</a> › <a href="/blog">المدونة</a></nav>
<article>
<h1>${escapeHtml(a.title)}</h1>
<p class="meta"><time datetime="${published.toISOString()}">${escapeHtml(fmtDate(published))}</time>${a.updatedAt.getTime() - published.getTime() > 86_400_000 ? ` · آخر تحديث <time datetime="${a.updatedAt.toISOString()}">${escapeHtml(fmtDate(a.updatedAt))}</time>` : ''} · ${readingMinutes(a.body)} دقائق قراءة</p>
${cover && coverUrl ? `<figure class="cover"><img src="${escapeHtml(coverUrl as string)}" srcset="${escapeHtml(imageUrl(cover.id, 600))} 600w, ${escapeHtml(imageUrl(cover.id, 1200))} 1200w" sizes="(max-width: 760px) 100vw, 760px" alt="${escapeHtml(cover.alt || a.title)}" width="1200" height="800" fetchpriority="high">${cover.credit ? `<figcaption>${creditHtml(cover).trim()}</figcaption>` : ''}</figure>` : ''}
${toc.length >= 3 ? `<details class="toc" open><summary><span class="ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg></span>في المقال <span class="cnt">${toc.length.toLocaleString('ar-EG')} ${toc.length <= 10 ? 'أقسام' : 'قسمًا'} · ${readingMinutes(a.body).toLocaleString('ar-EG')} دقائق قراءة</span></summary><nav aria-label="محتوى المقال"><ol${toc.length >= 6 ? ' class="two"' : ''}>${toc.map((h) => `<li><a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`).join('')}</ol></nav></details>` : ''}
${html}
${a.faq.length ? `<section aria-labelledby="faq"><h2 id="faq">أسئلة شائعة</h2>${a.faq.map((f) => `<details><summary>${escapeHtml(f.q)}</summary><p>${escapeHtml(f.a)}</p></details>`).join('')}</section>` : ''}
<aside class="cta"><span class="cta-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg></span><div><p class="cta-t"><strong>بتدور على وحدة للإيجار${g ? ` في ${escapeHtml(g.name)}` : ''}؟</strong></p><p>شوف الوحدات المتاحة دلوقتي وتواصل مع المالك مباشرة.</p><p class="cta-actions"><a class="btn" href="${g ? `/rent/${escapeHtml(g.slug)}` : '/search'}">${g ? `وحدات للإيجار في ${escapeHtml(g.name)}` : 'ابحث عن وحدتك'}</a><a class="ghost" href="${escapeHtml(base)}/">${escapeHtml(base.replace(/^https?:\/\//, '').replace(/\/.*$/, ''))}</a></p></div></aside>
</article>
${rel.listings.length ? `<section><h2>وحدات متاحة دلوقتي</h2><div class="grid">${rel.listings.map(listingCard).join('')}</div></section>` : ''}
${rel.articles.length ? `<section><h2>مقالات ممكن تفيدك</h2><div class="grid">${rel.articles.map((e) => articleCard(env, e)).join('')}</div></section>` : ''}`
  const articleLd = {
    '@context': 'https://schema.org', '@type': 'BlogPosting', headline: a.title, description: a.description, inLanguage: 'ar', mainEntityOfPage: url, url,
    datePublished: published.toISOString(), dateModified: a.updatedAt.toISOString(), ...(coverUrl ? { image: [cover?.credit ? { '@type': 'ImageObject', url: coverUrl, contentUrl: coverUrl, creditText: cover.credit, license: PHOTO_LICENSE, ...(cover.creditUrl ? { acquireLicensePage: cover.creditUrl } : {}) } : coverUrl] } : {}), keywords: [a.primary, ...a.secondary].filter(Boolean).join('، '),
    author: { '@type': 'Organization', name: BRAND, url: base }, publisher: { '@type': 'Organization', name: BRAND, logo: { '@type': 'ImageObject', url: `${base}/logo.png`, width: 512, height: 512 } },
  }
  const ld: unknown[] = [articleLd, { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })) }]
  if (a.faq.length) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: a.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) })
  if (a.videoId) ld.push({ '@context': 'https://schema.org', '@type': 'VideoObject', name: a.videoTitle || a.title, description: a.description, thumbnailUrl: [`https://i.ytimg.com/vi/${a.videoId}/hqdefault.jpg`], uploadDate: published.toISOString(), embedUrl: `https://www.youtube-nocookie.com/embed/${a.videoId}` })
  return shell(env, { design: opts.design, title: a.title, description: a.description || excerpt(a.body), canonical: url, body, jsonLd: ld, image: coverUrl, type: 'article', published: published.toISOString(), robots: opts.preview ? 'noindex,nofollow' : undefined, banner: opts.preview ? 'معاينة: المقال لسه غير منشور' : undefined })
}

const PAGE_SIZE = 12
export function renderIndex(env: Env, entries: DirEntry[], page: number, design?: DesignId): string {
  const total = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
  const p = Math.min(Math.max(1, page), total)
  const shown = entries.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE)
  const url = p > 1 ? `${blogUrl(env)}?page=${p}` : blogUrl(env)
  const title = p > 1 ? `مدونة الإيجار: نصائح وأدلة للمستأجرين والملاك (صفحة ${p})` : 'مدونة الإيجار: نصائح وأدلة للمستأجرين والملاك'
  const description = 'مقالات عملية عن إيجار الشقق والغرف والفيلل والمحلات في مصر: إزاي تعاين، تتفاوض، تفهم العقد وتختار المنطقة المناسبة.'
  const body = `<nav class="crumbs"><a href="/">${escapeHtml(BRAND)}</a> › المدونة</nav><h1>مدونة ${escapeHtml(BRAND)}</h1><p>نصائح وأدلة عملية للمستأجرين والملاك في مصر.</p>
${shown.length ? `<div class="grid">${shown.map((e) => articleCard(env, e)).join('')}</div>` : '<p>مفيش مقالات منشورة لسه. ارجع قريب!</p>'}
${total > 1 ? `<nav class="pager" aria-label="الصفحات">${p > 1 ? `<a href="/blog${p > 2 ? `?page=${p - 1}` : ''}">السابق</a>` : ''}<span>${p} / ${total}</span>${p < total ? `<a href="/blog?page=${p + 1}">التالي</a>` : ''}</nav>` : ''}`
  const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, url, inLanguage: 'ar', hasPart: shown.map((e) => ({ '@type': 'BlogPosting', headline: e.title, url: blogUrl(env, e.slug) })) }, { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: BRAND, item: `${siteUrl(env)}/` }, { '@type': 'ListItem', position: 2, name: 'المدونة', item: blogUrl(env) }] }]
  return shell(env, { design, title, description, canonical: url, body, jsonLd: ld, robots: entries.length ? undefined : 'noindex,follow' })
}

export function renderNotFound(env: Env, design?: DesignId): string {
  return shell(env, { design, title: 'المقال مش موجود', description: 'المقال المطلوب غير موجود أو اتشال.', canonical: blogUrl(env), robots: 'noindex,follow', body: '<h1>المقال مش موجود</h1><p>ممكن يكون اتشال أو الرابط غلط. شوف <a href="/blog">كل المقالات</a> أو <a href="/search">ابحث عن وحدة</a>.</p>', jsonLd: [] })
}
