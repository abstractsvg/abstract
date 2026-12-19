import net from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { Resolver } from 'node:dns/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { server as wisp } from '@mercuryworkshop/wisp-js/server'
import { keyedRelayPath } from './proxy.ts'

// Mullvad Wisp and SOCKS5 tunnel helpers.
//
// Per-request country selection:
// - Wisp upgrades (`handleMullvadUpgrade`) read the `country` query parameter
//   from the upgrade URL (for example `/mwisp/<key>/?country=se`), normalized
//   to a lowercase 2-to-4 letter country or city code. When `?country=` is
//   omitted, the legacy path segment `/mwisp/<key>/<loc>/` is still accepted
//   for existing browser clients. Omitting both uses the default pool host.
// - `connectThroughMullvad(host, port, country)` and
//   `mullvadFetch(url, country, init)` require an explicit `country` argument
//   (pass `''` for the default pool).

const POOL_HOST = process.env.MULLVAD_SOCKS_HOST || '127.0.0.1'
const POOL_PORT = Number(process.env.MULLVAD_SOCKS_PORT) || 1080
const MULLVAD_DNS = process.env.MULLVAD_DNS || '100.64.0.3'
const RELAYS_URL = 'https://api.mullvad.net/www/relays/wireguard/'

type Relay = { socks: string; port: number }
type Location = { code: string; country: string; city: string }
type Resolve4 = (hostname: string) => Promise<string[]>

const resolver = new Resolver()
resolver.setServers([MULLVAD_DNS])
let resolve4: Resolve4 = (hostname) => resolver.resolve4(hostname)

type Directory = {
  at: number
  byCountry: Map<string, Relay[]>
  byCity: Map<string, Relay[]>
  locations: Location[]
}
let directory: Directory | null = null
let pending: Promise<Directory> | null = null

async function loadDirectory(): Promise<Directory> {
  const response = await fetch(RELAYS_URL, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`relay directory: ${response.status}`)
  const relays: unknown = await response.json()
  const byCountry = new Map<string, Relay[]>()
  const byCity = new Map<string, Relay[]>()
  const locations = new Map<string, Location>()
  if (Array.isArray(relays)) {
    for (const relay of relays) {
      if (!relay || typeof relay !== 'object') continue
      const r = relay as Record<string, unknown>
      if (r.active !== true || typeof r.socks_name !== 'string' || typeof r.city_code !== 'string') continue
      const entry: Relay = { socks: r.socks_name, port: typeof r.socks_port === 'number' ? r.socks_port : 1080 }
      const cityCode = r.city_code.toLowerCase()
      const cityList = byCity.get(cityCode) ?? []
      cityList.push(entry)
      byCity.set(cityCode, cityList)
      if (typeof r.country_code === 'string' && r.country_code.length > 0) {
        const countryCode = r.country_code.toLowerCase()
        const countryList = byCountry.get(countryCode) ?? []
        countryList.push(entry)
        byCountry.set(countryCode, countryList)
      }
      if (!locations.has(cityCode)) {
        locations.set(cityCode, {
          code: cityCode,
          country: typeof r.country_name === 'string' ? r.country_name : '',
          city: typeof r.city_name === 'string' ? r.city_name : cityCode,
        })
      }
    }
  }
  const bySocks = (a: Relay, b: Relay) => a.socks.localeCompare(b.socks)
  for (const list of byCountry.values()) list.sort(bySocks)
  for (const list of byCity.values()) list.sort(bySocks)
  return {
    at: Date.now(),
    byCountry,
    byCity,
    locations: [...locations.values()].sort((a, b) => a.country.localeCompare(b.country) || a.city.localeCompare(b.city)),
  }
}

function getDirectory() {
  if (directory && Date.now() - directory.at < 6 * 3600_000) return Promise.resolve(directory)
  pending ??= loadDirectory().then(
    (fresh) => {
      directory = fresh
      pending = null
      return fresh
    },
    (error) => {
      pending = null
      throw error
    },
  )
  return pending
}

const resolved = new Map<string, { at: number; ip: string }>()
async function resolveRelay(socksName: string): Promise<string> {
  const hit = resolved.get(socksName)
  if (hit && Date.now() - hit.at < 300_000) return hit.ip
  const addresses = await resolve4(socksName)
  const ip = addresses.find((address) => address.startsWith('10.')) ?? addresses[0]
  if (!ip) throw new Error(`no address for ${socksName}`)
  resolved.set(socksName, { at: Date.now(), ip })
  return ip
}

