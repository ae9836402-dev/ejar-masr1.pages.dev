import { useEffect } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { syncOnLogin } from '../lib/push'

/** Renders nothing. Once per sign-in, keeps this device's phone-notification link pointing at the right member (see lib/push.ts). */
export function PushSync() {
  const { profile } = useAuth()
  const uid = profile?.uid
  useEffect(() => { if (uid) void syncOnLogin(uid) }, [uid])
  return null
}
