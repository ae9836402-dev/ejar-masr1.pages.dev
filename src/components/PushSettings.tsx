import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ApiError } from '../lib/api'
import { disablePush, enablePush, isInstalledApp, isIos, isSubscribedHere, pushConfig, pushSupported, sendTestPush, type PushConfig } from '../lib/push'

/** "Phone notifications" card (Account > Notifications). Hidden entirely while the site has no push keys configured. */
export function PushSettings() {
  const { user } = useAuth()
  const toast = useToast()
  const [cfg, setCfg] = useState<PushConfig | null>(null)
  const [here, setHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const uid = user?.uid

  const refresh = useCallback(async () => {
    if (!uid) return
    try { setCfg(await pushConfig()) } catch { setCfg(null) }
    setHere(await isSubscribedHere(uid))
  }, [uid])
  useEffect(() => { void refresh() }, [refresh])

  if (!uid || !cfg?.enabled || !cfg.publicKey) return null
  const key = cfg.publicKey
  const ios = isIos()
  const supported = pushSupported()
  const needsInstall = ios && !isInstalledApp() // iPhone only delivers web notifications to an app added to the Home Screen
  const denied = supported && typeof Notification !== 'undefined' && Notification.permission === 'denied'

  async function turnOn() {
    setBusy(true)
    const r = await enablePush(uid!, key)
    setBusy(false)
    if (r === 'ok') toast.ok('تمام! هيجيلك إشعار على الجهاز ده لأي حاجة تخص حسابك')
    else if (r === 'denied') toast.err('الإشعارات اتقفلت من إعدادات المتصفح. فعّلها من إعدادات الموقع وجرّب تاني')
    else toast.err('ماقدرناش نفعّل الإشعارات دلوقتي، جرّب بعد شوية')
    await refresh()
  }
  async function turnOff() { setBusy(true); await disablePush(); setBusy(false); toast.ok('اتقفلت الإشعارات على الجهاز ده'); await refresh() }
  async function test() {
    setBusy(true)
    try { const r = await sendTestPush(); toast[r.sent > 0 ? 'ok' : 'err'](r.sent > 0 ? 'ابعتنالك إشعار تجريبي' : 'مفيش جهاز متفعّل عليه الإشعارات') } catch (e) { toast.err(e instanceof ApiError ? e.message : 'حصل خطأ، جرّب تاني') } finally { setBusy(false) }
  }

  return (
    <section className="panel mb-4 space-y-3 p-4" aria-label="إشعارات الهاتف">
      <h2 className="text-lg font-semibold">إشعارات الهاتف</h2>
      <p className="text-sm text-mute">يوصلك إشعار على جهازك لما يحصل أي حاجة تخص حسابك (طلب إيجار، دفعة، قرار من الإدارة...) حتى لو الموقع مقفول.</p>
      {!supported ? (
        <p className="text-sm text-danger">{needsInstall || ios ? 'على iPhone: افتح الموقع في Safari، اضغط «مشاركة» ثم «إضافة إلى الشاشة الرئيسية»، وبعدها افتح التطبيق من الأيقونة وفعّل الإشعارات من هنا.' : 'المتصفح ده مش بيدعم إشعارات الهاتف. جرّب Chrome أو Safari أو Firefox.'}</p>
      ) : denied ? (
        <p className="text-sm text-danger">الإشعارات متقفلة للموقع ده من إعدادات المتصفح. افتح إعدادات الموقع (علامة القفل جنب العنوان) وفعّل «الإشعارات»، وبعدين ارجع هنا.</p>
      ) : here ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-nile">✓ شغّالة على الجهاز ده</span>
          <button type="button" className="btn-ghost !py-1.5" disabled={busy} onClick={() => void test()}>ابعت إشعار تجريبي</button>
          <button type="button" className="btn-ghost !py-1.5 text-danger" disabled={busy} onClick={() => void turnOff()}>اقفلها على الجهاز ده</button>
        </div>
      ) : (
        <div className="space-y-2">
          {needsInstall && <p className="text-sm text-mute">على iPhone لازم تضيف الموقع للشاشة الرئيسية الأول («مشاركة» ثم «إضافة إلى الشاشة الرئيسية») وتفتحه من الأيقونة.</p>}
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void turnOn()}>{busy ? '...' : 'فعّل إشعارات الهاتف'}</button>
        </div>
      )}
    </section>
  )
}
