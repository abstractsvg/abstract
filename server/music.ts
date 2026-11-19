import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'

const FORWARDED = ['range', 'accept', 'accept-encoding', 'if-none-match', 'if-modified-since', 'if-range', 'content-type']

export const DEFAULT_MUSIC_UPSTREAM = 'http://localhost:2010'

export function proxyMusic(upstream: string, request: IncomingMessage, response: ServerResponse) {
  const target = new URL(request.url ?? '/', upstream)
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const headers: Record<string, string> = {}
  for (const name of FORWARDED) {
    const value = request.headers[name]
    if (typeof value === 'string') headers[name] = value
  }

  const outgoing = send(target, { method: request.method, headers }, (incoming) => {
    response.writeHead(incoming.statusCode ?? 502, incoming.headers)
    incoming.pipe(response)
  })

  outgoing.on('error', () => {
    if (response.headersSent) return void response.destroy()
    response.writeHead(502, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: "the music server isn't reachable" }))
  })
  response.on('close', () => outgoing.destroy())
  request.pipe(outgoing)
}
