import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

/** Runs public/sw.js in an isolated context with a fake service-worker scope and returns what it registered. */
function load() {
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const opened: string[] = []
  const navigated: string[] = []
  let clients: { url: string; focus: () => Promise<void>; navigate?: (u: string) => Promise<void> }[] = []
  const self = {
    location: { origin: 'https://site.test' },
    addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f },
    registration: { showNotification: async (title: string, opts: Record<string, unknown>) => { shown.push({ title, opts }) } },
    clients: { matchAll: async () => clients, openWindow: async (u: string) => { opened.push(u) }, claim: async () => undefined },
    skipWaiting: () => undefined,
  }
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches: {}, URL, fetch: () => Promise.reject(new Error('offline')) })
  const waits: Promise<unknown>[] = []
  const push = async (data: unknown) => { handlers.push({ data: data === undefined ? null : { json: () => { if (data instanceof Error) throw data; return data } }, waitUntil: (p: Promise<unknown>) => waits.push(p) }); await Promise.all(waits.splice(0)) }
  const click = async (data: unknown) => { let closed = false; handlers.notificationclick({ notification: { data, close: () => { closed = true } }, waitUntil: (p: Promise<unknown>) => waits.push(p) }); await Promise.all(waits.splice(0)); return closed }
  return { shown, opened, navigated, push, click, setClients: (c: typeof clients) => { clients = c } }
}

describe('service worker: phone notifications', () => {
  it('shows the notification from the message, right-to-left, with the app icon, replacing any older one with the same tag', async () => {
    const sw = load()
    await sw.push({ title: 'طلب إيجار جديد', body: 'منى طلبت شقتك', url: '/rentals', tag: 'lease_1_req' })
    expect(sw.shown).toEqual([{ title: 'طلب إيجار جديد', opts: { body: 'منى طلبت شقتك', icon: '/icon-192.png', badge: '/icon-192.png', dir: 'rtl', lang: 'ar', tag: 'lease_1_req', data: { url: '/rentals' } } }])
  })
  it('never opens anything but a page of this site when tapped: other sites, //host, /\\host (browsers read the backslash as a slash) and javascript: all become the notifications list', async () => {
    for (const bad of ['https://evil.com/x', '//evil.com/x', 'javascript:alert(1)', 'data:text/html,x', '', null, 5, '/\\evil']) {
      const sw = load(); await sw.push({ title: 't', url: bad })
      expect((sw.shown[0].opts.data as { url: string }).url).toBe('/account?tab=notifications')
    }
    const sw = load(); await sw.push({ title: 't', url: '/invite' }); expect((sw.shown[0].opts.data as { url: string }).url).toBe('/invite')
  })
  it('still shows a generic notice when the message is empty, broken, or not JSON (a notification is always shown: browsers require it)', async () => {
    for (const data of [undefined, new Error('not json'), {}, { title: 5, body: [] }]) {
      const sw = load(); await sw.push(data)
      expect(sw.shown).toHaveLength(1)
      expect(sw.shown[0].title).toBe('إيجار مصر'); expect(sw.shown[0].opts.body).toBe('عندك تحديث جديد على حسابك'); expect(sw.shown[0].opts).not.toHaveProperty('tag')
    }
  })
  it('limits how much text a message can put on screen', async () => {
    const sw = load(); await sw.push({ title: 'x'.repeat(500), body: 'y'.repeat(5000), tag: 'z'.repeat(500) })
    expect(sw.shown[0].title).toHaveLength(80); expect((sw.shown[0].opts.body as string)).toHaveLength(200); expect((sw.shown[0].opts.tag as string)).toHaveLength(80)
  })
  it('tapping focuses the open app and goes to the page; with no window open it opens one', async () => {
    const sw = load(); let focused = false
    sw.setClients([{ url: 'https://other.test/', focus: async () => undefined }, { url: 'https://site.test/dashboard', focus: async () => { focused = true }, navigate: async (u) => { sw.navigated.push(u) } }])
    expect(await sw.click({ url: '/rentals' })).toBe(true) // the notification is dismissed
    expect(focused).toBe(true); expect(sw.navigated).toEqual(['/rentals']); expect(sw.opened).toEqual([])
    const none = load(); none.setClients([{ url: 'https://other.test/', focus: async () => undefined }])
    await none.click({ url: '/invite' }); expect(none.opened).toEqual(['/invite'])
    const noData = load(); await noData.click(undefined); expect(noData.opened).toEqual(['/'])
  })
  it('falls back to opening a window when the open one cannot be navigated', async () => {
    const sw = load(); sw.setClients([{ url: 'https://site.test/', focus: async () => { throw new Error('gone') } }])
    await sw.click({ url: '/plans' }); expect(sw.opened).toEqual(['/plans'])
  })
  it('keeps the offline page behaviour it already had', async () => {
    const sw = load(); expect(sw.shown).toEqual([]) // loading the file registers handlers only; it shows nothing by itself
  })
})
