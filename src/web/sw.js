// JARVIS service worker. It keeps the app itself (code, fonts, icons) so it opens instantly and shows an
// honest offline screen. It never stores account data: /api, sign-in and downloads always go to the network.
// __VERSION__ and __SHELL__ are filled in by the build.
const CACHE = 'jarvis-__VERSION__'
const SHELL = __SHELL__
const PAGES = /^\/(?:app|account|signin|signup)\/?$/

self.addEventListener('install', (e) => {
  // Waits until the user accepts the update (or every window is closed), so a running app never changes underneath them.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('jarvis-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})
self.addEventListener('message', (e) => e.data === 'update' && self.skipWaiting())

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return
  if (req.mode === 'navigate') {
    if (PAGES.test(url.pathname)) e.respondWith(page(req))
    return
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/favicon.svg') e.respondWith(caches.match(req).then((hit) => hit || fetch(req)))
})
/** Network first, so a new version is picked up; the stored page when offline or too slow. */
async function page(req) {
  const stored = () => caches.match('/app', { cacheName: CACHE })
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))])
    return res.ok || res.redirected ? res : ((await stored()) ?? res)
  } catch {
    return (await stored()) ?? Response.error()
  }
}

self.addEventListener('push', (e) => {
  let m = {}
  try {
    m = e.data.json()
  } catch {
    /* shown with the defaults */
  }
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(m.title || 'JARVIS', { body: m.body || 'You have a new notification.', tag: m.tag, renotify: !!m.tag, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: m.url } }),
      self.navigator.setAppBadge?.().catch(() => undefined)
    ])
  )
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || '/app', location.origin)
  if (url.origin !== location.origin) return
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
      const open = all.find((c) => PAGES.test(new URL(c.url).pathname))
      if (!open) return self.clients.openWindow(url.href)
      open.postMessage({ type: 'open', target: url.searchParams.get('open') })
      return open.focus()
    })
  )
})
