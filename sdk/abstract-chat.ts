export type Cursor = number | string

export const ABSTRACT_SITE_URL = 'https://beta.abstracteducation.loan'
export const ABSTRACT_PARTNER_API_URL = `${ABSTRACT_SITE_URL}/api/chat/partner/v1`

export type ChatChannel = { slug: string; name: string; topic: string; category: string; readOnly: boolean }

export type ChatAuthor = { name: string; display: string | null; avatar: string | null }

export type ChatReaction = { emoji: string; count: number }

export type ChatMessage = {
  id: Cursor
  channel: string
  author: ChatAuthor
  body: string
  created: number
  edited: number | null
  reply: { name: string; body: string } | null
  reactions: ChatReaction[]
}

export type PartnerInfo = { site: { name: string }; channels: ChatChannel[] }

export type ChatEvent =
  | { type: 'message'; message: ChatMessage }
  | { type: 'edit'; message: ChatMessage }
  | { type: 'delete'; channel: string; id: Cursor }
  | { type: 'react'; channel: string; id: Cursor; reactions: ChatReaction[] }

export type ChatHandlers = {
  ready?: (info: PartnerInfo) => void
  message?: (message: ChatMessage) => void
  edit?: (message: ChatMessage) => void
  delete?: (event: { channel: string; id: Cursor }) => void
  react?: (event: { channel: string; id: Cursor; reactions: ChatReaction[] }) => void
  error?: (error: Error) => void
}

export class AbstractChatError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AbstractChatError'
    this.status = status
  }
}

export type AbstractChatOptions = { api?: string; token: string; fetch?: typeof fetch }

export class AbstractChat {
  readonly api: string
  private readonly token: string
  private readonly request: typeof fetch

  constructor({ api = ABSTRACT_PARTNER_API_URL, token, fetch: customFetch }: AbstractChatOptions) {
    if (!token) throw new Error('a partner token is required')
    this.api = api.replace(/\/+$/, '')
    this.token = token
    this.request = customFetch ?? fetch
  }

  private async call<T>(path: string): Promise<T> {
    const response = await this.request(`${this.api}/${path}`, { headers: { authorization: `Bearer ${this.token}` } })
    const data = (await response.json().catch(() => null)) as { error?: string } | null
    if (!response.ok) throw new AbstractChatError(response.status, data?.error ?? `the partner api answered ${response.status}`)
    return data as T
  }

  me(): Promise<PartnerInfo> {
    return this.call<PartnerInfo>('me')
  }

  async history(channel: string, options: { before?: Cursor; after?: Cursor; limit?: number } = {}) {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(options)) if (value !== undefined) query.set(key, String(value))
    const suffix = query.toString() ? `?${query}` : ''
    return (await this.call<{ messages: ChatMessage[] }>(`channels/${encodeURIComponent(channel)}/messages${suffix}`)).messages
  }

  subscribe(handlers: ChatHandlers) {
    const stop = new AbortController()
    const lastSeen = new Map<string, Cursor>()
    let connectedBefore = false
    let delay = 1000

    const dispatch = (event: string, data: string) => {
      const payload = JSON.parse(data)
      if (event === 'ready') handlers.ready?.(payload)
      else if (event === 'message') {
        lastSeen.set(payload.message.channel, payload.message.id)
        handlers.message?.(payload.message)
      } else if (event === 'edit') handlers.edit?.(payload.message)
      else if (event === 'delete') handlers.delete?.(payload)
      else if (event === 'react') handlers.react?.(payload)
    }

    const catchUp = async () => {
      for (const [channel, after] of lastSeen) {
        for (const message of await this.history(channel, { after, limit: 100 })) {
          lastSeen.set(channel, message.id)
          handlers.message?.(message)
        }
      }
    }

    const connect = async () => {
      while (!stop.signal.aborted) {
        try {
          const response = await this.request(`${this.api}/events`, {
            headers: { authorization: `Bearer ${this.token}`, accept: 'text/event-stream' },
            signal: stop.signal,
          })
          if (!response.ok || !response.body) {
            const data = (await response.json().catch(() => null)) as { error?: string } | null
            throw new AbstractChatError(response.status, data?.error ?? `the partner api answered ${response.status}`)
          }
          if (connectedBefore) await catchUp()
          connectedBefore = true
          delay = 1000

          const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
          let buffer = ''
          let event = 'message'
          let data = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += value
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
              if (line === '') {
                if (data) dispatch(event, data)
                event = 'message'
                data = ''
              } else if (line.startsWith('event:')) event = line.slice(6).trim()
              else if (line.startsWith('data:')) data += line.slice(5).trim()
            }
          }
        } catch (reason) {
          if (stop.signal.aborted) return
          const error = reason instanceof Error ? reason : new Error(String(reason))
          handlers.error?.(error)
          if (error instanceof AbstractChatError && (error.status === 401 || error.status === 403)) return
        }
        if (stop.signal.aborted) return
        await new Promise((resolve) => setTimeout(resolve, delay))
        delay = Math.min(delay * 2, 30_000)
      }
    }

    void connect()
    return () => stop.abort()
  }
}

