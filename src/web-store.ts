export const STORE_ORIGIN = 'https://chromewebstore.google.com'
export const STORE_URL = 'abstract://store'
export const EXTENSIONS_URL = 'abstract://extensions'

const ID = /^[a-p]{32}$/

export type StoreItem = {
  id: string
  name: string
  icon: string | null
  tile: string | null
  marquee: string | null
  rating: number | null
  ratingCount: number
  description: string
  website: string | null
  category: string | null
  users: number | null
  isTheme: boolean
}

export type StoreSection = {
  key: string
  collection: string | null
  items: StoreItem[]
}

export type StoreDetail = {
  item: StoreItem
  screenshots: string[]
  overview: string
  developer: string | null
  version: string | null
  updated: number | null
  size: string | null
  languages: string[]
  support: string | null
  privacy: string | null
  related: StoreItem[]
}

export const STORE_CATEGORIES: { path: string; label: string }[] = [
  { path: 'productivity/communication', label: 'Communication' },
  { path: 'productivity/developer', label: 'Developer tools' },
  { path: 'productivity/education', label: 'Education' },
  { path: 'productivity/tools', label: 'Tools' },
  { path: 'productivity/workflow', label: 'Workflow & planning' },
  { path: 'lifestyle/art', label: 'Art & design' },
  { path: 'lifestyle/entertainment', label: 'Entertainment' },
  { path: 'lifestyle/games', label: 'Games' },
  { path: 'lifestyle/household', label: 'Household' },
  { path: 'lifestyle/fun', label: 'Just for fun' },
  { path: 'lifestyle/news', label: 'News & weather' },
  { path: 'lifestyle/shopping', label: 'Shopping' },
  { path: 'lifestyle/social', label: 'Social networking' },
  { path: 'lifestyle/travel', label: 'Travel' },
  { path: 'lifestyle/well_being', label: 'Well-being' },
  { path: 'make_chrome_yours/accessibility', label: 'Accessibility' },
  { path: 'make_chrome_yours/functionality', label: 'Functionality & UI' },
  { path: 'make_chrome_yours/privacy', label: 'Privacy & security' },
]

const COLLECTION_TITLES: Record<string, string> = {
  '2025_favorites': 'Favorites of 2025',
  ai_content: 'Write better with AI',
  ai_productivity: 'Work smarter, not harder with AI',
  dark_mode: 'Dark mode',
  earth_day: 'Earth Day',
  fun: 'Just for fun',
  games: 'Games',
  get_started: 'Get started',
  language_learning: 'Learn a new language',
  music_extensions: 'For music lovers',
  password_managers: 'Password managers',
  side_panel: 'Side panel extensions',
}

const str = (value: unknown) => (typeof value === 'string' ? value : null)
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const url = (value: unknown) => {
  const text = str(value)
  return text && text.startsWith('https://') ? text : null
}

