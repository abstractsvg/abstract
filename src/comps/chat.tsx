import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import {
  bannerOf,
  chatApi,
  displayName,
  messageOf,
  QUICK_REACTIONS,
  RANK,
  TIMEOUTS,
  type ChatMessage,
  type ChatPage,
  type ChatProfile,
  type ChatReaction,
  type ChatRole,
  type ChatRoom,
  type ChatSession,
  type ChatUser,
} from '../chat-api'
import AuthCard from './auth'
import Avatar from './avatar'
import Markdown from './markdown'
import EmojiPicker, { Emoji } from './emoji-picker'
import PartnersPanel from './partners'
import { useFitOnScreen, useOutside } from './popover'
import {
  ArrowUpIcon,
  ChevronDownIcon,
  CloseIcon,
  HashIcon,
  LinkIcon,
  LockIcon,
  LogOutIcon,
  PanelIcon,
  PenIcon,
  ReplyIcon,
  SearchIcon,
  SmileIcon,
  TrashIcon,
} from './icons'
import './chat.css'

const MAX_BODY = 2000
const COLLAPSED_KEY = 'abstract:chat-collapsed'
const MENTION_DRAFT = /(?:^|\s)@([a-z0-9_.-]{0,20})$/i

type SlashCommand = { name: string; usage: string; desc: string; rank: number }
const CHAT_COMMANDS: SlashCommand[] = [
  { name: 'help', usage: '/help', desc: 'List every command', rank: 0 },
  { name: 'ping', usage: '/ping', desc: 'Check the bot responds', rank: 0 },
  { name: 'membercount', usage: '/membercount', desc: 'How many members and who is online', rank: 0 },
  { name: 'serverinfo', usage: '/serverinfo', desc: 'About this chat', rank: 0 },
  { name: 'whois', usage: '/whois @user', desc: "Show a member's role", rank: 0 },
  { name: 'avatar', usage: '/avatar @user', desc: "Link a member's avatar", rank: 0 },
  { name: 'roll', usage: '/roll [max]', desc: 'Roll a die', rank: 0 },
  { name: 'flip', usage: '/flip', desc: 'Flip a coin', rank: 0 },
  { name: '8ball', usage: '/8ball <question>', desc: 'Ask the magic 8-ball', rank: 0 },
  { name: 'mute', usage: '/mute @user [10m]', desc: 'Time a member out', rank: 1 },
  { name: 'unmute', usage: '/unmute @user', desc: 'Remove a timeout', rank: 1 },
  { name: 'warn', usage: '/warn @user [reason]', desc: 'Warn a member', rank: 1 },
  { name: 'kick', usage: '/kick @user', desc: 'Disconnect a member', rank: 1 },
  { name: 'purge', usage: '/purge <count|all>', desc: 'Delete recent messages, or the whole channel', rank: 1 },
  { name: 'lock', usage: '/lock', desc: 'Lock this channel', rank: 1 },
  { name: 'lockdown', usage: '/lockdown', desc: 'Lock down this channel', rank: 1 },
  { name: 'unlock', usage: '/unlock', desc: 'Unlock this channel', rank: 1 },
  { name: 'ban', usage: '/ban @user [reason]', desc: 'Ban a member', rank: 2 },
  { name: 'unban', usage: '/unban @user', desc: 'Lift a ban', rank: 2 },
  { name: 'role', usage: '/role @user <member|mod|admin>', desc: "Change a member's role", rank: 2 },
  { name: 'announce', usage: '/announce <text>', desc: 'Announce to the channel', rank: 2 },
]

const MEMBER_GROUPS: { role: ChatRole; label: string }[] = [
  { role: 'owner', label: 'Owner' },
  { role: 'admin', label: 'Admins' },
  { role: 'mod', label: 'Mods' },
  { role: 'member', label: 'Members' },
]

const ACTIVITY_LABEL: Record<string, string> = {
  games: 'Playing games',
  ai: 'Using the AI',
  chat: 'In chat',
  browsing: 'Browsing the web',
}
const activityText = (entry?: { activity: string; detail: string }) => {
  if (!entry) return ''
  if (entry.activity === 'listening' || entry.activity === 'music') {
    return entry.detail ? `Listening to ${entry.detail}` : 'Listening to music'
  }
  return ACTIVITY_LABEL[entry.activity] ?? ''
}

const order = (index: number) => ({ '--order': index }) as CSSProperties
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const dayKey = (at: number) => new Date(at).toDateString()

