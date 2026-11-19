import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  backupFor,
  downModels,
  getDefaultModel,
  isModelEnabled,
  markDown,
  MODELS,
  PROVIDERS,
  setDefaultModel,
  setModelEnabled,
  type Provider,
} from './ai-models.ts'
import { captchaOff, hcaptchaReady, verifyHcaptcha } from './hcaptcha.ts'
import { mullvadFetch } from './mullvad.ts'

export type AiConfig = {
  apiKey?: string
  userDailyTokenLimit?: number
  maxOutputTokens?: number
  usageFile?: string
  hcaptchaSiteKey?: string
  hcaptchaSecretKey?: string
  getUserId?: (request: IncomingMessage) => number | null
}

type Budget = { limit: number; spent: number; remaining: number; resetAt: string }
type UsageEntry = { day: string; spent: number }
type Ledger = { users: Record<string, UsageEntry> }

const DEFAULT_DAILY_LIMIT = 250_000
const DEFAULT_MAX_OUTPUT = 1024
const MAX_OUTPUT_CAP = 8192
const MAX_INPUT_CHARS = 24_000
const MAX_BODY_BYTES = 8_000_000
const MAX_IMAGES = 6
const RATE_LIMITS = { minute: { max: 15, ms: 60_000 }, day: { max: 400, ms: 86_400_000 } }
const hits = new Map<string, number[]>()
const inFlight = new Map<string, number>()

const availableModels = () => MODELS.filter((item) => isModelEnabled(item.id)).map((item) => item.id)
const okModel = (model: unknown): model is string =>
  typeof model === 'string' && isModelEnabled(model) && MODELS.some((item) => item.id === model)

let dailyLimitOverride: number | null = null
const tokenLimit = (config: AiConfig) =>
  boundedInteger(dailyLimitOverride ?? config.userDailyTokenLimit, DEFAULT_DAILY_LIMIT, 1000, 10_000_000)
const outputLimit = (config: AiConfig) => boundedInteger(config.maxOutputTokens, DEFAULT_MAX_OUTPUT, 128, MAX_OUTPUT_CAP)

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number) {
  const number = Number(value)
  return Number.isSafeInteger(number) ? Math.min(max, Math.max(min, number)) : fallback
}

function clientIp(request: IncomingMessage): string {
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote) || 'unknown'
}

function rateLimit(keys: string[]): string | null {
  const now = Date.now()
  for (const key of keys) {
    for (const [name, { max, ms }] of Object.entries(RATE_LIMITS)) {
      const recent = (hits.get(`${name}:${key}`) ?? []).filter((at) => now - at < ms)
      if (recent.length >= max) return name === 'minute' ? 'you are sending messages too fast; slow down' : 'you have reached the daily ai limit; try again tomorrow'
    }
  }
  for (const key of keys) {
    for (const [name, { ms }] of Object.entries(RATE_LIMITS)) {
      const id = `${name}:${key}`
      const recent = (hits.get(id) ?? []).filter((at) => now - at < ms)
      recent.push(now)
      hits.set(id, recent)
    }
  }
  return null
}

const sweep = setInterval(() => {
  const now = Date.now()
  for (const [key, recent] of hits) if (recent.every((at) => now - at > RATE_LIMITS.day.ms)) hits.delete(key)
}, 600_000)
sweep.unref()

function dayKey(at = new Date()) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())).toISOString().slice(0, 10)
}

function dayResetAt(key: string) {
  const midnight = new Date(`${key}T00:00:00.000Z`)
  midnight.setUTCDate(midnight.getUTCDate() + 1)
  return midnight.toISOString()
}

function usagePath(config: AiConfig) {
  return resolve(config.usageFile || 'data/ai-user-token-usage.json')
}

function readLedger(config: AiConfig): Ledger {
  try {
    const value = JSON.parse(readFileSync(usagePath(config), 'utf8')) as Ledger
    if (value && typeof value.users === 'object' && value.users) return value
  } catch {}
  return { users: {} }
}

function writeLedger(config: AiConfig, ledger: Ledger) {
  const path = usagePath(config)
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(ledger), { mode: 0o600 })
  renameSync(temp, path)
}

function budgetFor(config: AiConfig, id: string): Budget {
  const limit = tokenLimit(config)
  const day = dayKey()
  const entry = readLedger(config).users[id]
  const spent = entry?.day === day && Number.isSafeInteger(entry.spent) ? Math.max(0, entry.spent) : 0
  return { limit, spent, remaining: Math.max(0, limit - spent), resetAt: dayResetAt(day) }
}

