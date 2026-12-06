// Service worker: приложение открывается без интернета.
// Список файлов и версия подставляются при сборке (см. vite.config.ts).
const CACHE = 'travel-__VERSION__'
const PRECACHE = __PRECACHE__

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      // Hashed build assets are identical across Origin/encoding variants.
      caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then(async (res) => {
        if (res.ok) await caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => { /* storage may be full; keep online access */ })
        return res
      })),
    )
    return
  }

  // Страницу и прочие файлы без хеша всегда сверяем с сервером (GitHub Pages кэширует их на 10 минут),
  // чтобы обновления приложения появлялись сразу
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy))
        }
        return res
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true })
        if (hit) return hit
        if (req.mode === 'navigate') {
          const index = await caches.match('./', { ignoreSearch: true })
          if (index) return index
        }
        return Response.error()
      }),
  )
})
