import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export type UpdateItem = { title: string; body: string }
export type Updates = { version: string; items: UpdateItem[] }

const FILE = resolve(process.env.updates_file || 'data/updates.json')

const DEFAULT: Updates = {
  version: '2026-11-18',
  items: [
    { title: 'AI with no account needed', body: 'Jump straight into the AI assistant. No sign-up, no login, just ask.' },
    { title: 'More models to choose from', body: 'Switch between several AI models right from the chat.' },
    { title: 'Bigger daily limits', body: 'A generous daily token allowance that resets every day.' },
    { title: 'Bring your own domain', body: 'Point your own domain at Abstract and serve it as your own.' },
  ],
}

const clean = (raw: unknown): Updates | null => {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as { version?: unknown; items?: unknown }
  if (typeof value.version !== 'string' || !Array.isArray(value.items)) return null
  const items = value.items
    .filter((item): item is UpdateItem => Boolean(item) && typeof item === 'object' && typeof (item as UpdateItem).title === 'string' && typeof (item as UpdateItem).body === 'string')
    .map((item) => ({ title: item.title.trim().slice(0, 120), body: item.body.trim().slice(0, 500) }))
    .filter((item) => item.title)
    .slice(0, 20)
  if (!items.length) return null
  return { version: value.version.trim().slice(0, 64) || DEFAULT.version, items }
}

// In-memory cache so the public endpoint never reads the file per request
// (and can't be used as a cheap flood target against the disk).
let cache: { at: number; data: Updates } | null = null

export function readUpdates(): Updates {
  if (cache && Date.now() - cache.at < 30_000) return cache.data
  let data = DEFAULT
  try {
    const parsed = clean(JSON.parse(readFileSync(FILE, 'utf8')))
    if (parsed) data = parsed
  } catch {}
  cache = { at: Date.now(), data }
  return data
}

function writeUpdates(data: Updates) {
  mkdirSync(dirname(FILE), { recursive: true })
  const temp = `${FILE}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(data))
  renameSync(temp, FILE)
  cache = { at: Date.now(), data }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let data = ''
    request.on('data', (chunk) => {
      data += chunk
      if (data.length > 100_000) reject(new Error('too large'))
    })
    request.on('end', () => resolveBody(data))
    request.on('error', reject)
  })
}

export function handleUpdates(_request: IncomingMessage, response: ServerResponse) {
  response.setHeader('content-type', 'application/json')
  // Edge-cacheable so Cloudflare absorbs the load instead of the origin.
  response.setHeader('cache-control', 'public, max-age=120, s-maxage=300')
  response.setHeader('access-control-allow-origin', '*')
  response.end(JSON.stringify(readUpdates()))
}

export async function handleUpdatesAdmin(
  request: IncomingMessage,
  response: ServerResponse,
  config: { isAdmin: (request: IncomingMessage) => boolean },
) {
  const json = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(body))
  }
  if (!config.isAdmin(request)) return json(403, { error: 'admins only' })
  if (request.method === 'GET') return json(200, readUpdates())
  if (request.method !== 'POST') return json(405, { error: 'method not allowed' })
  let parsed: Updates | null
  try {
    parsed = clean(JSON.parse((await readBody(request)) || '{}'))
  } catch {
    return json(400, { error: 'bad json' })
  }
  if (!parsed) return json(400, { error: 'add a version and at least one update' })
  writeUpdates(parsed)
  return json(200, readUpdates())
}
