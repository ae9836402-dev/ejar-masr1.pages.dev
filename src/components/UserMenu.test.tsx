import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ value: { profile: { displayName: 'أحمد حامد' }, isAdmin: false, signOut: vi.fn() } }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth.value }))

import { UserMenu } from './UserMenu'
import { ar } from '../i18n/ar'
import { rt } from '../i18n/rent'

const open = () => { render(<MemoryRouter><UserMenu /></MemoryRouter>); fireEvent.click(screen.getByRole('button', { name: /أحمد حامد/ })) }
const labels = () => screen.getAllByRole('menuitem').map((e) => e.textContent)
beforeEach(() => { auth.value = { profile: { displayName: 'أحمد حامد' }, isAdmin: false, signOut: vi.fn() } })

describe('UserMenu', () => {
  it('is closed until the name is pressed', () => {
    render(<MemoryRouter><UserMenu /></MemoryRouter>)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: /أحمد حامد/ })).toHaveAttribute('aria-expanded', 'false')
  })
  it('lists the member\'s pages in a fixed order, with the sign-out last', () => {
    open()
    expect(labels()).toEqual(['كل بياناتي', ar.nav.account, rt.nav, ar.nav.dashboard, 'الباقات', 'ادعو صحابك', ar.nav.logout])
  })
  it('points every page link at the right address', () => {
    open()
    const hrefs = screen.getAllByRole('menuitem').filter((e) => e.tagName === 'A').map((e) => e.getAttribute('href'))
    expect(hrefs).toEqual(['/me', '/account', '/rentals', '/dashboard', '/plans', '/invite'])
  })
  it('adds the admin page (before sign-out) for admins only', () => {
    auth.value = { ...auth.value, isAdmin: true }
    open()
    expect(labels()).toEqual(['كل بياناتي', ar.nav.account, rt.nav, ar.nav.dashboard, 'الباقات', 'ادعو صحابك', ar.nav.admin, ar.nav.logout])
  })
  it('closes with Escape and when the member clicks elsewhere', () => {
    open(); expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' }); expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /أحمد حامد/ })); expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.mouseDown(document.body); expect(screen.queryByRole('menu')).toBeNull()
  })
  it('signing out calls signOut and closes the menu', () => {
    open(); fireEvent.click(screen.getByRole('menuitem', { name: ar.nav.logout }))
    expect(auth.value.signOut).toHaveBeenCalledTimes(1); expect(screen.queryByRole('menu')).toBeNull()
  })
})
