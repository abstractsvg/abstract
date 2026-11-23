export type ChatRole = 'owner' | 'admin' | 'mod' | 'member'

export const RANK: Record<ChatRole, number> = { member: 0, mod: 1, admin: 2, owner: 3 }

export type ChatUser = { id: number; name: string; display: string | null; avatar: string | null; role: ChatRole }

export type ChatProfile = ChatUser & {
  bio: string
  banner: string | null
  joined: number
  mutedUntil: number
  banned: boolean
}

export type ChatSession = { profile: ChatProfile; recovery: boolean }

export type ChatReaction = { emoji: string; users: number[]; count?: number }

export type ChatReply = { id: number; author: Pick<ChatUser, 'id' | 'name' | 'display'>; body: string }

export type ChatMessage = {
  id: number | string
  remote?: { link: number; name: string }
  bot?: boolean
  room: number
  author: ChatUser
  body: string
  created: number
  edited: number | null
  everyone: boolean
  reply: ChatReply | null
  reactions: ChatReaction[]
}

export type ChatRoom = {
  id: number
  kind: 'room' | 'dm'
  name: string
  topic: string
  category: string
  locked: boolean
  participants: ChatUser[]
  with: ChatUser | null
  unread: number
  last: ChatMessage | null
}

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '💀']

