import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { sendEmailVerification } from 'firebase/auth'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ApiError, apiPost } from '../lib/api'
import { auth } from '../lib/firebase'
import { fmtNum, isExpired } from '../lib/format'
import { usePageMeta } from '../lib/seo'
import { ownerUnits } from '../lib/units'
import type { Unit } from '../lib/types'
import { Badge, Empty, ErrorBox, Spinner } from '../components/ui'

interface Me {
  enabled: boolean; code: string; link: string; credits: number; creditsUsed: number; invited: number; rewarded: number; pending: number
  rewards: { referrer: number; referee: number; milestone: string; milestoneLabel: string; holdHours: number; max: number; featuredDays: number; featuredEnabled: boolean }
  referrals: { name: string; status: string; createdAt: string | null }[]
  myReferral: { status: string; createdAt: string | null; referrer: string } | null
}
const STATUS: Record<string, string> = { pending: 'في الانتظار', qualified: 'اتأهّل، المكافأة في الطريق', rewarded: 'اتفعّلت المكافأة', rejected: 'اتقفلت', capped: 'وصلت للحد الأقصى' }
const tone = (s: string): 'plain' | 'sand' | 'nile' => (s === 'rewarded' ? 'nile' : s === 'pending' || s === 'qualified' ? 'sand' : 'plain')

