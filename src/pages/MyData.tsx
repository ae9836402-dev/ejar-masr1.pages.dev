import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Timestamp, collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore'
import { useAuth } from '../contexts/AuthContext'
import { db } from '../lib/firebase'
import { apiPost } from '../lib/api'
import { fmtDate, fmtNum, fmtPrice, isExpired } from '../lib/format'
import { fmtYmd, loadRentals, type RentalsData } from '../lib/rentals'
import { usePageMeta } from '../lib/seo'
import { ownerUnits } from '../lib/units'
import { rt } from '../i18n/rent'
import type { AppNotification, Payment, Unit } from '../lib/types'
import { Badge, Empty, Spinner } from '../components/ui'

type IdStatus = 'none' | 'pending' | 'approved' | 'rejected' | 'revoked'
interface PromoReq { id: string; kind: string; unitTitle: string; planName: string; amount: number; status: string; note: string; createdAt: Date | null }
interface RefMe { enabled: boolean; link: string; credits: number; creditsUsed: number; invited: number; rewarded: number; pending: number }

/** Every section loads on its own: if one fails (quota, rules, offline) the rest of the page still shows. null = still loading, 'err' = failed. */
type Part<T> = T | null | 'err'
const ok = <T,>(p: Part<T>): p is T => p !== null && p !== 'err'

const ID_LABEL: Record<IdStatus, string> = { none: 'لسه ماطلبتش التوثيق', pending: 'قيد المراجعة', approved: 'موثّقة', rejected: 'اترفض', revoked: 'اتلغى' }
const PROMO_LABEL: Record<string, string> = { pending: 'قيد المراجعة', approved: 'اتفعّل', rejected: 'اترفض' }
const dep = (s: string): string => ({ unpaid: 'لسه ماتدفعش', held: 'محجوز', claimed: 'عليه مطالبة', disputed: 'متنازع عليه', settled: 'اتسوّى' } as Record<string, string>)[s] ?? s
const toDate = (v: unknown): Date | null => (v instanceof Timestamp ? v.toDate() : null)

function Section({ id, title, link, children }: { id: string; title: string; link?: { to: string; label: string }; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="font-display text-xl">{title}</h2>
        {link && <Link to={link.to} className="text-sm text-nile underline">{link.label}</Link>}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  )
}

function Stat({ label, value, to, sub }: { label: string; value: string; to?: string; sub?: string }) {
  const body = (
    <>
      <p className="text-sm text-mute">{label}</p>
      <p className="mt-1 font-display text-2xl">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-mute">{sub}</p>}
    </>
  )
  return to ? <Link to={to} className="panel block p-4 hover:border-nile">{body}</Link> : <div className="panel p-4">{body}</div>
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-0"><dt className="text-mute">{k}</dt><dd className="font-medium">{children}</dd></div>
}

const Failed = () => <p className="text-sm text-danger" role="alert">ماقدرناش نحمّل الجزء ده دلوقتي. حدّث الصفحة بعد شوية.</p>
const sumBy = (ps: Payment[], f: (p: Payment) => boolean, pick: (p: Payment) => number): number => ps.filter(f).reduce((s, p) => s + pick(p), 0)

