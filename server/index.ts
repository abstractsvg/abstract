import { createReadStream, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { handleAiAdmin } from './ai-admin.ts'
import { handleAiChat, handleAiModels, type AiConfig } from './ai.ts'
import { createChat } from './chat.ts'
import { handleGameProxy } from './games.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM, proxyMusic } from './music.ts'
import { handleOperations, recordServerLog } from './operations.ts'
import { handleWispUpgrade } from './proxy.ts'
import { handleUpdates, handleUpdatesAdmin } from './updates.ts'

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../.env.local'))
} catch {}

const ai: AiConfig = {
  apiKey: process.env.ai_key,
  userDailyTokenLimit: Number(process.env.ai_user_daily_token_limit) || 250_000,
  maxOutputTokens: Number(process.env.ai_max_output_tokens) || 1024,
  usageFile: process.env.ai_usage_file || 'data/ai-user-token-usage.json',
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
  getUserId: () => null,
}
const musicUpstream = process.env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM
const handleChat = createChat(resolve(process.env.CHAT_DB_PATH || resolve(import.meta.dirname, '../data/chat.db')), {
  owners: (process.env.CHAT_OWNERS ?? '').split(','),
  sdkDir: resolve(import.meta.dirname, '../sdk'),
  siteName: process.env.CHAT_SITE_NAME,
  publicUrl: process.env.CHAT_PUBLIC_URL,
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
})
ai.getUserId = (request) => handleChat.getUserId(request)
const handleOps = (request: IncomingMessage, response: ServerResponse) =>
  handleOperations(request, response, {
    cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
    spaceshipApiKey: process.env.SPACESHIP_API_KEY,
    spaceshipApiSecret: process.env.SPACESHIP_API_SECRET,
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
  })
const handleAdminAi = (request: IncomingMessage, response: ServerResponse) =>
  handleAiAdmin(request, response, {
    ai,
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
    userName: (id) => handleChat.nameOf(id),
  })
const handleAdminUpdates = (request: IncomingMessage, response: ServerResponse) =>
  handleUpdatesAdmin(request, response, { isAdmin: (incoming) => handleChat.isAdmin(incoming) })
const root = resolve(import.meta.dirname, '../dist')
const assets = resolve(root, 'assets')
const port = Number(process.env.PORT) || 8080

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

// Cross-origin isolation, for proxied sites that need SharedArrayBuffer (they send COOP same-origin
// and COEP, Blockshooter for one). Isolation blocks cross-origin content that sends no CORP (hCaptcha,
// game frames, ads), so the app's own pages are isolated only as the browser's isolated page
// (/?isolated), which the client opens when a proxied site asks for it (public/sw.js, src/proxy.ts).
// Every other file sends COEP require-corp: the isolated page's workers and frames (the proxy
// runtimes', the service worker) are blocked without it. COEP on a script, style or image is ignored.
const APP_PAGES = new Set([resolve(root, 'index.html'), resolve(root, 'background.html')])

function setIsolationHeaders(response: ServerResponse, file: string, search: URLSearchParams) {
  if (!APP_PAGES.has(file)) return void response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
  if (!search.has('isolated')) return
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
}

function findFile(pathname: string) {
  try {
    const file = resolve(root, `.${decodeURIComponent(pathname)}`)
    return file.startsWith(root + sep) && statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}

createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost')
  const startedAt = Date.now()
  if (pathname !== '/api/admin/ops/logs' && pathname !== '/api/chat/events') {
    response.once('finish', () => {
      const status = response.statusCode
      recordServerLog({
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        source: 'http',
        message: `${request.method ?? 'GET'} ${pathname} ${status} ${Date.now() - startedAt}ms`,
      })
    })
  }
  if (pathname === '/api/updates') return void handleUpdates(request, response)
  if (pathname === '/api/admin/updates') return void handleAdminUpdates(request, response)
  if (pathname === '/api/ai/chat') return void handleAiChat(request, response, ai)
  if (pathname === '/api/ai/models') return void handleAiModels(request, response, ai)
  if (pathname === '/api/admin/ops' || pathname.startsWith('/api/admin/ops/')) return void handleOps(request, response)
  if (pathname === '/api/admin/ai' || pathname.startsWith('/api/admin/ai/')) return void handleAdminAi(request, response)
  if (pathname.startsWith('/api/chat/')) return void handleChat(request, response)
  if (pathname.startsWith('/api/music/')) return proxyMusic(musicUpstream, request, response)
  if (pathname === '/api/mullvad/locations') return void handleMullvadLocations(request, response)
  if (pathname.startsWith('/api/gm/')) return void handleGameProxy(request, response)
  const file = findFile(pathname) ?? resolve(root, 'index.html')
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  response.setHeader('Access-Control-Allow-Origin', '*')
  setIsolationHeaders(response, file, searchParams)
  if (file.startsWith(assets + sep)) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  }
  createReadStream(file)
    .on('error', () => response.destroy())
    .pipe(response)
})
  .on('upgrade', (request, socket, head) => {
    if (handleMullvadUpgrade(request, socket, head)) return
    if (!handleWispUpgrade(request, socket, head)) socket.end()
  })
  .listen(port, process.env.HOST || '127.0.0.1', () => console.log(`abstract is running on http://localhost:${port}`))
