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

const MAX_SAVE = 2_000_000
const saveKey = (game: Game) => `abstract:save:${game.id}`

function loadSave(game: Game): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(saveKey(game)) ?? '{}')
    return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function storeSave(game: Game, message: unknown) {
  if (!message || typeof message !== 'object') return
  const { type, data } = message as { type?: unknown; data?: unknown }
  if (type !== 'abstract:save' || !data || typeof data !== 'object') return
  const entries = Object.entries(data).filter(([, value]) => typeof value === 'string')
  const json = JSON.stringify(Object.fromEntries(entries))
  if (json.length > MAX_SAVE) return
  try {
    localStorage.setItem(saveKey(game), json)
  } catch {}
}

const STORAGE_SHIM = `(function (saved) {
  var timer = 0
  function sync() {
    clearTimeout(timer)
    timer = setTimeout(function () {
      parent.postMessage({ type: 'abstract:save', data: saved }, '*')
    }, 400)
  }
  function storage(items, onChange) {
    var methods = {
      key: function (index) { var keys = Object.keys(items); return index < keys.length ? keys[index] : null },
      getItem: function (key) { key = String(key); return Object.prototype.hasOwnProperty.call(items, key) ? items[key] : null },
      setItem: function (key, value) { items[String(key)] = String(value); onChange() },
      removeItem: function (key) { delete items[String(key)]; onChange() },
      clear: function () { Object.keys(items).forEach(function (key) { delete items[key] }); onChange() },
    }
    return new Proxy(items, {
      get: function (target, prop) {
        if (prop === 'length') return Object.keys(items).length
        if (Object.prototype.hasOwnProperty.call(methods, prop)) return methods[prop]
        return typeof prop === 'string' && Object.prototype.hasOwnProperty.call(items, prop) ? items[prop] : undefined
      },
      set: function (target, prop, value) { items[String(prop)] = String(value); onChange(); return true },
      deleteProperty: function (target, prop) { delete items[String(prop)]; onChange(); return true },
    })
  }
  try { window.localStorage } catch (error) {
    Object.defineProperty(window, 'localStorage', { value: storage(saved, sync), configurable: true })
  }
  try { window.sessionStorage } catch (error) {
    Object.defineProperty(window, 'sessionStorage', { value: storage({}, function () {}), configurable: true })
  }
  try { document.cookie } catch (error) {
    var jar = {}
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: function () { return Object.keys(jar).map(function (key) { return key + '=' + jar[key] }).join('; ') },
      set: function (value) {
        var pair = String(value).split(';')[0]
        var at = pair.indexOf('=')
        if (at > 0) jar[pair.slice(0, at).trim()] = pair.slice(at + 1).trim()
      },
    })
  }
})`

const LAYOUT = 'https://layout.invalid/'

function linkOtherRepos(html: string, game: Game) {
  const path = game.file.replace('/main/', '/')
  const dir = new URL(path.slice(0, path.lastIndexOf('/') + 1), LAYOUT)
  return html.replace(/(\s(?:src|href)\s*=\s*["'])(\.\.\/[^"']*)/gi, (match, attribute: string, link: string) => {
    const [repo, ...rest] = new URL(link, dir).pathname.slice(1).split('/')
    if (repo === game.collection || !(repo in COLLECTIONS)) return match
    return `${attribute}${prox(`${ASSETS}${repo}/main/${rest.join('/')}`)}`
  })
}

export async function prepareGame(game: Game) {
  const response = await fetch(prox(`${RAW}${game.file}`))
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const html = linkOtherRepos(await response.text(), game)
  const assets = within(ASSETS, game.file.slice(0, game.file.lastIndexOf('/') + 1))
  if (!assets) throw new Error('bad game path')
  const base = prox(assets)
  const saved = JSON.stringify(loadSave(game)).replace(/</g, '\\u003c')
  const head = `<base href="${base}"><script>${STORAGE_SHIM}(${saved})</script>`
  const tag = /<head[^>]*>/i.exec(html) ?? /<html[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html)
  if (!tag) return head + html
  const at = tag.index + tag[0].length
  return html.slice(0, at) + head + html.slice(at)
}
