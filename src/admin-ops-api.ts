export type OperationsOverview = {
  providers: { cloudflare: boolean; spaceship: boolean }
  server: {
    uptimeSeconds: number
    startedAt: number
    node: string
    platform: string
    memory: { rss: number; heapUsed: number; heapTotal: number }
    logsBuffered: number
    wisp: WispStatus
  }
}

export type WispStatus = {
  enabled: boolean
  activeConnections: number
  totalConnections: number
  allowUdpStreams: boolean
  dnsMethod: string
  dnsServers: string[]
}

export type OperationsLog = {
  at: number
  level: 'info' | 'warn' | 'error'
  source: string
  message: string
  actorId?: number
}

export type CloudflareZone = { id: string; name: string; status?: string; paused?: boolean; type?: string }
export type CloudflareRecord = {
  id: string
  type: string
  name: string
  content: string
  ttl: number
  proxied?: boolean
  comment?: string | null
  priority?: number
}

export type SpaceshipDomain = {
  name: string
  unicodeName?: string
  autoRenew?: boolean
  expirationDate?: string
  lifecycleStatus?: string
  nameservers?: { hosts?: string[]; provider?: string }
}

export type SpaceshipRecord = {
  type: string
  name: string
  address?: string
  value?: string
  ttl?: number
  priority?: number
  group?: { type?: string }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/ops/${path}`, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `the operations service answered ${response.status}`)
  return data as T
}

const body = (value: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(value) })
const encode = (value: string) => encodeURIComponent(value)

export const adminOps = {
  overview: () => call<OperationsOverview>('overview'),
  logs: (limit = 250) => call<{ logs: OperationsLog[] }>(`logs?limit=${limit}`),
  wisp: (enabled: boolean) => call<{ wisp: WispStatus }>('wisp', { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  cloudflareZones: () => call<{ zones: CloudflareZone[] }>('cloudflare/zones'),
  cloudflareRecords: (zoneId: string) => call<{ records: CloudflareRecord[] }>(`cloudflare/zones/${encode(zoneId)}/records`),
  createCloudflareRecord: (zoneId: string, record: RecordDraft) =>
    call<{ record: CloudflareRecord }>(`cloudflare/zones/${encode(zoneId)}/records`, body(record)),
  updateCloudflareRecord: (zoneId: string, recordId: string, record: RecordDraft) =>
    call<{ record: CloudflareRecord }>(`cloudflare/zones/${encode(zoneId)}/records/${encode(recordId)}`, {
      method: 'PATCH', body: JSON.stringify(record),
    }),
  deleteCloudflareRecord: (zoneId: string, recordId: string) =>
    call<{ ok: true }>(`cloudflare/zones/${encode(zoneId)}/records/${encode(recordId)}`, { method: 'DELETE' }),
  purgeCloudflareUrl: (zoneId: string, url: string) =>
    call<{ ok: true }>(`cloudflare/zones/${encode(zoneId)}/purge`, body({ url })),
  spaceshipDomains: (skip = 0) => call<{ items: SpaceshipDomain[]; total: number }>(`spaceship/domains?take=100&skip=${skip}`),
  spaceshipRecords: (domain: string) =>
    call<{ items: SpaceshipRecord[]; total: number }>(`spaceship/domains/${encode(domain)}/records`),
  saveSpaceshipRecord: (domain: string, record: RecordDraft) =>
    call<{ result: unknown }>(`spaceship/domains/${encode(domain)}/records`, body(record)),
  deleteSpaceshipRecord: (domain: string, record: SpaceshipRecord) =>
    call<{ ok: true }>(`spaceship/domains/${encode(domain)}/records`, { method: 'DELETE', body: JSON.stringify({ type: record.type, name: record.name, content: record.address ?? record.value ?? '' }) }),
}

export type RecordDraft = { type: string; name: string; content: string; ttl: number; proxied: boolean; priority?: number }
