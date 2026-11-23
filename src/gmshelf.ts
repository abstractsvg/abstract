import { COVER_FILES } from './gmshelf-covers'

const RAW = 'https://raw.githubusercontent.com/gmshelf/'
const ASSETS = 'https://rawcdn.githack.com/gmshelf/'

const prox = (url: string) => '/api/gm/' + url.replace(/^https?:\/\//, '')

export const COLLECTIONS = {
  seraph: { name: 'Seraph' },
  truffled: { name: 'Truffled' },
  ugs: { name: 'UGS' },
  ckv: { name: 'CKV' },
}

export type Collection = keyof typeof COLLECTIONS

export type Game = {
  id: string
  name: string
  collection: Collection
  file: string
  cover: string | null
}

type Entry = { name?: unknown; url?: unknown; img?: unknown }

const within = (host: string, path: string) => {
  const url = new URL(path, host)
  return url.href.startsWith(host) ? url.href : null
}

const slugOf = (path: string) => {
  const parts = path.split('/').filter(Boolean)
  const last = parts.at(-1) ?? ''
  return last === 'index.html' ? (parts.at(-2) ?? '') : last.replace(/\.html?$/, '')
}

async function loadCollection(collection: Collection): Promise<Game[]> {
  const response = await fetch(prox(`${RAW}${collection}/main/${collection}.json`))
  if (!response.ok) throw new Error(`${COLLECTIONS[collection].name}: HTTP ${response.status}`)
  const data: unknown = await response.json()
  const entries: Entry[] = Array.isArray(data) ? data : ((data as { games?: Entry[] }).games ?? [])
  const covers = new Map(
    (COVER_FILES[collection] ?? []).map((file) => [file.replace(/\.[^.]+$/, ''), file]),
  )

  return entries.flatMap((entry) => {
    if (typeof entry.name !== 'string' || typeof entry.url !== 'string' || !entry.url.startsWith('/')) return []
    const file = `${collection}/main${entry.url}`
    if (!within(RAW, file)) return []
    const img = typeof entry.img === 'string' && !entry.img.includes('placeholder') ? entry.img : null
    const listed = covers.get(slugOf(entry.url))
    const coverPath = img ? `${collection}/main${img}` : listed ? `${collection}/main/covers/${listed}` : null
    const coverUrl = coverPath ? within(RAW, coverPath) : null
    const cover = coverUrl ? prox(coverUrl) : null
    return [{ id: `${collection}:${entry.url}`, name: entry.name.trim(), collection, file, cover }]
  })
}

let catalog: Promise<{ games: Game[]; errors: string[] }> | null = null

export function loadGames() {
  catalog ??= Promise.allSettled(
    (Object.keys(COLLECTIONS) as Collection[]).map(loadCollection),
  ).then((results) => {
    const games = results
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .sort(
        (a, b) =>
          Number(!a.cover) - Number(!b.cover) ||
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }),
      )
    const errors = results.flatMap((result) =>
      result.status === 'rejected' ? [String(result.reason?.message ?? result.reason)] : [],
    )
    if (games.length === 0) catalog = null
    return { games, errors }
  })
  return catalog
}

export const gameUrl = (game: Game) => ASSETS + game.file
