import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { ar } from '../i18n/ar'
import { rt } from '../i18n/rent'

/** The signed-in member's pages, in one drop-down under their name (the header used to line up eight links, which wrapped and crowded the search link). */
export function UserMenu() {
  const { profile, isAdmin, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()

  useEffect(() => { setOpen(false) }, [pathname]) // moving to another page closes it
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const item = 'block rounded-field px-3 py-2 text-start hover:bg-line/60'
  return (
    <div ref={box} className="relative">
      <button type="button" className="btn-ghost max-w-44 gap-1.5" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="truncate">{profile?.displayName || ar.nav.account}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div role="menu" aria-label={ar.nav.account} className="panel absolute end-0 z-40 mt-2 w-56 p-1.5 shadow-lg">
          <Link role="menuitem" to="/me" className={item}>كل بياناتي</Link>
          <Link role="menuitem" to="/account" className={item}>{ar.nav.account}</Link>
          <Link role="menuitem" to="/rentals" className={item}>{rt.nav}</Link>
          <Link role="menuitem" to="/dashboard" className={item}>{ar.nav.dashboard}</Link>
          <Link role="menuitem" to="/plans" className={item}>الباقات</Link>
          <Link role="menuitem" to="/invite" className={item}>ادعو صحابك</Link>
          {isAdmin && <Link role="menuitem" to="/admin" className={item}>{ar.nav.admin}</Link>}
          <hr className="my-1.5 border-line" />
          <button type="button" role="menuitem" className={`${item} w-full`} onClick={() => { setOpen(false); void signOut() }}>{ar.nav.logout}</button>
        </div>
      )}
    </div>
  )
}
