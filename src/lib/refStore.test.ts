import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REF_KEEP_MS, captureRef, clearRef, storedRef } from './refStore'

function fakeStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) }, raw: m }
}
let store = fakeStorage()
beforeEach(() => { store = fakeStorage(); vi.stubGlobal('localStorage', store) })
afterEach(() => { vi.unstubAllGlobals() })

describe('invitation code from a share link', () => {
  it('remembers a well-formed code (any case) and hands it back', () => {
    captureRef('?utm=x&ref=abcd2345', 1000)
    expect(storedRef(2000)).toBe('ABCD2345')
  })
  it('ignores anything that is not exactly a code: markup, other shapes, empty', () => {
    for (const bad of ['?ref=', '?ref=ABC', '?ref=<script>alert(1)</script>', '?ref=ABCD-234', '?other=ABCD2345', '']) { captureRef(bad); expect(storedRef()).toBeNull() }
    expect(store.raw.size).toBe(0)
  })
  it('a new link replaces the old one; clearing forgets it', () => {
    captureRef('?ref=AAAAAAAA', 1); captureRef('?ref=BBBBBBBB', 2)
    expect(storedRef(3)).toBe('BBBBBBBB')
    clearRef()
    expect(storedRef(3)).toBeNull()
  })
  it('forgets a code after 30 days, and refuses a tampered one stored in the browser', () => {
    captureRef('?ref=ABCD2345', 1000)
    expect(storedRef(1000 + REF_KEEP_MS)).toBe('ABCD2345')
    expect(storedRef(1000 + REF_KEEP_MS + 1)).toBeNull()
    expect(store.raw.size).toBe(0)
    store.setItem('ejar_ref', JSON.stringify({ code: '<img src=x onerror=alert(1)>', at: Date.now() }))
    expect(storedRef()).toBeNull()
    store.setItem('ejar_ref', '{not json')
    expect(storedRef()).toBeNull()
  })
  it('never throws when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } })
    expect(() => { captureRef('?ref=ABCD2345'); clearRef() }).not.toThrow()
    expect(storedRef()).toBeNull()
  })
})
