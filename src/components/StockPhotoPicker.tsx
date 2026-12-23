import { useState } from 'react'
import { apiPost } from '../lib/api'
import { useToast } from '../contexts/ToastContext'

export interface StockImage { id: string; alt: string; credit?: string; creditUrl?: string }
interface Hit { id: number; thumb: string; photographer: string; pageUrl: string }

/**
 * Admin helper: search free Pexels photos, pick one and it is copied into our own Cloudinary (the server does that), with its credit line.
 * The search words work best in English ("modern apartment interior"); the picture's alt text stays editable in the article form.
 */
export function StockPhotoPicker({ defaultQuery, altDefault, canAddBody, onPick }: { defaultQuery: string; altDefault: string; canAddBody: boolean; onPick: (kind: 'cover' | 'body', image: StockImage) => void }) {
  const toast = useToast()
  const [q, setQ] = useState(defaultQuery)
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState<Record<number, 'cover' | 'body'>>({}) // photos already added in this session, so the admin sees what was taken
  const [err, setErr] = useState('')

  async function search() {
    setBusy('search'); setErr('')
    try { setHits((await apiPost<{ hits: Hit[] }>('/api/articles-admin', { action: 'stock-search', query: q })).hits) } catch (e) { setErr(e instanceof Error ? e.message : 'حصل خطأ، حاول تاني'); setHits(null) } finally { setBusy('') }
  }
  async function pick(h: Hit, kind: 'cover' | 'body') {
    setBusy(`add${h.id}`)
    try {
      const { image } = await apiPost<{ image: StockImage }>('/api/articles-admin', { action: 'stock-add', photoId: h.id, alt: altDefault })
      onPick(kind, image)
      setDone((d) => ({ ...d, [h.id]: kind }))
      toast.ok(kind === 'cover' ? 'اتحطت كصورة غلاف (غيّر وصفها لو محتاج)' : 'اتضافت للمقال (غيّر وصفها لو محتاج)')
    } catch (e) { toast.err(e instanceof Error ? e.message : 'حصل خطأ، حاول تاني') } finally { setBusy('') }
  }

  return (
    <details className="rounded-field border border-line p-3">
      <summary className="cursor-pointer font-display">صور مجانية (Pexels)</summary>
      <div className="mt-3 space-y-3">
        <div className="flex gap-2">
          <input className="field" dir="ltr" aria-label="كلمة البحث عن صورة (بالإنجليزي أفضل)" placeholder="modern apartment interior" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search() } }} />
          <button type="button" className="btn-ghost whitespace-nowrap" disabled={busy === 'search' || !q.trim()} onClick={() => void search()}>{busy === 'search' ? 'بيدوّر…' : 'ابحث'}</button>
        </div>
        {err && <p className="text-sm text-danger" role="alert">{err}</p>}
        {hits && !hits.length && <p className="text-sm text-mute">مفيش نتايج. جرّب كلمات إنجليزية تانية.</p>}
        {hits && hits.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {hits.map((h) => (
              <li key={h.id} className="space-y-1">
                <img src={h.thumb} alt="" width={240} height={160} loading="lazy" className={`h-28 w-full rounded-field object-cover ${done[h.id] ? 'ring-2 ring-nile' : ''}`} />
                <p className="truncate text-xs text-mute">{h.photographer}{done[h.id] && <span className="font-bold text-nile-dark"> · ✓ {done[h.id] === 'cover' ? 'اتحطت غلاف' : 'اتضافت للمقال'}</span>}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-ghost !px-3 !py-1 text-sm" disabled={!!busy} onClick={() => void pick(h, 'cover')}>{busy === `add${h.id}` ? 'بينسخ…' : 'غلاف'}</button>
                  {canAddBody && <button type="button" className="btn-ghost !px-3 !py-1 text-sm" disabled={!!busy} onClick={() => void pick(h, 'body')}>داخل المقال</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-mute">الصور من Pexels وترخيصها مجاني. السيستم بيكتب اسم المصوّر تحت الصورة تلقائيًا. بتتنسخ لحساب Cloudinary بتاعك فمش بتعتمد على Pexels وقت العرض.</p>
      </div>
    </details>
  )
}