function dayLabel(at: number) {
  const day = new Date(at).toDateString()
  const now = new Date()
  if (day === now.toDateString()) return 'today'
  now.setDate(now.getDate() - 1)
  if (day === now.toDateString()) return 'yesterday'
  return new Date(at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
}

const localId = (message: ChatMessage | null | undefined) => (typeof message?.id === 'number' ? message.id : undefined)
const lastLocalId = (messages: ChatMessage[]) => localId(messages.findLast((message) => typeof message.id === 'number'))
const firstLocalId = (messages: ChatMessage[]) => localId(messages.find((message) => typeof message.id === 'number'))
const authorKey = (message: ChatMessage) =>
  message.remote ? `${message.remote.link}:${message.author.name}` : String(message.author.id)

const roomName = (room: ChatRoom) => (room.kind === 'room' ? room.name : room.participants.map(displayName).join(', ') || 'direct message')

const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')

const mentionsMe = (message: ChatMessage, me: ChatUser) =>
  message.author.id !== me.id &&
  (message.everyone || new RegExp(`(^|\\s)@${escapeName(me.name)}(?![a-z0-9_.-])`, 'i').test(message.body))

let audio: AudioContext | null = null

function playPing() {
  try {
    audio ??= new AudioContext()
    const start = audio.currentTime
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.type = 'sine'
    tone.frequency.setValueAtTime(880, start)
    tone.frequency.setValueAtTime(1320, start + 0.09)
    volume.gain.setValueAtTime(0.0001, start)
    volume.gain.exponentialRampToValueAtTime(0.12, start + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.35)
    tone.connect(volume).connect(audio.destination)
    tone.start(start)
    tone.stop(start + 0.36)
  } catch {
    audio = null
  }
}

function loadCollapsed(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function RoleBadge({ role }: { role: ChatRole }) {
  if (role === 'member') return null
  return <span className={`chat-role chat-role--${role}`}>{role}</span>
}

function MessageBody({ text, onLink }: { text: string; onLink: (url: string) => void }) {
  return <Markdown text={text} onLink={onLink} />
}

type Popover = { id: number | null; x: number; y: number }

function EditBox({ initial, onSave, onCancel }: { initial: string; onSave: (body: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const input = ref.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 220)}px`
  }, [value])

  useEffect(() => {
    const input = ref.current
    input?.focus()
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [])

  return (
    <div className="chat-edit">
      <textarea
        ref={ref}
        className="chat-edit_input"
        value={value}
        maxLength={MAX_BODY}
        rows={1}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            if (value.trim()) onSave(value)
          }
        }}
        aria-label="edit message"
      />
      <p className="chat-edit_hint">
        escape to <button type="button" onClick={onCancel}>cancel</button> · enter to{' '}
        <button type="button" onClick={() => value.trim() && onSave(value)}>save</button>
      </p>
    </div>
  )
}

type Card = { user: ChatUser; profile: ChatProfile | null; x: number; y: number }

type CardProps = {
  card: Card
  me: ChatProfile
  now: number
  online: boolean
  onMessage: () => void
  onEdit: () => void
  onClose: () => void
  onProfile: (profile: ChatProfile) => void
}

function ProfileCard({ card, me, now, online, onMessage, onEdit, onClose, onProfile }: CardProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [armed, setArmed] = useState(false)
  const profile: ChatProfile = card.profile ?? { ...card.user, bio: '', banner: null, joined: 0, mutedUntil: 0, banned: false }
  const mine = profile.id === me.id
  const canModerate = Boolean(card.profile) && !mine && RANK[me.role] >= RANK.mod && RANK[me.role] > RANK[profile.role]
  const admin = RANK[me.role] >= RANK.admin
  const muted = profile.mutedUntil > now

  useOutside(ref, onClose)
  useFitOnScreen(ref, card.profile)

  const act = async (action: () => Promise<ChatSession>) => {
    setBusy(true)
    setError('')
    try {
      onProfile((await action()).profile)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
      setArmed(false)
    }
  }

  return (
    <div
      ref={ref}
      className="chat-card"
      style={{ left: card.x, top: card.y }}
      role="dialog"
      aria-label={`${displayName(profile)}'s profile`}
    >
      <div className="chat-card_banner" style={{ background: bannerOf(profile) }} />
      <div className="chat-card_body">
        <Avatar user={profile} size="lg" className="chat-card_avatar" />
        <h3 className="chat-card_name">
          {displayName(profile)}
          <RoleBadge role={profile.role} />
        </h3>
        <p className="chat-card_meta">
          @{profile.name}
          {online ? ' · online' : ''}
          {profile.banned ? ' · banned' : muted ? ` · timed out until ${time(profile.mutedUntil)}` : ''}
        </p>
        {profile.bio && <p className="chat-card_bio">{profile.bio}</p>}
        {profile.joined > 0 && (
          <p className="chat-card_joined">
            joined {new Date(profile.joined).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}
          </p>
        )}
        <button type="button" className="chat-card_action" onClick={mine ? onEdit : onMessage}>
          {mine ? 'edit profile' : `message ${displayName(profile)}`}
        </button>

        {canModerate && (
          <div className="chat-card_mod">
            <p className="chat-card_label">moderation</p>
            {admin && (
              <div className="chat-card_row" role="group" aria-label="role">
                {(['member', 'mod', 'admin'] as ChatRole[])
                  .filter((role) => RANK[role] < RANK[me.role])
                  .map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="chat-card_chip"
                      aria-pressed={profile.role === role}
                      disabled={busy || profile.role === role}
                      onClick={() => void act(() => chatApi.setRole(profile.id, role))}
                    >
                      {role}
                    </button>
                  ))}
              </div>
            )}
            <div className="chat-card_row" role="group" aria-label="timeout">
              {muted ? (
                <button type="button" className="chat-card_chip" disabled={busy} onClick={() => void act(() => chatApi.timeout(profile.id, 0))}>
                  end timeout
                </button>
              ) : (
                TIMEOUTS.map((option) => (
                  <button
                    key={option.minutes}
                    type="button"
                    className="chat-card_chip"
                    disabled={busy}
                    onClick={() => void act(() => chatApi.timeout(profile.id, option.minutes))}
                    title={`time out for ${option.label}`}
                  >
                    {option.label}
                  </button>
                ))
              )}
            </div>
            {admin && (
              <button
                type="button"
                className={`chat-card_ban ${armed ? 'chat-card_ban--armed' : ''}`}
                disabled={busy}
                onClick={() => {
                  if (profile.banned) void act(() => chatApi.ban(profile.id, false))
                  else if (armed) void act(() => chatApi.ban(profile.id, true))
                  else setArmed(true)
                }}
              >
                {profile.banned ? 'unban' : armed ? `click again to ban ${profile.name}` : 'ban'}
              </button>
            )}
            {error && <p className="chat-card_error">{error}</p>}
          </div>
        )}
      </div>
    </div>
  )
}

type RowProps = {
  message: ChatMessage
  grouped: boolean
  me: ChatProfile
  editing: boolean
  canDelete: boolean
  onReact: (emoji: string) => void
  onPicker: (event: MouseEvent<HTMLElement>) => void
  onReply: () => void
  onEdit: () => void
  onSaveEdit: (body: string) => void
  onCancelEdit: () => void
  onDelete: () => void
  onCard: (user: ChatUser, event: MouseEvent<HTMLElement>) => void
  onJump: (id: number) => void
  onLink: (url: string) => void
}

