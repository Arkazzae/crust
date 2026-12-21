// The service worker. scripts/offline.ts strips the types, puts the build's file list and version
// in front and writes it to the site root as sw.js, so its scope is the whole site.
declare const crustFiles: string[]
declare const crustVersion: string

{
  interface Extendable extends Event {
    waitUntil(promise: Promise<unknown>): void
  }
  interface Fetching extends Extendable {
    readonly request: Request
    respondWith(response: Promise<Response>): void
  }
  interface Scope {
    readonly registration: { readonly scope: string }
    readonly clients: { claim(): Promise<void> }
    skipWaiting(): Promise<void>
    addEventListener(type: 'install' | 'activate', listener: (event: Extendable) => void): void
    addEventListener(type: 'fetch', listener: (event: Fetching) => void): void
    addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  }

  const worker = self as unknown as Scope
  const name = 'crust-' + crustVersion
  const root = new URL(worker.registration.scope)
  const index = new URL('index.html', root).href
  const known = new Set(crustFiles.map(file => new URL(file, root).href))

  // Every file the Studio and Code use, fetched past the HTTP cache so a new version never mixes with the last.
  worker.addEventListener('install', event => {
    event.waitUntil(caches.open(name).then(cache =>
      cache.addAll(crustFiles.map(file => new Request(new URL(file, root), { cache: 'reload' })))))
  })

  // A new version waits until the page asks for it, because an open page still loads its own chunks lazily.
  worker.addEventListener('message', event => {
    if (event.data === 'update') void worker.skipWaiting()
  })

  // Earlier versions leave. The first version takes the page that installed it, so it works offline at once.
  worker.addEventListener('activate', event => {
    event.waitUntil(caches.keys()
      .then(names => Promise.all(names.filter(key => key.startsWith('crust-') && key !== name).map(key => caches.delete(key))))
      .then(() => worker.clients.claim()))
  })

  // Only the site's own files come from the cache. Sampled instruments and the source archive use the network as before.
  worker.addEventListener('fetch', event => {
    const { request } = event
    if (request.method !== 'GET') return
    const url = new URL(request.url)
    const path = url.origin + url.pathname
    const page = request.mode === 'navigate' && (path === root.href || path === index)
    if (!page && !known.has(path)) return
    event.respondWith(caches.open(name)
      .then(cache => cache.match(page ? index : path))
      .then(hit => hit ?? fetch(request)))
  })
}
