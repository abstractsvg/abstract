import { useEffect, useState } from 'react'
import {
  chatApi,
  displayName,
  messageOf,
  RANK,
  TIMEOUTS,
  type AdminMessage,
  type AdminOverview,
  type AdminUser,
  type ChatRole,
} from '../chat-api'
import { AdminAi } from './admin-ai'
import { AdminUpdates } from './admin-updates'
import { AdminOperations, type AdminOpsTab } from './admin-ops'
import './admin.css'

type LoginLog = { ip: string; device: string; country: string; agent: string; at: number; count: number }

const flag = (code: string) =>
  code.length === 2 ? String.fromCodePoint(...[...code.toUpperCase()].map((char) => 0x1f1a5 + char.charCodeAt(0))) : ''

const browserOf = (ua: string) => {
  if (!ua) return 'unknown device'
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'browser'
  return [browser, os].filter(Boolean).join(' ')
}

const ROLES: { value: ChatRole; label: string }[] = [
  { value: 'member', label: 'Member' },
  { value: 'mod', label: 'Mod' },
  { value: 'admin', label: 'Admin' },
]

const ADMIN_TABS: { id: 'overview' | 'messages' | 'ai' | 'updates' | AdminOpsTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'messages', label: 'Messages' },
  { id: 'ai', label: 'AI' },
  { id: 'updates', label: 'Updates' },
  { id: 'system', label: 'System' },
  { id: 'cloudflare', label: 'Cloudflare' },
  { id: 'spaceship', label: 'Spaceship' },
  { id: 'wisp', label: 'Wisp' },
  { id: 'logs', label: 'Logs' },
]

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

function statusOf(user: AdminUser): { label: string; tone: 'ok' | 'muted' | 'banned' } {
  if (user.banned) return { label: 'Banned', tone: 'banned' }
  if (user.mutedUntil > Date.now()) {
    const mins = Math.ceil((user.mutedUntil - Date.now()) / 60_000)
    const label = mins >= 1440 ? `Muted ${Math.ceil(mins / 1440)}d` : mins >= 60 ? `Muted ${Math.ceil(mins / 60)}h` : `Muted ${mins}m`
    return { label, tone: 'muted' }
  }
  return { label: 'Active', tone: 'ok' }
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="admin__stat">
      <div className="admin__stat-value">{value.toLocaleString()}</div>
      <div className="admin__stat-label">{label}</div>
    </div>
  )
}

