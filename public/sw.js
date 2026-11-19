importScripts('/scram/scramjet.all.js')

const { ScramjetServiceWorker } = $scramjetLoadWorker()
let scramjet = null

const isScramjetRequest = (url) => {
  const { pathname } = new URL(url)
  return pathname.startsWith('/scramjet/') || pathname === '/scram/scramjet.wasm.wasm'
}

// A proxied site that sends COOP same-origin and COEP wants a cross-origin isolated page, for
// SharedArrayBuffer (Blockshooter is one). Scramjet drops those headers, so tell the app: a page
// that is not isolated reopens the browser as its isolated page (/?isolated, src/proxy.ts).
const isolation = new BroadcastChannel('abstract:isolation')
const FRAMES = ['document', 'iframe', 'worker', 'sharedworker']

const header = (headers, name) => {
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) return String(Array.isArray(value) ? value[0] : value)
  }
  return ''
}

function onResponse(event) {
  // An isolated page blocks any frame or worker that sends no COEP, and the proxied ones come from
  // here. Scramjet adds it only when this worker is isolated itself, so set it whatever it decided.
  if (FRAMES.includes(event.destination)) {
    for (const key of Object.keys(event.responseHeaders)) {
      if (key.toLowerCase() === 'cross-origin-embedder-policy') delete event.responseHeaders[key]
    }
    event.responseHeaders['Cross-Origin-Embedder-Policy'] = 'require-corp'
  }
  if (event.destination !== 'iframe') return
  const upstream = event.rawResponse?.rawHeaders
  const opener = header(upstream, 'cross-origin-opener-policy').trim().toLowerCase()
  const embedder = header(upstream, 'cross-origin-embedder-policy').trim().toLowerCase()
  if (!opener.startsWith('same-origin') || !/^(require-corp|credentialless)\b/.test(embedder)) return
  const urls = [event.url.href, event.rawResponse?.finalURL].filter(Boolean)
  isolation.postMessage({ type: 'wants-isolation', urls })
}

async function handleRequest(event) {
  if (!scramjet) {
    scramjet = new ScramjetServiceWorker()
    scramjet.addEventListener('handleResponse', onResponse)
  }
  await scramjet.loadConfig()
  if (scramjet.route(event)) return scramjet.fetch(event)
  return fetch(event.request)
}

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  if (isScramjetRequest(event.request.url)) event.respondWith(handleRequest(event))
})
