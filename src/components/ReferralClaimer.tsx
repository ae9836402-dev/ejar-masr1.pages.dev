import { useEffect, useRef } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { ApiError, apiPost } from '../lib/api'
import { clearRef, storedRef } from '../lib/refStore'

/**
 * Renders nothing. When a visitor arrived through an invitation link and now has an account, tells the server once ("I was invited by this code").
 * The server decides everything (is the code real, is the account new enough, was the member already invited): this only delivers the code.
 * Definite answers (accepted, or refused for good) forget the code; a temporary problem (offline, busy, signed out) keeps it for the next visit.
 */
export function ReferralClaimer() {
  const { profile } = useAuth()
  const toast = useToast()
  const tried = useRef('')
  useEffect(() => {
    const code = storedRef()
    if (!profile || !code) return
    const key = `${profile.uid}:${code}`
    if (tried.current === key) return
    tried.current = key
    apiPost<{ referrer: string }>('/api/referral', { action: 'claim', code })
      .then((r) => { clearRef(); toast.ok(`اتسجّلت دعوتك من ${r.referrer}. افتح «ادعو صحابك» تعرف إيه المطلوب عشان تاخد هديتك`) })
      .catch((e) => { if (e instanceof ApiError && e.status < 500 && ![401, 429].includes(e.status) && e.code !== 'conflict') clearRef() })
  }, [profile, toast])
  return null
}
