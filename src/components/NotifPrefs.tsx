import { useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ar } from '../i18n/ar'
import { CATEGORY_LABEL, MUTABLE, loadMuted, saveMuted, type NotifCategory } from '../lib/notif'
import { Spinner } from './ui'

const HINT: Record<string, string> = {
  ads: 'تنبيه لما إعلانك يقرب ينتهي.', favorites: 'لما سعر وحدة في مفضلتك ينزل أو تتأجر أو تتحذف.',
  search: 'لما تظهر وحدات جديدة مطابقة لبحثك المحفوظ.', invites: 'لما صاحبك يدخل بدعوتك وتتفعّل المكافأة.',
}

/** Switches per kind of notification. Contracts, payments, identity, promotion decisions and admin actions are not listed: they cannot be turned off. */
export function NotifPrefs() {
  const { user } = useAuth()
  const toast = useToast()
  const [off, setOff] = useState<NotifCategory[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (user) loadMuted(user.uid).then(setOff).catch(() => setOff([])) }, [user])
  if (!user || off === null) return <Spinner />

  async function toggle(c: NotifCategory, on: boolean) {
    const next = on ? off!.filter((x) => x !== c) : [...off!, c]
    setBusy(true)
    try { await saveMuted(user!.uid, next); setOff(next) } catch { toast.err(ar.errors.generic) } finally { setBusy(false) }
  }

  return (
    <div className="panel space-y-3 p-5">
      <h2 className="text-xl font-semibold">تحكّم في الإشعارات</h2>
      <p className="text-sm text-mute">اختار اللي يوصلك. إشعارات العقود والمدفوعات والتأمين والتوثيق وقرارات الإدارة بتوصلك دايمًا لأنها بتخص فلوسك وحسابك.</p>
      <ul className="divide-y divide-line">
        {MUTABLE.map((c) => (
          <li key={c}>
            <label className="flex items-start gap-3 py-3">
              <input type="checkbox" className="mt-1" checked={!off.includes(c)} disabled={busy} onChange={(e) => void toggle(c, e.target.checked)} />
              <span><span className="block font-medium">{CATEGORY_LABEL[c]}</span><span className="block text-sm text-mute">{HINT[c]}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-mute">لو قفلت نوع، موبايلك مش بيرن بيه. والمفضلة والبحث المحفوظ (اللي بيتشيكوا من متصفحك) مش بتتعمل أصلًا.</p>
    </div>
  )
}
