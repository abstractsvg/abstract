import { createReadStream, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleAiAdmin } from './ai-admin.ts'
import { handleAiChat, handleAiModels, type AiConfig } from './ai.ts'
import { BLOX_PREFIX, createBloxHandler } from './blox.ts'
import { createChat } from './chat.ts'
import { handleGameProxy } from './games.ts'
import { handleMullvadLocations, handleMullvadUpgrade } from './mullvad.ts'
import { DEFAULT_MUSIC_UPSTREAM, proxyMusic } from './music.ts'
import { handleOperations, recordServerLog } from './operations.ts'
import { handleWispUpgrade } from './proxy.ts'
import { findStaticFile } from './static.ts'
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
  hcaptchaHostname: process.env.ai_hcaptcha_hostname,
  getUserId: () => null,
}
const musicUpstream = process.env.MUSIC_UPSTREAM || DEFAULT_MUSIC_UPSTREAM
const handleChat = createChat(resolve(process.env.CHAT_DB_PATH || resolve(import.meta.dirname, '../data/chat.db')), {
  moderationKey: process.env.ai_key,
  owners: (process.env.CHAT_OWNERS ?? '').split(','),
  sdkDir: resolve(import.meta.dirname, '../sdk'),
  siteName: process.env.CHAT_SITE_NAME,
  publicUrl: process.env.CHAT_PUBLIC_URL,
  hcaptchaSiteKey: process.env.ai_hcaptcha_site_key,
  hcaptchaSecretKey: process.env.ai_hcaptcha_secret_key,
  hcaptchaHostname: process.env.ai_hcaptcha_hostname,
})
ai.getUserId = (request) => handleChat.getUserId(request)
const handleOps = (request: IncomingMessage, response: ServerResponse) =>
  handleOperations(request, response, {
    cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
    spaceshipApiKey: process.env.SPACESHIP_API_KEY,
    spaceshipApiSecret: process.env.SPACESHIP_API_SECRET,
    isOwner: (incoming) => handleChat.isOwner(incoming),
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
  })
const handleAdminAi = (request: IncomingMessage, response: ServerResponse) =>
  handleAiAdmin(request, response, {
    ai,
    isOwner: (incoming) => handleChat.isOwner(incoming),
    isAdmin: (incoming) => handleChat.isAdmin(incoming),
    userId: (incoming) => handleChat.getUserId(incoming),
    userName: (id) => handleChat.nameOf(id),
  })
const handleAdminUpdates = (request: IncomingMessage, response: ServerResponse) =>
  handleUpdatesAdmin(request, response, { isAdmin: (incoming) => handleChat.isAdmin(incoming) })
const root = resolve(import.meta.dirname, '../dist')
const assets = resolve(root, 'assets')
const port = Number(process.env.PORT) || 8080

// Roblox web client at /blox/ (cross-origin isolated). Host files live in
// webblox/, the engine in vendor/webblox/engine/ (fetched on the server by
// scripts/fetch-webblox.mjs; anything missing streams from Roblox's CDN).
const handleBlox = createBloxHandler({
  host: resolve(import.meta.dirname, '../webblox'),
  engine: process.env.WEBBLOX_ENGINE || resolve(import.meta.dirname, '../vendor/webblox/engine'),
  epoxy: fileURLToPath(import.meta.resolve('@mercuryworkshop/epoxy-transport')),
})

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

const PUBLISHERS = new Set([
  'abstracteducation.loan', 'amoreeducation.cc', 'antizionistleague.org', 'arizonahealthcarecoverage.org',
  'arizonahealthcarehelp.org', 'artemata.it', 'cchealthdev.org', 'commonsensehealthcare.org',
  'communityfunduganda.org', 'dnscheleos.nl', 'edmundcheneyfoundation.org', 'estheticsbyabby.com',
  'excellencelibrary.org', 'georgiafoodforhealth.org', 'healthallianceintegratedcare.org', 'honestmechanic.org',
  'joininghandsfoundation.org', 'legacyhealthfoundation.org', 'levylovefoundation.com', 'livehealthfoundation.org',
  'magicbridgecommunity.org', 'mailfriends.org', 'mathewteachesalgebra.site', 'oneinsurancesolutions.org',
  'suki-is.best',
])

