import { cpSync, rmSync } from 'node:fs'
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

export function copyProxyAssets(publicDir: string) {
  for (const [name, source] of Object.entries(ASSETS)) {
    rmSync(join(publicDir, name), { recursive: true, force: true })
    cpSync(source, join(publicDir, name), {
      recursive: true,
      filter: (file) => !/(\.map|\.d\.ts|[\\/]types|[\\/]temp-types-build)$/.test(file),
    })
  }
}
