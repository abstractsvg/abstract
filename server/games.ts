import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'

const ALLOWED: { host: string; prefix: string }[] = [
  { host: 'raw.githubusercontent.com', prefix: '/gmshelf/' },
  { host: 'rawcdn.githack.com', prefix: '/gmshelf/' },
]

const PREFIX = '/api/gm/'

// Light per-IP rate limit: this endpoint makes outbound fetches, so cap how fast
// one client can drive them (anti-abuse / anti-amplification).
const hits = new Map<string, number[]>()
const rateLimited = (ip: string) => {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((at) => now - at < 10_000)
  recent.push(now)
  hits.set(ip, recent)
  if (hits.size > 5000) for (const [key, times] of hits) if (times[times.length - 1] < now - 10_000) hits.delete(key)
  return recent.length > 60
}

export async function handleGameProxy(request: IncomingMessage, response: ServerResponse) {
  const send = (status: number, body: string) => {
    response.statusCode = status
    response.setHeader('content-type', 'text/plain')
    response.end(body)
  }
  if (request.method !== 'GET') return send(405, 'method not allowed')

  const ip = (request.headers['cf-connecting-ip'] ?? request.headers['x-real-ip'] ?? request.socket.remoteAddress ?? '')
    .toString()
    .split(',')[0]
    .trim()
  if (rateLimited(ip)) {
    response.setHeader('retry-after', '10')
    return send(429, 'slow down')
  }

  const rest = (request.url ?? '').slice(PREFIX.length)
  if (!rest) return send(400, 'missing target')

  let target: URL
  try {
    target = new URL('https://' + rest)
  } catch {
    return send(400, 'bad target')
  }
  const allowed = ALLOWED.some((entry) => target.hostname === entry.host && target.pathname.startsWith(entry.prefix))
  if (!allowed) return send(403, 'forbidden')

  try {
    const upstream = await fetch(target.href, { redirect: 'follow', signal: AbortSignal.timeout(20_000) })
    response.statusCode = upstream.status
    const type = upstream.headers.get('content-type')
    if (type) response.setHeader('content-type', type)
    response.setHeader('cache-control', 'public, max-age=3600')
    response.setHeader('access-control-allow-origin', '*')
    if (!upstream.body) return response.end()
    Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0])
      .on('error', () => response.destroy())
      .pipe(response)
  } catch (reason) {
    if (!response.headersSent) send(502, reason instanceof Error ? reason.message : 'proxy error')
    else response.destroy()
  }
}
