import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdirSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP, isIPv4 } from 'node:net'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import {
  AbstractChat,
  type ChatChannel as LinkChannel,
  type ChatMessage as LinkMessage,
  type PartnerInfo,
} from '../sdk/abstract-chat.ts'
import { hasBlockedWord } from './blocklist.ts'
import { captchaOff, hcaptchaReady, verifyHcaptcha } from './hcaptcha.ts'

type Row = Record<string, SQLOutputValue>
type Role = 'owner' | 'admin' | 'mod' | 'member'
type User = { id: number; name: string; display: string | null; avatar: string | null; role: Role }
type Partner = { id: number; slug: string; name: string }
type Account = User & { mutedUntil: number }
type Profile = User & { bio: string; banner: string | null; joined: number; mutedUntil: number; banned: boolean }
type Reaction = { emoji: string; users: number[] }
type Reply = { id: number; author: { id: number; name: string; display: string | null }; body: string }
type Message = {
  id: number
  room: number
  author: User
  body: string
  created: number
  edited: number | null
  everyone: boolean
  reply: Reply | null
  reactions: Reaction[]
}
type Room = {
  id: number
  kind: 'room' | 'dm'
  name: string
  topic: string
  category: string
  locked: boolean
  with: User | null
  unread: number
  last: Message | null
}

const CHANNELS = [
  { category: 'info', slug: 'rules', name: 'rules', topic: 'read before you chat', locked: true },
  { category: 'info', slug: 'announcements', name: 'announcements', topic: 'updates from the abstract team', locked: true },
  { category: 'info', slug: 'news', name: 'news', topic: "what's happening out there" },
  { category: 'info', slug: 'links', name: 'links', topic: 'share working links and mirrors' },
  { category: 'hangout', slug: 'general', name: 'general', topic: 'talk about anything' },
  { category: 'hangout', slug: 'off-topic', name: 'off-topic', topic: 'anything goes, within reason' },
  { category: 'hangout', slug: 'memes', name: 'memes', topic: 'post the good ones' },
  { category: 'interests', slug: 'games', name: 'games', topic: 'what are you playing?' },
  { category: 'interests', slug: 'music', name: 'music', topic: 'share what you are listening to' },
  { category: 'interests', slug: 'movies', name: 'movies-and-tv', topic: 'what are you watching?' },
  { category: 'support', slug: 'help', name: 'help', topic: 'questions about the site' },
  { category: 'support', slug: 'suggestions', name: 'suggestions', topic: 'ideas to make abstract better' },
]

const BOT_NAME = 'abstract-bot'
const RULES = [
  '**Welcome to abstract.** A few rules keep this place good for everyone:',
  '**1. Be respectful.** No harassment, hate speech, slurs, or targeting anyone.',
  '**2. Keep it clean.** No NSFW, gore, or shock content.',
  '**3. No doxxing.** Never share private info or IP-grabbing / logging links.',
  '**4. Links stay on-site.** Only links to abstract and its domains are allowed in chat.',
  '**5. No spam, raids, or ban evasion.** One account per person, play nice.',
  'Break a rule and the abstract bot will DM you a warning. Keep it up and you will be muted or banned.',
]

const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v')

const RANK: Record<Role, number> = { member: 0, mod: 1, admin: 2, owner: 3 }
const TIMEOUTS = [0, 5, 60, 1440, 10_080]
const NAME = /^[a-z0-9_.-]{3,20}$/i
const COLOR = /^#[0-9a-f]{6}$/i
const EVERYONE = /(^|\s)@(everyone|here)\b/i
const COOKIE = 'abstract_chat'

// Only links to abstract's own infrastructure are allowed in chat. Everything
// else (external links, doxxing/NSFW/IP-grabber sites) is blocked. Extend via
// the CHAT_LINK_ALLOW env var (comma-separated hosts).
const ALLOWED_LINK_HOSTS = new Set(
  [
    '91.199.82.174', '5.188.124.55',
    'abstracteducation.loan', 'amoreeducation.cc', 'antizionistleague.org', 'arizonahealthcarecoverage.org',
    'arizonahealthcarehelp.org', 'artemata.it', 'cchealthdev.org', 'commonsensehealthcare.org',
    'communityfunduganda.org', 'dnscheleos.nl', 'edmundcheneyfoundation.org', 'estheticsbyabby.com',
    'excellencelibrary.org', 'georgiafoodforhealth.org', 'gme0.vip', 'healthallianceintegratedcare.org',
    'honestmechanic.org', 'joininghandsfoundation.org', 'legacyhealthfoundation.org', 'levylovefoundation.com',
    'livehealthfoundation.org', 'magicbridgecommunity.org', 'mailfriends.org', 'mathewteachesalgebra.site',
    'oneinsurancesolutions.org', 'suki-is.best',
    ...(process.env.CHAT_LINK_ALLOW ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean),
  ].map((host) => host.toLowerCase()),
)
const allowedLinkHost = (host: string) => {
  const bare = host.replace(/^www\./, '')
  return ALLOWED_LINK_HOSTS.has(bare) || [...ALLOWED_LINK_HOSTS].some((allowed) => bare.endsWith(`.${allowed}`))
}
const hasBlockedLink = (text: string) => {
  const links = text.toLowerCase().match(/\b(?:https?:\/\/|www\.)([a-z0-9.-]+)/gi) ?? []
  return links.some((link) => {
    const host = link.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]
    return host.includes('.') && !allowedLinkHost(host)
  })
}
const SESSION_MS = 30 * 86_400_000
const PAGE = 50
const MAX_BODY = 2000
const MAX_DISPLAY = 32
const MAX_BIO = 190
const MAX_REQUEST = 20_000
const MAX_AVATAR = 2 * 1024 * 1024
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const USER = 'u.id AS uid, u.name AS uname, u.display_name AS udisplay, u.role AS urole, a.updated AS uavatar'
const AVATAR = 'LEFT JOIN avatars a ON a.user_id = u.id'
const PARTNER_SLUG = /^[a-z0-9-]{2,24}$/
const LINK_BUFFER = 100
const MESSAGE = `
  SELECT m.id, m.room_id, m.body, m.created, m.edited, m.everyone, ${USER},
    r.id AS reply_id, r.body AS reply_body, ru.id AS reply_uid, ru.name AS reply_uname, ru.display_name AS reply_udisplay
  FROM messages m JOIN users u ON u.id = m.user_id ${AVATAR}
  LEFT JOIN messages r ON r.id = m.reply_to LEFT JOIN users ru ON ru.id = r.user_id
`

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('room', 'dm')),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (room_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_by_room ON messages (room_id, id);
  CREATE TABLE IF NOT EXISTS reads (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, room_id)
  );
  CREATE TABLE IF NOT EXISTS avatars (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    data BLOB NOT NULL,
    updated INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );
  CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    created INTEGER NOT NULL,
    last_used INTEGER,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS partner_rooms (
    partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    PRIMARY KEY (partner_id, room_id)
  );
  CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    token TEXT NOT NULL,
    created INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS link_rooms (
    link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    remote_channel TEXT NOT NULL,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    PRIMARY KEY (link_id, remote_channel)
  );
  CREATE TABLE IF NOT EXISTS sites (
    id INTEGER PRIMARY KEY,
    api TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    their_token TEXT,
    partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
    link_id INTEGER REFERENCES links(id) ON DELETE SET NULL,
    remote_state TEXT NOT NULL DEFAULT '',
    our_api TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS logins (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ip TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    agent TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_logins_device ON logins(device);
  CREATE INDEX IF NOT EXISTS idx_logins_user ON logins(user_id);
  CREATE TABLE IF NOT EXISTS friends (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    created INTEGER NOT NULL,
    PRIMARY KEY (user_id, friend_id)
  );
`

const COLUMNS = {
  users: {
    display_name: 'TEXT',
    bio: "TEXT NOT NULL DEFAULT ''",
    banner: 'TEXT',
    recovery: 'TEXT',
    role: "TEXT NOT NULL DEFAULT 'member'",
    banned: 'INTEGER NOT NULL DEFAULT 0',
    muted_until: 'INTEGER NOT NULL DEFAULT 0',
  },
  rooms: {
    category: "TEXT NOT NULL DEFAULT ''",
    position: 'INTEGER NOT NULL DEFAULT 0',
    locked: 'INTEGER NOT NULL DEFAULT 0',
  },
  messages: {
    edited: 'INTEGER',
    reply_to: 'INTEGER',
    everyone: 'INTEGER NOT NULL DEFAULT 0',
  },
  sites: {
    our_api: "TEXT NOT NULL DEFAULT ''",
  },
}

class ChatError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const roleOf = (value: unknown): Role => (value === 'owner' || value === 'admin' || value === 'mod' ? value : 'member')

function hashSecret(secret: string, salt = randomBytes(16)): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`)
    })
  })
}

async function checkSecret(secret: string, stored: string) {
  const [, salt, hash] = stored.split('$')
  const attempt = (await hashSecret(secret, Buffer.from(salt, 'hex'))).split('$')[2]
  return timingSafeEqual(Buffer.from(attempt, 'hex'), Buffer.from(hash, 'hex'))
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const newRecoveryCode = () =>
  [...randomBytes(16)]
    .map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length])
    .join('')
    .replace(/(.{4})(?!$)/g, '$1-')

const normalizeCode = (code: unknown) => (typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '')

function readRaw(request: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (Number(request.headers['content-length']) > max) {
      reject(new ChatError(413, 'that file is too large'))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > max) {
        reject(new ChatError(413, 'that file is too large'))
        request.pause()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const data = (await readRaw(request, MAX_REQUEST)).toString('utf8')
  try {
    const parsed: unknown = JSON.parse(data || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    throw new ChatError(400, 'that request is not valid json')
  }
}

function imageType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  const gif = data.subarray(0, 6).toString('latin1')
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function clientAddress(request: IncomingMessage) {
  const remote = request.socket.remoteAddress ?? ''
  const forwarded = request.headers['x-forwarded-for']
  const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  return local && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : remote
}

// A client-sent device fingerprint (hashed in the browser) for anti-abuse.
function deviceId(request: IncomingMessage, body: Record<string, unknown>) {
  const raw = (typeof body.device === 'string' ? body.device : request.headers['x-device-id']?.toString() ?? '').trim()
  return /^[a-z0-9]{8,64}$/i.test(raw) ? raw : ''
}

// Best-effort country lookup (ip-api.com, no key). Cached per IP for a day.
const geoCache = new Map<string, { at: number; country: string }>()
async function geolocate(ip: string): Promise<string> {
  if (process.env.CHAT_GEO === 'off') return ''
  const clean = ip.replace(/^::ffff:/, '')
  if (!clean || privateAddress(clean)) return ''
  const hit = geoCache.get(clean)
  if (hit && Date.now() - hit.at < 86_400_000) return hit.country
  try {
    const response = await fetch(`http://ip-api.com/json/${encodeURIComponent(clean)}?fields=countryCode`, {
      signal: AbortSignal.timeout(3000),
    })
    const data = (await response.json()) as { countryCode?: unknown }
    const country = typeof data.countryCode === 'string' ? data.countryCode : ''
    geoCache.set(clean, { at: Date.now(), country })
    return country
  } catch {
    return ''
  }
}

function privateAddress(ip: string) {
  const address = ip.toLowerCase().replace(/^::ffff:/, '')
  if (isIPv4(address)) {
    const [a, b] = address.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  return address === '::' || address === '::1' || /^f[cd]/.test(address) || /^fe[89ab]/.test(address)
}

async function reachesPrivate(url: string) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) return privateAddress(host)
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  try {
    return (await lookup(host, { all: true })).some((entry) => privateAddress(entry.address))
  } catch {
    return true
  }
}

const siteFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, redirect: 'manual', signal: init?.signal ?? AbortSignal.timeout(10_000) })

function cookieToken(request: IncomingMessage) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === COOKIE) return value.join('=')
  }
  return null
}

