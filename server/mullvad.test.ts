import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { test } from 'node:test'
import {
  _resetForTest,
  connectThroughMullvad,
  countryFromRequest,
  handleMullvadUpgrade,
  mullvadFetch,
  normalizeCountry,
} from './mullvad.ts'

const MOCK_RELAYS = [
  {
    active: true,
    country_code: 'se',
    country_name: 'Sweden',
    city_code: 'sto',
    city_name: 'Stockholm',
    socks_name: 'se-sto-wg-socks5-002.relays.mullvad.net',
    socks_port: 1080,
  },
  {
    active: true,
    country_code: 'se',
    country_name: 'Sweden',
    city_code: 'got',
    city_name: 'Gothenburg',
    socks_name: 'se-got-wg-socks5-001.relays.mullvad.net',
    socks_port: 1080,
  },
  {
    active: true,
    country_code: 'de',
    country_name: 'Germany',
    city_code: 'fra',
    city_name: 'Frankfurt',
    socks_name: 'de-fra-wg-socks5-001.relays.mullvad.net',
    socks_port: 1080,
  },
  {
    active: false,
    country_code: 'se',
    country_name: 'Sweden',
    city_code: 'sto',
    city_name: 'Stockholm',
    socks_name: 'se-sto-wg-socks5-999.relays.mullvad.net',
    socks_port: 1080,
  },
]

function makeRequest(url: string, headers: Record<string, string> = {}): IncomingMessage {
  return { url, headers } as IncomingMessage
}

function mockDirectoryFetch(t: test.TestContext) {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(MOCK_RELAYS), { status: 200 }))
}

function createMockSocksSocket(port: number, host: string, connects: Array<{ host: string; port: number }>) {
  connects.push({ host, port })
  const socket = new EventEmitter() as net.Socket
  socket.setNoDelay = () => socket
  socket.destroy = () => socket
  socket.end = () => socket
  socket.pause = () => socket
  socket.resume = () => socket
  socket.unshift = () => {}
  let stage = 0
  socket.write = ((_data: unknown, cb?: () => void) => {
    stage++
    if (stage === 1) {
      queueMicrotask(() => socket.emit('data', Buffer.from([0x05, 0x00])))
    } else if (stage === 2) {
      queueMicrotask(() => socket.emit('data', Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 80])))
    }
    cb?.()
    return true
  }) as net.Socket['write']
  queueMicrotask(() => socket.emit('connect'))
  return socket
}

test('countryFromRequest prefers ?country= query parameter and keeps legacy path segment fallback', () => {
  assert.equal(normalizeCountry(' SE '), 'se')
  assert.equal(normalizeCountry('bad!'), '')
  assert.equal(countryFromRequest(makeRequest('/mwisp/?country=se'), '/'), 'se')
  assert.equal(countryFromRequest(makeRequest('/mwisp/?country=DE'), '/'), 'de')
  assert.equal(countryFromRequest(makeRequest('/mwisp/sto/?country=de'), '/sto/'), 'de')
  assert.equal(countryFromRequest(makeRequest('/mwisp/sto/'), '/sto/'), 'sto')
  assert.equal(countryFromRequest(makeRequest('/mwisp/'), '/'), '')
  assert.equal(countryFromRequest(makeRequest('/mwisp/?country=invalid!'), '/sto/'), '')
})

type SocketCtor = new (hostname: string, port: number) => { connect(): Promise<void> }

test('handleMullvadUpgrade picks country from request, keeps relay stable per connection, and logs once', async (t) => {
  const resolvedNames: string[] = []
  const connects: Array<{ host: string; port: number }> = []
  const debugLogs: string[] = []
  const captured: { TCPSocket: SocketCtor | null } = { TCPSocket: null }

  const captureRoute = (
    _req: IncomingMessage,
    _sock: Duplex,
    _head: Buffer,
    options?: { TCPSocket: unknown },
  ) => {
    captured.TCPSocket = options?.TCPSocket as SocketCtor
  }

  _resetForTest({
    resolve4: async (hostname) => {
      resolvedNames.push(hostname)
      if (hostname.startsWith('se-got')) return ['10.64.0.11']
      if (hostname.startsWith('se-sto')) return ['10.64.0.12']
      return ['10.64.0.99']
    },
    routeRequest: captureRoute,
  })
  t.after(() => _resetForTest())
  mockDirectoryFetch(t)
  t.mock.method(console, 'debug', (...args: unknown[]) => {
    debugLogs.push(args.map(String).join(' '))
  })
  t.mock.method(net, 'connect', (port: number, host: string) => createMockSocksSocket(port, host, connects))

  const prevKey = process.env.VITE_WISP_KEY
  delete process.env.VITE_WISP_KEY
  t.after(() => {
    if (prevKey !== undefined) process.env.VITE_WISP_KEY = prevKey
  })

  assert.equal(handleMullvadUpgrade(makeRequest('/wisp/'), {} as Duplex, Buffer.alloc(0)), false)

  const req = makeRequest('/mwisp/?country=SE', {
    'sec-websocket-key': 'test-ws-key-1',
    authorization: 'Bearer top-secret-token',
  })
  assert.equal(handleMullvadUpgrade(req, {} as Duplex, Buffer.alloc(0)), true)
  assert.ok(captured.TCPSocket)

  const SocketClass = captured.TCPSocket
  const stream1 = new SocketClass('example.com', 443)
  const stream2 = new SocketClass('example.org', 443)
  await stream1.connect()
  await stream2.connect()

  // Both streams on one Wisp connection must use the same resolved Swedish relay.
  assert.equal(resolvedNames.length, 1)
  assert.match(resolvedNames[0], /^se-(got|sto)-wg-socks5-00[12]\.relays\.mullvad\.net$/)
  assert.equal(connects.length, 2)
  assert.equal(connects[0].host, connects[1].host)
  assert.equal(connects[0].port, 1080)

  // Logged once per connection at debug level, without credentials.
  assert.equal(debugLogs.length, 1)
  assert.equal(debugLogs[0], `[mullvad] country=se relay=${resolvedNames[0]}`)
  assert.ok(!debugLogs[0].includes('top-secret-token'))

  // A second request with the same country and seed deterministically picks the same relay.
  const firstRelay = resolvedNames[0]
  _resetForTest({
    resolve4: async (hostname) => {
      resolvedNames.push(hostname)
      return ['10.64.0.12']
    },
    routeRequest: captureRoute,
  })
  assert.equal(handleMullvadUpgrade(req, {} as Duplex, Buffer.alloc(0)), true)
  assert.ok(captured.TCPSocket)
  const stream3 = new captured.TCPSocket('example.net', 443)
  await stream3.connect()
  assert.equal(resolvedNames[1], firstRelay)
})

