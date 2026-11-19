importScripts('/scram/scramjet.all.js')

const { ScramjetServiceWorker } = $scramjetLoadWorker()
let scramjet = null

const isScramjetRequest = (url) => {
  const { pathname } = new URL(url)
  return pathname.startsWith('/scramjet/') || pathname === '/scram/scramjet.wasm.wasm'
}

async function handleRequest(event) {
  scramjet ??= new ScramjetServiceWorker()
  await scramjet.loadConfig()
  if (scramjet.route(event)) return scramjet.fetch(event)
  return fetch(event.request)
}

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  if (isScramjetRequest(event.request.url)) event.respondWith(handleRequest(event))
})