const LOC_RE = /^[a-z]{2,4}$/

export function normalizeCountry(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim().toLowerCase()
  return LOC_RE.test(trimmed) ? trimmed : ''
}

function hashSeed(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function pickRelay(relays: readonly Relay[], country: string, seed: string): Relay {
  const index = hashSeed(`${country}:${seed}`) % relays.length
  return relays[index]
}

async function selectRelayForCountry(country: string, seed: string): Promise<Relay | null> {
  const safe = normalizeCountry(country)
  if (!safe) return null
  const { byCountry, byCity } = await getDirectory()
  const relays = byCountry.get(safe) ?? byCity.get(safe)
  if (!relays || relays.length === 0) return null
  return pickRelay(relays, safe, seed)
}

function logRelaySelection(country: string, relayHost: string) {
  console.debug(`[mullvad] country=${country || 'default'} relay=${relayHost}`)
}

async function socksTarget(country: string, seed = ''): Promise<{ host: string; port: number; relay: string }> {
  const relay = await selectRelayForCountry(country, seed)
  if (!relay) return { host: POOL_HOST, port: POOL_PORT, relay: POOL_HOST }
  return { host: await resolveRelay(relay.socks), port: relay.port, relay: relay.socks }
}

class ByteQueue {
  private items: Uint8Array[] = []
  private waiters: ((value: Uint8Array | null) => void)[] = []
  private closed = false
  put(data: Uint8Array) {
    const waiter = this.waiters.shift()
    if (waiter) waiter(data)
    else this.items.push(data)
  }
  get(): Promise<Uint8Array | null> {
    const next = this.items.shift()
    if (next) return Promise.resolve(next)
    if (this.closed) return Promise.resolve(null)
    return new Promise((resolve) => this.waiters.push(resolve))
  }
  close() {
    this.closed = true
    while (this.waiters.length) this.waiters.shift()!(null)
  }
}

function ipv6ToBytes(ip: string): Buffer {
  const [head, tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  const parts = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right]
  const out = Buffer.alloc(16)
  parts.slice(0, 8).forEach((part, i) => out.writeUInt16BE(parseInt(part || '0', 16), i * 2))
  return out
}

function mullvadSocketClass(country: string, seed: string) {
  const safe = normalizeCountry(country)
  let chosenRelay: Promise<Relay | null> | null = null
  let logged = false
  const getRelay = () => {
    chosenRelay ??= selectRelayForCountry(safe, seed).catch((error) => {
      chosenRelay = null
      throw error
    })
    return chosenRelay
  }

  return class MullvadSocket {
    socket: net.Socket | null = null
    hostname: string
    port: number
    private queue = new ByteQueue()
    private paused = false
    constructor(hostname: string, port: number) {
      this.hostname = hostname
      this.port = port
    }

    async connect(_ipOverride: string | null = null): Promise<void> {
      const dest = this.hostname
      const relay = await getRelay()
      if (!logged) {
        logged = true
        logRelaySelection(safe, relay ? relay.socks : POOL_HOST)
      }
      const target = relay
        ? { host: await resolveRelay(relay.socks), port: relay.port }
        : { host: POOL_HOST, port: POOL_PORT }
      await new Promise<void>((resolve, reject) => {
        const socket = net.connect(target.port, target.host)
        this.socket = socket
        socket.setNoDelay(true)

        let phase: 'greeting' | 'reply' | 'open' = 'greeting'
        let buffer = Buffer.alloc(0)
        let settled = false
        const fail = (reason: string) => {
          if (settled) return
          settled = true
          socket.destroy()
          reject(new Error(reason))
        }
        socket.once('error', () => fail('mullvad socks: connection error'))
        socket.on('connect', () => socket.write(Buffer.from([0x05, 0x01, 0x00])))

        const sendConnectRequest = () => {
          const portBuf = Buffer.alloc(2)
          portBuf.writeUInt16BE(this.port)
          const version = net.isIP(dest)
          let addr: Buffer
          if (version === 4) addr = Buffer.concat([Buffer.from([0x01]), Buffer.from(dest.split('.').map(Number))])
          else if (version === 6) addr = Buffer.concat([Buffer.from([0x04]), ipv6ToBytes(dest)])
          else {
            const name = Buffer.from(dest)
            addr = Buffer.concat([Buffer.from([0x03, name.length]), name])
          }
          socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addr, portBuf]))
          phase = 'reply'
        }

        const onData = (chunk: Buffer) => {
          buffer = Buffer.concat([buffer, chunk])
          if (phase === 'greeting') {
            if (buffer.length < 2) return
            if (buffer[1] !== 0x00) return fail('mullvad socks: no-auth refused')
            buffer = buffer.subarray(2)
            sendConnectRequest()
          }
          if (phase === 'reply') {
            if (buffer.length < 4) return
            const rep = buffer[1]
            const atyp = buffer[3]
            const addrLen = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? 1 + (buffer[4] ?? 0) : 0
            const total = 4 + addrLen + 2
            if (buffer.length < total) return
            if (rep !== 0x00) return fail(`mullvad socks: connect rejected (${rep})`)
            const leftover = buffer.subarray(total)
            phase = 'open'
            socket.removeListener('data', onData)
            socket.on('data', (data: Buffer) => this.queue.put(data))
            socket.on('close', () => this.queue.close())
            if (leftover.length) this.queue.put(leftover)
            settled = true
            resolve()
          }
        }
        socket.on('data', onData)
      })
    }

    recv() {
      return this.queue.get()
    }
    send(data: Uint8Array) {
      return new Promise<void>((resolve) => this.socket!.write(data, () => resolve()))
    }
    close() {
      if (!this.socket) return
      this.socket.end()
      this.socket = null
    }
    pause() {
      this.socket?.pause()
      this.paused = true
    }
    resume() {
      if (this.paused) {
        this.socket?.resume()
        this.paused = false
      }
    }
  }
}