function hostOf(request: IncomingMessage) {
  const raw = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '')
  return raw.split(',')[0].split(':')[0].trim().toLowerCase().replace(/^www\./, '')
}

function revTag(request: IncomingMessage) {
  const host = hostOf(request)
  return PUBLISHERS.has(host) ? `<meta name="abstract-ad-script" content="https://js.rev.iq/${host}">` : ''
}

// Cross-origin isolation, for proxied sites that need SharedArrayBuffer (they send COOP same-origin
// and COEP, Blockshooter for one). Isolation blocks cross-origin content that sends no CORP (hCaptcha,
// game frames, ads), so the app's own pages are isolated only as the browser's isolated page
// (/?isolated), which the client opens when a proxied site asks for it (src/proxy.ts). Every other
// non-HTML file sends COEP require-corp: the isolated page's workers (the service worker, the proxy
// runtimes') are blocked without it. COEP on a script, style or image is ignored.
const APP_PAGES = new Set([resolve(root, 'index.html'), resolve(root, 'background.html')])

function setIsolationHeaders(response: ServerResponse, file: string, isolated: boolean) {
  if (APP_PAGES.has(file)) {
    if (!isolated) return
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    return
  }
  if (extname(file) !== '.html') response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
}

// The ad tag goes where index.html has <!--reviq-->, at the end of <head>. estrogen's HTML minifier
// strips comments and the optional </head> from the build, so on a built page it goes before </head>
// or, without one, before <body>: still the end of <head>.
function withAdTag(html: string, tag: string) {
  return html.replace(/<!--reviq-->|<\/head>|<body\b/i, (match) => (match.startsWith('<!--') ? tag : `${tag}${match}`))
}

function handleRequest(request: IncomingMessage, response: ServerResponse) {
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
  if (pathname === '/blox' ) return void response.writeHead(308, { location: '/blox/' }).end()
  if (pathname.startsWith(BLOX_PREFIX)) return void handleBlox(request, response, pathname)
  const file = findStaticFile(root, pathname)
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    return void response.end('Not found')
  }
  response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
  response.setHeader('Access-Control-Allow-Origin', '*')
  const isolated = searchParams.has('isolated')
  setIsolationHeaders(response, file, isolated)
  if (extname(file) === '.html') {
    response.setHeader('Cache-Control', 'no-cache')
    try {
      // No ad tag on the isolated page: COEP blocks the partner's script, and the page shows only the browser.
      response.end(withAdTag(readFileSync(file, 'utf8'), !isolated && file === resolve(root, 'index.html') ? revTag(request) : ''))
    } catch {
      response.destroy()
    }
    return
  }
  if (file.startsWith(assets + sep)) {
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  } else {
    response.setHeader('Cache-Control', 'no-cache')
  }
  createReadStream(file)
    .on('error', () => response.destroy())
    .pipe(response)
}

// One bad request must not end the process: a crash drops every Wisp socket, and every open
// proxied page stops loading until it is reloaded.
createServer((request, response) => {
  try {
    handleRequest(request, response)
  } catch (error) {
    console.error(`request failed: ${request.method} ${(request.url ?? '').slice(0, 200)}`, error)
    if (response.headersSent) response.destroy()
    else response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('Server error')
  }
})
  .on('upgrade', (request, socket, head) => {
    if (handleMullvadUpgrade(request, socket, head)) return
    if (!handleWispUpgrade(request, socket, head)) socket.end()
  })
  .listen(port, process.env.HOST || '127.0.0.1', () => console.log(`abstract is running on http://localhost:${port}`))
