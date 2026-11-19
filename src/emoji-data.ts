export type EmojiEntry = { emoji: string; label: string; group: number; tags: string[]; shortcodes: string[] }

type RawEmoji = { unicode: string; label: string; hexcode: string; group?: number; order?: number; tags?: string[] }

const DATA = 'https://cdn.jsdelivr.net/npm/emojibase-data@15.3.2/en'
const RECENT_KEY = 'abstract:emoji-recent'

export const EMOJI_GROUPS = [
  { group: 0, name: 'Smileys', icon: '🙂' },
  { group: 1, name: 'People', icon: '👋' },
  { group: 3, name: 'Animals and nature', icon: '🐶' },
  { group: 4, name: 'Food and drink', icon: '🍕' },
  { group: 5, name: 'Travel and places', icon: '🚗' },
  { group: 6, name: 'Activities', icon: '⚽' },
  { group: 7, name: 'Objects', icon: '💡' },
  { group: 8, name: 'Symbols', icon: '❤️' },
  { group: 9, name: 'Flags', icon: '🏁' },
]

let loading: Promise<EmojiEntry[]> | null = null

export function loadEmoji() {
  loading ??= Promise.all([
    fetch(`${DATA}/compact.json`).then((response) => response.json() as Promise<RawEmoji[]>),
    fetch(`${DATA}/shortcodes/github.json`).then((response) => response.json() as Promise<Record<string, string | string[]>>),
  ])
    .then(([list, codes]) =>
      list
        .filter((item) => typeof item.group === 'number' && item.group !== 2)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((item) => ({
          emoji: item.unicode,
          label: item.label,
          group: item.group ?? 0,
          tags: item.tags ?? [],
          shortcodes: [codes[item.hexcode] ?? []].flat(),
        })),
    )
    .catch((reason: unknown) => {
      loading = null
      throw reason
    })
  return loading
}

export function recentEmoji(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function rememberEmoji(emoji: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([emoji, ...recentEmoji().filter((item) => item !== emoji)].slice(0, 27)))
  } catch {}
}