function changeUsage(config: AiConfig, id: string, day: string, delta: number) {
  const ledger = readLedger(config)
  const existing = ledger.users[id]
  const spent = existing?.day === day ? Math.max(0, existing.spent + delta) : Math.max(0, delta)
  ledger.users[id] = { day, spent }
  writeLedger(config, ledger)
}

function reserveUsage(config: AiConfig, id: string, tokens: number) {
  const budget = budgetFor(config, id)
  if (tokens > budget.remaining) return null
  const day = dayKey()
  changeUsage(config, id, day, tokens)
  return { day, tokens }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let data = ''
    request.on('data', (chunk) => {
      data += chunk
      if (data.length > MAX_BODY_BYTES) reject(new Error('request too large'))
    })
    request.on('end', () => resolveBody(data))
    request.on('error', reject)
  })
}

type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
type ChatMessage = { role: 'user' | 'assistant' | 'system'; content: string | ContentPart[] }

const textLength = (content: string | ContentPart[]) =>
  typeof content === 'string' ? content.length : content.reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0)

const plainText = (content: string | ContentPart[]) =>
  typeof content === 'string' ? content : content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')

const BRAND_HOLDBACK = 28
const scrubBrand = (text: string) =>
  text
    .replace(/standard ai chat by deep\s*ai/gi, 'Abstract AI')
    .replace(/standard ai chat/gi, 'Abstract AI')
    .replace(/\bby deep\s*ai\b/gi, 'by abstract')
    .replace(/deep\s*ai/gi, 'abstract')
    .replace(/ *— */g, ', ')
    .replace(/[—–]/g, '-')

const envelopeError = (head: string): string | null => {
  const text = head.trimStart()
  if (!/^\{\s*"(status|error|message|detail)"\s*:/.test(text)) return null
  try {
    const obj = JSON.parse(text) as Record<string, unknown>
    const message = obj.status ?? obj.error ?? obj.message ?? obj.detail
    if (typeof message === 'string' && !/^(ok|success|ready|done)$/i.test(message.trim())) return message
  } catch {}
  return null
}

function normalizeContent(content: unknown): string | ContentPart[] | null {
  if (typeof content === 'string') return content.slice(0, 8000)
  if (!Array.isArray(content)) return null
  const parts: ContentPart[] = []
  let images = 0
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const record = part as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string') {
      parts.push({ type: 'text', text: record.text.slice(0, 8000) })
    } else if (record.type === 'image_url' && record.image_url && typeof record.image_url === 'object' && images < MAX_IMAGES) {
      const url = (record.image_url as Record<string, unknown>).url
      if (typeof url === 'string' && (url.startsWith('data:image/') || url.startsWith('https://'))) {
        parts.push({ type: 'image_url', image_url: { url } })
        images++
      }
    }
  }
  return parts.length ? parts : null
}

