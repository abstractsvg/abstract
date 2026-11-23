import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  aiAdminOverview,
  setAiDefaultModel,
  setAiDefaultDailyLimit,
  setAiModelEnabled,
  setAiUserDailySpent,
  type AiConfig,
} from './ai.ts'

export type AiAdminConfig = {
  ai: AiConfig
  isOwner: (request: IncomingMessage) => boolean
  isAdmin: (request: IncomingMessage) => boolean
  userId: (request: IncomingMessage) => number | null
  userName: (id: number) => string | null
}

class AdminError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const BODY_LIMIT = 16_000
const rateHits = new Map<number, number[]>()

function reply(response: ServerResponse, status: number, value: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > BODY_LIMIT) throw new AdminError(413, 'request body is too large')
  }
  try {
    return JSON.parse(text || '{}') as Record<string, unknown>
  } catch {
    throw new AdminError(400, 'send valid JSON')
  }
}

function rateLimit(userId: number) {
  const now = Date.now()
  const recent = (rateHits.get(userId) ?? []).filter((at) => now - at < 60_000)
  if (recent.length >= 120) throw new AdminError(429, 'slow down a moment and try again')
  recent.push(now)
  rateHits.set(userId, recent)
}

export async function handleAiAdmin(request: IncomingMessage, response: ServerResponse, config: AiAdminConfig) {
  const userId = config.userId(request)
  if (!userId) return reply(response, 401, { error: 'sign in first' })
  if (!config.isAdmin(request)) return reply(response, 403, { error: 'admin access required' })
  const overview = () => aiAdminOverview(config.ai, config.userName)
  try {
    rateLimit(userId)
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/api\/admin\/ai\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
    const method = request.method ?? 'GET'

    if (method === 'POST' && (path[0] === 'limit' || (path[0] === 'users' && path[2] === 'budget')) && !config.isOwner(request)) {
      return reply(response, 403, { error: 'owner access required' })
    }
    if (method === 'GET' && path[0] === 'overview') return reply(response, 200, overview())

    if (method === 'POST' && path[0] === 'models' && path[1]) {
      const body = await readJson(request)
      if (typeof body.enabled !== 'boolean') throw new AdminError(400, 'choose whether the model is enabled')
      if (!setAiModelEnabled(path[1], body.enabled)) throw new AdminError(404, 'unknown model')
      return reply(response, 200, overview())
    }

    if (method === 'POST' && path[0] === 'default-model') {
      const body = await readJson(request)
      if (!setAiDefaultModel(String(body.model ?? ''))) throw new AdminError(400, 'unknown model')
      return reply(response, 200, overview())
    }

    if (method === 'POST' && path[0] === 'limit') {
      const body = await readJson(request)
      const limit = Number(body.limit)
      if (!Number.isFinite(limit)) throw new AdminError(400, 'enter a daily token limit')
      setAiDefaultDailyLimit(limit)
      return reply(response, 200, overview())
    }

    if (method === 'POST' && path[0] === 'users' && path[1] && path[2] === 'budget') {
      const body = await readJson(request)
      const result = setAiUserDailySpent(config.ai, Number(path[1]), Number(body.spent))
      if (!result) throw new AdminError(400, 'invalid user or amount')
      return reply(response, 200, overview())
    }

    return reply(response, 404, { error: 'unknown admin route' })
  } catch (reason) {
    const status = reason instanceof AdminError ? reason.status : 500
    const message = reason instanceof Error ? reason.message : 'admin request failed'
    return reply(response, status, { error: message.slice(0, 400) })
  }
}
