import { useSyncExternalStore } from 'react'
import { BACKGROUNDS, DEFAULT_BACKGROUND } from './backgrounds'

export const THEMES = {
  mono: { name: 'Mono', color: '#f4f5f6' },
  red: { name: 'Red', color: '#f87171' },
  orange: { name: 'Orange', color: '#fb923c' },
  amber: { name: 'Amber', color: '#fbbf24' },
  green: { name: 'Green', color: '#4ade80' },
  teal: { name: 'Teal', color: '#2dd4bf' },
  blue: { name: 'Blue', color: '#60a5fa' },
  purple: { name: 'Purple', color: '#c084fc' },
  pink: { name: 'Pink', color: '#f472b6' },
}

export const FONTS = {
  lexend: { name: 'Lexend', family: "'Lexend', system-ui, sans-serif" },
  inter: { name: 'Inter', family: "'Inter', system-ui, sans-serif" },
  mono: { name: 'JetBrains Mono', family: "'JetBrains Mono', ui-monospace, monospace" },
  system: { name: 'System', family: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
}

export const DIM_LEVELS = {
  off: { name: 'Off', opacity: 0 },
  low: { name: 'Low', opacity: 0.25 },
  medium: { name: 'Medium', opacity: 0.45 },
  high: { name: 'High', opacity: 0.65 },
}

export const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { name: 'Brave', url: 'https://search.brave.com/search?q=' },
}

export const PROXIES = {
  scramjet: { name: 'Scramjet' },
  powermouse: { name: 'Stomp' },
}

export const isWispUrl = (value: string) => {
  try {
    return /^wss?:$/.test(new URL(value).protocol)
  } catch {
    return false
  }
}

export type Settings = {
  theme: keyof typeof THEMES
  background: string
  interactiveBackground: boolean
  tintBackground: boolean
  dim: keyof typeof DIM_LEVELS
  font: keyof typeof FONTS
  reduceMotion: boolean
  quotes: boolean
  showBookmarks: boolean
  searchEngine: keyof typeof SEARCH_ENGINES
  proxy: keyof typeof PROXIES
  wispServer: string
  mullvad: boolean
  mullvadLocation: string
  cursorCat: boolean
}

const STORAGE_KEY = 'abstract:settings'
const DEFAULTS: Settings = {
  theme: 'mono',
  background: DEFAULT_BACKGROUND,
  interactiveBackground: true,
  tintBackground: true,
  dim: 'off',
  font: 'lexend',
  reduceMotion: false,
  quotes: true,
  showBookmarks: true,
  searchEngine: 'google',
  proxy: 'scramjet',
  wispServer: '',
  mullvad: true,
  mullvadLocation: 'auto',
  cursorCat: true,
}

const oneOf = (options: object) => (value: unknown) => typeof value === 'string' && value in options
const isBoolean = (value: unknown) => typeof value === 'boolean'

const VALID: { [K in keyof Settings]: (value: unknown) => boolean } = {
  theme: oneOf(THEMES),
  background: (value) => BACKGROUNDS.includes(value as string),
  interactiveBackground: isBoolean,
  tintBackground: isBoolean,
  dim: oneOf(DIM_LEVELS),
  font: oneOf(FONTS),
  reduceMotion: isBoolean,
  quotes: isBoolean,
  showBookmarks: isBoolean,
  searchEngine: oneOf(SEARCH_ENGINES),
  proxy: oneOf(PROXIES),
  wispServer: (value) => value === '' || (typeof value === 'string' && isWispUrl(value)),
  mullvad: isBoolean,
  mullvadLocation: (value) => value === 'auto' || (typeof value === 'string' && /^[a-z]{2,4}$/.test(value)),
  cursorCat: isBoolean,
}

function load(): Settings {
  let saved: Record<string, unknown> = {}
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
  } catch {}
  const settings = { ...DEFAULTS }
  for (const key of Object.keys(VALID) as (keyof Settings)[]) {
    if (VALID[key](saved[key])) Object.assign(settings, { [key]: saved[key] })
  }
  return settings
}

function apply({ theme, font, dim, reduceMotion }: Settings) {
  const root = document.documentElement
  root.style.setProperty('--accent', THEMES[theme].color)
  root.style.setProperty('--font', FONTS[font].family)
  root.style.setProperty('--dim', String(DIM_LEVELS[dim].opacity))
  root.toggleAttribute('data-reduce-motion', reduceMotion)
}

let settings = load()
apply(settings)
const listeners = new Set<() => void>()

export const getSettings = () => settings

export function updateSettings(change: Partial<Settings>) {
  settings = { ...settings, ...change }
  apply(settings)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {}
  listeners.forEach((listener) => listener())
}

export function onSettingsChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useSettings = () => useSyncExternalStore(onSettingsChange, getSettings)

export async function clearAllData() {
  try {
    localStorage.clear()
  } catch {}
  const databases = (await indexedDB.databases?.()) ?? []
  await Promise.all(
    databases.map(
      ({ name }) =>
        new Promise<void>((resolve) => {
          if (!name) return resolve()
          const request = indexedDB.deleteDatabase(name)
          request.onsuccess = request.onerror = request.onblocked = () => resolve()
        }),
    ),
  )
}