/** /me: everything about the signed-in member in one place (account, ads, rentals as tenant and as owner, money, deposits, favorites, saved searches, notifications, promotions, invitations). Read-only summary; each section links to the page where it is managed. */
export default function MyData() {
  usePageMeta({ title: 'كل بياناتي', noindex: true })
  const { user, profile, favorites } = useAuth()
  const [units, setUnits] = useState<Part<Unit[]>>(null)
  const [asTenant, setAsTenant] = useState<Part<RentalsData>>(null)
  const [asOwner, setAsOwner] = useState<Part<RentalsData>>(null)
  const [saved, setSaved] = useState<Part<number>>(null)
  const [notifs, setNotifs] = useState<Part<AppNotification[]>>(null)
  const [promo, setPromo] = useState<Part<PromoReq[]>>(null)
  const [idStatus, setIdStatus] = useState<Part<IdStatus>>(null)
  const [hasPayout, setHasPayout] = useState<Part<boolean>>(null)
  const [ref, setRef] = useState<Part<RefMe>>(null)

  const load = useCallback(async () => {
    if (!user) return
    const uid = user.uid
    const run = <T,>(set: (v: Part<T>) => void, fn: () => Promise<T>) => { fn().then(set).catch(() => set('err')) }
    run(setUnits, () => ownerUnits(uid))
    run(setAsTenant, () => loadRentals(uid, 'tenantId'))
    run(setAsOwner, () => loadRentals(uid, 'ownerId'))
    run(setSaved, async () => (await getDocs(collection(db, 'users', uid, 'savedSearches'))).size)
    run(setNotifs, async () => (await getDocs(query(collection(db, 'users', uid, 'notifications'), orderBy('createdAt', 'desc'), limit(30)))).docs.map((d) => {
      const x = d.data()
      return { id: d.id, type: x.type, title: String(x.title ?? ''), body: String(x.body ?? ''), unitId: x.unitId ?? null, read: !!x.read, createdAt: toDate(x.createdAt) }
    }))
    run(setPromo, async () => (await getDocs(query(collection(db, 'promoRequests'), where('uid', '==', uid)))).docs.map((d) => {
      const x = d.data()
      return { id: d.id, kind: String(x.kind ?? ''), unitTitle: String(x.unitTitle ?? ''), planName: String(x.planName ?? ''), amount: Number(x.amount) || 0, status: String(x.status ?? 'pending'), note: String(x.note ?? ''), createdAt: toDate(x.createdAt) }
    }).sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)))
    run(setIdStatus, async () => ((await getDoc(doc(db, 'idVerifications', uid))).data()?.status as IdStatus | undefined) ?? 'none')
    run(setHasPayout, async () => (await getDoc(doc(db, 'users', uid, 'payout', 'main'))).exists())
    run(setRef, () => apiPost<RefMe>('/api/referral', { action: 'me' }))
  }, [user])
  useEffect(() => { void load() }, [load])

  const tenantPays = useMemo(() => (ok(asTenant) ? Object.values(asTenant.payments).flat() : []), [asTenant])
  const ownerPays = useMemo(() => (ok(asOwner) ? Object.values(asOwner.payments).flat() : []), [asOwner])

  if (!user || !profile) return <Spinner />

  const now = Date.now()
  const plan = profile.plan && profile.plan.until.getTime() > now ? profile.plan : null
  const unread = ok(notifs) ? notifs.filter((n) => !n.read).length : null
  const myLeasesT = ok(asTenant) ? asTenant.leases : []
  const myLeasesO = ok(asOwner) ? asOwner.leases : []
  const nextDue = tenantPays.filter((p) => ['due', 'failed'].includes(p.status) && myLeasesT.some((l) => l.id === p.leaseId && l.status === 'active')).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  const deposits = [...myLeasesT.map((l) => ({ l, role: 'tenant' as const })), ...myLeasesO.map((l) => ({ l, role: 'owner' as const }))].filter(({ l }) => l.depositStatus !== 'none')
  const unitsActive = ok(units) ? units.filter((u) => u.status === 'active' && !isExpired(u.expiresAt)).length : null

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header className="panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <h1 className="font-display text-3xl">{profile.displayName || 'كل بياناتي'}</h1>
          <p className="mt-1 text-sm text-mute" dir="ltr">{profile.email}</p>
          <p className="mt-2 flex flex-wrap gap-2">
            <Badge tone="plain">{profile.accountType === 'broker' ? 'سمسار / شركة' : 'مالك'}</Badge>
            {profile.role === 'admin' && <Badge tone="sand">أدمن</Badge>}
            {profile.verified && <Badge tone="sand">موثّق</Badge>}
            {plan && <Badge tone="nile">باقة {plan.name}</Badge>}
            {profile.banned && <Badge tone="sand">الحساب موقوف</Badge>}
          </p>
        </div>
        <Link to="/account?tab=profile" className="btn-ghost">تعديل الاسم ونوع الحساب</Link>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="إعلاناتي" value={ok(units) ? fmtNum(units.length) : '…'} sub={unitsActive !== null ? `${fmtNum(unitsActive)} معروض دلوقتي` : undefined} to="/dashboard" />
        <Stat label="إيجاراتي (كمستأجر)" value={ok(asTenant) ? fmtNum(myLeasesT.length) : '…'} sub={ok(asTenant) ? `${fmtNum(myLeasesT.filter((l) => l.status === 'active').length)} شغّال` : undefined} to="/rentals" />
        <Stat label="عقودي (كمالك)" value={ok(asOwner) ? fmtNum(myLeasesO.length) : '…'} sub={ok(asOwner) ? `${fmtNum(myLeasesO.filter((l) => l.status === 'requested').length)} طلب جديد` : undefined} to="/dashboard" />
        <Stat label="المفضلة" value={fmtNum(favorites.size)} to="/account?tab=favorites" />
        <Stat label="عمليات بحث محفوظة" value={ok(saved) ? fmtNum(saved) : '…'} to="/account?tab=saved" />
        <Stat label="إشعارات جديدة" value={unread !== null ? fmtNum(unread) : '…'} to="/account?tab=notifications" />
        <Stat label="طلبات الترويج" value={ok(promo) ? fmtNum(promo.length) : '…'} to="/plans" />
        <Stat label="الدعوات" value={ok(ref) ? fmtNum(ref.invited) : '…'} sub={ok(ref) ? `${fmtNum(ref.credits)} تمييز متاح` : undefined} to="/invite" />
      </div>

      <Section id="sec-account" title="حسابي" link={{ to: '/account?tab=identity', label: 'توثيق الهوية' }}>
        <dl className="text-sm">
          <Row k="الاسم">{profile.displayName}</Row>
          <Row k="الإيميل"><span dir="ltr">{profile.email}</span> {user.emailVerified ? <Badge tone="nile">مفعّل</Badge> : <Badge tone="sand">مش مفعّل</Badge>}</Row>
          <Row k="تاريخ الانضمام">{fmtDate(profile.createdAt) || '—'}</Row>
          <Row k="توثيق الهوية">{ok(idStatus) ? <Badge tone={idStatus === 'approved' ? 'nile' : 'plain'}>{ID_LABEL[idStatus] ?? idStatus}</Badge> : idStatus === 'err' ? '—' : '…'}</Row>
          <Row k="حساب استلام الإيجار">{ok(hasPayout) ? (hasPayout ? <Badge tone="nile">متسجّل</Badge> : <Link to="/account?tab=payout" className="text-nile underline">سجّله دلوقتي</Link>) : hasPayout === 'err' ? '—' : '…'}</Row>
          <Row k="الباقة">{plan ? `${plan.name} حتى ${fmtDate(plan.until)}` : 'مفيش باقة شغّالة'}</Row>
          {plan && <Row k="حدود الباقة">{fmtNum(plan.maxAds)} إعلان · {fmtNum(plan.revealLimit)} كشف تواصل يوميًا{plan.creditsLeft ? ` · ${fmtNum(plan.creditsLeft)} تمييز متبقي` : ''}</Row>}
        </dl>
      </Section>

      <Section id="sec-units" title="إعلاناتي" link={{ to: '/dashboard', label: 'إدارة الإعلانات' }}>
        {units === 'err' ? <Failed /> : units === null ? <Spinner /> : units.length === 0 ? <Empty title="لسه ماضفتش وحدات." action={<Link to="/dashboard/new" className="btn-primary">أضف وحدتك</Link>} /> : (
          <ul className="divide-y divide-line text-sm">
            {units.slice(0, 8).map((u) => {
              const expired = isExpired(u.expiresAt)
              return (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link to={`/unit/${u.id}`} className="font-medium hover:text-nile">{u.title}</Link>
                    <p className="text-xs text-mute">{fmtPrice(u.price, u.rentType)} · {u.governorateName} — {u.areaName}</p>
                  </div>
                  <Badge tone={u.status === 'active' && !expired ? 'nile' : 'plain'}>{expired ? 'انتهت المدة' : u.status === 'active' ? 'معروضة' : u.status === 'hidden' ? 'مخفية' : u.status === 'rented' ? 'مؤجرة' : 'محذوفة'}</Badge>
                </li>
              )
            })}
            {units.length > 8 && <li className="py-2.5 text-mute">و{fmtNum(units.length - 8)} إعلان تانيين في <Link to="/dashboard" className="text-nile underline">لوحة المعلن</Link>.</li>}
          </ul>
        )}
      </Section>

      <Section id="sec-tenant" title="إيجاراتي كمستأجر" link={{ to: '/rentals', label: 'تفاصيل ودفع' }}>
        {asTenant === 'err' ? <Failed /> : asTenant === null ? <Spinner /> : myLeasesT.length === 0 ? <Empty title={rt.empty} action={<Link to="/search" className="btn-primary">{rt.browse}</Link>} /> : (
          <>
            <dl className="mb-3 text-sm">
              <Row k="إجمالي اللي دفعته">{fmtNum(sumBy(tenantPays, (p) => p.status === 'paid', (p) => p.amount))} جنيه</Row>
              <Row k="أقرب قسط عليك">{nextDue ? `${fmtNum(nextDue.amount)} جنيه · ${fmtYmd(nextDue.dueDate)}` : 'مفيش أقساط مستحقة'}</Row>
            </dl>
            <LeaseList leases={myLeasesT} who="owner" />
          </>
        )}
      </Section>

      <Section id="sec-owner" title="عقودي كمالك" link={{ to: '/dashboard', label: 'الطلبات والتحويلات' }}>
        {asOwner === 'err' ? <Failed /> : asOwner === null ? <Spinner /> : myLeasesO.length === 0 ? <p className="text-sm text-mute">لسه مفيش طلبات إيجار على وحداتك.</p> : (
          <>
            <dl className="mb-3 text-sm">
              <Row k="اتحوّل لك">{fmtNum(sumBy(ownerPays, (p) => p.status === 'paid' && p.payoutStatus === 'paid', (p) => p.netCents / 100))} جنيه</Row>
              <Row k="في انتظار التحويل">{fmtNum(sumBy(ownerPays, (p) => p.status === 'paid' && p.payoutStatus === 'pending', (p) => p.netCents / 100))} جنيه</Row>
              <Row k="محجوز لحد تأكيد المستأجر">{fmtNum(sumBy(ownerPays, (p) => p.status === 'paid' && p.payoutStatus === 'held', (p) => p.netCents / 100))} جنيه</Row>
            </dl>
            <LeaseList leases={myLeasesO} who="tenant" />
          </>
        )}
      </Section>

      <Section id="sec-deposits" title="التأمينات">
        {asTenant === null || asOwner === null ? <Spinner /> : deposits.length === 0 ? <p className="text-sm text-mute">مفيش تأمينات على أي عقد.</p> : (
          <ul className="divide-y divide-line text-sm">
            {deposits.map(({ l, role }) => (
              <li key={`${role}-${l.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span>{l.unitTitle} <span className="text-mute">· {role === 'tenant' ? 'دفعته كمستأجر' : 'على وحدتك'} · {fmtNum(l.depositCents / 100)} جنيه</span></span>
                <Badge tone={l.depositStatus === 'held' ? 'nile' : 'plain'}>{dep(l.depositStatus)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="sec-notifs" title="آخر الإشعارات" link={{ to: '/account?tab=notifications', label: 'كل الإشعارات' }}>
        {notifs === 'err' ? <Failed /> : notifs === null ? <Spinner /> : notifs.length === 0 ? <p className="text-sm text-mute">مفيش إشعارات.</p> : (
          <ul className="divide-y divide-line text-sm">
            {notifs.slice(0, 5).map((n) => (
              <li key={n.id} className={`py-2.5 ${n.read ? 'opacity-70' : ''}`}>
                <p className="font-medium">{n.title}</p>
                <p className="text-mute">{n.body}</p>
                <p className="text-xs text-mute">{fmtDate(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="sec-promo" title="طلبات الترويج والباقات" link={{ to: '/plans', label: 'الباقات' }}>
        {promo === 'err' ? <Failed /> : promo === null ? <Spinner /> : promo.length === 0 ? <p className="text-sm text-mute">لسه ماطلبتش تمييز أو باقة.</p> : (
          <ul className="divide-y divide-line text-sm">
            {promo.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span>{r.kind === 'plan' ? `باقة ${r.planName}` : `تمييز: ${r.unitTitle}`} <span className="text-mute">· {fmtNum(r.amount)} جنيه · {fmtDate(r.createdAt)}</span>{r.note && <span className="block text-xs text-mute">{r.note}</span>}</span>
                <Badge tone={r.status === 'approved' ? 'nile' : 'plain'}>{PROMO_LABEL[r.status] ?? r.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="sec-ref" title="دعواتي" link={{ to: '/invite', label: 'رابط الدعوة' }}>
        {ref === 'err' ? <p className="text-sm text-mute">بيانات الدعوات مش متاحة دلوقتي.</p> : ref === null ? <Spinner /> : (
          <dl className="text-sm">
            <Row k="اللي دعيتهم">{fmtNum(ref.invited)}</Row>
            <Row k="اتفعّلت لهم المكافأة">{fmtNum(ref.rewarded)}</Row>
            <Row k="في الانتظار">{fmtNum(ref.pending)}</Row>
            <Row k="تمييز متاح / مستخدم">{fmtNum(ref.credits)} / {fmtNum(ref.creditsUsed)}</Row>
          </dl>
        )}
      </Section>
    </div>
  )
}

function LeaseList({ leases, who }: { leases: RentalsData['leases']; who: 'owner' | 'tenant' }) {
  return (
    <ul className="divide-y divide-line text-sm">
      {leases.slice(0, 6).map((l) => (
        <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <Link to={`/unit/${l.unitId}`} className="font-medium hover:text-nile">{l.unitTitle}</Link>
            <p className="text-xs text-mute">{who === 'owner' ? `المالك: ${l.ownerName}` : `المستأجر: ${l.tenantName}`} · {fmtYmd(l.startDate)} → {fmtYmd(l.endDate)} · {fmtNum(l.total)} جنيه</p>
          </div>
          <Badge tone={l.status === 'active' ? 'nile' : 'plain'}>{rt.status[l.status]}</Badge>
        </li>
      ))}
      {leases.length > 6 && <li className="py-2.5 text-mute">و{fmtNum(leases.length - 6)} عقد تاني في الصفحة التفصيلية.</li>}
    </ul>
  )
}