type RouteRequest = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options?: { TCPSocket: unknown },
) => void

let routeWispRequest: RouteRequest = (request, socket, head, options) => {
  ;(wisp.routeRequest as RouteRequest)(request, socket, head, options)
}

export function countryFromRequest(request: IncomingMessage, rest: string): string {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.searchParams.has('country')) {
    return normalizeCountry(url.searchParams.get('country'))
  }
  const segment = rest.split('/')[1] ?? ''
  return normalizeCountry(segment)
}

function requestSeed(request: IncomingMessage, country: string): string {
  const requestId = request.headers['x-request-id']
  if (typeof requestId === 'string' && requestId.trim()) return requestId.trim()
  const wsKey = request.headers['sec-websocket-key']
  if (typeof wsKey === 'string' && wsKey.trim()) return wsKey.trim()
  return country
}

export function handleMullvadUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  const rest = keyedRelayPath(request.url, 'mwisp')
  if (rest === null) return false
  const country = countryFromRequest(request, rest)
  const seed = requestSeed(request, country)
  routeWispRequest(request, socket, head, { TCPSocket: mullvadSocketClass(country, seed) })
  return true
}

export async function handleMullvadLocations(_request: IncomingMessage, response: ServerResponse) {
  response.setHeader('content-type', 'application/json')
  try {
    const { locations } = await getDirectory()
    response.end(JSON.stringify({ locations }))
  } catch (reason) {
    response.statusCode = 502
    response.end(JSON.stringify({ error: reason instanceof Error ? reason.message : 'failed to list locations' }))
  }
}