export type PartnerApiOptions = {
  site: { name: string }
  tokens: string[] | ((token: string) => boolean | Promise<boolean>)
  channels: () => ChatChannel[] | Promise<ChatChannel[]>
  messages: (
    channel: string,
    query: { before?: string; after?: string; limit: number },
  ) => ChatMessage[] | Promise<ChatMessage[]>
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export function createPartnerApi(options: PartnerApiOptions) {
  const encoder = new TextEncoder()
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>()

  const allowed = async (request: Request) => {
    const header = request.headers.get('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    if (!token) return false
    return Array.isArray(options.tokens) ? options.tokens.includes(token) : options.tokens(token)
  }

  const send = (controller: ReadableStreamDefaultController<Uint8Array>, event: string, data: unknown) => {
    try {
      controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
    } catch {
      streams.delete(controller)
    }
  }

  async function handle(request: Request): Promise<Response> {
    if (request.method !== 'GET') return json(405, { error: 'the partner api is read-only' })
    if (!(await allowed(request))) return json(401, { error: 'missing or invalid partner token' })
    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const last = parts.at(-1)

    if (last === 'me') return json(200, { site: options.site, channels: await options.channels() })

    if (last === 'events') {
      const ready = { site: options.site, channels: await options.channels() }
      let ping: ReturnType<typeof setInterval> | undefined
      let self: ReadableStreamDefaultController<Uint8Array> | undefined
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          self = controller
          streams.add(controller)
          send(controller, 'ready', ready)
          ping = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(': ping\n\n'))
            } catch {
              clearInterval(ping)
            }
          }, 25_000)
        },
        cancel() {
          clearInterval(ping)
          if (self) streams.delete(self)
        },
      })
      return new Response(body, {
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' },
      })
    }

    if (last === 'messages' && parts.at(-3) === 'channels') {
      const channel = parts.at(-2) ?? ''
      if (!(await options.channels()).some((item) => item.slug === channel)) {
        return json(404, { error: `the "${channel}" channel isn't shared` })
      }
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
      const messages = await options.messages(channel, {
        before: url.searchParams.get('before') ?? undefined,
        after: url.searchParams.get('after') ?? undefined,
        limit,
      })
      return json(200, { messages })
    }

    return json(404, { error: 'unknown partner route' })
  }

  function publish(event: ChatEvent) {
    const { type, ...data } = event
    for (const controller of streams) send(controller, type, data)
  }

  return { handle, publish }
}

type NodeRequest = {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
}

type NodeResponse = {
  writeHead: (status: number, headers: Record<string, string>) => unknown
  write: (chunk: Uint8Array) => unknown
  end: () => unknown
  on: (event: 'close', listener: () => void) => unknown
}

export function toNodeListener(handle: (request: Request) => Promise<Response>) {
  return async (req: NodeRequest, res: NodeResponse) => {
    const host = String(req.headers.host ?? 'localhost')
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(key, value)
      else if (Array.isArray(value)) headers.set(key, value.join(', '))
    }
    const response = await handle(new Request(`http://${host}${req.url ?? '/'}`, { method: req.method, headers }))
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (!response.body) return void res.end()
    const reader = response.body.getReader()
    res.on('close', () => void reader.cancel().catch(() => {}))
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        res.write(value)
      }
    } catch {}
    res.end()
  }
}