test('handleMullvadUpgrade keeps default pool path when no country is given', async (t) => {
  const resolvedNames: string[] = []
  const connects: Array<{ host: string; port: number }> = []
  const debugLogs: string[] = []
  const captured: { TCPSocket: SocketCtor | null } = { TCPSocket: null }

  _resetForTest({
    resolve4: async (hostname) => {
      resolvedNames.push(hostname)
      return ['10.64.0.99']
    },
    routeRequest: (_req, _sock, _head, options) => {
      captured.TCPSocket = options?.TCPSocket as SocketCtor
    },
  })
  t.after(() => _resetForTest())
  t.mock.method(console, 'debug', (...args: unknown[]) => {
    debugLogs.push(args.map(String).join(' '))
  })
  t.mock.method(net, 'connect', (port: number, host: string) => createMockSocksSocket(port, host, connects))

  const prevKey = process.env.VITE_WISP_KEY
  delete process.env.VITE_WISP_KEY
  t.after(() => {
    if (prevKey !== undefined) process.env.VITE_WISP_KEY = prevKey
  })

  assert.equal(handleMullvadUpgrade(makeRequest('/mwisp/'), {} as Duplex, Buffer.alloc(0)), true)
  assert.ok(captured.TCPSocket)
  const stream = new captured.TCPSocket('example.com', 443)
  await stream.connect()

  assert.equal(resolvedNames.length, 0)
  assert.deepEqual(connects, [{ host: '127.0.0.1', port: 1080 }])
  assert.deepEqual(debugLogs, ['[mullvad] country=default relay=127.0.0.1'])
})

test('connectThroughMullvad and mullvadFetch forward explicit country to relay resolution', async (t) => {
  const resolvedNames: string[] = []
  const connects: Array<{ host: string; port: number }> = []
  const debugLogs: string[] = []

  _resetForTest({
    resolve4: async (hostname) => {
      resolvedNames.push(hostname)
      return ['10.64.0.44']
    },
  })
  t.after(() => _resetForTest())
  mockDirectoryFetch(t)
  t.mock.method(console, 'debug', (...args: unknown[]) => {
    debugLogs.push(args.map(String).join(' '))
  })
  t.mock.method(net, 'connect', (port: number, host: string) => createMockSocksSocket(port, host, connects))

  await connectThroughMullvad('example.com', 443, 'de')
  assert.deepEqual(resolvedNames, ['de-fra-wg-socks5-001.relays.mullvad.net'])
  assert.deepEqual(connects, [{ host: '10.64.0.44', port: 1080 }])
  assert.deepEqual(debugLogs, ['[mullvad] country=de relay=de-fra-wg-socks5-001.relays.mullvad.net'])

  // Empty country uses the default pool without DNS resolution.
  await connectThroughMullvad('example.com', 443, '')
  assert.equal(resolvedNames.length, 1)
  assert.deepEqual(connects[1], { host: '127.0.0.1', port: 1080 })
  assert.equal(debugLogs[1], '[mullvad] country=default relay=127.0.0.1')

  // mullvadFetch rejects non-https URLs and forwards country when dialing https.
  assert.throws(() => mullvadFetch('http://example.com', 'de'), /https only/)

  _resetForTest({
    resolve4: async (hostname) => {
      resolvedNames.push(hostname)
      throw new Error(`resolved:${hostname}`)
    },
  })
  mockDirectoryFetch(t)
  await assert.rejects(() => mullvadFetch('https://example.com/path', 'de'), /resolved:de-fra-wg-socks5-001\.relays\.mullvad\.net/)
  assert.equal(resolvedNames[resolvedNames.length - 1], 'de-fra-wg-socks5-001.relays.mullvad.net')
})
