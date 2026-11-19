
export type AiAdminModel = {
  id: string
  enabled: boolean
  isDefault: boolean
  down: boolean
  providers: string[]
  available: boolean
}

export type AiAdminUser = { id: number; name: string | null; spent: number; limit: number; remaining: number }

export type AiAdminOverview = {
  day: string
  resetAt: string
  defaultModel: string
  defaultDailyLimit: number
  configuredProviders: string[]
  models: AiAdminModel[]
  stats: { activeUsers: number; totalSpent: number; limit: number }
  users: AiAdminUser[]
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/admin/ai/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `the admin server answered ${response.status}`)
  return data as T
}

export const adminAi = {
  overview: () => call<AiAdminOverview>('overview'),
  setModel: (id: string, enabled: boolean) => call<AiAdminOverview>(`models/${encodeURIComponent(id)}`, { enabled }),
  setDefaultModel: (model: string) => call<AiAdminOverview>('default-model', { model }),
  setLimit: (limit: number) => call<AiAdminOverview>('limit', { limit }),
  setUserBudget: (id: number, spent: number) => call<AiAdminOverview>(`users/${id}/budget`, { spent }),
}

export type UpdateItem = { title: string; body: string }
export type UpdatesDoc = { version: string; items: UpdateItem[] }

export const adminUpdates = {
  get: async (): Promise<UpdatesDoc> => {
    const response = await fetch('/api/admin/updates')
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.error ?? `the admin server answered ${response.status}`)
    return data as UpdatesDoc
  },
  save: async (doc: UpdatesDoc): Promise<UpdatesDoc> => {
    const response = await fetch('/api/admin/updates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(doc),
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.error ?? `the admin server answered ${response.status}`)
    return data as UpdatesDoc
  },
}