export function connectThroughMullvad(host: string, port: number, country: string): Promise<net.Socket> {
  const safe = normalizeCountry(country)
  const seed = `${safe}:${host}:${port}`
  return socksTarget(safe, seed).then((target) => {
    logRelaySelection(safe, target.relay)
    return new Promise<net.Socket>((resolve, reject) => {
      const socket = net.connect(target.port, target.host)
      socket.setNoDelay(true)
      let phase: 'greeting' | 'reply' = 'greeting'
      let buffer = Buffer.alloc(0)
      let settled = false
      const fail = (reason: string) => {
        if (settled) return
        settled = true
        socket.destroy()
        reject(new Error(reason))
      }
      socket.once('error', () => fail('mullvad socks: connection error'))
      socket.on('connect', () => socket.write(Buffer.from([0x05, 0x01, 0x00])))
      const sendConnectRequest = () => {
        const portBuf = Buffer.alloc(2)
        portBuf.writeUInt16BE(port)
        const version = net.isIP(host)
        let addr: Buffer
        if (version === 4) addr = Buffer.concat([Buffer.from([0x01]), Buffer.from(host.split('.').map(Number))])
        else if (version === 6) addr = Buffer.concat([Buffer.from([0x04]), ipv6ToBytes(host)])
        else {
          const name = Buffer.from(host)
          addr = Buffer.concat([Buffer.from([0x03, name.length]), name])
        }
        socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addr, portBuf]))
        phase = 'reply'
      }
      const onData = (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk])
        if (phase === 'greeting') {
          if (buffer.length < 2) return
          if (buffer[1] !== 0x00) return fail('mullvad socks: no-auth refused')
          buffer = buffer.subarray(2)
          sendConnectRequest()
        }
        if (phase === 'reply') {
          if (buffer.length < 4) return
          const rep = buffer[1]
          const atyp = buffer[3]
          const addrLen = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : atyp === 0x03 ? 1 + (buffer[4] ?? 0) : 0
          const total = 4 + addrLen + 2
          if (buffer.length < total) return
          if (rep !== 0x00) return fail(`mullvad socks: connect rejected (${rep})`)
          const leftover = buffer.subarray(total)
          socket.removeListener('data', onData)
          settled = true
          if (leftover.length) socket.unshift(leftover)
          resolve(socket)
        }
      }
      socket.on('data', onData)
    })
  })
}

export type MullvadResponse = {
  ok: boolean
  status: number
  headers: IncomingMessage['headers']
  body: IncomingMessage
  text: () => Promise<string>
}

export type MullvadFetchInit = {
  method?: string
  headers?: Record<string, string>
  form?: Record<string, string>
  signal?: AbortSignal
}

export function mullvadFetch(url: string, country: string, init: MullvadFetchInit = {}): Promise<MullvadResponse> {
  const target = new URL(url)
  if (target.protocol !== 'https:') throw new Error('mullvadFetch: https only')
  const host = target.hostname
  const port = Number(target.port) || 443

  const headers: Record<string, string> = { ...init.headers }
  let payload: Buffer | null = null
  if (init.form) {
    const boundary = `----abstract${crypto.randomUUID().replace(/-/g, '')}`
    const chunks: Buffer[] = []
    for (const [name, value] of Object.entries(init.form)) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`))
    payload = Buffer.concat(chunks)
    headers['content-type'] = `multipart/form-data; boundary=${boundary}`
    headers['content-length'] = String(payload.length)
  }

  return new Promise<MullvadResponse>((resolve, reject) => {
    const agent = new HttpsAgent({ keepAlive: false })
    agent.createConnection = (_options, callback) => {
      connectThroughMullvad(host, port, country)
        .then((tunnel) => {
          const secure = tlsConnect({ socket: tunnel, servername: host, ALPNProtocols: ['http/1.1'] })
          secure.once('secureConnect', () => callback?.(null, secure))
          secure.once('error', (error) => callback?.(error, secure))
        })
        .catch((error: Error) => callback?.(error, undefined as unknown as net.Socket))
      return undefined as unknown as net.Socket
    }
    const req = httpsRequest(
      {
        host,
        port,
        method: init.method ?? 'GET',
        path: `${target.pathname}${target.search}`,
        headers,
        agent,
      },
      (res) => {
        const status = res.statusCode ?? 0
        resolve({
          ok: status >= 200 && status < 300,
          status,
          headers: res.headers,
          body: res,
          text: () =>
            new Promise<string>((resolveText) => {
              let data = ''
              res.setEncoding('utf8')
              res.on('data', (chunk) => (data += chunk))
              res.on('end', () => resolveText(data))
              res.on('error', () => resolveText(data))
            }),
        })
      },
    )
    if (init.signal) {
      if (init.signal.aborted) req.destroy(new Error('aborted'))
      else init.signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true })
    }
    req.once('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

export function _resetForTest(overrides?: { resolve4?: Resolve4; routeRequest?: RouteRequest }) {
  directory = null
  pending = null
  resolved.clear()
  resolve4 = overrides?.resolve4 ?? ((hostname) => resolver.resolve4(hostname))
  routeWispRequest =
    overrides?.routeRequest ??
    ((request, socket, head, options) => {
      ;(wisp.routeRequest as RouteRequest)(request, socket, head, options)
    })
}
