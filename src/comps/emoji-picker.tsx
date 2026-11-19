import { useEffect, useMemo, useRef, useState } from 'react'
import { emojiUrl } from '../chat-api'
import { EMOJI_GROUPS, loadEmoji, recentEmoji, rememberEmoji, type EmojiEntry } from '../emoji-data'
import { ClockIcon, SearchIcon } from './icons'
import { useFitOnScreen, useOutside, type Anchor } from './popover'
import './emoji-picker.css'

export function Emoji({ emoji, className = 'chat-emoji' }: { emoji: string; className?: string }) {
  return <img className={className} src={emojiUrl(emoji)} alt={emoji} draggable={false} loading="lazy" />
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

type PickerProps = {
  at: Anchor
  onPick: (emoji: string) => void
  onClose: () => void
}

function EmojiPicker({ at, onPick, onClose }: PickerProps) {
  const ref = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [all, setAll] = useState<EmojiEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<EmojiEntry | null>(null)
  const [recent] = useState(recentEmoji)
  const [section, setSection] = useState<string>(() => (recentEmoji().length ? 'recent' : String(EMOJI_GROUPS[0].group)))

  useOutside(ref, onClose)
  useFitOnScreen(ref, at)

  useEffect(() => {
    let alive = true
    loadEmoji().then(
      (list) => alive && setAll(list),
      () => alive && setFailed(true),
    )
    searchRef.current?.focus()
    return () => {
      alive = false
    }
  }, [])

  const byEmoji = useMemo(() => new Map((all ?? []).map((entry) => [entry.emoji, entry])), [all])
  const groups = useMemo(
    () => EMOJI_GROUPS.map((group) => ({ ...group, items: (all ?? []).filter((entry) => entry.group === group.group) })),
    [all],
  )
  const search = query.trim().toLowerCase().replace(/^:|:$/g, '')
  const results =
    search && all
      ? all
          .filter(
            (entry) =>
              entry.label.includes(search) ||
              entry.shortcodes.some((code) => code.includes(search)) ||
              entry.tags.some((tag) => tag.startsWith(search)),
          )
          .slice(0, 200)
      : null
  const recentItems = recent.map(
    (emoji) => byEmoji.get(emoji) ?? { emoji, label: emoji, group: -1, tags: [], shortcodes: [] },
  )
  const preview = hovered ?? results?.[0] ?? recentItems[0] ?? groups[0].items[0] ?? null

  const pick = (entry: EmojiEntry) => {
    rememberEmoji(entry.emoji)
    onPick(entry.emoji)
  }

  const jump = (key: string) => {
    setQuery('')
    setSection(key)
    window.requestAnimationFrame(() => {
      const body = bodyRef.current
      const target = body?.querySelector<HTMLElement>(`[data-section="${key}"]`)
      if (body && target) body.scrollTo({ top: target.offsetTop - 4 })
    })
  }

  const spy = () => {
    const body = bodyRef.current
    if (!body || results) return
    let currentKey = section
    for (const element of body.querySelectorAll<HTMLElement>('[data-section]')) {
      if (element.offsetTop - 12 <= body.scrollTop) currentKey = element.dataset.section ?? currentKey
    }
    if (currentKey !== section) setSection(currentKey)
  }

  const grid = (items: EmojiEntry[]) => (
    <div className="emoji-picker_grid">
      {items.map((entry) => (
        <button
          key={entry.emoji}
          type="button"
          className="emoji-picker_emoji"
          onClick={() => pick(entry)}
          onMouseEnter={() => setHovered(entry)}
          onFocus={() => setHovered(entry)}
          aria-label={entry.label}
        >
          <Emoji emoji={entry.emoji} className="emoji-picker_image" />
        </button>
      ))}
    </div>
  )

  return (
    <div ref={ref} className="emoji-picker" style={{ left: at.x, top: at.y }} role="dialog" aria-label="pick an emoji">
      <label className="emoji-picker_search">
        <SearchIcon className="emoji-picker_search-icon" />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search emoji"
          aria-label="search emoji"
          autoComplete="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && results?.[0]) {
              event.preventDefault()
              pick(results[0])
            }
          }}
        />
      </label>

      <div className="emoji-picker_tabs" role="tablist" aria-label="emoji categories">
        {recent.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={!results && section === 'recent'}
            className="emoji-picker_tab"
            onClick={() => jump('recent')}
            title="Recently used"
          >
            <ClockIcon className="emoji-picker_tab-icon" />
          </button>
        )}
        {EMOJI_GROUPS.map((group) => (
          <button
            key={group.group}
            type="button"
            role="tab"
            aria-selected={!results && section === String(group.group)}
            className="emoji-picker_tab"
            onClick={() => jump(String(group.group))}
            title={group.name}
          >
            <Emoji emoji={group.icon} className="emoji-picker_tab-image" />
          </button>
        ))}
      </div>

      <div ref={bodyRef} className="emoji-picker_body" onScroll={spy}>
        {failed && <p className="emoji-picker_note">couldn't load the emoji list</p>}
        {!all && !failed && <p className="emoji-picker_note">loading emoji…</p>}
        {results && (
          <section>
            <h3 className="emoji-picker_label">Results</h3>
            {results.length ? grid(results) : <p className="emoji-picker_note">no emoji match “{query}”</p>}
          </section>
        )}
        {!results && all && (
          <>
            {recentItems.length > 0 && (
              <section data-section="recent">
                <h3 className="emoji-picker_label">Recently used</h3>
                {grid(recentItems)}
              </section>
            )}
            {groups.map((group) => (
              <section key={group.group} data-section={group.group}>
                <h3 className="emoji-picker_label">{group.name}</h3>
                {grid(group.items)}
              </section>
            ))}
          </>
        )}
      </div>

      <div className="emoji-picker_preview">
        {preview && (
          <>
            <Emoji emoji={preview.emoji} className="emoji-picker_preview-image" />
            <span className="emoji-picker_preview-text">
              <span className="emoji-picker_preview-name">{capitalize(preview.label)}</span>
              {preview.shortcodes[0] && <span className="emoji-picker_preview-code">:{preview.shortcodes[0]}:</span>}
            </span>
          </>
        )}
      </div>
    </div>
  )
}

export default EmojiPicker