function csvValue(value: string) {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function UserRow({
  user,
  myRank,
  isOwner,
  onAction,
}: {
  user: AdminUser
  myRank: number
  isOwner: boolean
  onAction: (run: () => Promise<unknown>) => void
}) {
  const [muteOpen, setMuteOpen] = useState(false)
  const [logins, setLogins] = useState<LoginLog[] | null>(null)
  const canModerate = myRank > RANK[user.role] && user.role !== 'owner'
  const canChangeRole = myRank >= RANK.admin && canModerate
  const canBan = myRank >= RANK.admin && canModerate
  const status = statusOf(user)

  const toggleLogins = () => {
    if (logins) {
      setLogins(null)
      return
    }
    chatApi
      .adminLogins(user.id)
      .then(({ logins: rows }) => setLogins(rows))
      .catch(() => setLogins([]))
  }

  return (
    <div className="admin__user">
      <div className="admin__user-head">
        <div className="admin__user-text">
          <div className="admin__user-name">
            {displayName({ name: user.name, display: user.displayName === user.name ? null : user.displayName })}
            <span className={`admin__badge admin__badge--${user.role}`}>{user.role}</span>
            <span className={`admin__status admin__status--${status.tone}`}>{status.label}</span>
            <span className={`admin__presence ${user.online ? 'admin__presence--online' : ''}`}>
              {user.online ? 'Online' : 'Offline'}
            </span>
          </div>
          <div className="admin__user-meta">
            @{user.name} · joined {fmtDate(user.created)}
            {isOwner && (
              <button type="button" className="admin__link" onClick={toggleLogins}>
                {logins ? 'hide IPs & devices' : 'IPs & devices'}
              </button>
            )}
          </div>
          {logins && (
            <div className="admin__logins">
              {logins.length === 0 ? (
                <span className="admin__hint">No sign-ins logged yet.</span>
              ) : (
                logins.map((entry, index) => (
                  <div className="admin__login" key={index}>
                    <span className="admin__login-ip">{entry.country ? `${flag(entry.country)} ` : ''}{entry.ip || 'unknown IP'}</span>
                    <span className="admin__login-meta">
                      {entry.device ? `device ${entry.device.slice(0, 10)}` : 'no device id'} · {browserOf(entry.agent)} · {entry.count}× · {fmtDate(entry.at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {canModerate && (
        <div className="admin__user-actions">
          {canChangeRole && (
            <div className="admin__roles" role="group" aria-label={`Role for ${user.name}`}>
              {ROLES.filter((role) => RANK[role.value] < myRank).map((role) => (
                <button
                  key={role.value}
                  type="button"
                  className={`admin__chip ${user.role === role.value ? 'admin__chip--on' : ''}`}
                  disabled={user.role === role.value}
                  onClick={() => onAction(() => chatApi.setRole(user.id, role.value))}
                >
                  {role.label}
                </button>
              ))}
            </div>
          )}

          <div className={`admin__mute ${muteOpen ? 'admin__mute--open' : ''}`}>
            <button type="button" className="admin__chip" onClick={() => setMuteOpen(!muteOpen)}>
              Mute
            </button>
            <div className="admin__mute-menu" inert={!muteOpen}>
              {TIMEOUTS.map((option) => (
                <button
                  key={option.minutes}
                  type="button"
                  className="admin__mute-option"
                  onClick={() => {
                    setMuteOpen(false)
                    onAction(() => chatApi.timeout(user.id, option.minutes))
                  }}
                >
                  {option.label}
                </button>
              ))}
              {user.mutedUntil > Date.now() && (
                <button
                  type="button"
                  className="admin__mute-option admin__mute-option--clear"
                  onClick={() => {
                    setMuteOpen(false)
                    onAction(() => chatApi.timeout(user.id, 0))
                  }}
                >
                  Unmute
                </button>
              )}
            </div>
          </div>

          {canBan && (
            <button
              type="button"
              className={`admin__chip ${user.banned ? '' : 'admin__chip--danger'}`}
              onClick={() => onAction(() => chatApi.ban(user.id, !user.banned))}
            >
              {user.banned ? 'Unban' : 'Ban'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function AdminMessages() {
  const [messages, setMessages] = useState<AdminMessage[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  async function load(before?: number) {
    setBusy(true)
    setError('')
    try {
      const page = await chatApi.adminMessages(before)
      setMessages(current => before ? [...current, ...page.messages] : page.messages)
      setMore(page.more)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { void load() }, [])
  return <section className="settings__card">
    <h2>Chat messages</h2>
    <p className="admin__hint">Channel messages, direct messages and group DMs, newest first.</p>
    <button type="button" className="admin__chip" disabled={busy} onClick={() => void load()}>Refresh</button>
    {error && <p role="alert" className="admin__error">{error}</p>}
    {messages.map(message => <article className="admin-message" key={message.id}>
      <strong>{message.conversation}</strong>
      <small>@{message.author} · {new Date(message.created).toLocaleString()}{message.edited ? ' · edited' : ''}</small>
      <p>{message.body}</p>
    </article>)}
    {busy && <p role="status">Loading messages…</p>}
    {!messages.length && !busy && !error && <p>No messages yet.</p>}
    {more && <button type="button" className="admin__chip" disabled={busy}
      onClick={() => void load(messages.at(-1)?.id)}>Load older messages</button>}
  </section>
}

function Admin() {
  const [data, setData] = useState<AdminOverview | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState('')
  const [roleFilter, setRoleFilter] = useState<'all' | ChatRole>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline' | 'muted' | 'banned'>('all')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<(typeof ADMIN_TABS)[number]['id']>('overview')

  const load = () => {
    setLoading(true)
    chatApi
      .adminOverview()
      .then((overview) => {
        setData(overview)
        setError('')
      })
      .catch((reason) => setError(messageOf(reason)))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const act = (run: () => Promise<unknown>) => {
    run()
      .then(() => load())
      .catch((reason) => setToast(messageOf(reason)))
  }

  const sendAnnouncement = async () => {
    const text = announcement.trim()
    if (!text || sending) return
    setSending(true)
    try {
      const result = await chatApi.announce(text)
      setAnnouncement('')
      setToast(`Announced to ${result.rooms} room${result.rooms === 1 ? '' : 's'}`)
    } catch (reason) {
      setToast(messageOf(reason))
    } finally {
      setSending(false)
    }
  }

  const isOwner = data?.me.role === 'owner'
  const visibleTabs = ADMIN_TABS.filter(item => isOwner || (item.id !== 'system' && item.id !== 'wisp'))
  const myRank = data ? RANK[data.me.role] : 0
  const filtered = (data?.users ?? []).filter((user) => {
    const q = query.trim().toLowerCase()
    const matchesQuery = !q || user.name.toLowerCase().includes(q) || user.displayName.toLowerCase().includes(q)
    const matchesRole = roleFilter === 'all' || user.role === roleFilter
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'online' && user.online) ||
      (statusFilter === 'offline' && !user.online) ||
      (statusFilter === 'banned' && user.banned) ||
      (statusFilter === 'muted' && !user.banned && user.mutedUntil > Date.now())
    return matchesQuery && matchesRole && matchesStatus
  })

  const exportUsers = () => {
    const rows = [
      ['username', 'display name', 'role', 'status', 'online', 'joined'],
      ...filtered.map((user) => [
        user.name,
        user.displayName,
        user.role,
        statusOf(user).label,
        user.online ? 'yes' : 'no',
        new Date(user.created).toISOString(),
      ]),
    ]
    const content = rows.map((row) => row.map(csvValue).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `abstract-members-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="settings admin">
      <div className="settings__list">
        <h1 className="settings__title">Admin</h1>

        <nav className="admin__tabs" aria-label="Admin dashboard sections">
          {visibleTabs.map((item) => (
            <button key={item.id} type="button" className={`admin__tab ${tab === item.id ? 'admin__tab--active' : ''}`} onClick={() => setTab(item.id)} aria-current={tab === item.id ? 'page' : undefined}>{item.label}</button>
          ))}
        </nav>

        {!visibleTabs.some(item => item.id === tab) ? null : tab === 'overview' ? <>
          {error && <p className="admin__error">{error}</p>}

        <section className="settings__card">
          <h2 className="settings__card-header">Overview</h2>
          <div className="admin__stats">
            <Stat label="Members" value={data?.stats.users ?? 0} />
            <Stat label="Online now" value={data?.stats.online ?? 0} />
            <Stat label="Messages" value={data?.stats.messages ?? 0} />
            <Stat label="Rooms" value={data?.stats.rooms ?? 0} />
          </div>
        </section>

        <section className="settings__card">
          <h2 className="settings__card-header">Announcement</h2>
          <div className="admin__announce">
            <textarea
              className="admin__textarea"
              value={announcement}
              onChange={(event) => setAnnouncement(event.target.value)}
              placeholder="Broadcast a message to every public room…"
              rows={3}
              maxLength={2000}
            />
            <div className="admin__announce-foot">
              <span className="admin__hint">Sent as you with @everyone in every public room.</span>
              <button
                type="button"
                className="admin__send"
                disabled={sending || !announcement.trim()}
                onClick={() => void sendAnnouncement()}
              >
                {sending ? 'Sending…' : 'Broadcast'}
              </button>
            </div>
          </div>
        </section>

        <section className="settings__card">
          <h2 className="settings__card-header">People</h2>
          <div className="admin__search-wrap">
            <input
              className="admin__search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search members"
              aria-label="Search members"
            />
            <select
              className="admin__filter"
              value={roleFilter}
              onChange={(event) => setRoleFilter(event.target.value as typeof roleFilter)}
              aria-label="Filter by role"
            >
              <option value="all">All roles</option>
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="mod">Mod</option>
              <option value="member">Member</option>
            </select>
            <select
              className="admin__filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
              aria-label="Filter by status"
            >
              <option value="all">All status</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
              <option value="muted">Muted</option>
              <option value="banned">Banned</option>
            </select>
            <button type="button" className="admin__chip" onClick={load} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button type="button" className="admin__chip" onClick={exportUsers} disabled={!filtered.length}>
              Export CSV
            </button>
          </div>
          <div className="admin__users">
            {filtered.map((user) => (
              <UserRow key={user.id} user={user} myRank={myRank} isOwner={data?.me.role === 'owner'} onAction={act} />
            ))}
            {data && filtered.length === 0 && <p className="admin__empty">No members match those filters.</p>}
            {!data && !error && <p className="admin__empty">Loading…</p>}
          </div>
        </section>

        </> : tab === 'messages' ? <AdminMessages /> : tab === 'ai' ? <AdminAi isOwner={isOwner} /> : tab === 'updates' ? <AdminUpdates /> : <AdminOperations tab={tab} />}

        <footer className="settings__footer">abstract · admin</footer>
      </div>

      {toast && <div className="admin__toast">{toast}</div>}
    </main>
  )
}

export default Admin