export const TIMEOUTS = [
  { minutes: 5, label: '5 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 1440, label: '1 day' },
  { minutes: 10_080, label: '1 week' },
]

export const emojiUrl = (emoji: string) => {
  const text = emoji.includes('‍') ? emoji : emoji.replace(/️/g, '')
  const code = [...text].map((char) => char.codePointAt(0)?.toString(16) ?? '').join('-')
  return `https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/${code}.svg`
}

export type ChatPage = { messages: ChatMessage[]; more: boolean }

export type SharedPartner = {
  id: number
  slug: string
  name: string
  created: number
  lastUsed: number | null
  active: boolean
  connected: number
  channels: string[]
}

export type SharedChannel = { slug: string; name: string; readOnly: boolean }
export type PartnerData = { partners: SharedPartner[]; channels: SharedChannel[] }
export type NewToken = PartnerData & { token: string; slug: string }

export type LinkedChat = {
  id: number
  name: string
  url: string
  created: number
  active: boolean
  status: 'connecting' | 'connected' | 'error' | 'off'
  error: string
  remoteName: string
  remoteChannels: { slug: string; name: string; readOnly: boolean }[]
  channels: { remote: string; local: string }[]
}

export type LinkData = { links: LinkedChat[]; localChannels: { slug: string; name: string }[] }
export type LinkMapping = { remote: string; local: string }

export type PartnerSite = {
  id: number
  address: string
  api: string
  name: string
  state: 'approved' | 'pending'
  created: number
  remoteState: '' | 'pending' | 'linked'
  error: string
  partnerId: number | null
  sharing: string[]
  readers: number
  link: LinkedChat | null
}

export type SiteData = {
  you: string
  pending: number
  channels: SharedChannel[]
  localChannels: { slug: string; name: string }[]
  sites: PartnerSite[]
}

export type ProfileChanges = { name?: string; display?: string; bio?: string; banner?: string | null }

export type AdminUser = {
  id: number
  name: string
  displayName: string
  role: ChatRole
  banned: boolean
  mutedUntil: number
  created: number
  online: boolean
}

export type AdminMessage = {
  id: number
  conversation: string
  author: string
  body: string
  created: number
  edited: number | null
}

export type AdminOverview = {
  me: { id: number; role: ChatRole }
  stats: { users: number; online: number; messages: number; rooms: number }
  users: AdminUser[]
}

export const MAX_AVATAR = 2 * 1024 * 1024

async function call<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const binary = body instanceof Blob
  const response = await fetch(`/api/chat/${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? undefined : { 'content-type': binary ? body.type : 'application/json' },
    body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error ?? `the chat server answered ${response.status}`)
  return data as T
}

async function sessionCall<T>(path: string, body?: unknown): Promise<T> {
  const result = await call<T>(path, body)
  window.dispatchEvent(new Event('abstract:session-change'))
  return result
}

export const chatApi = {
  me: () => call<{ profile: ChatProfile | null; recovery: boolean }>('me'),
  authConfig: () => call<{ hcaptchaSiteKey: string | null; hcaptchaRequired: boolean }>('auth-config'),
  register: (name: string, password: string, hcaptchaToken: string, device = '') =>
    sessionCall<ChatSession>('register', { name, password, hcaptchaToken, device }),
  login: (name: string, password: string, hcaptchaToken: string, device = '') =>
    sessionCall<ChatSession>('login', { name, password, hcaptchaToken, device }),
  adminLogins: (id: number) =>
    call<{ logins: { ip: string; device: string; country: string; agent: string; at: number; count: number }[] }>(
      `admin/logins/${id}`,
    ),
  recover: (name: string, code: string, password: string) => sessionCall<ChatSession>('recover', { name, code, password }),
  logout: () => sessionCall<{ ok: true }>('logout', {}),
  updateProfile: (changes: ProfileChanges) => call<ChatSession>('me', changes),
  uploadAvatar: (file: File) => call<ChatSession>('me/avatar', file),
  removeAvatar: () => call<ChatSession>('me/avatar', undefined, 'DELETE'),
  changePassword: (current: string, next: string) => call<{ ok: true }>('me/password', { current, next }),
  recoveryCode: () => call<{ code: string }>('me/recovery', {}),
  profile: (id: number) => call<{ profile: ChatProfile }>(`users/${id}`),
  rooms: () => call<{ rooms: ChatRoom[] }>('rooms'),
  createRoom: (name: string, topic = '', locked = false) =>
    call<{ id: number; slug: string }>('rooms', { name, topic, locked }),
  deleteRoom: (id: number) => call<{ ok: true }>(`rooms/${id}`, undefined, 'DELETE'),
  messages: (room: number, before?: number) =>
    call<ChatPage>(`rooms/${room}/messages${before ? `?before=${before}` : ''}`),
  linked: (room: number) => call<{ messages: ChatMessage[] }>(`rooms/${room}/linked`),
  partners: () => call<PartnerData>('partners'),
  createPartner: (name: string, channels: string[]) => call<NewToken>('partners', { name, channels }),
  updatePartner: (id: number, change: { name?: string; active?: boolean; channels?: string[] }) =>
    call<PartnerData>(`partners/${id}`, change),
  newPartnerToken: (id: number) => call<NewToken>(`partners/${id}/token`, {}),
  links: () => call<LinkData>('links'),
  createLink: (url: string, token: string, name?: string) =>
    call<LinkData & { created: number }>('links', { url, token, name }),
  updateLink: (id: number, change: { name?: string; token?: string; active?: boolean; channels?: LinkMapping[] }) =>
    call<LinkData>(`links/${id}`, change),
  removeLink: (id: number) => call<LinkData>(`links/${id}`, undefined, 'DELETE'),
  sites: () => call<SiteData>('sites'),
  approveSite: (address: string, channels: string[]) => call<SiteData>('sites', { address, channels }),
  acceptSite: (id: number, channels: string[]) => call<SiteData>(`sites/${id}/approve`, { channels }),
  resendSite: (id: number) => call<SiteData>(`sites/${id}/retry`, {}),
  removeSite: (id: number) => call<SiteData>(`sites/${id}`, undefined, 'DELETE'),
  send: (room: number, body: string, reply?: number, visible?: 'me' | 'everyone') =>
    call<{ message?: ChatMessage; command?: string; ok?: boolean }>(`rooms/${room}/messages`, { body, reply, visible }),
  members: () => call<{ members: ChatUser[] }>('members'),
  friends: () => call<{ friends: ChatUser[]; incoming: ChatUser[]; outgoing: ChatUser[] }>('friends'),
  addFriend: (name: string) => call<{ ok: boolean; accepted?: boolean }>('friends', { name }),
  acceptFriend: (id: number) => call<{ ok: boolean }>(`friends/${id}/accept`, {}),
  removeFriend: (id: number) => call<{ ok: boolean }>(`friends/${id}`, undefined, 'DELETE'),
  presence: (activity: string, detail = '') => call<{ ok: boolean }>('presence', { activity, detail }),
  edit: (id: number, body: string) => call<{ message: ChatMessage }>(`messages/${id}`, { body }),
  react: (id: number, emoji: string) => call<{ reactions: ChatReaction[] }>(`messages/${id}/reactions`, { emoji }),
  setRole: (id: number, role: ChatRole) => call<ChatSession>(`users/${id}/role`, { role }),
  timeout: (id: number, minutes: number) => call<ChatSession>(`users/${id}/timeout`, { minutes }),
  ban: (id: number, banned: boolean) => call<ChatSession>(`users/${id}/ban`, { banned }),
  read: (room: number, id: number) => call<{ ok: true }>(`rooms/${room}/read`, { id }),
  typing: (room: number) => call<{ ok: true }>(`rooms/${room}/typing`, {}),
  remove: (id: number) => call<{ ok: true }>(`messages/${id}`, undefined, 'DELETE'),
  users: (query: string) => call<{ users: ChatUser[] }>(`users?q=${encodeURIComponent(query)}`),
  openDm: (recipients: string | string[]) => call<{ room: ChatRoom }>('dms',
    typeof recipients === 'string' ? { name: recipients } : { names: recipients }),
  adminMessages: (before?: number) => call<{ messages: AdminMessage[]; more: boolean }>(
    'admin/messages' + (before ? '?before=' + before : '')),
  adminOverview: () => call<AdminOverview>('admin/overview'),
  announce: (text: string) => call<{ ok: true; rooms: number }>('admin/announce', { text }),
}

export const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

export const displayName = (user: Pick<ChatUser, 'name' | 'display'>) => user.display || user.name

export const hueOf = (name: string) =>
  [...name.toLowerCase()].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 360, 7)

export const bannerOf = (profile: Pick<ChatProfile, 'name' | 'banner'>) =>
  profile.banner ?? `hsl(${hueOf(profile.name)} 38% 32%)`
