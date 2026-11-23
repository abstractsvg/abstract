import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Duplex } from 'node:stream'
import { baremuxPath } from '@mercuryworkshop/bare-mux/node'
import { libcurlPath } from '@mercuryworkshop/libcurl-transport'
import { scramjetPath } from '@mercuryworkshop/scramjet/path'
import { logging, server as wisp } from '@mercuryworkshop/wisp-js/server'
import { stompPath } from '@sysce/stomp/path'

logging.set_level(logging.WARN)
let wispEnabled = true
let activeWispConnections = 0
let totalWispConnections = 0
const wispSockets = new Set<Duplex>()
Object.assign(wisp.options, {
  allow_udp_streams: false,
  dns_method: 'resolve',
  dns_servers: ['1.1.1.3', '1.0.0.3'],
  dns_result_order: 'ipv4first',
})

// The relay gate key (VITE_WISP_KEY in .env.local, shared with the client build). Read per request:
// server/index.ts loads .env.local after this module is imported. Unset means unkeyed (local dev).
export const wispKey = () => (process.env.VITE_WISP_KEY ?? '').trim()

// The path after /<segment>/<key>, or null when the request is not for that keyed relay.
export function keyedRelayPath(url: string | undefined, segment: string) {
  const path = url?.split('?')[0] ?? ''
  const key = wispKey()
  const prefix = key ? `/${segment}/${key}` : `/${segment}`
  if (path !== prefix && !path.startsWith(`${prefix}/`)) return null
  return path.slice(prefix.length) || '/'
}

export function handleWispUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  if (keyedRelayPath(request.url, 'wisp') === null) return false
  if (!wispEnabled) {
    socket.destroy()
    return true
  }
  activeWispConnections++
  totalWispConnections++
  wispSockets.add(socket)
  socket.once('close', () => {
    activeWispConnections = Math.max(0, activeWispConnections - 1)
    wispSockets.delete(socket)
  })
  wisp.routeRequest(request, socket, head)
  return true
}

export function wispStatus() {
  return {
    enabled: wispEnabled,
    activeConnections: activeWispConnections,
    totalConnections: totalWispConnections,
    allowUdpStreams: false,
    dnsMethod: 'resolve',
    dnsServers: ['1.1.1.3', '1.0.0.3'],
  }
}

export function setWispEnabled(enabled: boolean) {
  wispEnabled = enabled
  return wispStatus()
}

const require = createRequire(import.meta.url)
const epoxyPath = dirname(require.resolve('@mercuryworkshop/epoxy-transport'))
const controllerPath = dirname(require.resolve('@mercuryworkshop/scramjet-controller'))

const ASSETS = {
  scram: scramjetPath,
  controller: controllerPath,
  baremux: baremuxPath,
  libcurl: libcurlPath,
  stomp: stompPath,
  epoxy: epoxyPath,
}

// Scramjet 2 (2.0.67-alpha.1) still resolves a page's relative <base href> against the site's origin
// in the client's base for rewriting URLs (document.baseURI itself is right now). A relative base then
// sends relative requests to the wrong path: Blockshooter's <base href="v/<build>/"> on /play-staging/
// posted its log to /v/<build>/__bs_log, a 404, where Chrome posts to /play-staging/v/<build>/__bs_log.
// Resolve it against the page's URL. The build fails if a scramjet update changes this code, so recheck
// the bug then and drop the patch once it is fixed upstream.
const SCRAMJET_BASE_FILES = ['scramjet.js', 'scramjet.mjs', 'scramjet_bundled.js', 'scramjet_bundled.mjs']
const SCRAMJET_BASE_BUG =
  /(if\(!\(([\w$]+)=\2\.substring\(0,-1===([\w$]+)\?void 0:\3\)\)\)return ([\w$]+)\.url;return new [\w$.]+\(\2,)\4\.url\.origin\)/g

function patchScramjetBase(dir: string) {
  for (const file of SCRAMJET_BASE_FILES) {
    const path = join(dir, file)
    const code = readFileSync(path, 'utf8')
    const matches = code.match(SCRAMJET_BASE_BUG)?.length ?? 0
    if (matches !== 1) throw new Error(`scramjet changed: the <base> patch matches ${matches} times in ${file}`)
    writeFileSync(path, code.replace(SCRAMJET_BASE_BUG, '$1$4.url)'))
  }
}

export function copyProxyAssets(publicDir: string) {
  for (const [name, source] of Object.entries(ASSETS)) {
    rmSync(join(publicDir, name), { recursive: true, force: true })
    cpSync(source, join(publicDir, name), {
      recursive: true,
      filter: (file) => !/(\.map|\.d\.ts|[\\/]types|[\\/]temp-types-build)$/.test(file),
    })
  }
  patchScramjetBase(join(publicDir, 'scram'))
}
