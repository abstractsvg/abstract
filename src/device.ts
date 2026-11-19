// A stable per-device fingerprint for anti-abuse (one account per device).
// Hashes browser + hardware signals that survive clearing site data.

async function sha256hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function canvasSignal(): string {
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) return ''
    context.textBaseline = 'top'
    context.font = "14px 'Arial'"
    context.fillStyle = '#f60'
    context.fillRect(1, 1, 62, 20)
    context.fillStyle = '#069'
    context.fillText('abstract-device-\u{1F512}', 2, 15)
    return canvas.toDataURL().slice(-80)
  } catch {
    return ''
  }
}

let cached = ''

export async function deviceId(): Promise<string> {
  if (cached) return cached
  const nav = navigator as Navigator & { platform?: string; deviceMemory?: number }
  const signals = [
    nav.userAgent,
    nav.language,
    (nav.languages ?? []).join(','),
    nav.platform ?? '',
    `${screen.width}x${screen.height}x${screen.colorDepth}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    String(nav.hardwareConcurrency ?? ''),
    String(nav.deviceMemory ?? ''),
    String(new Date().getTimezoneOffset()),
    canvasSignal(),
  ].join('|')
  cached = (await sha256hex(signals)).slice(0, 32)
  return cached
}