function sessionCookie(request: IncomingMessage, token: string, maxAge: number, path = '/') {
  const secure = request.headers['x-forwarded-proto'] === 'https' || 'encrypted' in request.socket
  return `${COOKIE}=${token}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}

const printable = (char: string) => {
  const code = char.charCodeAt(0)
  return char === '\n' || char === '\t' || (code >= 32 && code !== 127)
}

function cleanText(value: unknown, max: number, multiline: boolean) {
  if (typeof value !== 'string') return ''
  const text = [...value.replace(/\r\n?/g, '\n')].filter(printable).join('')
  const shaped = multiline ? text.replace(/\n{4,}/g, '\n\n\n') : text.replace(/\s+/g, ' ')
  return [...shaped.trim()].slice(0, max).join('').trim()
}

function messageBody(value: unknown) {
  const body = cleanText(value, MAX_BODY + 1, true)
  if (!body) throw new ChatError(400, 'write something first')
  if (body.length > MAX_BODY) throw new ChatError(400, `messages can be up to ${MAX_BODY} characters`)
  return body
}

const SDK_FILES: Record<string, string> = {
  'abstract-chat.ts': 'text/plain; charset=utf-8',
  'README.md': 'text/markdown; charset=utf-8',
  'package.json': 'application/json; charset=utf-8',
  'LICENSE': 'text/plain; charset=utf-8',
}

export type ChatOptions = {
  owners?: string[]
  sdkDir?: string
  siteName?: string
  publicUrl?: string
  hcaptchaSiteKey?: string
  hcaptchaSecretKey?: string
}

export type ChatHandler = ((request: IncomingMessage, response: ServerResponse) => Promise<void>) & {
  getUserId: (request: IncomingMessage) => number | null
  isAdmin: (request: IncomingMessage) => boolean
  nameOf: (id: number) => string | null
}

export function createChat(
  file: string,
  {
    owners = [],
    sdkDir = '',
    siteName = 'abstract',
    publicUrl = '',
    hcaptchaSiteKey,
    hcaptchaSecretKey,
  }: ChatOptions = {},
) {
  const captcha = { hcaptchaSiteKey, hcaptchaSecretKey }
  const site = { name: cleanText(siteName, 40, false) || 'abstract' }
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(SCHEMA)
  for (const [table, columns] of Object.entries(COLUMNS)) {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name)))
    for (const [column, definition] of Object.entries(columns)) {
      if (!existing.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }

  const now = Date.now()
  const upsertChannel = db.prepare(`
    INSERT INTO rooms (kind, slug, name, topic, category, position, locked, created)
    VALUES ('room', $slug, $name, $topic, $category, $position, $locked, $now)
    ON CONFLICT (slug) DO UPDATE SET
      name = excluded.name, topic = excluded.topic, category = excluded.category,
      position = excluded.position, locked = excluded.locked
  `)
  CHANNELS.forEach((channel, position) =>
    upsertChannel.run({
      $slug: channel.slug,
      $name: channel.name,
      $topic: channel.topic,
      $category: channel.category,
      $position: position,
      $locked: channel.locked ? 1 : 0,
      $now: now,
    }),
  )
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now)

  const ownerNames = new Set(owners.map((name) => name.trim().toLowerCase()).filter(Boolean))
  const makeOwner = db.prepare("UPDATE users SET role = 'owner' WHERE id = ?")
  const hasOwner = () => Boolean(db.prepare("SELECT 1 FROM users WHERE role = 'owner' LIMIT 1").get())
  for (const name of ownerNames) db.prepare("UPDATE users SET role = 'owner' WHERE name = ?").run(name)
  if (ownerNames.size === 0 && !hasOwner()) {
    const oldest = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get()
    if (oldest) makeOwner.run(Number(oldest.id))
  }

  const sql = {
    account: db.prepare('SELECT id, name, password, recovery, banned FROM users WHERE name = ?'),
    partnerByToken: db.prepare('SELECT id, slug, name, last_used FROM partners WHERE token = ? AND active = 1'),
    partnerById: db.prepare('SELECT id, slug, name, created, last_used, active FROM partners WHERE id = ?'),
    partners: db.prepare('SELECT id, slug, name, created, last_used, active FROM partners ORDER BY created DESC'),
    partnerSlugTaken: db.prepare('SELECT 1 FROM partners WHERE slug = ?'),
    createPartner: db.prepare('INSERT INTO partners (slug, name, token, created) VALUES (?, ?, ?, ?)'),
    updatePartner: db.prepare('UPDATE partners SET name = ?, active = ? WHERE id = ?'),
    setPartnerToken: db.prepare('UPDATE partners SET token = ? WHERE id = ?'),
    touchPartner: db.prepare('UPDATE partners SET last_used = ? WHERE id = ?'),
    partnerChannels: db.prepare(`
      SELECT r.id, r.slug, r.name, r.topic, r.category, r.locked FROM partner_rooms pr JOIN rooms r ON r.id = pr.room_id
      WHERE pr.partner_id = ? ORDER BY r.position
    `),
    partnerChannel: db.prepare(`
      SELECT r.id, r.kind, r.locked FROM partner_rooms pr JOIN rooms r ON r.id = pr.room_id
      WHERE pr.partner_id = ? AND r.slug = ?
    `),
    allPartnerRooms: db.prepare('SELECT pr.partner_id, r.slug FROM partner_rooms pr JOIN rooms r ON r.id = pr.room_id'),
    clearPartnerRooms: db.prepare('DELETE FROM partner_rooms WHERE partner_id = ?'),
    addPartnerRoom: db.prepare(
      "INSERT OR IGNORE INTO partner_rooms (partner_id, room_id) SELECT ?, id FROM rooms WHERE slug = ? AND kind = 'room'",
    ),
    roomPartners: db.prepare(`
      SELECT pr.partner_id FROM partner_rooms pr JOIN partners pa ON pa.id = pr.partner_id
      WHERE pr.room_id = ? AND pa.active = 1
    `),
    publicRooms: db.prepare("SELECT slug, name, locked FROM rooms WHERE kind = 'room' ORDER BY position"),
    createRoom: db.prepare(
      "INSERT INTO rooms (kind, slug, name, topic, category, position, locked, created) VALUES ('room', ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM rooms), ?, ?)",
    ),
    deleteRoom: db.prepare("DELETE FROM rooms WHERE id = ? AND kind = 'room'"),
    roomMessageCount: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?'),
    roomSlug: db.prepare('SELECT slug FROM rooms WHERE id = ?'),
    links: db.prepare('SELECT id, name, url, token, created, active FROM links ORDER BY created DESC'),
    linkById: db.prepare('SELECT id, name, url, token, created, active FROM links WHERE id = ?'),
    createLink: db.prepare('INSERT INTO links (name, url, token, created) VALUES (?, ?, ?, ?)'),
    updateLink: db.prepare('UPDATE links SET name = ?, token = ?, active = ? WHERE id = ?'),
    deleteLink: db.prepare('DELETE FROM links WHERE id = ?'),
    deletePartner: db.prepare('DELETE FROM partners WHERE id = ?'),
    sites: db.prepare('SELECT * FROM sites ORDER BY created DESC'),
    siteById: db.prepare('SELECT * FROM sites WHERE id = ?'),
    siteByApi: db.prepare('SELECT * FROM sites WHERE api = ?'),
    pendingSites: db.prepare("SELECT COUNT(*) AS count FROM sites WHERE state = 'pending'"),
    createSite: db.prepare('INSERT INTO sites (api, name, state, their_token, created) VALUES (?, ?, ?, ?, ?)'),
    requestSite: db.prepare("UPDATE sites SET name = ?, their_token = ?, state = 'pending' WHERE id = ?"),
    approveSite: db.prepare("UPDATE sites SET state = 'approved', their_token = NULL WHERE id = ?"),
    siteParts: db.prepare('UPDATE sites SET name = ?, partner_id = ?, link_id = ? WHERE id = ?'),
    siteResult: db.prepare('UPDATE sites SET remote_state = ?, error = ? WHERE id = ?'),
    siteOurApi: db.prepare('UPDATE sites SET our_api = ? WHERE id = ?'),
    deleteSite: db.prepare('DELETE FROM sites WHERE id = ?'),
    admins: db.prepare("SELECT id FROM users WHERE role IN ('owner', 'admin')"),
    owners: db.prepare("SELECT id FROM users WHERE role = 'owner'"),
    allUsers: db.prepare('SELECT id, name, display_name, role, banned, muted_until, created FROM users ORDER BY name COLLATE NOCASE'),
    countUsers: db.prepare('SELECT COUNT(*) AS count FROM users'),
    countMessages: db.prepare('SELECT COUNT(*) AS count FROM messages'),
    broadcastRooms: db.prepare("SELECT id FROM rooms WHERE kind = 'room'"),
    userName: db.prepare('SELECT name, display_name FROM users WHERE id = ?'),
    linkRooms: db.prepare(`
      SELECT lr.remote_channel, lr.room_id, r.slug FROM link_rooms lr JOIN rooms r ON r.id = lr.room_id WHERE lr.link_id = ?
    `),
    clearLinkRooms: db.prepare('DELETE FROM link_rooms WHERE link_id = ?'),
    addLinkRoom: db.prepare(
      "INSERT OR REPLACE INTO link_rooms (link_id, remote_channel, room_id) SELECT ?, ?, id FROM rooms WHERE slug = ? AND kind = 'room'",
    ),
    accountById: db.prepare('SELECT id, password FROM users WHERE id = ?'),
    nameTaken: db.prepare('SELECT id FROM users WHERE name = ? AND id != ?'),
    createUser: db.prepare('INSERT INTO users (name, password, created, role) VALUES (?, ?, ?, ?)'),
    logLogin: db.prepare('INSERT INTO logins (user_id, ip, device, country, agent, at) VALUES (?, ?, ?, ?, ?, ?)'),
    deviceAccounts: db.prepare('SELECT DISTINCT u.id AS id, u.banned AS banned FROM logins l JOIN users u ON u.id = l.user_id WHERE l.device = ?'),
    userLogins: db.prepare('SELECT ip, device, country, agent, MAX(at) AS at, COUNT(*) AS count FROM logins WHERE user_id = ? GROUP BY ip, device ORDER BY at DESC LIMIT 25'),
    addFriend: db.prepare("INSERT OR IGNORE INTO friends (user_id, friend_id, status, created) VALUES (?, ?, 'pending', ?)"),
    acceptFriend: db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ? AND status = 'pending'"),
    removeFriend: db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'),
    friendPair: db.prepare('SELECT user_id, friend_id, status FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'),
    friendsOf: db.prepare(
      `SELECT ${USER} FROM friends f JOIN users u ON u.id = CASE WHEN f.user_id = $me THEN f.friend_id ELSE f.user_id END ${AVATAR} WHERE (f.user_id = $me OR f.friend_id = $me) AND f.status = 'accepted' AND u.banned = 0 ORDER BY u.name COLLATE NOCASE`,
    ),
    incomingFriends: db.prepare(
      `SELECT ${USER} FROM friends f JOIN users u ON u.id = f.user_id ${AVATAR} WHERE f.friend_id = ? AND f.status = 'pending' AND u.banned = 0`,
    ),
    outgoingFriends: db.prepare(
      `SELECT ${USER} FROM friends f JOIN users u ON u.id = f.friend_id ${AVATAR} WHERE f.user_id = ? AND f.status = 'pending' AND u.banned = 0`,
    ),
    profile: db.prepare(`
      SELECT ${USER}, u.bio, u.banner, u.created, u.muted_until, u.banned, u.recovery IS NOT NULL AS has_recovery
      FROM users u ${AVATAR} WHERE u.id = ?
    `),
    updateProfile: db.prepare(
      'UPDATE users SET name = $name, display_name = $display, bio = $bio, banner = $banner WHERE id = $id',
    ),
    setPassword: db.prepare('UPDATE users SET password = ? WHERE id = ?'),
    setRecovery: db.prepare('UPDATE users SET recovery = ? WHERE id = ?'),
    setRole: db.prepare('UPDATE users SET role = ? WHERE id = ?'),
    setMuted: db.prepare('UPDATE users SET muted_until = ? WHERE id = ?'),
    setBanned: db.prepare('UPDATE users SET banned = ? WHERE id = ?'),
    searchUsers: db.prepare(`
      SELECT ${USER} FROM users u ${AVATAR}
      WHERE (u.name LIKE $q ESCAPE '\\' OR u.display_name LIKE $q ESCAPE '\\') AND u.id != $me AND u.banned = 0
      ORDER BY length(u.name), u.name LIMIT 8
    `),
    createSession: db.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?'),
    deleteAllSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    sessionUser: db.prepare(`
      SELECT ${USER}, u.muted_until FROM sessions s JOIN users u ON u.id = s.user_id ${AVATAR}
      WHERE s.token = ? AND s.expires > ? AND u.banned = 0
    `),
    visibleRooms: db.prepare(`
      SELECT r.id, r.kind, r.name, r.topic, r.category, r.locked,
        (SELECT MAX(m.id) FROM messages m WHERE m.room_id = r.id) AS last_id,
        (SELECT COUNT(*) FROM messages m
          WHERE m.room_id = r.id AND m.user_id != $user
          AND m.id > COALESCE((SELECT message_id FROM reads WHERE user_id = $user AND room_id = r.id), 0)) AS unread
      FROM rooms r
      WHERE r.kind = 'room' OR r.id IN (SELECT room_id FROM members WHERE user_id = $user)
      ORDER BY r.kind = 'dm', r.position, r.id
    `),
    room: db.prepare(`
      SELECT id, kind, locked FROM rooms
      WHERE id = $room AND (kind = 'room' OR id IN (SELECT room_id FROM members WHERE user_id = $user))
    `),
    roomMembers: db.prepare('SELECT user_id FROM members WHERE room_id = ?'),
    otherMember: db.prepare(`
      SELECT ${USER} FROM members mb JOIN users u ON u.id = mb.user_id ${AVATAR}
      WHERE mb.room_id = ? AND mb.user_id != ?
    `),
    createDm: db.prepare("INSERT OR IGNORE INTO rooms (kind, slug, name, topic, created) VALUES ('dm', ?, '', '', ?)"),
    roomBySlug: db.prepare('SELECT id FROM rooms WHERE slug = ?'),
    addMember: db.prepare('INSERT OR IGNORE INTO members (room_id, user_id) VALUES (?, ?)'),
    page: db.prepare(`${MESSAGE} WHERE m.room_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`),
    pageAfter: db.prepare(`${MESSAGE} WHERE m.room_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?`),
    message: db.prepare(`${MESSAGE} WHERE m.id = ?`),
    messageInRoom: db.prepare('SELECT id FROM messages WHERE id = ? AND room_id = ?'),
    createMessage: db.prepare(
      'INSERT INTO messages (room_id, user_id, body, created, reply_to, everyone) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    editMessage: db.prepare('UPDATE messages SET body = ?, edited = ? WHERE id = ?'),
    unlinkReplies: db.prepare('UPDATE messages SET reply_to = NULL WHERE reply_to = ?'),
    deleteMessage: db.prepare('DELETE FROM messages WHERE id = ?'),
    recentMessages: db.prepare('SELECT id, user_id FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT ?'),
    userByName: db.prepare('SELECT id, name, role, banned, muted_until FROM users WHERE name = ? COLLATE NOCASE'),
    setRoomLocked: db.prepare('UPDATE rooms SET locked = ? WHERE id = ?'),
    clearRoomReactions: db.prepare('DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE room_id = ?)'),
    clearRoomMessages: db.prepare('DELETE FROM messages WHERE room_id = ?'),
    memberCount: db.prepare('SELECT COUNT(*) AS n FROM users WHERE banned = 0'),
    staffCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role IN ('owner', 'admin', 'mod')"),
    members: db.prepare(`SELECT ${USER} FROM users u ${AVATAR} WHERE u.banned = 0 ORDER BY u.name COLLATE NOCASE LIMIT 2000`),
    reactions: db.prepare(`
      SELECT message_id, emoji, user_id FROM reactions
      WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created
    `),
    hasReaction: db.prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    addReaction: db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created) VALUES (?, ?, ?, ?)'),
    removeReaction: db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'),
    reactionCount: db.prepare('SELECT COUNT(DISTINCT emoji) AS count FROM reactions WHERE message_id = ?'),
    markRead: db.prepare(`
      INSERT INTO reads (user_id, room_id, message_id) VALUES (?, ?, ?)
      ON CONFLICT (user_id, room_id) DO UPDATE SET message_id = MAX(message_id, excluded.message_id)
    `),
    readAllRooms: db.prepare(`
      INSERT OR IGNORE INTO reads (user_id, room_id, message_id)
      SELECT ?, r.id, COALESCE((SELECT MAX(id) FROM messages WHERE room_id = r.id), 0) FROM rooms r WHERE r.kind = 'room'
    `),
    avatar: db.prepare('SELECT type, data FROM avatars WHERE user_id = ?'),
    saveAvatar: db.prepare(`
      INSERT INTO avatars (user_id, type, data, updated) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET type = excluded.type, data = excluded.data, updated = excluded.updated
    `),
    deleteAvatar: db.prepare('DELETE FROM avatars WHERE user_id = ?'),
  }

  // The abstract bot: a reserved, unloggable account that DMs rule-breakers and
  // seeds the rules channel.
  const botRow = sql.account.get(BOT_NAME) as { id: number } | undefined
  const botUserId = botRow
    ? Number(botRow.id)
    : Number(sql.createUser.run(BOT_NAME, 'x-not-a-login', Date.now(), 'owner').lastInsertRowid)
  {
    const rulesRoom = sql.roomBySlug.get('rules') as { id: number } | undefined
    if (rulesRoom && Number((sql.roomMessageCount.get(rulesRoom.id) as { n: number }).n) === 0) {
      for (const line of RULES) sql.createMessage.run(Number(rulesRoom.id), botUserId, line, Date.now(), null, 0)
    }
  }

  const toUser = (row: Row): User => ({
    id: Number(row.uid),
    name: String(row.uname),
    display: row.udisplay === null ? null : String(row.udisplay),
    avatar: row.uavatar === null ? null : `/api/chat/avatars/${Number(row.uid)}?v=${Number(row.uavatar)}`,
    role: roleOf(row.urole),
  })

  const reactionsOf = (ids: number[]) => {
    const grouped = new Map<number, Map<string, number[]>>()
    if (ids.length === 0) return grouped
    for (const row of sql.reactions.all(JSON.stringify(ids))) {
      const id = Number(row.message_id)
      const byEmoji = grouped.get(id) ?? new Map<string, number[]>()
      const emoji = String(row.emoji)
      byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), Number(row.user_id)])
      grouped.set(id, byEmoji)
    }
    return grouped
  }

  const toMessages = (rows: Row[]): Message[] => {
    const reactions = reactionsOf(rows.map((row) => Number(row.id)))
    return rows.map((row) => ({
      id: Number(row.id),
      room: Number(row.room_id),
      author: toUser(row),
      body: String(row.body),
      created: Number(row.created),
      edited: row.edited === null ? null : Number(row.edited),
      everyone: Number(row.everyone) === 1,
      reply:
        row.reply_id === null
          ? null
          : {
              id: Number(row.reply_id),
              author: {
                id: Number(row.reply_uid),
                name: String(row.reply_uname),
                display: row.reply_udisplay === null ? null : String(row.reply_udisplay),
              },
              body: String(row.reply_body).slice(0, 140),
            },
      reactions: [...(reactions.get(Number(row.id)) ?? new Map<string, number[]>())].map(([emoji, users]) => ({
        emoji,
        users,
      })),
    }))
  }

  const messageById = (id: number) => {
    const row = sql.message.get(id)
    return row ? toMessages([row])[0] : null
  }

  const profileOf = (id: number) => {
    const row = sql.profile.get(id)
    if (!row) throw new ChatError(404, 'no one has that account')
    const profile: Profile = {
      ...toUser(row),
      bio: String(row.bio),
      banner: row.banner === null ? null : String(row.banner),
      joined: Number(row.created),
      mutedUntil: Number(row.muted_until),
      banned: Number(row.banned) === 1,
    }
    return { profile, recovery: Number(row.has_recovery) === 1 }
  }

  const roomsFor = (user: User): Room[] =>
    sql.visibleRooms.all({ $user: user.id }).map((row) => {
      const id = Number(row.id)
      const kind = row.kind === 'dm' ? 'dm' : 'room'
      const other = kind === 'dm' ? sql.otherMember.get(id, user.id) : undefined
      return {
        id,
        kind,
        name: String(row.name),
        topic: String(row.topic),
        category: String(row.category),
        locked: Number(row.locked) === 1,
        with: other ? toUser(other) : null,
        unread: Number(row.unread),
        last: row.last_id === null ? null : messageById(Number(row.last_id)),
      }
    })

  const findRoom = (user: User, id: number) => {
    const row = sql.room.get({ $room: id, $user: user.id })
    if (!row) throw new ChatError(404, "that chat doesn't exist")
    return { id, kind: row.kind === 'dm' ? 'dm' : 'room', locked: Number(row.locked) === 1 }
  }

  const streams = new Map<number, Set<ServerResponse>>()

  const write = (stream: ServerResponse, event: string, data: unknown) =>
    stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

  const emit = (audience: number[] | 'everyone', event: string, data: unknown) => {
    const targets = audience === 'everyone' ? [...streams.values()] : audience.map((id) => streams.get(id))
    for (const set of targets) for (const stream of set ?? []) write(stream, event, data)
  }

  const audienceOf = (room: { id: number; kind: string }) =>
    room.kind === 'room' ? 'everyone' : sql.roomMembers.all(room.id).map((row) => Number(row.user_id))

  const partnerStreams = new Map<number, Set<ServerResponse>>()

  const toPartnerMessage = (message: Message, channel: string): LinkMessage => ({
    id: message.id,
    channel,
    author: { name: message.author.name, display: message.author.display, avatar: message.author.avatar },
    body: message.body,
    created: message.created,
    edited: message.edited,
    reply: message.reply
      ? { name: message.reply.author.display ?? message.reply.author.name, body: message.reply.body }
      : null,
    reactions: message.reactions.map((reaction) => ({ emoji: reaction.emoji, count: reaction.users.length })),
  })

  const toPartners = (roomId: number, event: string, data: (channel: string) => unknown) => {
    const partners = sql.roomPartners.all(roomId)
    if (partners.length === 0) return
    const payload = data(String(sql.roomSlug.get(roomId)?.slug))
    for (const row of partners) {
      for (const stream of partnerStreams.get(Number(row.partner_id)) ?? []) write(stream, event, payload)
    }
  }

  const publish = (
    room: { id: number; kind: string },
    event: 'message' | 'edit' | 'delete' | 'react' | 'clear',
    local: unknown,
    remote: (channel: string) => unknown,
  ) => {
    emit(audienceOf(room), event, local)
    if (room.kind === 'room') toPartners(room.id, event, remote)
  }

  const disconnectPartner = (partnerId: number) => {
    for (const stream of partnerStreams.get(partnerId) ?? []) stream.end()
    partnerStreams.delete(partnerId)
  }

  // Rich presence: what each user is doing across the site (games/music/ai/…),
  // refreshed by a heartbeat from the app. Online = has an SSE stream OR a
  // recent presence heartbeat (so people count as online even outside chat).
  const activity = new Map<number, { activity: string; detail: string; at: number }>()
  const PRESENCE_TTL = 50_000
  const activeIds = () => {
    const now = Date.now()
    return [...activity].filter(([, entry]) => now - entry.at < PRESENCE_TTL).map(([id]) => id)
  }
  const online = () => [...new Set([...streams.keys(), ...activeIds()])]
  const activities = () => {
    const now = Date.now()
    return [...activity]
      .filter(([, entry]) => now - entry.at < PRESENCE_TTL && entry.activity && entry.activity !== 'online')
      .map(([id, entry]) => ({ id, activity: entry.activity, detail: entry.detail }))
  }
  const setPresence = (userId: number, act: string, detail: string) => {
    const now = Date.now()
    const prev = activity.get(userId)
    const wasFresh = prev && now - prev.at < PRESENCE_TTL
    activity.set(userId, { activity: act, detail, at: now })
    if (!prev || prev.activity !== act || prev.detail !== detail) {
      emit('everyone', 'activity', { id: userId, activity: act, detail })
    }
    if (!wasFresh && !streams.has(userId)) emit('everyone', 'presence', { online: online() })
  }

  const heartbeat = setInterval(() => {
    for (const set of [...streams.values(), ...partnerStreams.values()]) for (const stream of set) stream.write(': ping\n\n')
  }, 25_000)
  heartbeat.unref()

  const presenceSweep = setInterval(() => {
    const now = Date.now()
    let changed = false
    for (const [id, entry] of activity) {
      if (now - entry.at >= PRESENCE_TTL) {
        activity.delete(id)
        if (!streams.has(id)) changed = true
      }
    }
    if (changed) emit('everyone', 'presence', { online: online() })
  }, 20_000)
  presenceSweep.unref()

  const hits = new Map<string, number[]>()
  const limit = (key: string, max: number, windowMs: number, message = 'slow down a little') => {
    const time = Date.now()
    const recent = (hits.get(key) ?? []).filter((at) => time - at < windowMs)
    recent.push(time)
    hits.set(key, recent)
    if (recent.length > max) throw new ChatError(429, message)
  }
  const sweep = setInterval(() => {
    const time = Date.now()
    for (const [key, recent] of hits) if (recent.every((at) => time - at > 3_600_000)) hits.delete(key)
  }, 600_000)
  sweep.unref()
  const typingAt = new Map<number, number>()

  const currentUser = (request: IncomingMessage): Account | null => {
    const token = cookieToken(request)
    if (!token) return null
    const row = sql.sessionUser.get(sha256(token), Date.now())
    return row ? { ...toUser(row), mutedUntil: Number(row.muted_until) } : null
  }

  const startSession = (request: IncomingMessage, response: ServerResponse, userId: number) => {
    const token = randomBytes(32).toString('base64url')
    sql.createSession.run(sha256(token), userId, Date.now() + SESSION_MS)
    response.setHeader('set-cookie', sessionCookie(request, token, SESSION_MS / 1000))
  }

  const logLogin = async (userId: number, request: IncomingMessage, body: Record<string, unknown>) => {
    try {
      const ip = clientAddress(request)
      const device = deviceId(request, body)
      const agent = (request.headers['user-agent'] ?? '').toString().slice(0, 200)
      const country = await geolocate(ip)
      sql.logLogin.run(userId, ip, device, country, agent, Date.now())
    } catch {}
  }

  const checkNewPassword = (password: unknown) => {
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      throw new ChatError(400, 'passwords need at least 8 characters')
    }
    return password
  }

  const checkNotMuted = (user: Account) => {
    if (user.role === 'owner') return
    const left = user.mutedUntil - Date.now()
    if (left > 0) {
      const minutes = Math.ceil(left / 60_000)
      throw new ChatError(403, `you're timed out for ${minutes} more minute${minutes === 1 ? '' : 's'}`)
    }
  }

  const announce = (userId: number) => emit('everyone', 'user', { user: profileOf(userId).profile })

  const openStream = (request: IncomingMessage, response: ServerResponse, user: User) => {
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const set = streams.get(user.id) ?? new Set()
    const arrived = set.size === 0
    set.add(response)
    streams.set(user.id, set)
    write(response, 'ready', { online: online(), activities: activities() })
    if (arrived) emit('everyone', 'presence', { online: online() })

    request.on('close', () => {
      set.delete(response)
      if (set.size === 0 && streams.get(user.id) === set) {
        streams.delete(user.id)
        emit('everyone', 'presence', { online: online() })
      }
    })
  }

  const disconnect = (userId: number) => {
    for (const stream of streams.get(userId) ?? []) {
      write(stream, 'banned', {})
      stream.end()
    }
    streams.delete(userId)
    emit('everyone', 'presence', { online: online() })
  }

  const sendAvatar = (response: ServerResponse, id: number) => {
    const row = sql.avatar.get(id)
    if (!row) throw new ChatError(404, 'no photo')
    response.writeHead(200, {
      'content-type': String(row.type),
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
    })
    response.end(Buffer.from(row.data as Uint8Array))
  }

  const moderate = async (request: IncomingMessage, actor: Account, targetId: number, action: string) => {
    const { profile: target } = profileOf(targetId)
    if (target.id === actor.id) throw new ChatError(400, "you can't do that to yourself")
    if (RANK[actor.role] <= RANK[target.role]) throw new ChatError(403, `you can't moderate ${target.name}`)
    const body = await readJson(request)

    if (action === 'role') {
      const role = roleOf(body.role)
      if (role === 'owner' || RANK[actor.role] < RANK.admin || RANK[actor.role] <= RANK[role]) {
        throw new ChatError(403, "you can't give that role")
      }
      sql.setRole.run(role, target.id)
    } else if (action === 'timeout') {
      if (RANK[actor.role] < RANK.mod) throw new ChatError(403, 'only mods can time people out')
      const minutes = Number(body.minutes)
      if (minutes !== 0 && !TIMEOUTS.includes(minutes)) throw new ChatError(400, 'pick a timeout length')
      sql.setMuted.run(minutes === 0 ? 0 : Date.now() + minutes * 60_000, target.id)
    } else if (action === 'ban') {
      if (RANK[actor.role] < RANK.admin) throw new ChatError(403, 'only admins can ban people')
      const banned = body.banned === true
      sql.setBanned.run(banned ? 1 : 0, target.id)
      if (banned) {
        sql.deleteAllSessions.run(target.id)
        disconnect(target.id)
      }
    } else {
      throw new ChatError(404, 'unknown moderation action')
    }

    announce(target.id)
    return profileOf(target.id)
  }

  type Place = { id: number; kind: string }

  const strikes = new Map<number, number[]>()

  const checkWords = (author: Pick<User, 'id' | 'role'>, text: string) => {
    if (author.role === 'owner') return
    if (!hasBlockedWord(text)) return
    const now = Date.now()
    const recent = (strikes.get(author.id) ?? []).filter((at) => now - at < 15 * 60_000)
    recent.push(now)
    strikes.set(author.id, recent)
    if (recent.length >= 3 && RANK[author.role] < RANK.mod) {
      strikes.delete(author.id)
      sql.setMuted.run(now + 10 * 60_000, author.id)
      announce(author.id)
      dmFromBot(author.id, 'You broke **Rule 1 (be respectful)** too many times, so you are muted for 10 minutes. Please read #rules.')
      reportBreak(author.id, 'broke **Rule 1 (be respectful)** 3 times and was auto-muted for 10m.', text)
      throw new ChatError(403, "that message isn't allowed here, and you're timed out for 10 minutes")
    }
    dmFromBot(author.id, `Heads up: that message broke **Rule 1 (be respectful)** — no slurs or hate. You have used ${recent.length}/3 warnings before a mute. Please read #rules.`)
    reportBreak(author.id, `broke **Rule 1 (be respectful)** — warning ${recent.length}/3.`, text)
    throw new ChatError(400, "that message has a word that isn't allowed here")
  }

  const postMessage = (room: Place, author: Account, text: string, replyTo: unknown, everyone: boolean) => {
    checkWords(author, text)
    if (author.role !== 'owner' && hasBlockedLink(text)) {
      dmFromBot(author.id, 'That link broke **Rule 4 (links stay on-site)** — only abstract links are allowed in chat. Doxxing / IP-grabber links break **Rule 3** too. Please read #rules.')
      reportBreak(author.id, 'broke **Rule 4 (links)** — posted a disallowed link.', text)
      throw new ChatError(400, "that link isn't allowed here")
    }
    const target = Number(replyTo)
    const reply = Number.isInteger(target) && target > 0 && sql.messageInRoom.get(target, room.id) ? target : null
    const result = sql.createMessage.run(room.id, author.id, text, Date.now(), reply, everyone ? 1 : 0)
    const message = messageById(Number(result.lastInsertRowid))
    if (!message) throw new ChatError(500, 'the message went missing')
    publish(room, 'message', { message }, (channel) => ({ message: toPartnerMessage(message, channel) }))
    return message
  }

  const editMessage = (room: Place, message: Message, text: string) => {
    if (text === message.body) return message
    checkWords(message.author, text)
    sql.editMessage.run(text, Date.now(), message.id)
    const updated = messageById(message.id) ?? message
    publish(room, 'edit', { message: updated }, (channel) => ({ message: toPartnerMessage(updated, channel) }))
    return updated
  }

  const removeMessage = (room: Place, message: Message) => {
    sql.unlinkReplies.run(message.id)
    sql.deleteMessage.run(message.id)
    publish(room, 'delete', { room: room.id, id: message.id }, (channel) => ({ channel, id: message.id }))
  }

  const clearChannel = (room: Place) => {
    sql.clearRoomReactions.run(room.id)
    sql.clearRoomMessages.run(room.id)
    publish(room, 'clear', { room: room.id }, (channel) => ({ channel }))
  }

  const BOT_AUTHOR = { id: 0, name: 'abstract', display: 'abstract', avatar: null, role: 'member' as Role }
  let botSeq = 0
  const emitBot = (room: Place, audience: number[] | 'everyone', text: string) => {
    emit(audience, 'message', {
      message: {
        id: `cmd-${Date.now()}-${botSeq++}`,
        room: room.id,
        author: BOT_AUTHOR,
        body: text,
        created: Date.now(),
        edited: null,
        everyone: false,
        reply: null,
        reactions: [],
        bot: true,
      },
    })
  }

  // DM a user as the abstract bot (used for rule-break warnings).
  const dmFromBot = (targetUserId: number, text: string) => {
    try {
      if (!botUserId || targetUserId === botUserId) return
      const [low, high] = [botUserId, targetUserId].sort((a, b) => a - b)
      const slug = `dm:${low}:${high}`
      sql.createDm.run(slug, Date.now())
      const roomId = Number((sql.roomBySlug.get(slug) as { id: number } | undefined)?.id)
      if (!roomId) return
      sql.addMember.run(roomId, botUserId)
      sql.addMember.run(roomId, targetUserId)
      const result = sql.createMessage.run(roomId, botUserId, text, Date.now(), null, 0)
      const message = messageById(Number(result.lastInsertRowid))
      if (message) {
        emit([targetUserId], 'rooms', {})
        emit([targetUserId], 'message', { message })
      }
    } catch {}
  }

  // Report a rule break to every owner so they can decide to ban/kick/timeout.
  const reportBreak = (authorId: number, violation: string, text: string) => {
    const row = sql.userName.get(authorId) as { name?: string } | undefined
    const name = row?.name ? String(row.name) : `user ${authorId}`
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    const report = `🚨 **@${name}** ${violation}\n> ${snippet}\nDecide: \`/ban @${name}\` · \`/kick @${name}\` · \`/mute @${name} 1h\``
    for (const owner of sql.owners.all() as { id: number }[]) {
      const ownerId = Number(owner.id)
      if (ownerId === botUserId || ownerId === authorId) continue
      dmFromBot(ownerId, report)
    }
  }

  const parseDuration = (value: string | undefined): number | null => {
    const match = /^(\d+)\s*(s|sec|m|min|h|hr|hour|d|day)?$/i.exec((value ?? '').trim())
    if (!match) return null
    const amount = Number(match[1])
    const unit = (match[2] ?? 'm')[0].toLowerCase()
    const mins = unit === 's' ? amount / 60 : unit === 'h' ? amount * 60 : unit === 'd' ? amount * 1440 : amount
    return mins > 0 ? Math.min(mins, 40320) : null
  }

  const findUserArg = (raw: string | undefined) => {
    const name = (raw ?? '').replace(/^@/, '').trim()
    if (!name) return null
    const row = sql.userByName.get(name) as { id: number; name: string; role: string } | undefined
    return row ? { id: Number(row.id), name: String(row.name), role: roleOf(row.role) } : null
  }

  const COMMAND_HELP = [
    '/help', '/ping', '/membercount', '/serverinfo', '/whois @user', '/avatar @user', '/roll [max]',
    '/flip', '/8ball <question>', '/ban @user [reason]', '/unban @user', '/mute @user [10m]',
    '/unmute @user', '/warn @user [reason]', '/kick @user', '/role @user <member|mod|admin>',
    '/purge <count|all>', '/lock', '/lockdown', '/unlock', '/announce <text>',
  ].join(', ')

  const EIGHT_BALL = [
    'it is certain', 'without a doubt', 'yes, definitely', 'most likely', 'signs point to yes',
    'reply hazy, try again', 'ask again later', 'cannot predict now', "don't count on it",
    'my reply is no', 'very doubtful', 'outlook not so good',
  ]

  const runCommand = (room: Place & { locked?: boolean }, actor: Account, raw: string): string => {
    const parts = raw.slice(1).trim().split(/\s+/)
    const name = (parts.shift() ?? '').toLowerCase()
    const rest = parts
    const needRank = (rank: number, message: string) => {
      if (RANK[actor.role] < rank) throw new ChatError(403, message)
    }
    const target = () => {
      const found = findUserArg(rest[0])
      if (!found) throw new ChatError(404, 'couldn\'t find that user — use @username')
      if (found.id === actor.id) throw new ChatError(400, "you can't do that to yourself")
      if (RANK[actor.role] <= RANK[found.role]) throw new ChatError(403, `you can't moderate ${found.name}`)
      return found
    }
    const reason = (from: number) => rest.slice(from).join(' ').trim()

    switch (name) {
      case 'help':
        return `commands: ${COMMAND_HELP}`
      case 'ping':
        return 'pong'
      case 'ban': {
        needRank(RANK.admin, 'only admins can ban')
        const t = target()
        sql.setBanned.run(1, t.id)
        sql.deleteAllSessions.run(t.id)
        disconnect(t.id)
        announce(t.id)
        return `🔨 banned @${t.name}${reason(1) ? ` — ${reason(1)}` : ''}`
      }
      case 'unban': {
        needRank(RANK.admin, 'only admins can unban')
        const found = findUserArg(rest[0])
        if (!found) throw new ChatError(404, 'couldn\'t find that user')
        sql.setBanned.run(0, found.id)
        announce(found.id)
        return `unbanned @${found.name}`
      }
      case 'mute':
      case 'timeout': {
        needRank(RANK.mod, 'only mods can mute')
        const t = target()
        const mins = parseDuration(rest[1]) ?? 60
        sql.setMuted.run(Date.now() + mins * 60_000, t.id)
        announce(t.id)
        return `🔇 muted @${t.name} for ${mins >= 60 ? `${Math.round(mins / 60)}h` : `${Math.round(mins)}m`}`
      }
      case 'unmute': {
        needRank(RANK.mod, 'only mods can unmute')
        const found = findUserArg(rest[0])
        if (!found) throw new ChatError(404, 'couldn\'t find that user')
        sql.setMuted.run(0, found.id)
        announce(found.id)
        return `unmuted @${found.name}`
      }
      case 'kick': {
        needRank(RANK.mod, 'only mods can kick')
        const t = target()
        disconnect(t.id)
        return `👢 kicked @${t.name}`
      }
      case 'warn': {
        needRank(RANK.mod, 'only mods can warn')
        const t = target()
        return `⚠️ warned @${t.name}${reason(1) ? ` — ${reason(1)}` : ''}`
      }
      case 'role': {
        needRank(RANK.admin, 'only admins can set roles')
        const t = target()
        const role = roleOf(rest[1])
        if (role === 'owner' || RANK[actor.role] <= RANK[role]) throw new ChatError(403, "you can't give that role")
        sql.setRole.run(role, t.id)
        announce(t.id)
        return `set @${t.name} to ${role}`
      }
      case 'purge':
      case 'clear': {
        needRank(RANK.mod, 'only mods can purge')
        if ((rest[0] ?? '').toLowerCase() === 'all') {
          clearChannel(room)
          return '🧹 purged the whole channel'
        }
        const count = Math.min(100, Math.max(0, Math.floor(Number(rest[0]) || 0)))
        if (!count) throw new ChatError(400, 'how many? e.g. /purge 10 (or /purge all)')
        const rows = sql.recentMessages.all(room.id, count) as { id: number }[]
        let removed = 0
        for (const row of rows) {
          const message = messageById(Number(row.id))
          if (message) {
            removeMessage(room, message)
            removed++
          }
        }
        return `🧹 purged ${removed} message${removed === 1 ? '' : 's'}`
      }
      case 'nuke': {
        needRank(RANK.mod, 'only mods can nuke a channel')
        clearChannel(room)
        return '💥 nuked the channel'
      }
      case 'lock':
      case 'lockdown': {
        needRank(RANK.mod, 'only mods can lock channels')
        sql.setRoomLocked.run(1, room.id)
        emit('everyone', 'room', { id: room.id, locked: true })
        return '🔒 locked this channel — only staff can post here now'
      }
      case 'unlock': {
        needRank(RANK.mod, 'only mods can unlock channels')
        sql.setRoomLocked.run(0, room.id)
        emit('everyone', 'room', { id: room.id, locked: false })
        return '🔓 unlocked this channel'
      }
      case 'announce': {
        needRank(RANK.admin, 'only admins can announce')
        const text = reason(0)
        if (!text) throw new ChatError(400, 'what should I announce?')
        postMessage(room, actor, `📢 ${text}`, null, true)
        return 'announced'
      }
      case 'whois':
      case 'userinfo': {
        const found = findUserArg(rest[0]) ?? { id: actor.id, name: actor.name, role: actor.role }
        return `@${found.name} — ${found.role}`
      }
      case 'membercount':
      case 'members': {
        const total = Number((sql.memberCount.get() as { n: number }).n)
        const staff = Number((sql.staffCount.get() as { n: number }).n)
        return `👥 ${total} member${total === 1 ? '' : 's'} · ${online().length} online · ${staff} staff`
      }
      case 'serverinfo':
      case 'server': {
        const total = Number((sql.memberCount.get() as { n: number }).n)
        return `abstract chat · ${total} members · ${online().length} online`
      }
      case 'avatar':
      case 'pfp': {
        const found = findUserArg(rest[0]) ?? { id: actor.id, name: actor.name, role: actor.role }
        return `@${found.name}'s avatar: /api/chat/avatars/${found.id}`
      }
      case 'roll':
      case 'dice': {
        const max = Math.min(1000000, Math.max(1, Math.floor(Number(rest[0]) || 6)))
        return `🎲 you rolled ${Math.floor(Math.random() * max) + 1} (1-${max})`
      }
      case 'flip':
      case 'coin':
        return `🪙 ${Math.random() < 0.5 ? 'heads' : 'tails'}`
      case '8ball':
      case '8-ball': {
        if (!reason(0)) throw new ChatError(400, 'ask a question — /8ball will it rain?')
        return `🎱 ${EIGHT_BALL[Math.floor(Math.random() * EIGHT_BALL.length)]}`
      }
      default:
        throw new ChatError(400, `unknown command /${name} — try /help`)
    }
  }

  const toggleReaction = (room: Place, message: Message, userId: number, emoji: unknown) => {
    if (typeof emoji !== 'string' || emoji.length > 32 || !EMOJI.test(emoji)) {
      throw new ChatError(400, "that reaction isn't an emoji")
    }
    if (sql.hasReaction.get(message.id, userId, emoji)) {
      sql.removeReaction.run(message.id, userId, emoji)
    } else {
      if (Number(sql.reactionCount.get(message.id)?.count) >= 20) throw new ChatError(400, 'that message has enough reactions')
      sql.addReaction.run(message.id, userId, emoji, Date.now())
    }
    const reactions = messageById(message.id)?.reactions ?? []
    publish(room, 'react', { room: room.id, id: message.id, reactions }, (channel) => ({
      channel,
      id: message.id,
      reactions: reactions.map((reaction) => ({ emoji: reaction.emoji, count: reaction.users.length })),
    }))
    return reactions
  }

  const partnerFrom = (request: IncomingMessage): Partner => {
    const header = request.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const row = token ? sql.partnerByToken.get(sha256(token)) : undefined
    if (!row) throw new ChatError(401, 'missing or invalid partner token')
    const partner = { id: Number(row.id), slug: String(row.slug), name: String(row.name) }
    if (Date.now() - Number(row.last_used ?? 0) > 60_000) sql.touchPartner.run(Date.now(), partner.id)
    return partner
  }

  const partnerChannelList = (partnerId: number) =>
    sql.partnerChannels.all(partnerId).map((row) => ({
      slug: String(row.slug),
      name: String(row.name),
      topic: String(row.topic),
      category: String(row.category),
      readOnly: Number(row.locked) === 1,
    }))

  const openPartnerStream = (request: IncomingMessage, response: ServerResponse, partner: Partner) => {
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const set = partnerStreams.get(partner.id) ?? new Set()
    set.add(response)
    partnerStreams.set(partner.id, set)
    write(response, 'ready', { site, partner: { slug: partner.slug, name: partner.name }, channels: partnerChannelList(partner.id) })
    request.on('close', () => {
      set.delete(response)
      if (set.size === 0 && partnerStreams.get(partner.id) === set) partnerStreams.delete(partner.id)
    })
  }

  const partnerRoutes = async (request: IncomingMessage, response: ServerResponse, path: string[], query: URLSearchParams) => {
    const method = request.method ?? 'GET'
    const partner = partnerFrom(request)
    limit(`partner:${partner.id}`, 300, 10_000, 'too many requests from this partner, slow down')

    const channelOf = (slug: string) => {
      const row = sql.partnerChannel.get(partner.id, slug)
      if (!row) throw new ChatError(404, `the "${slug}" channel isn't shared with you`)
      return { id: Number(row.id), kind: 'room', locked: Number(row.locked) === 1, slug }
    }

    if (method === 'GET' && path[0] === 'me') {
      return { site, partner: { slug: partner.slug, name: partner.name }, channels: partnerChannelList(partner.id) }
    }

    if (method === 'GET' && path[0] === 'events') {
      openPartnerStream(request, response, partner)
      return undefined
    }

    if (method === 'GET' && path[0] === 'channels' && path[1] && path[2] === 'messages' && path.length === 3) {
      const channel = channelOf(path[1])
      const max = Math.min(100, Math.max(1, Number(query.get('limit')) || PAGE))
      const after = Number(query.get('after'))
      const rows = query.has('after') && Number.isInteger(after) && after >= 0
        ? sql.pageAfter.all(channel.id, after, max)
        : sql.page.all(channel.id, Number(query.get('before')) || Number.MAX_SAFE_INTEGER, max).reverse()
      return { messages: toMessages(rows).map((message) => toPartnerMessage(message, channel.slug)) }
    }

    throw new ChatError(404, 'unknown partner route')
  }

  type LinkState = {
    id: number
    name: string
    url: string
    status: 'connecting' | 'connected' | 'error'
    error: string
    remoteName: string
    remoteChannels: LinkChannel[]
    rooms: Map<string, number>
    buffers: Map<string, LinkMessage[]>
    stop: () => void
  }

  const links = new Map<number, LinkState>()

  const toLinked = (link: LinkState, message: LinkMessage, room: number) => {
    let avatar: string | null = null
    try {
      avatar = message.author.avatar ? new URL(message.author.avatar, link.url).href : null
    } catch {}
    return {
      id: `link-${link.id}-${message.id}`,
      room,
      author: {
        id: 0,
        name: cleanText(message.author.name, 40, false) || 'someone',
        display: cleanText(message.author.display, MAX_DISPLAY, false) || null,
        avatar: avatar && /^https?:/.test(avatar) ? avatar : null,
        role: 'member',
      },
      body: cleanText(message.body, MAX_BODY, true),
      created: Number(message.created) || Date.now(),
      edited: message.edited ? Number(message.edited) : null,
      everyone: false,
      reply: message.reply
        ? { id: 0, author: { id: 0, name: cleanText(message.reply.name, 40, false), display: null }, body: cleanText(message.reply.body, 140, true) }
        : null,
      reactions: (message.reactions ?? []).slice(0, 20).map((reaction) => ({
        emoji: String(reaction.emoji),
        users: [] as number[],
        count: Number(reaction.count) || 0,
      })),
      remote: { link: link.id, name: link.remoteName || link.name },
    }
  }

  const linkedFor = (room: number) =>
    [...links.values()]
      .flatMap((link) =>
        [...link.rooms]
          .filter(([, target]) => target === room)
          .flatMap(([channel]) => (link.buffers.get(channel) ?? []).map((message) => toLinked(link, message, room))),
      )
      .sort((a, b) => a.created - b.created)

  const stopLink = (id: number) => {
    links.get(id)?.stop()
    links.delete(id)
  }

  const startLink = (row: Row) => {
    const id = Number(row.id)
    stopLink(id)
    if (Number(row.active) !== 1) return
    const link: LinkState = {
      id,
      name: String(row.name),
      url: String(row.url),
      status: 'connecting',
      error: '',
      remoteName: '',
      remoteChannels: [],
      rooms: new Map(sql.linkRooms.all(id).map((room) => [String(room.remote_channel), Number(room.room_id)])),
      buffers: new Map(),
      stop: () => {},
    }
    links.set(id, link)

    let client: AbstractChat
    try {
      client = new AbstractChat({ api: link.url, token: String(row.token) })
    } catch (reason) {
      link.status = 'error'
      link.error = reason instanceof Error ? reason.message : String(reason)
      return
    }

    const blocked = (message: LinkMessage) =>
      hasBlockedWord(`${message.author.name} ${message.author.display ?? ''} ${message.body}`)

    const keep = (message: LinkMessage) => {
      const buffer = (link.buffers.get(message.channel) ?? []).filter((item) => item.id !== message.id)
      if (blocked(message)) return void link.buffers.set(message.channel, buffer)
      buffer.push(message)
      buffer.sort((a, b) => a.created - b.created)
      link.buffers.set(message.channel, buffer.slice(-LINK_BUFFER))
    }

    const relay = (channel: string, send: (room: number) => void) => {
      const room = link.rooms.get(channel)
      if (room !== undefined && links.get(id) === link) send(room)
    }

    const histories = [...link.rooms.keys()].map((channel) =>
      client.history(channel, { limit: LINK_BUFFER }).then(
        (messages) => {
          for (const message of messages) keep(message)
        },
        (reason: unknown) => {
          link.error = reason instanceof Error ? reason.message : String(reason)
        },
      ),
    )
    if (histories.length > 0) {
      void Promise.all(histories).then(() => {
        if (links.get(id) === link) emit('everyone', 'links', {})
      })
    }

    link.stop = client.subscribe({
      ready: (info) => {
        link.status = 'connected'
        link.error = ''
        link.remoteName = cleanText(info.site.name, 40, false)
        link.remoteChannels = info.channels
      },
      message: (message) => {
        if (!link.rooms.has(message.channel) || blocked(message)) return
        keep(message)
        relay(message.channel, (room) => emit('everyone', 'message', { message: toLinked(link, message, room) }))
      },
      edit: (message) => {
        if (!link.rooms.has(message.channel)) return
        keep(message)
        if (blocked(message)) {
          relay(message.channel, (room) => emit('everyone', 'delete', { room, id: `link-${link.id}-${message.id}` }))
          return
        }
        relay(message.channel, (room) => emit('everyone', 'edit', { message: toLinked(link, message, room) }))
      },
      delete: (event) => {
        const buffer = link.buffers.get(event.channel)
        if (buffer) link.buffers.set(event.channel, buffer.filter((item) => item.id !== event.id))
        relay(event.channel, (room) => emit('everyone', 'delete', { room, id: `link-${link.id}-${event.id}` }))
      },
      react: (event) => {
        const buffer = link.buffers.get(event.channel)
        const message = buffer?.find((item) => item.id === event.id)
        if (message) message.reactions = event.reactions
        relay(event.channel, (room) =>
          emit('everyone', 'react', {
            room,
            id: `link-${link.id}-${event.id}`,
            reactions: (event.reactions ?? []).slice(0, 20).map((reaction) => ({
              emoji: String(reaction.emoji),
              users: [],
              count: Number(reaction.count) || 0,
            })),
          }),
        )
      },
      error: (error) => {
        link.status = 'error'
        link.error = error.message
      },
    })
  }

  for (const row of sql.links.all()) startLink(row)

  const siteManaged = () => {
    const rows = sql.sites.all()
    return {
      partners: new Set(rows.map((row) => Number(row.partner_id)).filter(Boolean)),
      links: new Set(rows.map((row) => Number(row.link_id)).filter(Boolean)),
    }
  }

  const linkList = (includeManaged = false) => {
    const managed = siteManaged().links
    return {
      links: allLinks().filter((link) => includeManaged || !managed.has(link.id)),
      localChannels: sql.publicRooms.all().map((row) => ({ slug: String(row.slug), name: String(row.name) })),
    }
  }

  const allLinks = () =>
    sql.links.all().map((row) => {
      const id = Number(row.id)
      const state = links.get(id)
      return {
        id,
        name: String(row.name),
        url: String(row.url),
        created: Number(row.created),
        active: Number(row.active) === 1,
        status: state?.status ?? 'off',
        error: state?.error ?? '',
        remoteName: state?.remoteName ?? '',
        remoteChannels: state?.remoteChannels ?? [],
        channels: sql.linkRooms.all(id).map((room) => ({ remote: String(room.remote_channel), local: String(room.slug) })),
      }
    })

  const mapLinkChannels = (id: number, channels: unknown) => {
    if (!Array.isArray(channels)) return
    sql.clearLinkRooms.run(id)
    for (const item of channels) {
      if (!item || typeof item !== 'object') continue
      const { remote, local } = item as Record<string, unknown>
      if (typeof remote === 'string' && remote && typeof local === 'string') sql.addLinkRoom.run(id, remote.slice(0, 64), local)
    }
  }

  const linkUrl = (value: unknown) => {
    try {
      const url = new URL(typeof value === 'string' ? value.trim() : '')
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error()
      return url.href.replace(/\/+$/, '')
    } catch {
      throw new ChatError(400, "that isn't a valid partner api url")
    }
  }

  const manageLinks = async (request: IncomingMessage, user: Account, path: string[]) => {
    const method = request.method ?? 'GET'
    if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'only admins can manage linked chats')
    if (method === 'GET' && path.length === 1) return linkList()

    if (method === 'POST' && path.length === 1) {
      limit(`links:${user.id}`, 20, 600_000, 'too many new links, wait a few minutes')
      const body = await readJson(request)
      const url = linkUrl(body.url)
      const token = typeof body.token === 'string' ? body.token.trim() : ''
      let info
      try {
        info = await new AbstractChat({ api: url, token }).me()
      } catch (reason) {
        throw new ChatError(400, `couldn't connect: ${reason instanceof Error ? reason.message : String(reason)}`)
      }
      const name = cleanText(body.name, 40, false) || cleanText(info.site.name, 40, false) || new URL(url).host
      const result = sql.createLink.run(name, url, token, Date.now())
      const id = Number(result.lastInsertRowid)
      mapLinkChannels(id, body.channels)
      const row = sql.linkById.get(id)
      if (row) startLink(row)
      return { ...linkList(), created: id, remoteChannels: info.channels }
    }

    const row = sql.linkById.get(Number(path[1]))
    if (!row) throw new ChatError(404, 'no linked chat with that id')
    const id = Number(row.id)

    if (method === 'DELETE' && path.length === 2) {
      stopLink(id)
      sql.deleteLink.run(id)
      emit('everyone', 'links', {})
      return linkList()
    }

    if (method === 'POST' && path.length === 2) {
      const body = await readJson(request)
      const name = body.name === undefined ? String(row.name) : cleanText(body.name, 40, false) || String(row.name)
      const token = typeof body.token === 'string' && body.token.trim() ? body.token.trim() : String(row.token)
      const active = body.active === undefined ? Number(row.active) === 1 : body.active === true
      sql.updateLink.run(name, token, active ? 1 : 0, id)
      mapLinkChannels(id, body.channels)
      const updated = sql.linkById.get(id)
      if (updated) startLink(updated)
      emit('everyone', 'links', {})
      return linkList()
    }

    throw new ChatError(404, 'unknown link route')
  }

  const allPartners = () => {
    const shared = new Map<number, string[]>()
    for (const row of sql.allPartnerRooms.all()) {
      const id = Number(row.partner_id)
      shared.set(id, [...(shared.get(id) ?? []), String(row.slug)])
    }
    return sql.partners.all().map((row) => ({
      id: Number(row.id),
      slug: String(row.slug),
      name: String(row.name),
      created: Number(row.created),
      lastUsed: row.last_used === null ? null : Number(row.last_used),
      active: Number(row.active) === 1,
      connected: partnerStreams.get(Number(row.id))?.size ?? 0,
      channels: shared.get(Number(row.id)) ?? [],
    }))
  }

  const shareableChannels = () =>
    sql.publicRooms.all().map((row) => ({
      slug: String(row.slug),
      name: String(row.name),
      readOnly: Number(row.locked) === 1,
    }))

  const partnerList = () => {
    const managed = siteManaged().partners
    return { partners: allPartners().filter((partner) => !managed.has(partner.id)), channels: shareableChannels() }
  }

  const shareChannels = (partnerId: number, channels: unknown) => {
    if (!Array.isArray(channels)) return
    sql.clearPartnerRooms.run(partnerId)
    for (const slug of channels) if (typeof slug === 'string') sql.addPartnerRoom.run(partnerId, slug)
  }

  const newPartnerToken = () => `abs_pt_${randomBytes(24).toString('base64url')}`

  const managePartners = async (request: IncomingMessage, user: Account, path: string[]) => {
    const method = request.method ?? 'GET'
    if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'only admins can manage partners')
    if (method === 'GET' && path.length === 1) return partnerList()

    if (method === 'POST' && path.length === 1) {
      limit(`partners:${user.id}`, 20, 600_000, 'too many new partners, wait a few minutes')
      const body = await readJson(request)
      const name = cleanText(body.name, 40, false)
      if (!name) throw new ChatError(400, 'give the partner a name')
      const raw = typeof body.slug === 'string' && body.slug.trim() ? body.slug : name
      const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
      if (!PARTNER_SLUG.test(slug)) throw new ChatError(400, 'the short name needs 2-24 letters, numbers or dashes')
      if (sql.partnerSlugTaken.get(slug)) throw new ChatError(409, 'a partner already uses that short name')
      const token = newPartnerToken()
      const result = sql.createPartner.run(slug, name, sha256(token), Date.now())
      shareChannels(Number(result.lastInsertRowid), body.channels)
      return { ...partnerList(), token, slug }
    }

    const row = sql.partnerById.get(Number(path[1]))
    if (!row) throw new ChatError(404, 'no partner with that id')
    const id = Number(row.id)

    if (method === 'POST' && path.length === 2) {
      const body = await readJson(request)
      const name = body.name === undefined ? String(row.name) : cleanText(body.name, 40, false)
      if (!name) throw new ChatError(400, 'give the partner a name')
      const active = body.active === undefined ? Number(row.active) === 1 : body.active === true
      sql.updatePartner.run(name, active ? 1 : 0, id)
      shareChannels(id, body.channels)
      if (!active || Array.isArray(body.channels)) disconnectPartner(id)
      return partnerList()
    }

    if (method === 'POST' && path[2] === 'token' && path.length === 3) {
      const token = newPartnerToken()
      sql.setPartnerToken.run(sha256(token), id)
      disconnectPartner(id)
      return { ...partnerList(), token, slug: String(row.slug) }
    }

    throw new ChatError(404, 'unknown partner route')
  }

  const PARTNER_PATH = '/api/chat/partner/v1'

  const publicOrigin = (request: IncomingMessage) => {
    const forwarded = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
    const host = request.headers.host ? `${forwarded || 'http'}://${request.headers.host}` : ''
    for (const candidate of [publicUrl, String(request.headers.origin ?? ''), host]) {
      try {
        const url = new URL(candidate)
        if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin
      } catch {}
    }
    return ''
  }

  const siteApi = (value: unknown) => {
    let text = typeof value === 'string' ? value.trim() : ''
    if (text && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`
    try {
      const url = new URL(text)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error()
      return `${url.origin}${url.pathname.replace(/\/+$/, '') || PARTNER_PATH}`
    } catch {
      throw new ChatError(400, "that isn't a valid site address")
    }
  }

  const slugFor = (name: string, api: string) => {
    const base =
      (name || new URL(api).host).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'site'
    const first = base.length >= 2 ? base : `${base}-site`
    let slug = first
    for (let n = 2; sql.partnerSlugTaken.get(slug); n += 1) slug = `${first}-${n}`
    return slug
  }

  const pendingCount = () => Number(sql.pendingSites.get()?.count ?? 0)

  const notifyAdmins = () =>
    emit(
      sql.admins.all().map((row) => Number(row.id)),
      'sites',
      { pending: pendingCount() },
    )

  const verifySite = (api: string, token: string) => new AbstractChat({ api, token, fetch: siteFetch }).me()

  const attachLink = (row: Row, name: string, token: string, info: PartnerInfo) => {
    let linkId = row.link_id === null ? 0 : Number(row.link_id)
    if (linkId && sql.linkById.get(linkId)) sql.updateLink.run(name, token, 1, linkId)
    else {
      linkId = Number(sql.createLink.run(name, String(row.api), token, Date.now()).lastInsertRowid)
      const local = new Set(sql.publicRooms.all().map((room) => String(room.slug)))
      mapLinkChannels(
        linkId,
        info.channels.filter((channel) => local.has(channel.slug)).map((channel) => ({ remote: channel.slug, local: channel.slug })),
      )
    }
    sql.siteParts.run(name, row.partner_id, linkId, Number(row.id))
    const link = sql.linkById.get(linkId)
    if (link) startLink(link)
  }

  const issueToken = (id: number) => {
    const row = sql.siteById.get(id)
    if (!row) return null
    const token = newPartnerToken()
    const name = String(row.name)
    let partnerId = row.partner_id === null ? 0 : Number(row.partner_id)
    if (partnerId && sql.partnerById.get(partnerId)) {
      sql.setPartnerToken.run(sha256(token), partnerId)
      sql.updatePartner.run(name, 1, partnerId)
      disconnectPartner(partnerId)
    } else {
      partnerId = Number(sql.createPartner.run(slugFor(name, String(row.api)), name, sha256(token), Date.now()).lastInsertRowid)
      sql.siteParts.run(name, partnerId, row.link_id, id)
    }
    return { token, partnerId }
  }

  const deliver = async (id: number, token: string, ourApi: string, want: boolean) => {
    const row = sql.siteById.get(id)
    if (!row) return
    if (!ourApi) {
      sql.siteResult.run('', "couldn't work out this site's public address, set CHAT_PUBLIC_URL", id)
      return
    }
    sql.siteOurApi.run(ourApi, id)
    try {
      const response = await siteFetch(`${String(row.api)}/handshake`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api: ourApi, name: site.name, token, want }),
      })
      const data = (await response.json().catch(() => null)) as { linked?: boolean; error?: string } | null
      if (!response.ok) throw new Error(data?.error ?? `their server answered ${response.status}`)
      sql.siteResult.run(data?.linked ? 'linked' : 'pending', '', id)
    } catch (reason) {
      sql.siteResult.run('', `couldn't reach them: ${reason instanceof Error ? reason.message : String(reason)}`, id)
    }
  }

  const approve = async (id: number, channels: unknown, ourApi: string, retry = false) => {
    const before = sql.siteById.get(id)
    if (!before) return
    sql.approveSite.run(id)

    const theirToken = before.their_token === null ? '' : String(before.their_token)
    if (theirToken) {
      try {
        const info = await verifySite(String(before.api), theirToken)
        attachLink(sql.siteById.get(id) ?? before, cleanText(info.site?.name, 40, false) || String(before.name), theirToken, info)
      } catch (reason) {
        sql.siteResult.run('', `their token didn't work: ${reason instanceof Error ? reason.message : String(reason)}`, id)
      }
    }

    const issued = issueToken(id)
    if (!issued) return
    if (Array.isArray(channels)) shareChannels(issued.partnerId, channels)
    await deliver(id, issued.token, ourApi, retry || !sql.siteById.get(id)?.link_id)
    notifyAdmins()
  }

  const removeSite = (row: Row) => {
    if (row.link_id !== null) {
      stopLink(Number(row.link_id))
      sql.deleteLink.run(Number(row.link_id))
      emit('everyone', 'links', {})
    }
    if (row.partner_id !== null) {
      disconnectPartner(Number(row.partner_id))
      sql.deletePartner.run(Number(row.partner_id))
    }
    sql.deleteSite.run(Number(row.id))
    notifyAdmins()
  }

  const receiveHandshake = async (request: IncomingMessage) => {
    const address = clientAddress(request)
    limit(`handshake:${address}`, 20, 600_000, 'too many partnership requests from this network, wait a few minutes')
    const body = await readJson(request)
    const api = siteApi(body.api)
    const token = typeof body.token === 'string' ? body.token.trim().slice(0, 200) : ''
    if (!token) throw new ChatError(400, 'send the token you made for this site')
    if (!privateAddress(address) && (await reachesPrivate(api))) throw new ChatError(400, "that address isn't reachable from here")

    let info: PartnerInfo
    try {
      info = await verifySite(api, token)
    } catch {
      throw new ChatError(400, `couldn't verify that token at ${api}`)
    }
    const name = cleanText(info.site?.name, 40, false) || new URL(api).host
    const row = sql.siteByApi.get(api)

    if (row && String(row.state) === 'approved') {
      const id = Number(row.id)
      attachLink(row, name, token, info)
      sql.siteResult.run('linked', '', id)
      const ourApi = String(row.our_api) || (publicUrl ? `${publicOrigin(request)}${PARTNER_PATH}` : '')
      const issued = body.want === true && ourApi ? issueToken(id) : null
      if (issued) setTimeout(() => void deliver(id, issued.token, ourApi, false).then(notifyAdmins), 50)
      notifyAdmins()
      return { linked: true }
    }

    if (row) sql.requestSite.run(name, token, Number(row.id))
    else {
      if (pendingCount() >= 25) throw new ChatError(429, 'this site already has too many partnership requests waiting')
      sql.createSite.run(api, name, 'pending', token, Date.now())
    }
    notifyAdmins()
    return { pending: true }
  }

  const siteList = (request: IncomingMessage) => {
    const partners = new Map(allPartners().map((partner) => [partner.id, partner]))
    const linked = new Map(allLinks().map((link) => [link.id, link]))
    return {
      you: publicOrigin(request),
      pending: pendingCount(),
      channels: shareableChannels(),
      localChannels: sql.publicRooms.all().map((row) => ({ slug: String(row.slug), name: String(row.name) })),
      sites: sql.sites.all().map((row) => {
        const partner = row.partner_id === null ? undefined : partners.get(Number(row.partner_id))
        return {
          id: Number(row.id),
          address: new URL(String(row.api)).origin,
          api: String(row.api),
          name: String(row.name),
          state: String(row.state) === 'approved' ? 'approved' : 'pending',
          created: Number(row.created),
          remoteState: String(row.remote_state),
          error: String(row.error),
          partnerId: partner?.id ?? null,
          sharing: partner?.channels ?? [],
          readers: partner?.connected ?? 0,
          link: (row.link_id === null ? undefined : linked.get(Number(row.link_id))) ?? null,
        }
      }),
    }
  }

  const manageSites = async (request: IncomingMessage, user: Account, path: string[]) => {
    const method = request.method ?? 'GET'
    if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'only admins can approve partner sites')
    if (method === 'GET' && path.length === 1) return siteList(request)

    const origin = publicOrigin(request)
    const ourApi = origin ? `${origin}${PARTNER_PATH}` : ''
    limit(`sites:${user.id}`, 40, 600_000, 'too many site changes, wait a few minutes')

    if (method === 'POST' && path.length === 1) {
      const body = await readJson(request)
      const api = siteApi(body.address)
      if (api === ourApi) throw new ChatError(400, "that's this site's own address")
      const existing = sql.siteByApi.get(api)
      const id = existing ? Number(existing.id) : Number(sql.createSite.run(api, new URL(api).host, 'approved', null, Date.now()).lastInsertRowid)
      await approve(id, Array.isArray(body.channels) ? body.channels : [], ourApi)
      return siteList(request)
    }

    const row = sql.siteById.get(Number(path[1]))
    if (!row) throw new ChatError(404, 'no site with that id')
    const id = Number(row.id)

    if (method === 'POST' && path[2] === 'approve' && path.length === 3) {
      const body = await readJson(request)
      await approve(id, Array.isArray(body.channels) ? body.channels : [], ourApi)
      return siteList(request)
    }

    if (method === 'POST' && path[2] === 'retry' && path.length === 3) {
      await approve(id, undefined, ourApi, true)
      return siteList(request)
    }

    if (method === 'DELETE' && path.length === 2) {
      removeSite(row)
      return siteList(request)
    }

    throw new ChatError(404, 'unknown site route')
  }

  const routes = async (request: IncomingMessage, response: ServerResponse, path: string[], query: URLSearchParams) => {
    const method = request.method ?? 'GET'
    const address = clientAddress(request)
    const type = request.headers['content-type'] ?? ''
    const avatarUpload = method === 'POST' && path[0] === 'me' && path[1] === 'avatar'

    if (method === 'POST' && !avatarUpload && !type.startsWith('application/json')) throw new ChatError(415, 'send json')

    if (method === 'GET' && path[0] === 'avatars' && path[1]) {
      sendAvatar(response, Number(path[1]))
      return undefined
    }

    if (method === 'GET' && path[0] === 'auth-config') {
      const on = !captchaOff(request) && hcaptchaReady(captcha)
      return {
        hcaptchaSiteKey: on ? hcaptchaSiteKey : null,
        hcaptchaRequired: on,
      }
    }

    if (path[0] === 'partner' && path[1] === 'v1') {
      if (method === 'POST' && path[2] === 'handshake' && path.length === 3) return receiveHandshake(request)
      return partnerRoutes(request, response, path.slice(2), query)
    }

    if (method === 'GET' && path[0] === 'sdk' && path[1] && sdkDir && Object.hasOwn(SDK_FILES, path[1])) {
      let text: string
      try {
        text = readFileSync(`${sdkDir}/${path[1]}`, 'utf8')
      } catch {
        throw new ChatError(404, 'the sdk files are missing on this server')
      }
      response.writeHead(200, {
        'content-type': SDK_FILES[path[1]],
        'content-disposition': `attachment; filename="${path[1]}"`,
        'cache-control': 'no-cache',
      })
      response.end(text)
      return undefined
    }

    if (method === 'POST' && path[0] === 'register') {
      const body = await readJson(request)
      if (!captchaOff(request) && hcaptchaReady(captcha)) {
        if (!(await verifyHcaptcha(String(body.hcaptchaToken ?? ''), request, captcha))) {
          throw new ChatError(403, 'complete the security check and try again')
        }
      }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!NAME.test(name)) throw new ChatError(400, 'usernames are 3-20 letters, numbers, dots, dashes or underscores')
      const owner = ownerNames.has(name.toLowerCase()) || (ownerNames.size === 0 && !hasOwner())
      if (!owner && hasBlockedWord(name)) throw new ChatError(400, "that username isn't allowed")
      const password = checkNewPassword(body.password)
      if (sql.account.get(name)) throw new ChatError(409, 'that username is taken')
      if (!owner) {
        limit(`register:${address}`, 40, 3_600_000, 'too many new accounts from this network, try again later')
        // One account per device: block if this device already has a live account.
        const device = deviceId(request, body)
        if (device) {
          const existing = sql.deviceAccounts.all(device) as { id: number; banned: number }[]
          if (existing.some((row) => Number(row.banned) === 0)) {
            throw new ChatError(409, 'this device already has an account')
          }
        }
      }
      const result = sql.createUser.run(name, await hashSecret(password), Date.now(), owner ? 'owner' : 'member')
      const id = Number(result.lastInsertRowid)
      sql.readAllRooms.run(id)
      await logLogin(id, request, body)
      startSession(request, response, id)
      return profileOf(id)
    }

    if (method === 'POST' && path[0] === 'login') {
      const body = await readJson(request)
      if (!captchaOff(request) && hcaptchaReady(captcha)) {
        if (!(await verifyHcaptcha(String(body.hcaptchaToken ?? ''), request, captcha))) {
          throw new ChatError(403, 'complete the security check and try again')
        }
      }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const password = typeof body.password === 'string' ? body.password : ''
      limit(`login:${address}`, 300, 600_000, 'too many sign-in attempts from this network, wait a few minutes')
      limit(`login:${name.toLowerCase()}`, 10, 600_000, 'too many sign-in attempts for that account, wait a few minutes')
      const row = sql.account.get(name)
      const stored = row ? String(row.password) : await hashSecret('placeholder password')
      if (!(await checkSecret(password, stored)) || !row) throw new ChatError(401, 'wrong username or password')
      if (Number(row.banned) === 1) throw new ChatError(403, 'this account is banned')
      await logLogin(Number(row.id), request, body)
      startSession(request, response, Number(row.id))
      return profileOf(Number(row.id))
    }

    if (method === 'POST' && path[0] === 'recover') {
      const body = await readJson(request)
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      limit(`recover:${address}`, 100, 600_000, 'too many attempts from this network, wait a few minutes')
      limit(`recover:${name.toLowerCase()}`, 5, 600_000, 'too many attempts for that account, wait a few minutes')
      const password = checkNewPassword(body.password)
      const row = sql.account.get(name)
      const stored = row?.recovery ? String(row.recovery) : await hashSecret('placeholder code')
      if (!(await checkSecret(normalizeCode(body.code), stored)) || !row?.recovery) {
        throw new ChatError(401, "that username and recovery code don't match")
      }
      if (Number(row.banned) === 1) throw new ChatError(403, 'this account is banned')
      const id = Number(row.id)
      sql.setPassword.run(await hashSecret(password), id)
      sql.setRecovery.run(null, id)
      sql.deleteAllSessions.run(id)
      startSession(request, response, id)
      return profileOf(id)
    }

    if (method === 'GET' && path[0] === 'me' && path.length === 1) {
      const user = currentUser(request)
      const token = cookieToken(request)
      if (user && token) {
        response.setHeader('set-cookie', [
          sessionCookie(request, '', 0, '/api/chat'),
          sessionCookie(request, token, SESSION_MS / 1000),
        ])
      }
      return user ? profileOf(user.id) : { profile: null, recovery: false }
    }

    const user = currentUser(request)
    if (!user) throw new ChatError(401, 'sign in first')

    if (method === 'POST' && path[0] === 'logout') {
      const token = cookieToken(request)
      if (token) sql.deleteSession.run(sha256(token))
      response.setHeader('set-cookie', [sessionCookie(request, '', 0), sessionCookie(request, '', 0, '/api/chat')])
      return { ok: true }
    }

    if (path[0] === 'me') {
      if (method === 'POST' && path.length === 1) {
        limit(`profile:${user.id}`, 30, 60_000)
        const body = await readJson(request)
        const { profile } = profileOf(user.id)
        let name = profile.name
        if (body.name !== undefined) {
          name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!NAME.test(name)) throw new ChatError(400, 'usernames are 3-20 letters, numbers, dots, dashes or underscores')
          if (sql.nameTaken.get(name, user.id)) throw new ChatError(409, 'that username is taken')
        }
        const display = body.display === undefined ? profile.display : cleanText(body.display, MAX_DISPLAY, false) || null
        const bio = body.bio === undefined ? profile.bio : cleanText(body.bio, MAX_BIO, true)
        if (hasBlockedWord(`${name} ${display ?? ''} ${bio}`)) throw new ChatError(400, "your profile has a word that isn't allowed here")
        let banner = profile.banner
        if (body.banner !== undefined) {
          if (body.banner !== null && (typeof body.banner !== 'string' || !COLOR.test(body.banner))) {
            throw new ChatError(400, 'pick a banner color like #7f2630')
          }
          banner = typeof body.banner === 'string' ? body.banner.toLowerCase() : null
        }
        sql.updateProfile.run({ $name: name, $display: display, $bio: bio, $banner: banner, $id: user.id })
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'POST' && path[1] === 'avatar') {
        limit(`avatar:${user.id}`, 10, 600_000, 'too many photo changes, wait a few minutes')
        if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) throw new ChatError(415, 'use a png, jpeg, webp or gif')
        const data = await readRaw(request, MAX_AVATAR)
        const sniffed = imageType(data)
        if (!sniffed) throw new ChatError(400, "that file isn't a png, jpeg, webp or gif")
        sql.saveAvatar.run(user.id, sniffed, data, Date.now())
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'DELETE' && path[1] === 'avatar') {
        sql.deleteAvatar.run(user.id)
        announce(user.id)
        return profileOf(user.id)
      }

      if (method === 'POST' && path[1] === 'password') {
        limit(`password:${user.id}`, 10, 600_000, 'too many attempts, wait a few minutes')
        const body = await readJson(request)
        const next = checkNewPassword(body.next)
        const row = sql.accountById.get(user.id)
        if (!row || !(await checkSecret(typeof body.current === 'string' ? body.current : '', String(row.password)))) {
          throw new ChatError(401, 'your current password is wrong')
        }
        sql.setPassword.run(await hashSecret(next), user.id)
        sql.deleteOtherSessions.run(user.id, sha256(cookieToken(request) ?? ''))
        return { ok: true }
      }

      if (method === 'POST' && path[1] === 'recovery') {
        limit(`recovery:${user.id}`, 10, 600_000, 'too many new codes, wait a few minutes')
        const code = newRecoveryCode()
        sql.setRecovery.run(await hashSecret(normalizeCode(code)), user.id)
        return { code }
      }
    }

    if (method === 'GET' && path[0] === 'events') {
      openStream(request, response, user)
      return undefined
    }

    if (path[0] === 'partners') return managePartners(request, user, path)

    if (path[0] === 'links') return manageLinks(request, user, path)

    if (path[0] === 'sites') return manageSites(request, user, path)

    if (method === 'GET' && path[0] === 'rooms' && path.length === 1) return { rooms: roomsFor(user) }

    if (method === 'POST' && path[0] === 'rooms' && path.length === 1) {
      if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'only admins can make channels')
      const body = await readJson(request)
      const slug = cleanText(body.name, 40, false).toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').slice(0, 32)
      if (!slug) throw new ChatError(400, 'give the channel a name')
      if (sql.roomBySlug.get(slug)) throw new ChatError(409, 'a channel with that name already exists')
      const topic = cleanText(body.topic, 120, false)
      const category = (cleanText(body.category, 24, false).toLowerCase().replace(/[^a-z0-9 -]/g, '') || 'channels').slice(0, 24)
      const locked = body.locked === true ? 1 : 0
      const result = sql.createRoom.run(slug, slug, topic, category, locked)
      emit('everyone', 'rooms', {})
      return { id: Number(result.lastInsertRowid), slug }
    }

    if (method === 'DELETE' && path[0] === 'rooms' && path[1] && path.length === 2) {
      if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'only admins can delete channels')
      const id = Number(path[1])
      sql.clearRoomReactions.run(id)
      sql.clearRoomMessages.run(id)
      sql.deleteRoom.run(id)
      emit('everyone', 'rooms', {})
      return { ok: true }
    }

    if (path[0] === 'users' && path[1]) {
      if (method === 'GET' && path.length === 2) return { profile: profileOf(Number(path[1])).profile }
      if (method === 'POST' && path[2]) {
        limit(`moderate:${user.id}`, 30, 60_000)
        return moderate(request, user, Number(path[1]), path[2])
      }
    }

    if (method === 'GET' && path[0] === 'members') {
      return { members: sql.members.all().map(toUser).filter((member) => member.id !== botUserId) }
    }

    if (method === 'POST' && path[0] === 'presence') {
      const body = await readJson(request)
      const act = typeof body.activity === 'string' ? body.activity.toLowerCase().replace(/[^a-z]/g, '').slice(0, 16) : ''
      const detail = typeof body.detail === 'string' ? cleanText(body.detail, 80, false) : ''
      setPresence(user.id, act || 'online', detail)
      return { ok: true }
    }

    if (path[0] === 'friends') {
      if (method === 'GET' && path.length === 1) {
        return {
          friends: sql.friendsOf.all({ $me: user.id }).map(toUser),
          incoming: sql.incomingFriends.all(user.id).map(toUser),
          outgoing: sql.outgoingFriends.all(user.id).map(toUser),
        }
      }
      if (method === 'POST' && path.length === 1) {
        limit(`friend:${user.id}`, 30, 60_000)
        const body = await readJson(request)
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        const target = sql.userByName.get(name) as { id: number } | undefined
        if (!target) throw new ChatError(404, 'no one goes by that name')
        const targetId = Number(target.id)
        if (targetId === user.id) throw new ChatError(400, "you can't add yourself")
        const pair = sql.friendPair.get(user.id, targetId, targetId, user.id) as { status: string; user_id: number } | undefined
        if (pair?.status === 'accepted') throw new ChatError(409, "you're already friends")
        if (pair?.status === 'pending') {
          if (Number(pair.user_id) === targetId) {
            sql.acceptFriend.run(targetId, user.id)
            return { ok: true, accepted: true }
          }
          throw new ChatError(409, 'you already sent them a request')
        }
        sql.addFriend.run(user.id, targetId, Date.now())
        return { ok: true }
      }
      if (method === 'POST' && path[1] && path[2] === 'accept') {
        const result = sql.acceptFriend.run(Number(path[1]), user.id)
        if (!result.changes) throw new ChatError(404, 'no pending request from them')
        return { ok: true }
      }
      if (method === 'DELETE' && path[1] && path.length === 2) {
        sql.removeFriend.run(user.id, Number(path[1]), Number(path[1]), user.id)
        return { ok: true }
      }
    }

    if (method === 'GET' && path[0] === 'users') {
      limit(`users:${user.id}`, 60, 60_000)
      const q = (query.get('q') ?? '').trim().replace(/[\\%_]/g, (match) => `\\${match}`)
      if (!q) return { users: [] }
      return { users: sql.searchUsers.all({ $q: `${q}%`, $me: user.id }).map(toUser) }
    }

    if (path[0] === 'admin') {
      if (RANK[user.role] < RANK.admin) throw new ChatError(403, 'you need to be an admin')
      if (method === 'GET' && path[1] === 'logins' && path[2]) {
        if (user.role !== 'owner') throw new ChatError(403, 'only the owner can see IPs and devices')
        const rows = sql.userLogins.all(Number(path[2])) as {
          ip: string
          device: string
          country: string
          agent: string
          at: number
          count: number
        }[]
        return {
          logins: rows.map((row) => ({
            ip: String(row.ip),
            device: String(row.device),
            country: String(row.country),
            agent: String(row.agent),
            at: Number(row.at),
            count: Number(row.count),
          })),
        }
      }
      if (method === 'GET' && path[1] === 'overview') {
        limit(`admin:${user.id}`, 120, 60_000)
        const connected = new Set(online())
        const users = sql.allUsers.all().map((row) => ({
          id: Number(row.id),
          name: String(row.name),
          displayName: row.display_name ? String(row.display_name) : String(row.name),
          role: roleOf(row.role),
          banned: Number(row.banned) === 1,
          mutedUntil: Number(row.muted_until),
          created: Number(row.created),
          online: connected.has(Number(row.id)),
        }))
        return {
          me: { id: user.id, role: user.role },
          stats: {
            users: Number((sql.countUsers.get() as { count?: number } | undefined)?.count ?? users.length),
            online: online().length,
            messages: Number((sql.countMessages.get() as { count?: number } | undefined)?.count ?? 0),
            rooms: sql.publicRooms.all().length,
          },
          users,
        }
      }
      if (method === 'POST' && path[1] === 'announce') {
        limit(`announce:${user.id}`, 10, 60_000)
        const body = await readJson(request)
        const text = messageBody(body.text)
        let count = 0
        for (const place of sql.broadcastRooms.all() as { id: number }[]) {
          postMessage({ id: Number(place.id), kind: 'room' }, user, text, null, true)
          count++
        }
        return { ok: true, rooms: count }
      }
      throw new ChatError(404, 'unknown admin route')
    }

    if (method === 'POST' && path[0] === 'dms') {
      const body = await readJson(request)
      const target = sql.account.get(typeof body.name === 'string' ? body.name.trim() : '')
      if (!target) throw new ChatError(404, 'no one has that username')
      const otherId = Number(target.id)
      if (otherId === user.id) throw new ChatError(400, "that's you")
      const [low, high] = [user.id, otherId].sort((a, b) => a - b)
      const slug = `dm:${low}:${high}`
      sql.createDm.run(slug, Date.now())
      const id = Number(sql.roomBySlug.get(slug)?.id)
      sql.addMember.run(id, user.id)
      sql.addMember.run(id, otherId)
      return { room: roomsFor(user).find((room) => room.id === id) }
    }

    if (path[0] === 'rooms' && path.length >= 3) {
      const room = findRoom(user, Number(path[1]))

      if (method === 'GET' && path[2] === 'linked') return { messages: room.kind === 'room' ? linkedFor(room.id) : [] }

      if (method === 'GET' && path[2] === 'messages') {
        const before = Number(query.get('before')) || Number.MAX_SAFE_INTEGER
        const rows = sql.page.all(room.id, before, PAGE + 1)
        return { messages: toMessages(rows.slice(0, PAGE)).reverse(), more: rows.length > PAGE }
      }

      if (method === 'POST' && path[2] === 'messages') {
        if (user.role !== 'owner') {
          limit(`send:${user.id}`, 8, 10_000, "you're sending messages too fast")
          limit(`send-ip:${clientAddress(request)}`, 24, 10_000, "you're sending messages too fast")
        }
        const body = await readJson(request)
        const raw = typeof body.body === 'string' ? body.body.trim() : ''
        if (raw.startsWith('/') && !raw.startsWith('//')) {
          const result = runCommand(room, user, raw)
          emitBot(room, body.visible === 'everyone' ? audienceOf(room) : [user.id], result)
          return { ok: true }
        }
        checkNotMuted(user)
        if (room.locked && RANK[user.role] < RANK.mod) throw new ChatError(403, 'only staff can post here')
        const text = messageBody(body.body)
        const everyone = room.kind === 'room' && RANK[user.role] >= RANK.mod && EVERYONE.test(text)
        const message = postMessage(room, user, text, body.reply, everyone)
        sql.markRead.run(user.id, room.id, message.id)
        return { message }
      }

      if (method === 'POST' && path[2] === 'read') {
        const body = await readJson(request)
        const last = Number(body.id)
        if (Number.isInteger(last) && last > 0) sql.markRead.run(user.id, room.id, last)
        return { ok: true }
      }

      if (method === 'POST' && path[2] === 'typing') {
        const last = typingAt.get(user.id) ?? 0
        if (Date.now() - last > 2000 && user.mutedUntil < Date.now()) {
          typingAt.set(user.id, Date.now())
          const audience = audienceOf(room)
          emit(audience === 'everyone' ? 'everyone' : audience.filter((id) => id !== user.id), 'typing', {
            room: room.id,
            user,
          })
        }
        return { ok: true }
      }
    }

    if (path[0] === 'messages' && path[1]) {
      const message = messageById(Number(path[1]))
      if (!message) throw new ChatError(404, 'that message is gone')
      const room = findRoom(user, message.room)
      const mine = message.author.id === user.id

      if (method === 'DELETE' && path.length === 2) {
        const staff = RANK[user.role] >= RANK.mod && RANK[user.role] > RANK[message.author.role]
        if (!mine && !staff) throw new ChatError(403, "you can't delete that message")
        removeMessage(room, message)
        return { ok: true }
      }

      if (method === 'POST' && path.length === 2) {
        if (!mine) throw new ChatError(403, 'you can only edit your own messages')
        limit(`edit:${user.id}`, 20, 60_000)
        return { message: editMessage(room, message, messageBody((await readJson(request)).body)) }
      }

      if (method === 'POST' && path[2] === 'reactions') {
        limit(`react:${user.id}`, 30, 10_000, "you're reacting too fast")
        checkNotMuted(user)
        return { reactions: toggleReaction(room, message, user.id, (await readJson(request)).emoji) }
      }
    }

    throw new ChatError(404, 'unknown chat route')
  }

  const handleChat: ChatHandler = Object.assign(async function handleChat(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/api\/chat\/?/, '').split('/').filter(Boolean)
    try {
      const result = await routes(request, response, path, url.searchParams)
      if (result === undefined) return
      response.statusCode = 200
      response.setHeader('content-type', 'application/json')
      response.setHeader('cache-control', 'no-store')
      response.end(JSON.stringify(result))
    } catch (reason) {
      if (response.headersSent) return void response.end()
      const status = reason instanceof ChatError ? reason.status : 500
      if (!(reason instanceof ChatError)) console.error('chat error', reason)
      response.statusCode = status
      response.setHeader('content-type', 'application/json')
      if (status === 413) response.setHeader('connection', 'close')
      response.end(JSON.stringify({ error: reason instanceof ChatError ? reason.message : 'the chat server hit an error' }))
    }
  }, {
    getUserId: (request: IncomingMessage) => currentUser(request)?.id ?? null,
    isAdmin: (request: IncomingMessage) => {
      const user = currentUser(request)
      return Boolean(user && RANK[user.role] >= RANK.admin)
    },
    nameOf: (id: number) => {
      const row = sql.userName.get(id) as { name?: string; display_name?: string } | undefined
      return row ? String(row.display_name || row.name) : null
    },
  })
  return handleChat
}
