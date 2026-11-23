import type { IncomingMessage } from 'node:http'

export type HcaptchaConfig = {
  hcaptchaSiteKey?: string
  hcaptchaSecretKey?: string
  hcaptchaHostname?: string
}

export const hcaptchaReady = (config: HcaptchaConfig) => Boolean(config.hcaptchaSiteKey && config.hcaptchaSecretKey)

export const captchaOff = (request: IncomingMessage) => {
  const host = (request.headers.host ?? '').split(':')[0].toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost')
}

export async function verifyHcaptcha(token: string, request: IncomingMessage, config: HcaptchaConfig) {
  if (!hcaptchaReady(config) || !token) return false
  try {
    const body = new URLSearchParams({
      secret: config.hcaptchaSecretKey!,
      sitekey: config.hcaptchaSiteKey!,
      response: token,
    })
    const remote = request.socket.remoteAddress ?? ''
    const forwarded = request.headers['x-forwarded-for']
    const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
    const ip = (local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote) || 'unknown'
    if (ip !== 'unknown') body.set('remoteip', ip)
    const result = await fetch('https://api.hcaptcha.com/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8000),
    })
    const data = (await result.json()) as { success?: boolean; hostname?: string }
    if (!result.ok || data.success !== true) return false
    // When a domain is pinned, the captcha must have been solved on it. The sitekey
    // is public, so this blocks tokens farmed with it on some other origin.
    if (config.hcaptchaHostname && data.hostname !== config.hcaptchaHostname) return false
    return true
  } catch {
    return false
  }
}
