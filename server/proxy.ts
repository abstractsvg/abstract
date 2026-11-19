import { cpSync, readFileSync, writeFileSync } from 'node:fs'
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

const epoxyPath = dirname(createRequire(import.meta.url).resolve('@mercuryworkshop/epoxy-transport'))

const ASSETS = {
  scram: scramjetPath,
  baremux: baremuxPath,
  libcurl: libcurlPath,
  stomp: stompPath,
  epoxy: epoxyPath,
}

// Scramjet 1.1.0 resolves a page's <base href> against the site's origin instead of the page's URL,
// in its base for rewriting URLs and in document.baseURI (which also gives the origin when there is
// no <base>). A relative base then sends every relative fetch to the wrong path: Blockshooter's
// <base href="v/<build>/"> on /play-staging/ fetched /v/<build>/... and got 404s. Resolve both
// against the page's URL. A build fails here if a scramjet update changes the code, so recheck the
// bug then and drop the patch once it is fixed upstream.
const SCRAMJET_PATCHES = [
  {
    file: 'scramjet.all.js',
    from: 'if(!(r=r.substring(0,-1===n?void 0:n)))return t.url;return new URL(r,t.url.origin)',
    to: 'if(!(r=r.substring(0,-1===n?void 0:n)))return t.url;return new URL(r,t.url)',
  },
  {
    file: 'scramjet.all.js',
    from: 'e.Trap("Node.prototype.baseURI",{get(t){let r=t.this,n=r.ownerDocument?.querySelector("base");return(r instanceof Document&&(n=r.querySelector("base")),n)?new URL(n.href,e.url.origin).href:e.url.origin},set:(e,t)=>!1})',
    to: 'e.Trap("Node.prototype.baseURI",{get(t){return e.meta.base.href},set:(e,t)=>!1})',
  },
]

function patchScramjet(dir: string) {
  for (const { file, from, to } of SCRAMJET_PATCHES) {
    const path = join(dir, file)
    const code = readFileSync(path, 'utf8')
    if (code.split(from).length !== 2) throw new Error(`scramjet changed: the <base> patch no longer matches ${file}`)
    writeFileSync(path, code.replace(from, to))
  }
}

export function copyProxyAssets(publicDir: string) {
  for (const [name, source] of Object.entries(ASSETS)) {
    cpSync(source, join(publicDir, name), {
      recursive: true,
      filter: (file) => !/(\.map|\.d\.ts|[\\/]types)$/.test(file),
    })
  }
  patchScramjet(join(publicDir, 'scram'))
}
