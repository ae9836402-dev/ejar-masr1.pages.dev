/* Minimal service worker: it only makes the installed app show a friendly page instead of the browser's "no internet" dinosaur.
   Pages and data are never cached here (listings change all the time, and the site already has its own caching), so nothing can go stale. */
const OFFLINE = '/offline.html'
const CACHE = 'ejar-offline-v2'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return // everything except opening a page goes straight to the network, untouched
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)))
})

/* ---- Phone notifications (Web Push). The server sends an ENCRYPTED message that only this browser can read: { title, body, url, tag }. ---- */
self.addEventListener('push', (e) => {
  let data = {}
  try { data = e.data ? e.data.json() : {} } catch { /* not JSON: show the generic notice below */ }
  const str = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : '')
  // The address a tap opens must be a page of THIS site: anything else (another site, //host, /\host, javascript:) falls back to the notifications list.
  const url = typeof data.url === 'string' && /^\/(?![\/\\])/.test(data.url) ? data.url : '/account?tab=notifications'
  e.waitUntil(self.registration.showNotification(str(data.title, 80) || 'إيجار مصر', {
    body: str(data.body, 200) || 'عندك تحديث جديد على حسابك',
    icon: '/icon-192.png', badge: '/icon-192.png', dir: 'rtl', lang: 'ar',
    ...(str(data.tag, 80) ? { tag: str(data.tag, 80) } : {}), // the same tag replaces the older notice instead of piling up
    data: { url },
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = e.notification.data && typeof e.notification.data.url === 'string' ? e.notification.data.url : '/'
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const open = list.find((c) => new URL(c.url).origin === self.location.origin)
    if (open) {
      try { await open.focus(); if ('navigate' in open) { await open.navigate(url); return } } catch { /* fall through and open a new window */ }
    }
    return self.clients.openWindow(url)
  }))
})