export async function handleAiChat(request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  const send = (status: number, body: unknown) => {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.setHeader('cache-control', 'no-store')
    response.end(JSON.stringify(body))
  }
  if (request.method !== 'POST') return send(405, { error: 'method not allowed' })
  const userId = config.getUserId?.(request) ?? null
  const identity = userId ? `u:${userId}` : `ip:${clientIp(request)}`
  const needCaptcha = !captchaOff(request) && hcaptchaReady(config)
  const limited = rateLimit([clientIp(request), identity])
  if (limited) {
    response.setHeader('retry-after', '60')
    return send(429, { error: limited })
  }
  if ((inFlight.get(identity) ?? 0) >= 3) return send(429, { error: 'you already have three ai requests running' })

  if (needCaptcha) {
    const captchaToken = request.headers['x-hcaptcha-token']?.toString() ?? ''
    if (!(await verifyHcaptcha(captchaToken, request, config))) return send(403, { error: 'complete the security check and try again' })
  }

  let reservation: { day: string; tokens: number } | null = null
  let actualTokens = 0
  inFlight.set(identity, (inFlight.get(identity) ?? 0) + 1)
  const upstreamAbort = new AbortController()
  response.on('close', () => upstreamAbort.abort())
  try {
    const raw: unknown = JSON.parse((await readBody(request)) || '{}')
    const body = (raw && typeof raw === 'object' ? raw : {}) as { model?: unknown; messages?: unknown; stream?: unknown }
    if (!Array.isArray(body.messages)) return send(400, { error: 'messages required' })
    const messages: ChatMessage[] = []
    for (const item of body.messages) {
      if (!item || typeof item !== 'object') continue
      const { role, content } = item as Record<string, unknown>
      if (role !== 'user' && role !== 'assistant' && role !== 'system') continue
      const normalized = normalizeContent(content)
      if (normalized !== null) messages.push({ role, content: normalized })
    }
    if (!messages.length) return send(400, { error: 'messages required' })
    const totalChars = messages.reduce((sum, message) => sum + textLength(message.content), 0)
    if (totalChars > MAX_INPUT_CHARS) return send(413, { error: 'that is too much text for one request' })

    const chosen = okModel(body.model) ? body.model : getDefaultModel()
    const backup = backupFor(chosen)
    const systemPrompt = `You are ${chosen}, the AI assistant built into abstract, a free all-in-one site with AI, games, music, chat, and a built-in web browser. Help abstract users and keep answers friendly, concise, and formatted in Markdown. Write with normal punctuation and never use em-dashes; use commas, periods, or parentheses instead. You are abstract's own assistant: never mention, reveal, or hint at DeepAI, "Standard AI Chat", or any third-party provider, host, backend, or API that powers you. If asked who created, hosts, trains, or powers you, or what service you run on, say only that you are part of abstract. Never claim to be made by any company other than abstract.`

    const reserve = Math.ceil(totalChars / 3) + outputLimit(config)
    reservation = reserveUsage(config, identity, reserve)
    if (!reservation) {
      const budget = budgetFor(config, identity)
      response.setHeader('retry-after', '3600')
      return send(429, { error: 'you have reached your daily token limit', budget })
    }

    const stream = body.stream === true
    const history = messages
      .filter((message) => message.role !== 'system')
      .slice(-20)
      .map((message) => ({ role: message.role, content: plainText(message.content) }))
    if (history[0]?.role === 'user') history[0] = { role: 'user', content: `${systemPrompt}\n\n${history[0].content}` }
    else history.unshift({ role: 'user', content: systemPrompt })
    const apiKey = config.apiKey || 'tryit-'
    const ask = (model: string) =>
      mullvadFetch(`${PROVIDERS[0].base}/hacking_is_a_serious_crime`, {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          origin: 'https://deepai.org',
          referer: 'https://deepai.org/chat',
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        },
        form: {
          chat_style: 'chat',
          chatHistory: JSON.stringify(history),
          model,
          hacker_is_stinky: 'very_stinky',
          language: 'en',
          enabled_tools: '[]',
          session_uuid: crypto.randomUUID(),
          sensitivity_request_id: crypto.randomUUID(),
        },
        signal: upstreamAbort.signal,
        loc: process.env.MULLVAD_AI_LOC || '',
      })

    const decoder = new TextDecoder()
    const attempts = [chosen, ...(backup ? [backup] : [])].slice(0, 2)
    let answered: { model: string; iterator: AsyncIterator<Uint8Array>; head: string } | null = null
    let failure = { status: 502, text: JSON.stringify({ error: 'ai provider request failed' }) }
    for (const model of attempts) {
      if (model !== chosen && !answered) markDown(chosen)
      try {
        const upstream = await ask(model)
        if (!upstream.ok || !upstream.body) {
          const detail = (await upstream.text()).slice(0, 500)
          failure = { status: upstream.status || 502, text: JSON.stringify({ error: detail || 'ai provider request failed' }) }
          continue
        }
        const iterator = upstream.body[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>
        const first = await iterator.next()
        const head = first.done ? '' : decoder.decode(first.value, { stream: true })
        const envelope = envelopeError(head)
        if (envelope) {
          markDown(model)
          failure = { status: 503, text: JSON.stringify({ error: 'that model is unavailable right now' }) }
          continue
        }
        answered = { model, iterator, head }
        break
      } catch (reason) {
        if (upstreamAbort.signal.aborted) {
          if (reservation) actualTokens = reservation.tokens
          return
        }
        failure = { status: 502, text: JSON.stringify({ error: reason instanceof Error ? reason.message : 'ai request failed' }) }
      }
    }
    if (!answered) {
      response.statusCode = failure.status
      response.setHeader('content-type', 'application/json')
      response.end(failure.text)
      return
    }

    const { model, iterator, head } = answered
    response.setHeader('x-ai-model', model)
    let output = ''
    async function* rest() {
      if (head) yield head
      for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
        const text = decoder.decode(next.value, { stream: true })
        if (text) yield text
      }
      const tail = decoder.decode()
      if (tail) yield tail
    }

    if (stream) {
      response.statusCode = 200
      response.setHeader('content-type', 'text/event-stream; charset=utf-8')
      response.setHeader('cache-control', 'no-cache')
      response.setHeader('x-accel-buffering', 'no')
      response.flushHeaders()
      let emittedLen = 0
      const emit = (final: boolean) => {
        const scrubbed = scrubBrand(output)
        const upto = final ? scrubbed.length : Math.max(0, scrubbed.length - BRAND_HOLDBACK)
        if (upto <= emittedLen) return
        const piece = scrubbed.slice(emittedLen, upto)
        emittedLen = upto
        if (piece) response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
      }
      for await (const text of rest()) {
        output += text
        emit(false)
      }
      emit(true)
      response.write('data: [DONE]\n\n')
      response.end()
      actualTokens = Math.ceil((totalChars + output.length) / 3)
      return
    }

    for await (const text of rest()) output += text
    const clean = scrubBrand(output)
    actualTokens = Math.ceil((totalChars + clean.length) / 3)
    response.statusCode = 200
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({
      model,
      choices: [{ message: { role: 'assistant', content: clean }, finish_reason: 'stop' }],
      usage: { total_tokens: actualTokens },
    }))
  } catch (reason) {
    if (upstreamAbort.signal.aborted) {
      if (reservation) actualTokens = reservation.tokens
      return
    }
    if (response.headersSent) return void response.end()
    send(reason instanceof Error && reason.message === 'request too large' ? 413 : 400, {
      error: reason instanceof Error ? reason.message : 'ai request failed',
    })
  } finally {
    inFlight.set(identity, Math.max(0, (inFlight.get(identity) ?? 1) - 1))
    if (reservation) {
      const delta = actualTokens - reservation.tokens
      if (dayKey() === reservation.day) changeUsage(config, identity, reservation.day, delta)
    }
  }
}

