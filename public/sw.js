// Keeps the app shell so it opens instantly and without a connection.
// Market data comes from other hosts and is never cached here.
const CACHE = 'jimmy-shell-v1'
const MAX_FILES = 40

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('jimmy-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

async function save(request, response) {
  if (!response.ok) return
  const cache = await caches.open(CACHE)
  await cache.put(request, response)
  const keys = await cache.keys()
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_FILES)).map((key) => cache.delete(key)))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return

  // Built files carry a content hash in their name, so a saved copy never goes out of date.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            event.waitUntil(save(request, response.clone()))
            return response
          }),
      ),
    )
    return
  }

  // The page itself: newest version first, saved copy only when offline.
  const key = request.mode === 'navigate' ? self.registration.scope : request
  event.respondWith(
    fetch(request)
      .then((response) => {
        event.waitUntil(save(key, response.clone()))
        return response
      })
      .catch(async () => (await caches.match(key)) || Response.error()),
  )
})

// A trade alert brings the open app to the front.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((pages) => (pages[0] ? pages[0].focus() : self.clients.openWindow(self.registration.scope))),
  )
})