export function collectionTitle(id: string) {
  if (COLLECTION_TITLES[id]) return COLLECTION_TITLES[id]
  const words = id.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function categoryLabel(path: string | null) {
  if (!path) return null
  return STORE_CATEGORIES.find((category) => category.path === path)?.label ?? collectionTitle(path.split('/').pop() ?? path)
}

export function sized(image: string | null, spec: string) {
  if (!image) return null
  return /googleusercontent\.com\//.test(image) ? `${image.replace(/=[^/]*$/, '')}=${spec}` : image
}

export function formatUsers(users: number | null) {
  if (users === null) return null
  return `${users.toLocaleString('en-US')}${users >= 10_000_000 ? '+' : ''} users`
}

function toItem(value: unknown): StoreItem | null {
  if (!Array.isArray(value)) return null
  const [id, icon, name] = value
  if (typeof id !== 'string' || !ID.test(id) || typeof name !== 'string' || !url(icon)) return null
  const manifest = str(value[18]) ?? ''
  return {
    id,
    name,
    icon: url(icon),
    tile: url(value[5]),
    marquee: url(value[16]),
    rating: num(value[3]),
    ratingCount: num(value[4]) ?? 0,
    description: str(value[6]) ?? '',
    website: url(value[7]),
    category: Array.isArray(value[11]) ? str(value[11][0]) : null,
    users: num(value[14]),
    isTheme: /"theme"\s*:/.test(manifest),
  }
}

function unwrap(value: unknown): StoreItem | null {
  let node = value
  for (let depth = 0; depth < 3 && Array.isArray(node); depth++) {
    const item = toItem(node)
    if (item) return item
    node = node[0]
  }
  return null
}

function findCollection(node: unknown, skip: unknown, depth = 0): string | null {
  if (typeof node === 'string') {
    return /^[a-z0-9]+(_[a-z0-9]+)*$/.test(node) && !ID.test(node) && (node in COLLECTION_TITLES || node.includes('_'))
      ? node
      : null
  }
  if (!Array.isArray(node) || node === skip || depth > 3 || toItem(node)) return null
  for (const child of node) {
    const found = findCollection(child, skip, depth + 1)
    if (found) return found
  }
  return null
}

function dataBlocks(html: string): unknown[] {
  const blocks: unknown[] = []
  for (const match of html.matchAll(/AF_initDataCallback\(\{key: '[^']+'[\s\S]*?data:([\s\S]*?), sideChannel: \{\}\}\);<\/script>/g)) {
    try {
      blocks.push(JSON.parse(match[1]))
    } catch {
      continue
    }
  }
  return blocks
}

const visible = (items: StoreItem[]) => {
  const seen = new Set<string>()
  return items.filter((item) => !item.isTheme && !seen.has(item.id) && seen.add(item.id))
}

export function parseSections(html: string): StoreSection[] {
  const sections: StoreSection[] = []
  const visit = (node: unknown, parent: unknown, key: string) => {
    if (!Array.isArray(node) || toItem(node)) return
    const items = node.map(unwrap).filter((item): item is StoreItem => item !== null)
    if (items.length >= 2) {
      const shown = visible(items)
      if (shown.length) sections.push({ key, collection: findCollection(parent, node), items: shown })
      return
    }
    node.forEach((child, index) => visit(child, node, `${key}.${index}`))
  }
  dataBlocks(html).forEach((block, index) => visit(block, null, String(index)))
  return sections
}

export function parseDetail(html: string, id: string): StoreDetail | null {
  for (const data of dataBlocks(html)) {
    if (!Array.isArray(data)) continue
    const item = toItem(data[0])
    if (!item || item.id !== id) continue
    const shots = Array.isArray(data[5]) ? data[5] : []
    const developer = Array.isArray(data[10]) ? str(data[10][5]) : null
    const updated = Array.isArray(data[14]) ? num(data[14][0]) : null
    return {
      item,
      screenshots: shots.map((shot) => (Array.isArray(shot) ? url(shot[1]) : null)).filter((shot): shot is string => !!shot),
      overview: str(data[6]) ?? item.description,
      developer,
      version: str(data[13]),
      updated: updated === null ? null : updated * 1000,
      size: str(data[15]),
      languages: Array.isArray(data[16]) ? data[16].filter((language): language is string => typeof language === 'string') : [],
      support: url(data[26]),
      privacy: url(data[33]),
      related: Array.isArray(data[22]) ? visible(data[22].map(unwrap).filter((related): related is StoreItem => related !== null)) : [],
    }
  }
  return null
}

const pages = new Map<string, Promise<string>>()

export function fetchStorePage(fetchText: (url: string) => Promise<string>, path: string) {
  const target = `${STORE_ORIGIN}${path || '/'}${path.includes('?') ? '&' : '?'}hl=en`
  let page = pages.get(target)
  if (!page) {
    page = fetchText(target).catch((error: unknown) => {
      pages.delete(target)
      throw error
    })
    pages.set(target, page)
  }
  return page
}

export function storeRoute(internal: string) {
  return internal.startsWith(STORE_URL) ? internal.slice(STORE_URL.length) || '/' : '/'
}

export function internalUrlFor(address: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    return null
  }
  const id = /\/detail\/(?:[^/]+\/)?([a-p]{32})/.exec(parsed.pathname)?.[1]
  if (parsed.hostname === 'chromewebstore.google.com') {
    if (id) return `${STORE_URL}/detail/${id}`
    if (parsed.pathname.startsWith('/search/')) return `${STORE_URL}${parsed.pathname}`
    if (/^\/(category|collection)\//.test(parsed.pathname)) return `${STORE_URL}${parsed.pathname}`
    return STORE_URL
  }
  if (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) {
    return id ? `${STORE_URL}/detail/${id}` : STORE_URL
  }
  return null
}

export function extensionIdIn(input: string) {
  return /[a-p]{32}/.exec(input.toLowerCase())?.[0] ?? null
}