export default function Invite() {
  usePageMeta({ title: 'ادعو صحابك واكسب تمييز مجاني', noindex: true })
  const { user } = useAuth()
  const toast = useToast()
  const [me, setMe] = useState<Me | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [units, setUnits] = useState<Unit[]>([])
  const [unitId, setUnitId] = useState('')
  const [busy, setBusy] = useState(false)
  const [verified, setVerified] = useState(user?.emailVerified === true)
  const [mailSent, setMailSent] = useState(false)

  const load = useCallback(async () => {
    setErr(null)
    try { setMe(await apiPost<Me>('/api/referral', { action: 'me' })) } catch (e) { setErr(e); return }
    if (user) {
      const list = (await ownerUnits(user.uid).catch(() => [])).filter((u) => u.status === 'active' && !isExpired(u.expiresAt))
      setUnits(list); setUnitId((cur) => (cur && list.some((u) => u.id === cur) ? cur : list[0]?.id ?? ''))
    }
  }, [user])
  useEffect(() => { void load() }, [load])

  const text = me ? `ادخل إيجار مصر من الرابط ده وابدأ تعرض أو تدور على وحدتك: ${me.link}` : ''
  async function copy() {
    if (!me) return
    try { await navigator.clipboard.writeText(me.link); toast.ok('اتنسخ الرابط') } catch { toast.err('ماقدرناش ننسخ. انسخه يدوي من الخانة') }
  }
  async function share() {
    if (!me) return
    if (typeof navigator.share === 'function') { try { await navigator.share({ title: 'إيجار مصر', text, url: me.link }); return } catch { /* cancelled: fall through to nothing */ return } }
    void copy()
  }
  async function redeem() {
    if (!unitId) { toast.err('اختار الإعلان الأول'); return }
    setBusy(true)
    try { await apiPost('/api/referral', { action: 'redeem', unitId }); toast.ok('اتفعّل التمييز على إعلانك'); await load() } catch (e) { toast.err(e instanceof ApiError ? e.message : 'حصل خطأ، حاول مرة تانية') } finally { setBusy(false) }
  }
  async function sendMail() {
    if (!auth.currentUser) return
    try { await sendEmailVerification(auth.currentUser); setMailSent(true); toast.ok('بعتنا لك رسالة التفعيل. شوف الإيميل (ومن ضمنه Spam)') } catch { toast.err('ماقدرناش نبعت الرسالة دلوقتي، جرّب بعد شوية') }
  }
  async function recheck() {
    try { await auth.currentUser?.reload() } catch { /* offline */ }
    setVerified(auth.currentUser?.emailVerified === true)
    await load()
  }

  if (err) return <div className="mx-auto max-w-3xl px-4 py-10"><ErrorBox error={err} onRetry={() => void load()} /></div>
  if (!me) return <Spinner />
  const r = me.rewards
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <header>
        <h1 className="font-display text-3xl">ادعو صحابك واكسب تمييز مجاني</h1>
        <p className="mt-2 text-mute">كل صاحب بتدعوه وينشر أول إعلان ليه بتاخد {fmtNum(r.referrer)} تمييز مجاني ({fmtNum(r.featuredDays)} أيام أول القائمة){r.referee > 0 ? `، وهو كمان بياخد ${fmtNum(r.referee)} هدية` : ''}.</p>
      </header>

      {!me.enabled && <p className="panel border-sand p-4 text-sm" role="status">نظام الدعوات متوقف مؤقتًا. اللي كسبته قبل كده لسه تقدر تستخدمه.</p>}

      {!verified && (
        <section className="panel space-y-2 border-sand p-4 text-sm" role="status">
          <p><strong>فعّل بريدك الإلكتروني.</strong> المكافآت بتتضاف بس لما بريدك وبريد صاحبك يكونوا متفعّلين، ده بيحمينا كلنا من الحسابات الوهمية.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary !py-1.5" disabled={mailSent} onClick={() => void sendMail()}>{mailSent ? 'اتبعتت الرسالة' : 'ابعت لي رسالة التفعيل'}</button>
            <button type="button" className="btn-ghost !py-1.5" onClick={() => void recheck()}>فعّلت، حدّث</button>
          </div>
        </section>
      )}

      {me.myReferral && (
        <section className="panel space-y-1 p-4 text-sm">
          <p>اتدعيت بواسطة <strong>{me.myReferral.referrer}</strong>: <Badge tone={tone(me.myReferral.status)}>{STATUS[me.myReferral.status] ?? me.myReferral.status}</Badge></p>
          {me.myReferral.status === 'pending' && <p className="text-mute">عشان تاخد هديتك: {r.milestoneLabel}، وفعّل بريدك. المكافأة بتتضاف بعد {fmtNum(r.holdHours)} ساعة من تحقيق الشرط.</p>}
          {me.myReferral.status === 'qualified' && <p className="text-mute">اتحقق الشرط. المكافأة بتتضاف تلقائيًا خلال {fmtNum(r.holdHours)} ساعة بالكتير.</p>}
        </section>
      )}

      <section className="panel space-y-3 p-5">
        <h2 className="text-lg font-semibold">رابط دعوتك</h2>
        <div className="flex flex-wrap gap-2">
          <input className="field min-w-0 flex-1" dir="ltr" readOnly value={me.link} onFocus={(e) => e.currentTarget.select()} aria-label="رابط الدعوة" />
          <button type="button" className="btn-primary" onClick={() => void copy()}>نسخ</button>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn-ghost" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text)}`}>ابعته على واتساب</a>
          <button type="button" className="btn-ghost" onClick={() => void share()}>مشاركة</button>
        </div>
        <p className="text-xs text-mute">كودك: <bdi dir="ltr" className="select-all font-mono">{me.code}</bdi>. صاحبك لازم يسجّل بالرابط ده في أول أيام من إنشاء حسابه.</p>
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="إحصائيات الدعوات">
        {([['اللي دعيتهم', me.invited], ['في الانتظار', me.pending], ['اتفعّلت مكافأتهم', me.rewarded], ['تمييزات متاحة', me.credits]] as const).map(([l, v]) => (
          <div key={l} className="panel p-4 text-center"><p className="font-display text-2xl text-nile">{fmtNum(v)}</p><p className="text-xs text-mute">{l}</p></div>
        ))}
      </section>

      <section className="panel space-y-3 p-5">
        <h2 className="text-lg font-semibold">استخدم تمييزاتك المجانية</h2>
        {me.credits < 1 ? <p className="text-sm text-mute">مفيش تمييزات متاحة دلوقتي. لما حد من اللي دعيتهم يحقق الشرط ({r.milestoneLabel}) بتتضاف هنا.</p>
          : !r.featuredEnabled ? <p className="text-sm text-mute">الإعلانات المميزة متوقفة مؤقتًا. تمييزاتك محفوظة.</p>
          : units.length === 0 ? <Empty title="مفيش إعلان منشور تميّزه" hint="انشر إعلان الأول، وبعدين استخدم التمييز." action={<Link className="btn-primary" to="/dashboard/new">أضف إعلان</Link>} />
          : (
            <div className="flex flex-wrap items-center gap-2">
              <select className="field !w-auto min-w-[14rem] flex-1" value={unitId} onChange={(e) => setUnitId(e.target.value)} aria-label="الإعلان">
                {units.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
              </select>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void redeem()}>ميّز إعلاني ({fmtNum(r.featuredDays)} أيام)</button>
            </div>
          )}
      </section>

      <section className="panel space-y-2 p-5">
        <h2 className="text-lg font-semibold">دعواتك</h2>
        {me.referrals.length === 0 ? <p className="text-sm text-mute">لسه محدش سجّل بالرابط بتاعك.</p> : (
          <ul className="divide-y divide-line text-sm">
            {me.referrals.map((x, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 py-2">
                <span>{x.name}</span><Badge tone={tone(x.status)}>{STATUS[x.status] ?? x.status}</Badge>
                <span className="ms-auto text-mute">{x.createdAt ? new Date(x.createdAt).toLocaleDateString('ar-EG') : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-xs text-mute">بنراجع الدعوات لحماية الموقع من الحسابات الوهمية: الدعوة اللي شكلها مش طبيعي بتتأخر لحد مراجعة الإدارة، والحد الأقصى {fmtNum(r.max)} مكافأة للحساب الواحد. المكافأة تمييز مجاني فقط، مش فلوس.</p>
    </div>
  )
}
