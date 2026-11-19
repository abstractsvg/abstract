// /blox/: Roblox's browser client (binary type WebClientApp), self-hosted.
// Serves the host page (webblox/), the epoxy Wisp client bundle it imports, and
// the Emscripten engine pulled by scripts/fetch-webblox.mjs into
// vendor/webblox/engine/. Any engine file missing on disk is streamed from the
// Roblox CDN the engine was pulled from (version.json → source), so the page
// works before the full fetch has finished.
//
// Every response is cross-origin isolated (COOP same-origin + COEP
// require-corp): the engine runs on pthreads over a shared WebAssembly.Memory,
// which needs SharedArrayBuffer. The page must be top-level (its own tab or
// window), never an iframe.
import { createReadStream, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { wispKey } from './proxy.ts'

export const BLOX_PREFIX = '/blox/'

const HOST_FILES: Record<string, true> = { 'index.html': true, 'host.js': true, 'host.css': true, 'sw.js': true }
const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
}
// Engine content paths as the metadata list writes them; anything else is not
// something the engine asks for.
const ENGINE_PATH = /^[A-Za-z0-9_@ .()+-]+(?:\/[A-Za-z0-9_@ .()+-]+)*$/

export type BloxPaths = {
  /** webblox/: index.html, host.js, host.css, sw.js. */
  host: string
  /** vendor/webblox/engine/. */
  engine: string
  /** The epoxy Wisp client bundle (@mercuryworkshop/epoxy-transport's dist/index.mjs). */
  epoxy: string
}

const ISOLATION: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
}

function setIsolation(response: ServerResponse) {
  for (const [key, value] of Object.entries(ISOLATION)) response.setHeader(key, value)
}

function notFound(response: ServerResponse) {
  setIsolation(response)
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.statusCode = 404
  response.end('Not found')
}

function inside(root: string, relative: string): string | null {
  const path = resolve(root, relative)
  return path === root || path.startsWith(`${root}${sep}`) ? path : null
}

export function createBloxHandler(paths: BloxPaths) {
  const host = resolve(paths.host)
  const engine = resolve(paths.engine)
  const epoxy = resolve(paths.epoxy)

  // Revalidated on every load (no-cache + last-modified): the engine keeps the
  // same paths across versions, so a cached WebClient.js must never outlive the
  // WebClient.wasm it was built with.
  function serveFile(request: IncomingMessage, response: ServerResponse, path: string): boolean {
    let info: ReturnType<typeof statSync>
    try {
      info = statSync(path)
      if (!info.isFile()) return false
    } catch {
      return false
    }
    const ext = extname(path).toLowerCase()
    setIsolation(response)
    response.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream')
    response.setHeader('Cache-Control', 'no-cache')
    response.setHeader('Last-Modified', info.mtime.toUTCString())

    const since = Date.parse(String(request.headers['if-modified-since'] ?? ''))
    if (Number.isFinite(since) && Math.floor(info.mtimeMs / 1000) <= Math.floor(since / 1000)) {
      response.statusCode = 304
      response.end()
      return true
    }

    // fetch-webblox.mjs leaves a gzip copy of the ~100 MB engine binary.
    let body = path
    const accepts = /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))
    if (accepts) {
      try {
        if (statSync(`${path}.gz`).isFile()) {
          body = `${path}.gz`
          response.setHeader('Content-Encoding', 'gzip')
          response.setHeader('Vary', 'Accept-Encoding')
        }
      } catch {}
    }
    if (request.method === 'HEAD') {
      response.end()
      return true
    }
    createReadStream(body).on('error', () => response.destroy()).pipe(response)
    return true
  }

  // host.js with its relay keyed: the front proxy only lets /wisp/<key>/ upgrade. Built per
  // request (the file is small) so it never caches a key across a change.
  function serveHostScript(request: IncomingMessage, response: ServerResponse) {
    let code: string
    try {
      code = readFileSync(resolve(host, 'host.js'), 'utf8')
    } catch {
      return notFound(response)
    }
    const key = wispKey()
    const relay = key ? `/wisp/${encodeURIComponent(key)}/` : '/wisp/'
    const marker = 'const RELAY_PATH = "/wisp/";'
    if (!code.includes(marker)) return notFound(response)
    setIsolation(response)
    response.setHeader('Content-Type', MIME_TYPES['.js'])
    response.setHeader('Cache-Control', 'no-store')
    response.end(request.method === 'HEAD' ? undefined : code.replace(marker, `const RELAY_PATH = ${JSON.stringify(relay)};`))
  }

  // The metadata list is the engine's own prefetch list, not a promise that it
  // never asks for anything else, so a file missing from disk comes from the CDN
  // folder the engine was pulled from.
  async function fromCdn(request: IncomingMessage, response: ServerResponse, relative: string) {
    let source: unknown
    try {
      source = JSON.parse(readFileSync(resolve(engine, 'version.json'), 'utf8')).source
    } catch {
      return notFound(response)
    }
    if (typeof source !== 'string' || !source.startsWith('https://setup.rbxcdn.com/webclient/')) return notFound(response)
    let upstream: Response
    try {
      upstream = await fetch(`${source}/${encodeURI(relative)}`, { method: request.method })
    } catch {
      return notFound(response)
    }
    if (!upstream.ok) return notFound(response)
    const ext = extname(relative).toLowerCase()
    setIsolation(response)
    response.setHeader('Content-Type', MIME_TYPES[ext] || upstream.headers.get('content-type') || 'application/octet-stream')
    response.setHeader('Cache-Control', 'no-cache')
    if (request.method === 'HEAD' || !upstream.body) return void response.end()
    Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0])
      .on('error', () => response.destroy())
      .pipe(response)
  }

  return async function handleBlox(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      setIsolation(response)
      response.setHeader('Allow', 'GET, HEAD')
      response.statusCode = 405
      return void response.end('Method not allowed')
    }
    let relative: string
    try {
      relative = decodeURIComponent(pathname.slice(BLOX_PREFIX.length))
    } catch {
      return notFound(response)
    }
    if (relative === '') relative = 'index.html'
    if (relative === 'epoxy.mjs') return void (serveFile(request, response, epoxy) || notFound(response))
    if (relative === 'host.js') return serveHostScript(request, response)
    if (Object.hasOwn(HOST_FILES, relative)) {
      return void (serveFile(request, response, resolve(host, relative)) || notFound(response))
    }
    if (!relative.startsWith('engine/')) return notFound(response)
    const enginePath = relative.slice('engine/'.length)
    if (!ENGINE_PATH.test(enginePath) || enginePath.split('/').some((part) => part === '.' || part === '..')) {
      return notFound(response)
    }
    const path = inside(engine, enginePath)
    if (!path) return notFound(response)
    if (serveFile(request, response, path)) return
    await fromCdn(request, response, enginePath)
  }
}