function MessageRow(props: RowProps) {
  const { message, grouped, me, editing, canDelete } = props
  const remote = message.remote
  const mine = !remote && message.author.id === me.id
  const pinged = !remote && mentionsMe(message, me)

  return (
    <div
      id={`message-${message.id}`}
      className={`chat-msg ${grouped ? 'chat-msg--grouped' : ''} ${pinged ? 'chat-msg--ping' : ''} ${remote ? 'chat-msg--remote' : ''} ${message.bot ? 'chat-msg--bot' : ''}`}
    >
      {grouped ? (
        <span className="chat-msg_side-time">{time(message.created)}</span>
      ) : remote || message.bot ? (
        <span className="chat-msg_avatar chat-msg_avatar--static">
          <Avatar user={message.author} />
        </span>
      ) : (
        <button
          type="button"
          className="chat-msg_avatar"
          onClick={(event) => props.onCard(message.author, event)}
          aria-label={`${displayName(message.author)}'s profile`}
        >
          <Avatar user={message.author} />
        </button>
      )}
      <div className="chat-msg_main">
        {message.reply && (
          <button
            type="button"
            className="chat-msg_reply"
            onClick={() => props.onJump(message.reply!.id)}
            disabled={Boolean(remote)}
          >
            <ReplyIcon className="chat-msg_reply-icon" />
            <span className="chat-msg_reply-name">{displayName(message.reply.author)}</span>
            <span className="chat-msg_reply-body">{message.reply.body}</span>
          </button>
        )}
        {!grouped && (
          <div className="chat-msg_head">
            {message.bot ? (
              <>
                <span className="chat-msg_author chat-msg_author--member">abstract</span>
                <span className="chat-msg_app">APP</span>
              </>
            ) : remote ? (
              <>
                <span className="chat-msg_author chat-msg_author--member" title={`@${message.author.name} on ${remote.name}`}>
                  {displayName(message.author)}
                </span>
                <span className="chat-msg_via" title={`this message lives on ${remote.name}'s server`}>
                  via {remote.name}
                </span>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`chat-msg_author chat-msg_author--${message.author.role}`}
                  onClick={(event) => props.onCard(message.author, event)}
                  title={`@${message.author.name}`}
                >
                  {displayName(message.author)}
                </button>
                <RoleBadge role={message.author.role} />
              </>
            )}
            <span className="chat-msg_time">{time(message.created)}</span>
          </div>
        )}
        {editing ? (
          <EditBox initial={message.body} onSave={props.onSaveEdit} onCancel={props.onCancelEdit} />
        ) : (
          <p className="chat-msg_body">
            <MessageBody text={message.body} onLink={props.onLink} />
            {message.edited && (
              <span className="chat-msg_edited" title={`edited ${new Date(message.edited).toLocaleString()}`}>
                {' '}
                (edited)
              </span>
            )}
          </p>
        )}
        {message.reactions.length > 0 && (
          <div className="chat-reactions">
            {message.reactions.map((reaction) =>
              remote ? (
                <span key={reaction.emoji} className="chat-reaction chat-reaction--static" aria-label={`${reaction.emoji} ${reaction.count ?? 0}`}>
                  <Emoji emoji={reaction.emoji} />
                  <span>{reaction.count ?? reaction.users.length}</span>
                </span>
              ) : (
                <button
                  key={reaction.emoji}
                  type="button"
                  className={`chat-reaction ${reaction.users.includes(me.id) ? 'chat-reaction--mine' : ''}`}
                  onClick={() => props.onReact(reaction.emoji)}
                  aria-pressed={reaction.users.includes(me.id)}
                  aria-label={`${reaction.emoji} ${reaction.users.length}`}
                >
                  <Emoji emoji={reaction.emoji} />
                  <span>{reaction.users.length}</span>
                </button>
              ),
            )}
          </div>
        )}
      </div>

      {!editing && !remote && (
        <div className="chat-tools" role="toolbar" aria-label="message actions">
          {QUICK_REACTIONS.map((emoji) => (
            <button key={emoji} type="button" className="chat-tool" onClick={() => props.onReact(emoji)} aria-label={`react ${emoji}`}>
              <Emoji emoji={emoji} />
            </button>
          ))}
          <button type="button" className="chat-tool" onClick={props.onPicker} aria-label="more reactions" title="more reactions">
            <SmileIcon className="chat-tool_icon" />
          </button>
          <button type="button" className="chat-tool" onClick={props.onReply} aria-label="reply" title="reply">
            <ReplyIcon className="chat-tool_icon" />
          </button>
          {mine && (
            <button type="button" className="chat-tool" onClick={props.onEdit} aria-label="edit" title="edit">
              <PenIcon className="chat-tool_icon" />
            </button>
          )}
          {canDelete && (
            <button type="button" className="chat-tool chat-tool--danger" onClick={props.onDelete} aria-label="delete" title="delete">
              <TrashIcon className="chat-tool_icon" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

type Typing = Record<number, Record<number, { name: string; until: number }>>
type Suggestion = { key: string; insert: string; label: string; user: ChatUser | null }

type RoomsProps = {
  me: ChatProfile
  onMeChange: (profile: ChatProfile) => void
  onSignedOut: () => void
  onNavigate: (url: string) => void
  onOpenProfile: () => void
}

function ChatRooms({ me, onMeChange, onSignedOut, onNavigate, onOpenProfile }: RoomsProps) {
  const [rooms, setRooms] = useState<ChatRoom[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [threads, setThreads] = useState<Record<number, ChatPage>>({})
  const [online, setOnline] = useState<number[]>([])
  const [members, setMembers] = useState<ChatUser[]>([])
  const [activities, setActivities] = useState<Record<number, { activity: string; detail: string }>>({})
  const [friendsOpen, setFriendsOpen] = useState(false)
  const [friendName, setFriendName] = useState('')
  const [friendData, setFriendData] = useState<{ friends: ChatUser[]; incoming: ChatUser[]; outgoing: ChatUser[] }>({
    friends: [],
    incoming: [],
    outgoing: [],
  })
  const [typing, setTyping] = useState<Typing>({})
  const [pings, setPings] = useState<Record<number, number>>({})
  const [connected, setConnected] = useState(true)
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [groupRecipients, setGroupRecipients] = useState<ChatUser[] | null>(null)
  const [results, setResults] = useState<ChatUser[]>([])
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  const [mentionUsers, setMentionUsers] = useState<ChatUser[]>([])
  const [mentionIndex, setMentionIndex] = useState(0)
  const [commandQuery, setCommandQuery] = useState<string | null>(null)
  const [commandIndex, setCommandIndex] = useState(0)
  const [commandVisible, setCommandVisible] = useState<'me' | 'everyone'>('me')
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const [card, setCard] = useState<Card | null>(null)
  const [picker, setPicker] = useState<Popover | null>(null)
  const [partnersOpen, setPartnersOpen] = useState(false)
  const [siteRequests, setSiteRequests] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  const [sideOpen, setSideOpen] = useState(() => window.matchMedia('(min-width: 900px)').matches)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const loadingRef = useRef(new Set<number>())
  const stickRef = useRef(true)
  const restoreRef = useRef<number | null>(null)
  const typingSentRef = useRef(0)

  const active = rooms.find((room) => room.id === activeId) ?? null
  const thread = activeId === null ? undefined : threads[activeId]
  const staff = RANK[me.role] >= RANK.mod
  const muted = me.mutedUntil > clock
  const locked = Boolean(active?.locked) && !staff
  const categories = rooms
    .filter((room) => room.kind === 'room')
    .reduce<{ name: string; rooms: ChatRoom[] }[]>((groups, room) => {
      const last = groups.at(-1)
      if (last && last.name === room.category) last.rooms.push(room)
      else groups.push({ name: room.category, rooms: [room] })
      return groups
    }, [])
  const dms = rooms
    .filter((room) => room.kind === 'dm')
    .sort((a, b) => (b.last?.created ?? 0) - (a.last?.created ?? 0) || roomName(a).localeCompare(roomName(b)))
  const typers = Object.values((activeId !== null && typing[activeId]) || {}).map((entry) => entry.name)
  const searching = query.trim().length > 0
  const suggestions: Suggestion[] =
    mentionQuery === null
      ? []
      : [
          ...(staff && active?.kind === 'room' ? ['everyone', 'here'] : [])
            .filter((group) => group.startsWith(mentionQuery.toLowerCase()))
            .map((group) => ({ key: group, insert: group, label: `@${group}`, user: null })),
          ...mentionUsers.map((user) => ({ key: String(user.id), insert: user.name, label: displayName(user), user })),
        ].slice(0, 8)

  const commandMatches =
    commandQuery === null
      ? []
      : CHAT_COMMANDS.filter((command) => RANK[me.role] >= command.rank && command.name.startsWith(commandQuery)).slice(0, 8)

  const loadRooms = async () => {
    try {
      const { rooms: list } = await chatApi.rooms()
      setRooms(list)
      return list
    } catch (reason) {
      setError(messageOf(reason))
      return []
    }
  }

  const markRead = (room: number, id: number | undefined) => {
    setRooms((list) => list.map((item) => (item.id === room ? { ...item, unread: 0 } : item)))
    setPings((current) => (current[room] ? { ...current, [room]: 0 } : current))
    if (id) chatApi.read(room, id).catch(() => {})
  }

  const loadThread = async (room: number, before?: number) => {
    if (loadingRef.current.has(room)) return
    loadingRef.current.add(room)
    try {
      const linked = before ? Promise.resolve({ messages: [] }) : chatApi.linked(room).catch(() => ({ messages: [] }))
      const page = await chatApi.messages(room, before)
      const floor = page.more ? (page.messages[0]?.created ?? 0) : 0
      const extra = (await linked).messages.filter((message) => message.created >= floor)
      const merged = extra.length
        ? [...page.messages, ...extra].sort((a, b) => a.created - b.created)
        : page.messages
      if (before && listRef.current) restoreRef.current = listRef.current.scrollHeight - listRef.current.scrollTop
      setThreads((current) => ({
        ...current,
        [room]: before && current[room]
          ? { messages: [...page.messages, ...current[room].messages], more: page.more }
          : { messages: merged, more: page.more },
      }))
      if (!before) markRead(room, lastLocalId(page.messages))
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      loadingRef.current.delete(room)
    }
  }

  const patchMessages = (room: number, change: (message: ChatMessage) => ChatMessage) => {
    setThreads((current) =>
      current[room] ? { ...current, [room]: { ...current[room], messages: current[room].messages.map(change) } } : current,
    )
  }

  const replaceMessage = (message: ChatMessage) => {
    patchMessages(message.room, (item) => (item.id === message.id ? message : item))
    setRooms((list) => list.map((room) => (room.last?.id === message.id ? { ...room, last: message } : room)))
  }

  const setReactions = (room: number, id: number | string, reactions: ChatReaction[]) =>
    patchMessages(room, (item) => (item.id === id ? { ...item, reactions } : item))

  const addMessage = (message: ChatMessage) => {
    setThreads((current) => {
      const existing = current[message.room]
      if (!existing || existing.messages.some((item) => item.id === message.id)) return current
      return { ...current, [message.room]: { ...existing, messages: [...existing.messages, message] } }
    })
    setTyping((current) => {
      if (!current[message.room]?.[message.author.id]) return current
      const { [message.author.id]: _, ...rest } = current[message.room]
      return { ...current, [message.room]: rest }
    })
    const room = rooms.find((item) => item.id === message.room)
    if (!room) {
      void loadRooms()
      if (message.author.id !== me.id) playPing()
      return
    }
    const mine = message.author.id === me.id
    const viewing = message.room === activeId && document.visibilityState === 'visible'
    const pinged = !message.remote && (mentionsMe(message, me) || (room.kind === 'dm' && !mine))
    setRooms((list) =>
      list.map((item) =>
        item.id === message.room ? { ...item, last: message, unread: mine || viewing ? item.unread : item.unread + 1 } : item,
      ),
    )
    if (pinged && !viewing) {
      setPings((current) => ({ ...current, [message.room]: (current[message.room] ?? 0) + 1 }))
      playPing()
    }
    if (viewing && !mine && typeof message.id === 'number') chatApi.read(message.room, message.id).catch(() => {})
  }

  const dropMessage = (room: number, id: number | string) => {
    setThreads((current) =>
      current[room]
        ? {
            ...current,
            [room]: {
              ...current[room],
              messages: current[room].messages
                .filter((item) => item.id !== id)
                .map((item) => (item.reply?.id === id ? { ...item, reply: null } : item)),
            },
          }
        : current,
    )
  }

  const clearRoom = (room: number) => {
    setThreads((current) => (current[room] ? { ...current, [room]: { messages: [], more: false } } : current))
  }

  const patchRoom = (id: number, locked: boolean) => {
    setRooms((list) => list.map((room) => (room.id === id ? { ...room, locked } : room)))
  }

  const receive = useEffectEvent(addMessage)
  const forget = useEffectEvent(dropMessage)
  const cleared = useEffectEvent(clearRoom)
  const roomPatched = useEffectEvent(patchRoom)
  const edited = useEffectEvent(replaceMessage)
  const reacted = useEffectEvent(setReactions)

  const updateUser = useEffectEvent((user: ChatProfile) => {
    const compact: ChatUser = { id: user.id, name: user.name, display: user.display, avatar: user.avatar, role: user.role }
    const patch = (author: ChatUser): ChatUser => (author.id === user.id ? compact : author)
    setThreads((current) =>
      Object.fromEntries(
        Object.entries(current).map(([room, page]) => [
          room,
          {
            ...page,
            messages: page.messages.map((item) => ({
              ...item,
              author: patch(item.author),
              reply: item.reply && item.reply.author.id === user.id ? { ...item.reply, author: compact } : item.reply,
            })),
          },
        ]),
      ),
    )
    setRooms((list) =>
      list.map((room) => ({
        ...room,
        participants: room.participants.map(patch),
        with: room.with ? patch(room.with) : null,
        last: room.last ? { ...room.last, author: patch(room.last.author) } : null,
      })),
    )
    setCard((current) => (current && current.user.id === user.id ? { ...current, user: compact, profile: user } : current))
    setClock(Date.now())
    if (user.id === me.id) onMeChange(user)
  })

  const showTyping = useEffectEvent((room: number, user: ChatUser) => {
    if (user.id === me.id) return
    const until = Date.now() + 4000
    setTyping((current) => ({ ...current, [room]: { ...current[room], [user.id]: { name: displayName(user), until } } }))
    window.setTimeout(() => {
      setTyping((current) => {
        const entry = current[room]?.[user.id]
        if (!entry || entry.until > Date.now()) return current
        const { [user.id]: _, ...rest } = current[room]
        return { ...current, [room]: rest }
      })
    }, 4100)
  })

  const reconnected = useEffectEvent(async () => {
    setThreads({})
    const list = await loadRooms()
    const room = activeId ?? list.find((item) => item.name === 'general')?.id ?? list[0]?.id ?? null
    if (room === null) return
    setActiveId(room)
    void loadThread(room)
  })

  const kicked = useEffectEvent(() => onSignedOut())

  useEffect(() => {
    const source = new EventSource('/api/chat/events')
    const on = (type: string, handler: (data: Record<string, unknown>) => void) =>
      source.addEventListener(type, (event) => handler(JSON.parse((event as MessageEvent<string>).data)))

    source.onopen = () => setConnected(true)
    source.onerror = () => setConnected(false)
    on('ready', (data) => {
      setOnline(data.online as number[])
      const list = (data.activities as { id: number; activity: string; detail: string }[]) ?? []
      setActivities(Object.fromEntries(list.map((entry) => [entry.id, { activity: entry.activity, detail: entry.detail }])))
      void reconnected()
    })
    on('presence', (data) => setOnline(data.online as number[]))
    on('activity', (data) =>
      setActivities((current) => ({
        ...current,
        [data.id as number]: { activity: data.activity as string, detail: (data.detail as string) ?? '' },
      })),
    )
    on('message', (data) => receive(data.message as ChatMessage))
    on('edit', (data) => edited(data.message as ChatMessage))
    on('delete', (data) => forget(data.room as number, data.id as number | string))
    on('clear', (data) => cleared(data.room as number))
    on('room', (data) => roomPatched(data.id as number, Boolean(data.locked)))
    on('react', (data) => reacted(data.room as number, data.id as number | string, data.reactions as ChatReaction[]))
    on('links', () => void reconnected())
    on('rooms', () => void loadRooms())
    on('sites', (data) => setSiteRequests(data.pending as number))
    on('typing', (data) => showTyping(data.room as number, data.user as ChatUser))
    on('user', (data) => updateUser(data.user as ChatProfile))
    on('banned', () => {
      source.close()
      kicked()
    })
    return () => source.close()
  }, [])

  const isAdmin = RANK[me.role] >= RANK.admin

  useEffect(() => {
    if (!isAdmin) return
    chatApi.sites().then(
      (data) => setSiteRequests(data.pending),
      () => {},
    )
  }, [isAdmin])

  useEffect(() => {
    if (!searching) return
    const timer = window.setTimeout(() => {
      chatApi.users(query.trim()).then(({ users }) => setResults(users), () => setResults([]))
    }, 200)
    return () => window.clearTimeout(timer)
  }, [query, searching])

  useEffect(() => {
    if (!mentionQuery) return
    const timer = window.setTimeout(() => {
      chatApi.users(mentionQuery).then(({ users }) => setMentionUsers(users), () => setMentionUsers([]))
    }, 150)
    return () => window.clearTimeout(timer)
  }, [mentionQuery])

  useEffect(() => {
    const left = me.mutedUntil - Date.now()
    if (left <= 0) return
    const timer = window.setTimeout(() => setClock(Date.now()), left + 500)
    return () => window.clearTimeout(timer)
  }, [me.mutedUntil])

  const readActive = useEffectEvent(() => {
    if (activeId !== null && document.visibilityState === 'visible') markRead(activeId, lastLocalId(thread?.messages ?? []))
  })

  useEffect(() => {
    document.addEventListener('visibilitychange', readActive)
    return () => document.removeEventListener('visibilitychange', readActive)
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    if (restoreRef.current !== null) {
      list.scrollTop = list.scrollHeight - restoreRef.current
      restoreRef.current = null
    } else if (stickRef.current) {
      list.scrollTop = list.scrollHeight
    }
  }, [thread, typers.length])

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`
  }, [draft])

  const select = (room: number) => {
    stickRef.current = true
    setActiveId(room)
    setError('')
    setCard(null)
    setReplyTo(null)
    setEditingId(null)
    setMentionQuery(null)
    const loaded = threads[room]
    if (loaded) markRead(room, lastLocalId(loaded.messages))
    else void loadThread(room)
    if (!window.matchMedia('(min-width: 900px)').matches) setSideOpen(false)
    inputRef.current?.focus()
  }

  const toggleCategory = (name: string) => {
    const next = collapsed.includes(name) ? collapsed.filter((item) => item !== name) : [...collapsed, name]
    setCollapsed(next)
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next))
    } catch {}
  }

  const openDm = async (name: string | string[]) => {
    try {
      const { room } = await chatApi.openDm(name)
      setRooms((list) => (list.some((item) => item.id === room.id) ? list : [...list, room]))
      setQuery('')
      setGroupRecipients(null)
      select(room.id)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const loadFriends = () => chatApi.friends().then(setFriendData).catch(() => {})
  useEffect(() => {
    void loadFriends()
  }, [])
  const addFriend = async () => {
    const name = friendName.trim()
    if (!name) return
    try {
      await chatApi.addFriend(name)
      setFriendName('')
      await loadFriends()
    } catch (reason) {
      setError(messageOf(reason))
    }
  }
  const acceptFriend = async (id: number) => {
    try {
      await chatApi.acceptFriend(id)
      await loadFriends()
    } catch (reason) {
      setError(messageOf(reason))
    }
  }
  const removeFriend = async (id: number) => {
    try {
      await chatApi.removeFriend(id)
      await loadFriends()
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const showCard = (user: ChatUser, event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPicker(null)
    setClock(Date.now())
    setCard({ user, profile: null, x: rect.left, y: rect.bottom + 8 })
    chatApi.profile(user.id).then(
      ({ profile }) => setCard((current) => (current && current.user.id === user.id ? { ...current, profile } : current)),
      () => {},
    )
  }

  const openPicker = (id: number | null, event: MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setCard(null)
    setPicker(id === null ? { id, x: rect.right - 380, y: rect.top - 468 } : { id, x: rect.right - 380, y: rect.bottom + 6 })
  }

  const insertEmoji = (emoji: string) => {
    setPicker(null)
    const input = inputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? draft.length
    setDraft(draft.slice(0, start) + emoji + draft.slice(end))
    window.requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  const createChannel = async () => {
    const name = window.prompt('new channel name (letters, numbers and dashes)')?.trim()
    if (!name) return
    try {
      await chatApi.createRoom(name)
      await loadRooms()
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const deleteChannel = async (room: ChatRoom) => {
    if (!window.confirm(`delete #${room.name}? this removes every message in it.`)) return
    try {
      await chatApi.deleteRoom(room.id)
      if (activeId === room.id) setActiveId(null)
      await loadRooms()
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const react = async (message: ChatMessage, emoji: string) => {
    setPicker(null)
    if (typeof message.id !== 'number') return
    try {
      const { reactions } = await chatApi.react(message.id, emoji)
      setReactions(message.room, message.id, reactions)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const saveEdit = async (message: ChatMessage, body: string) => {
    setEditingId(null)
    if (body.trim() === message.body || typeof message.id !== 'number') return
    try {
      replaceMessage((await chatApi.edit(message.id, body)).message)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const jumpTo = (id: number) => {
    const element = document.getElementById(`message-${id}`)
    if (!element) return
    element.scrollIntoView({ block: 'center', behavior: 'smooth' })
    element.classList.remove('chat-msg--flash')
    void element.offsetWidth
    element.classList.add('chat-msg--flash')
  }

  const send = async () => {
    const body = draft.trim()
    if (!body || activeId === null) return
    const reply = replyTo
    setDraft('')
    setReplyTo(null)
    setMentionQuery(null)
    setCommandQuery(null)
    stickRef.current = true
    const isCommand = body.startsWith('/') && !body.startsWith('//')
    try {
      const result = await chatApi.send(activeId, body, localId(reply), isCommand ? commandVisible : undefined)
      if (result.message) addMessage(result.message)
    } catch (reason) {
      setDraft(body)
      setReplyTo(reply)
      setError(messageOf(reason))
    }
  }

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const load = () => chatApi.members().then(({ members: list }) => setMembers(list)).catch(() => {})
    void load()
    const timer = window.setInterval(load, 120_000)
    return () => window.clearInterval(timer)
  }, [])

  const remove = async (message: ChatMessage) => {
    if (typeof message.id !== 'number') return
    try {
      await chatApi.remove(message.id)
      dropMessage(message.room, message.id)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  const signOut = async () => {
    await chatApi.logout().catch(() => {})
    onSignedOut()
  }

  const pickSuggestion = (suggestion: Suggestion) => {
    const input = inputRef.current
    const caret = input?.selectionStart ?? draft.length
    const before = draft.slice(0, caret).replace(/@[a-z0-9_.-]*$/i, `@${suggestion.insert} `)
    const next = before + draft.slice(caret)
    setDraft(next)
    setMentionQuery(null)
    window.requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(before.length, before.length)
    })
  }

  const pickCommand = (command: SlashCommand) => {
    const needsArg = /[<@[]/.test(command.usage.slice(command.name.length + 1))
    const next = `/${command.name}${needsArg ? ' ' : ''}`
    setDraft(next)
    setCommandQuery(null)
    window.requestAnimationFrame(() => {
      const input = inputRef.current
      input?.focus()
      input?.setSelectionRange(next.length, next.length)
    })
  }

  const onInput = (value: string, caret: number) => {
    setDraft(value)
    const command = /^\/(\w{0,20})$/.exec(value)
    setCommandQuery(command ? command[1].toLowerCase() : null)
    setCommandIndex(0)
    const match = command ? null : MENTION_DRAFT.exec(value.slice(0, caret))
    setMentionQuery(match ? match[1] : null)
    setMentionIndex(0)
    if (activeId !== null && value && Date.now() - typingSentRef.current > 2500) {
      typingSentRef.current = Date.now()
      chatApi.typing(activeId).catch(() => {})
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (commandMatches.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setCommandIndex((index) => (index + step + commandMatches.length) % commandMatches.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        pickCommand(commandMatches[Math.min(commandIndex, commandMatches.length - 1)])
        return
      }
      if (event.key === 'Escape') {
        setCommandQuery(null)
        return
      }
    }
    if (suggestions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setMentionIndex((index) => (index + step + suggestions.length) % suggestions.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        pickSuggestion(suggestions[Math.min(mentionIndex, suggestions.length - 1)])
        return
      }
      if (event.key === 'Escape') {
        setMentionQuery(null)
        return
      }
    }
    if (event.key === 'Escape' && replyTo) {
      setReplyTo(null)
      return
    }
    if (event.key === 'ArrowUp' && !draft && thread) {
      const last = thread.messages.findLast((message) => !message.remote && message.author.id === me.id)
      const id = localId(last)
      if (id !== undefined) {
        event.preventDefault()
        setEditingId(id)
      }
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  const onScroll = () => {
    const list = listRef.current
    if (!list) return
    stickRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    if (list.scrollTop < 120 && activeId !== null && thread?.more) {
      void loadThread(activeId, firstLocalId(thread.messages))
    }
  }

  const typingText =
    typers.length === 0
      ? ''
      : typers.length === 1
        ? `${typers[0]} is typing…`
        : typers.length === 2
          ? `${typers[0]} and ${typers[1]} are typing…`
          : 'several people are typing…'

  const blockedText = muted
    ? `you're timed out until ${time(me.mutedUntil)}`
    : locked && active
      ? `only staff can post in #${active.name}`
      : ''

  const roomRow = (room: ChatRoom, index: number) => {
    const pinged = pings[room.id] ?? 0
    const loud = pinged > 0 || (room.kind === 'dm' && room.unread > 0)
    return (
      <button
        key={room.id}
        type="button"
        className={`chat-room ${room.id === activeId ? 'chat-room--active' : ''} ${room.unread > 0 ? 'chat-room--unread' : ''}`}
        style={order(index)}
        onClick={() => select(room.id)}
        aria-current={room.id === activeId ? 'page' : undefined}
      >
        {room.kind === 'room' ? (
          room.locked ? <LockIcon className="chat-room_icon" /> : <HashIcon className="chat-room_icon" />
        ) : (
          <Avatar user={room.with ?? { name: 'Group', avatar: null }} size="sm" />
        )}
        <span className="chat-room_text">
          <span className="chat-room_name">{roomName(room)}</span>
          {room.kind === 'dm' && room.last && (
            <span className="chat-room_preview">
              {room.last.author.id === me.id ? 'you: ' : ''}
              {room.last.body}
            </span>
          )}
        </span>
        {room.unread > 0 && room.id !== activeId && (
          <span className={`chat-room_badge ${loud ? 'chat-room_badge--loud' : ''}`}>
            {pinged > 0 && room.kind === 'room' ? `@${pinged}` : room.unread > 99 ? '99+' : room.unread}
          </span>
        )}
      </button>
    )
  }

  return (
    <main className={`chat ${sideOpen ? '' : 'chat--side-closed'}`}>
      <aside className="chat-side" aria-label="conversations" inert={!sideOpen}>
        <div className="chat-side_brand">
          <img className="chat-side_logo" src="/logo.png" alt="" />
          <span className="chat-side_name">chat</span>
          <span className="chat-side_online">{online.length} online</span>
          {isAdmin && (
            <button
              type="button"
              className="chat-icon-button chat-side_partners"
              onClick={() => setPartnersOpen(true)}
              aria-label={siteRequests > 0 ? `partners, ${siteRequests} waiting for approval` : 'partners'}
              title={siteRequests > 0 ? `${siteRequests} site${siteRequests === 1 ? '' : 's'} asking to partner` : 'partners'}
            >
              <LinkIcon className="chat-icon-button_icon" />
              {siteRequests > 0 && <span className="chat-side_partners-count">{siteRequests}</span>}
            </button>
          )}
        </div>

        <div className="chat-find">
          <button type="button" className="chat-side_friends" aria-pressed={groupRecipients !== null}
            onClick={() => { setGroupRecipients(groupRecipients === null ? [] : null); setQuery('') }}>
            {groupRecipients === null ? 'New group DM' : 'Cancel group DM'}
          </button>
          {groupRecipients !== null && <div className="chat-group-recipients">
            {groupRecipients.map(person => <button type="button" className="chat-side_friends" key={person.id}
              aria-label={`Remove ${person.name}`} onClick={() => setGroupRecipients(groupRecipients.filter(item => item.id !== person.id))}>
              @{person.name} ×
            </button>)}
            <button type="button" className="chat-side_friends" disabled={groupRecipients.length < 2}
              onClick={() => void openDm(groupRecipients.map(person => person.name))}>Start group DM</button>
          </div>}
          <label className="chat-find_field">
            <SearchIcon className="chat-find_icon" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={groupRecipients === null ? 'message someone by username' : 'find people to add'}
              aria-label="find a user"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {searching && (
            <div className="chat-find_results">
              {results.length === 0 && <p className="chat-find_empty">no one found</p>}
              {results.map((user) => (
                <button key={user.id} type="button" className="chat-find_result" disabled={user.id === me.id || !!groupRecipients?.some(person => person.id === user.id)}
                  onClick={() => {
                    if (groupRecipients === null) void openDm(user.name)
                    else { setGroupRecipients([...groupRecipients, user]); setQuery('') }
                  }}>
                  <Avatar user={user} size="sm" />
                  <span className="chat-find_names">
                    <span className="chat-find_display">{displayName(user)}</span>
                    {user.display && <span className="chat-find_handle">@{user.name}</span>}
                  </span>
                  {online.includes(user.id) && <span className="chat-find_status">online</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="chat-side_friends"
          onClick={() => {
            setFriendsOpen(true)
            void loadFriends()
          }}
        >
          <span>Friends</span>
          {friendData.incoming.length > 0 && <span className="chat-side_friends-badge">{friendData.incoming.length}</span>}
        </button>
        <nav className="chat-side_list">
          {categories.map((category) => {
            const closed = collapsed.includes(category.name)
            const shown = closed
              ? category.rooms.filter((room) => room.id === activeId || room.unread > 0)
              : category.rooms
            return (
              <section key={category.name} className="chat-category">
                <button
                  type="button"
                  className={`chat-category_toggle ${closed ? 'chat-category_toggle--closed' : ''}`}
                  onClick={() => toggleCategory(category.name)}
                  aria-expanded={!closed}
                >
                  <ChevronDownIcon className="chat-category_chevron" />
                  {category.name}
                </button>
                {shown.map(roomRow)}
              </section>
            )
          })}
          {staff && (
            <button type="button" className="chat-side_create" onClick={() => void createChannel()}>
              + new channel
            </button>
          )}
          <section className="chat-category">
            <h2 className="chat-category_title">direct messages</h2>
            {dms.length === 0 && <p className="chat-side_empty">search a username above to start one</p>}
            {dms.map(roomRow)}
          </section>
        </nav>

        <div className="chat-me">
          <button type="button" className="chat-me_profile" onClick={onOpenProfile} title="edit your profile">
            <Avatar user={me} />
            <span className="chat-me_names">
              <span className="chat-me_name">
                {displayName(me)}
                <RoleBadge role={me.role} />
              </span>
              <span className="chat-me_handle">@{me.name}</span>
            </span>
          </button>
          <button type="button" className="chat-icon-button" onClick={() => void signOut()} aria-label="sign out" title="sign out">
            <LogOutIcon className="chat-icon-button_icon" />
          </button>
        </div>
      </aside>

      <button type="button" className="chat-scrim" onClick={() => setSideOpen(false)} aria-label="close conversations" tabIndex={-1} />

      <section className="chat-main">
        <header className="chat-main_head">
          <button
            type="button"
            className="chat-icon-button"
            onClick={() => setSideOpen(!sideOpen)}
            aria-label={sideOpen ? 'hide conversations' : 'show conversations'}
            aria-expanded={sideOpen}
          >
            <PanelIcon className="chat-icon-button_icon" />
          </button>
          {active && (
            <div className="chat-main_title">
              {active.kind === 'room' ? (
                active.locked ? <LockIcon className="chat-main_hash" /> : <HashIcon className="chat-main_hash" />
              ) : (
                <Avatar user={active.with ?? { name: 'Group', avatar: null }} size="sm" />
              )}
              <h1 className="chat-main_name">{roomName(active)}</h1>
              <span className="chat-main_meta">
                {active.kind === 'room'
                  ? active.topic
                  : active.participants.length > 1 ? `${active.participants.length + 1} members`
                  : active.with && online.includes(active.with.id)
                    ? 'online'
                    : 'offline'}
              </span>
            </div>
          )}
          {!connected && <span className="chat-main_status">reconnecting…</span>}
          {staff && active?.kind === 'room' && (
            <button
              type="button"
              className="chat-icon-button chat-main_delete"
              onClick={() => void deleteChannel(active)}
              aria-label="delete channel"
              title="delete channel"
            >
              <TrashIcon className="chat-icon-button_icon" />
            </button>
          )}
        </header>

        <div ref={listRef} className="chat-list" onScroll={onScroll}>
          {thread && thread.messages.length === 0 && active && (
            <div className="chat-empty">
              <img className="chat-empty_logo" src="/logo.png" alt="" />
              <p className="chat-empty_title">
                {active.kind === 'room' ? `this is the start of #${active.name}` : `this is the start of your DMs with ${roomName(active)}`}
              </p>
              <p className="chat-empty_text">{active.kind === 'room' ? active.topic : 'say hi 👋'}</p>
            </div>
          )}
          {!thread && activeId !== null && <div className="chat-loading">loading messages…</div>}
          {thread?.more && <div className="chat-loading">loading older messages…</div>}

          {thread?.messages.map((message, index) => {
            const previous = thread.messages[index - 1]
            const newDay = !previous || dayKey(previous.created) !== dayKey(message.created)
            const grouped =
              !newDay &&
              !message.reply &&
              authorKey(previous) === authorKey(message) &&
              message.created - previous.created < 5 * 60_000
            const canDelete =
              !message.remote &&
              (message.author.id === me.id || (staff && RANK[me.role] > RANK[message.author.role]))
            return (
              <Fragment key={message.id}>
                {newDay && (
                  <div className="chat-day">
                    <span>{dayLabel(message.created)}</span>
                  </div>
                )}
                <MessageRow
                  message={message}
                  grouped={grouped}
                  me={me}
                  editing={editingId === message.id}
                  canDelete={canDelete}
                  onReact={(emoji) => void react(message, emoji)}
                  onPicker={(event) => openPicker(localId(message) ?? null, event)}
                  onReply={() => {
                    setReplyTo(message)
                    inputRef.current?.focus()
                  }}
                  onEdit={() => setEditingId(localId(message) ?? null)}
                  onSaveEdit={(body) => void saveEdit(message, body)}
                  onCancelEdit={() => setEditingId(null)}
                  onDelete={() => void remove(message)}
                  onCard={showCard}
                  onJump={jumpTo}
                  onLink={onNavigate}
                />
              </Fragment>
            )
          })}
        </div>

        <form
          className="chat-composer"
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          <p className="chat-composer_status" role={error ? 'alert' : undefined}>
            {error ? (
              <span className="chat-composer_error">
                {error}
                <button type="button" className="chat-composer_dismiss" onClick={() => setError('')}>
                  ok
                </button>
              </span>
            ) : notice ? (
              <span className="chat-composer_notice">{notice}</span>
            ) : (
              typingText
            )}
          </p>

          {draft.startsWith('/') && !draft.startsWith('//') && (
            <div className="chat-cmdvis">
              <span className="chat-cmdvis_label">reply shows to</span>
              <button
                type="button"
                className={`chat-cmdvis_opt ${commandVisible === 'me' ? 'chat-cmdvis_opt--on' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setCommandVisible('me')}
              >
                only me
              </button>
              <button
                type="button"
                className={`chat-cmdvis_opt ${commandVisible === 'everyone' ? 'chat-cmdvis_opt--on' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setCommandVisible('everyone')}
              >
                everyone
              </button>
            </div>
          )}

          {commandMatches.length > 0 && (
            <div className="chat-commands" role="listbox" aria-label="commands">
              <div className="chat-commands_title">Commands</div>
              {commandMatches.map((command, index) => (
                <button
                  key={command.name}
                  type="button"
                  role="option"
                  aria-selected={index === commandIndex}
                  className={`chat-commands_item ${index === commandIndex ? 'chat-commands_item--active' : ''}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickCommand(command)}
                >
                  <span className="chat-commands_usage">{command.usage}</span>
                  <span className="chat-commands_desc">{command.desc}</span>
                </button>
              ))}
            </div>
          )}

          {suggestions.length > 0 && (
            <div className="chat-suggest" role="listbox" aria-label="mention someone">
              {suggestions.map((suggestion, index) => (
                <button
                  key={suggestion.key}
                  type="button"
                  role="option"
                  aria-selected={index === mentionIndex}
                  className="chat-suggest_item"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickSuggestion(suggestion)}
                >
                  {suggestion.user ? <Avatar user={suggestion.user} size="sm" /> : <span className="chat-suggest_at">@</span>}
                  <span className="chat-suggest_label">{suggestion.label}</span>
                  {suggestion.user ? (
                    <span className="chat-suggest_handle">@{suggestion.user.name}</span>
                  ) : (
                    <span className="chat-suggest_handle">{suggestion.insert === 'here' ? 'people online' : 'everyone'}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {replyTo && (
            <div className="chat-replying">
              <ReplyIcon className="chat-replying_icon" />
              <span className="chat-replying_text">
                replying to <strong>{displayName(replyTo.author)}</strong>
              </span>
              <button type="button" className="chat-replying_close" onClick={() => setReplyTo(null)} aria-label="cancel reply">
                <CloseIcon className="chat-replying_icon" />
              </button>
            </div>
          )}

          <small>Admins can read channel messages, DMs and group DMs. <a href="/privacy.html">Privacy notice</a></small>
          <div className={`chat-composer_box ${replyTo ? 'chat-composer_box--reply' : ''}`}>
            <textarea
              ref={inputRef}
              className="chat-composer_input"
              rows={1}
              value={draft}
              maxLength={MAX_BODY}
              onChange={(event) => onInput(event.target.value, event.target.selectionStart)}
              onKeyDown={onKeyDown}
              onBlur={() => {
                setMentionQuery(null)
                setCommandQuery(null)
              }}
              placeholder={
                blockedText ||
                (active ? `message ${active.kind === 'room' ? '#' : ''}${roomName(active)}` : 'message')
              }
              aria-label="message"
              disabled={!active || Boolean(blockedText)}
            />
            <button
              type="button"
              className="chat-emoji-button"
              onClick={(event) => openPicker(null, event)}
              disabled={!active || Boolean(blockedText)}
              aria-label="add an emoji"
              title="add an emoji"
            >
              <SmileIcon className="chat-emoji-button_icon" />
            </button>
            <button type="submit" className="chat-send" disabled={!draft.trim() || !active || Boolean(blockedText)} aria-label="send">
              <ArrowUpIcon className="chat-send_icon" />
            </button>
          </div>
        </form>
      </section>

      {active && active.kind === 'room' && (
        <aside className="chat-members" aria-label="members">
          <div className="chat-members_head">Members — {members.length.toLocaleString()}</div>
          <div className="chat-members_scroll">
            {MEMBER_GROUPS.map((group) => {
              const list = members
                .filter((member) => member.role === group.role)
                .sort(
                  (a, b) =>
                    Number(online.includes(b.id)) - Number(online.includes(a.id)) ||
                    displayName(a).localeCompare(displayName(b)),
                )
              if (!list.length) return null
              return (
                <div className="chat-members_group" key={group.role}>
                  <div className="chat-members_label">
                    {group.label} — {list.length.toLocaleString()}
                  </div>
                  {list.map((member) => {
                    const isOnline = online.includes(member.id)
                    const status = isOnline ? activityText(activities[member.id]) : ''
                    return (
                      <button
                        type="button"
                        key={member.id}
                        className={`chat-members_item ${isOnline ? '' : 'chat-members_item--offline'}`}
                        onClick={(event) => showCard(member, event)}
                      >
                        <span className="chat-members_avatar">
                          <Avatar user={member} size="sm" />
                          <span className={`chat-members_dot ${isOnline ? 'chat-members_dot--online' : ''}`} />
                        </span>
                        <span className="chat-members_text">
                          <span className="chat-members_name">{displayName(member)}</span>
                          {status && <span className="chat-members_activity">{status}</span>}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </aside>
      )}

      {friendsOpen && (
        <div className="friends" role="dialog" aria-modal="true" aria-label="friends">
          <div className="friends_backdrop" onClick={() => setFriendsOpen(false)} />
          <div className="friends_card">
            <header className="friends_head">
              <h2 className="friends_title">Friends</h2>
              <button type="button" className="friends_x" onClick={() => setFriendsOpen(false)} aria-label="close">
                ✕
              </button>
            </header>
            <form
              className="friends_add"
              onSubmit={(event) => {
                event.preventDefault()
                void addFriend()
              }}
            >
              <input
                className="friends_input"
                value={friendName}
                onChange={(event) => setFriendName(event.target.value)}
                placeholder="add a friend by username"
                aria-label="add a friend"
              />
              <button type="submit" className="friends_addbtn" disabled={!friendName.trim()}>
                Add
              </button>
            </form>
            {friendData.incoming.length > 0 && (
              <section className="friends_section">
                <div className="friends_label">Requests — {friendData.incoming.length}</div>
                {friendData.incoming.map((person) => (
                  <div className="friends_row" key={person.id}>
                    <Avatar user={person} size="sm" />
                    <span className="friends_name">{displayName(person)}</span>
                    <button type="button" className="friends_accept" onClick={() => void acceptFriend(person.id)}>
                      Accept
                    </button>
                    <button type="button" className="friends_decline" onClick={() => void removeFriend(person.id)}>
                      Decline
                    </button>
                  </div>
                ))}
              </section>
            )}
            <section className="friends_section">
              <div className="friends_label">Your friends — {friendData.friends.length}</div>
              {friendData.friends.length === 0 ? (
                <p className="friends_empty">no friends yet — add someone above</p>
              ) : (
                friendData.friends.map((person) => {
                  const isOnline = online.includes(person.id)
                  const status = isOnline ? activityText(activities[person.id]) : ''
                  return (
                    <div className="friends_row" key={person.id}>
                      <span className="chat-members_avatar">
                        <Avatar user={person} size="sm" />
                        <span className={`chat-members_dot ${isOnline ? 'chat-members_dot--online' : ''}`} />
                      </span>
                      <span className="friends_text">
                        <span className="friends_name">{displayName(person)}</span>
                        {status && <span className="chat-members_activity">{status}</span>}
                      </span>
                      <button
                        type="button"
                        className="friends_msg"
                        onClick={() => {
                          setFriendsOpen(false)
                          void openDm(person.name)
                        }}
                      >
                        Message
                      </button>
                      <button type="button" className="friends_decline" onClick={() => void removeFriend(person.id)}>
                        Remove
                      </button>
                    </div>
                  )
                })
              )}
            </section>
            {friendData.outgoing.length > 0 && (
              <section className="friends_section">
                <div className="friends_label">Pending — {friendData.outgoing.length}</div>
                {friendData.outgoing.map((person) => (
                  <div className="friends_row" key={person.id}>
                    <Avatar user={person} size="sm" />
                    <span className="friends_name">{displayName(person)}</span>
                    <span className="friends_pending">sent</span>
                    <button type="button" className="friends_decline" onClick={() => void removeFriend(person.id)}>
                      Cancel
                    </button>
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
      )}

      {picker && (
        <EmojiPicker
          at={picker}
          onClose={() => setPicker(null)}
          onPick={(emoji) => {
            if (picker.id === null) return insertEmoji(emoji)
            const message = thread?.messages.find((item) => item.id === picker.id)
            if (message) void react(message, emoji)
          }}
        />
      )}

      {partnersOpen && <PartnersPanel onClose={() => setPartnersOpen(false)} />}

      {card && (
        <ProfileCard
          card={card}
          me={me}
          now={clock}
          online={online.includes(card.user.id)}
          onMessage={() => {
            setCard(null)
            void openDm(card.user.name)
          }}
          onEdit={onOpenProfile}
          onClose={() => setCard(null)}
          onProfile={(profile) =>
            setCard((current) => (current && current.user.id === profile.id ? { ...current, profile } : current))
          }
        />
      )}
    </main>
  )
}

type ChatProps = {
  onNavigate: (url: string) => void
  onOpenProfile: () => void
}

function Chat({ onNavigate, onOpenProfile }: ChatProps) {
  const [me, setMe] = useState<ChatProfile | null | undefined>(undefined)

  useEffect(() => {
    chatApi.me().then(
      ({ profile }) => setMe(profile),
      () => setMe(null),
    )
  }, [])

  if (me === undefined) {
    return (
      <main className="auth">
        <img className="auth_logo auth_logo--waiting" src="/logo.png" alt="loading chat" />
      </main>
    )
  }
  if (!me) return <AuthCard onSignedIn={(session) => setMe(session.profile)} />
  return (
    <ChatRooms
      key={me.id}
      me={me}
      onMeChange={setMe}
      onSignedOut={() => setMe(null)}
      onNavigate={onNavigate}
      onOpenProfile={onOpenProfile}
    />
  )
}

export default Chat
