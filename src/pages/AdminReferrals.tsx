import { useCallback, useEffect, useState } from 'react'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { DEFAULT_REFERRAL, FLAG_LABEL, MILESTONES, MILESTONE_LABEL, normalizeReferral, type ReferralSettings } from '../../functions/_lib/referralCore'
import { useToast } from '../contexts/ToastContext'
import { ApiError, apiPost } from '../lib/api'
import { db } from '../lib/firebase'
import { usePageMeta } from '../lib/seo'
import { Badge, Empty, ErrorBox, Field, Spinner } from '../components/ui'

interface Row { uid: string; referrerName: string; referrerEmail: string; refereeName: string; refereeEmail: string; status: 'pending' | 'qualified' | 'rewarded' | 'rejected' | 'capped'; needsReview: boolean; flags: string[]; milestone: string | null; note: string; createdAt: string | null; qualifiedAt: string | null; rewardAfter: string | null; rewardedAt: string | null }
const STATUS = { pending: 'في الانتظار', qualified: 'اتأهّل (مستني فترة الانتظار)', rewarded: 'اتكافأ', rejected: 'مرفوض', capped: 'وصل للحد' } as const
const when = (v: string | null): string => (v ? new Date(v).toLocaleString('ar-EG') : '')

export default function AdminReferrals() {
  usePageMeta({ title: 'الدعوات', noindex: true })
  const [tab, setTab] = useState<'list' | 'settings'>('list')
  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="font-display text-3xl">الدعوات (ادعو صحابك)</h1>
      <div className="mt-4 flex gap-2" role="tablist">
        {([['list', 'الدعوات'], ['settings', 'الإعدادات']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} type="button" className={tab === k ? 'btn-primary !py-1.5' : 'btn-ghost !py-1.5'} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="mt-6">{tab === 'list' ? <List /> : <SettingsForm />}</div>
    </div>
  )
}

function List() {
  const toast = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const load = useCallback(async () => { setErr(null); try { setRows((await apiPost<{ referrals: Row[] }>('/api/referral', { action: 'list' })).referrals) } catch (e) { setErr(e) } }, [])
  useEffect(() => { void load() }, [load])

  async function decide(r: Row, action: 'approve' | 'reject') {
    if (action === 'reject' && r.status === 'rewarded' && !window.confirm('الدعوة دي اتكافأت. الرفض هيسحب التمييزات المجانية اللي اتضافت (اللي اتصرف منها فعلًا بيفضل). متأكد؟')) return
    setBusy(r.uid)
    try { await apiPost('/api/referral', { action, uid: r.uid, note: notes[r.uid] ?? '' }); toast.ok(action === 'approve' ? 'تمت الموافقة' : 'تم الرفض'); await load() } catch (e) { toast.err(e instanceof ApiError ? e.message : 'حصل خطأ') } finally { setBusy('') }
  }

  if (err) return <ErrorBox error={err} onRetry={() => void load()} />
  if (!rows) return <Spinner />
  if (rows.length === 0) return <Empty title="مفيش دعوات لسه" />
  const held = rows.filter((r) => r.needsReview && (r.status === 'pending' || r.status === 'qualified'))
  return (
    <div className="space-y-4">
      <p className="text-sm text-mute">{held.length} دعوة محتاجة مراجعتك (مش بتتكافأ تلقائيًا لحد ما توافق). اللي شكلها حقيقي وافق عليها، واللي شكلها حسابات وهمية ارفضها.</p>
      <ul className="space-y-3">
        {[...held, ...rows.filter((r) => !held.includes(r))].map((r) => (
          <li key={r.uid} className={`panel space-y-2 p-4 text-sm ${held.includes(r) ? 'border-sand' : ''}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={r.status === 'rewarded' ? 'nile' : r.status === 'pending' || r.status === 'qualified' ? 'sand' : 'plain'}>{STATUS[r.status]}</Badge>
              {held.includes(r) && <Badge tone="sand">محتاجة مراجعة</Badge>}
              {r.flags.map((f) => <Badge key={f}>{FLAG_LABEL[f as keyof typeof FLAG_LABEL] ?? f}</Badge>)}
              <span className="ms-auto text-mute">{when(r.createdAt)}</span>
            </div>
            <p>الداعي: <strong>{r.referrerName}</strong> <span dir="ltr" className="text-mute">{r.referrerEmail}</span></p>
            <p>المدعو: <strong>{r.refereeName}</strong> <span dir="ltr" className="text-mute">{r.refereeEmail}</span></p>
            {(r.qualifiedAt || r.rewardAfter || r.rewardedAt) && <p className="text-mute">{r.qualifiedAt ? `اتأهّل: ${when(r.qualifiedAt)}` : ''}{r.rewardAfter && r.status === 'qualified' ? ` · المكافأة بعد: ${when(r.rewardAfter)}` : ''}{r.rewardedAt ? ` · اتكافأ: ${when(r.rewardedAt)}` : ''}</p>}
            {r.note && <p className="text-mute">ملاحظة: {r.note}</p>}
            {(r.status === 'pending' || r.status === 'qualified' || r.status === 'rewarded') && (
              <div className="flex flex-wrap items-center gap-2">
                <input className="field !w-auto min-w-[12rem] flex-1" placeholder="ملاحظة (اختياري)" maxLength={300} value={notes[r.uid] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [r.uid]: e.target.value }))} />
                {r.status !== 'rewarded' && <button type="button" className="btn-primary !py-1.5" disabled={busy === r.uid} onClick={() => void decide(r, 'approve')}>موافقة</button>}
                <button type="button" className="btn-ghost !py-1.5 text-danger" disabled={busy === r.uid} onClick={() => void decide(r, 'reject')}>رفض</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function SettingsForm() {
  const toast = useToast()
  const [s, setS] = useState<ReferralSettings | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void getDoc(doc(db, 'settings', 'referral')).then((d) => setS(normalizeReferral(d.exists() ? d.data() : undefined))).catch(() => setS(DEFAULT_REFERRAL)) }, [])
  if (!s) return <Spinner />
  const set = (patch: Partial<ReferralSettings>) => setS({ ...s, ...patch })
  const n = (v: string): number => (v.trim() === '' ? 0 : Number(v))
  const numInput = (value: number, on: (v: number) => void) => <input className="field" type="number" min={0} value={value} onChange={(e) => on(n(e.target.value))} />
  async function save(next: ReferralSettings, okMsg = 'اتحفظ') {
    setBusy(true)
    try { const clean = normalizeReferral(next); await setDoc(doc(db, 'settings', 'referral'), clean); setS(clean); toast.ok(okMsg) } catch { toast.err('ماقدرناش نحفظ') } finally { setBusy(false) }
  }
  return (
    <div className="space-y-6">
      <section className={`panel flex flex-wrap items-center gap-3 p-5 ${s.enabled ? '' : 'border-danger'}`}>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">نظام الدعوات: <span className={s.enabled ? 'text-nile' : 'text-danger'}>{s.enabled ? 'شغّال' : 'متوقف'}</span></h2>
          <p className="text-sm text-mute">لما يتوقف، محدش يقدر يسجّل دعوة جديدة ومفيش مكافآت جديدة بتتضاف. اللي اتكسب قبل كده يفضل قابل للاستخدام.</p>
        </div>
        <button type="button" className={s.enabled ? 'btn-ghost text-danger' : 'btn-primary'} disabled={busy} onClick={() => void save({ ...s, enabled: !s.enabled }, s.enabled ? 'اتقفل' : 'اتفتح')}>{s.enabled ? 'إيقاف' : 'تشغيل'}</button>
      </section>
      <section className="panel space-y-3 p-5">
        <h2 className="text-lg font-semibold">المكافأة</h2>
        <p className="text-sm text-mute">التمييز الواحد = فترة إعلان مميز بمدة وسعر الترويج (من «الترويج والباقات»). المكافأة تمييز مجاني فقط، مش فلوس.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="تمييزات للداعي (لكل مدعو)">{numInput(s.referrerCredits, (v) => set({ referrerCredits: v }))}</Field>
          <Field label="تمييزات هدية للمدعو (0 = بدون)">{numInput(s.refereeCredits, (v) => set({ refereeCredits: v }))}</Field>
        </div>
        <Field label="الشرط اللي المدعو لازم يحققه" hint="لازم كمان بريد الاثنين يكون متفعّل، وبيتأكد منه الموقع من Firebase مباشرة.">
          <select className="field" value={s.milestone} onChange={(e) => set({ milestone: e.target.value as ReferralSettings['milestone'] })}>
            {MILESTONES.map((m) => <option key={m} value={m}>{MILESTONE_LABEL[m]}</option>)}
          </select>
        </Field>
      </section>
      <section className="panel space-y-3 p-5">
        <h2 className="text-lg font-semibold">الحماية من الحسابات الوهمية</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="فترة الانتظار قبل المكافأة (ساعات)" hint="وقتك لمراجعة الدعوات قبل ما تتصرف.">{numInput(s.holdHours, (v) => set({ holdHours: v }))}</Field>
          <Field label="أقصى مكافآت للحساب الواحد (مدى الحياة)">{numInput(s.maxRewardsPerReferrer, (v) => set({ maxRewardsPerReferrer: v }))}</Field>
          <Field label="أقصى دعوات في الانتظار للحساب الواحد">{numInput(s.maxOpenPerReferrer, (v) => set({ maxOpenPerReferrer: v }))}</Field>
          <Field label="المدعو يسجّل الكود في أول (أيام) من إنشاء حسابه">{numInput(s.claimWindowDays, (v) => set({ claimWindowDays: v }))}</Field>
        </div>
      </section>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void save(s)}>{busy ? '...' : 'حفظ'}</button>
    </div>
  )
}