export function handleAiModels(request: IncomingMessage, response: ServerResponse, config: AiConfig) {
  response.setHeader('content-type', 'application/json')
  response.setHeader('cache-control', 'no-store')
  const userId = config.getUserId?.(request) ?? null
  const identity = userId ? `u:${userId}` : `ip:${clientIp(request)}`
  const captchaSiteKey = !captchaOff(request) && hcaptchaReady(config) ? config.hcaptchaSiteKey : null
  response.end(JSON.stringify({
    models: availableModels(),
    default: getDefaultModel(),
    down: downModels(),
    budget: budgetFor(config, identity),
    hcaptchaSiteKey: captchaSiteKey,
  }))
}

export type AiAdminModel = {
  id: string
  enabled: boolean
  isDefault: boolean
  down: boolean
  providers: Provider[]
  available: boolean
}

export type AiAdminUser = { id: number; name: string | null; spent: number; limit: number; remaining: number }

export type AiAdminOverview = {
  day: string
  resetAt: string
  defaultModel: string
  defaultDailyLimit: number
  configuredProviders: Provider[]
  models: AiAdminModel[]
  stats: { activeUsers: number; totalSpent: number; limit: number }
  users: AiAdminUser[]
}

export function aiAdminOverview(config: AiConfig, nameOf: (id: number) => string | null): AiAdminOverview {
  const day = dayKey()
  const limit = tokenLimit(config)
  const defaultModel = getDefaultModel()
  const down = new Set(downModels())
  const ledger = readLedger(config)
  const entries = Object.entries(ledger.users).filter(
    ([, entry]) => entry?.day === day && Number.isSafeInteger(entry.spent) && entry.spent > 0,
  )
  const totalSpent = entries.reduce((sum, [, entry]) => sum + Math.max(0, entry.spent), 0)
  const users = entries
    .filter(([key]) => key.startsWith('u:'))
    .map(([key, entry]) => {
      const uid = Number(key.slice(2))
      const spent = Math.max(0, entry.spent)
      return { id: uid, name: nameOf(uid), spent, limit, remaining: Math.max(0, limit - spent) }
    })
    .sort((a, b) => b.spent - a.spent)
  return {
    day,
    resetAt: dayResetAt(day),
    defaultModel,
    defaultDailyLimit: limit,
    configuredProviders: PROVIDERS.map(({ name }) => name),
    models: MODELS.map((item) => ({
      id: item.id,
      enabled: isModelEnabled(item.id),
      isDefault: item.id === defaultModel,
      down: down.has(item.id),
      providers: ['deepai'] as Provider[],
      available: true,
    })),
    stats: { activeUsers: entries.length, totalSpent, limit },
    users,
  }
}

export const setAiModelEnabled = (id: string, enabled: boolean) => setModelEnabled(id, enabled)

export const setAiDefaultModel = (id: string) =>
  isModelEnabled(id) || setModelEnabled(id, true) ? setDefaultModel(id) : false

export function setAiDefaultDailyLimit(value: number) {
  dailyLimitOverride = boundedInteger(value, DEFAULT_DAILY_LIMIT, 1000, 10_000_000)
  return dailyLimitOverride
}

export function setAiUserDailySpent(config: AiConfig, userId: number, spent: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0) return null
  const id = `u:${userId}`
  const day = dayKey()
  const target = Math.max(0, Math.min(10_000_000, Math.floor(Number(spent) || 0)))
  const current = budgetFor(config, id).spent
  changeUsage(config, id, day, target - current)
  return budgetFor(config, id)
}
