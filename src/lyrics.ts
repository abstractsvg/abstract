import { trackKey, type MusicTrack } from './music-api'

export type LyricLine = { time: number; text: string }
export type Lyrics = { synced: LyricLine[] | null; plain: string | null; instrumental: boolean }

type LrcRecord = {
  syncedLyrics?: string | null
  plainLyrics?: string | null
  instrumental?: boolean
  duration?: number
}

const API = 'https://lrclib.net/api'
const found = new Map<string, Promise<Lyrics | null>>()

const cleanTitle = (title: string) =>
  title
    .replace(/\s*[([](feat|ft|with|prod)\.?\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|live|radio edit|mono|stereo|single version)\b.*$/i, '')
    .trim()

const firstArtist = (artist: string) => artist.split(/,|&|\sx\s|\sfeat\.?\s|\sft\.?\s/i)[0].trim()

function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const row of text.split(/\r?\n/)) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (stamps.length === 0) continue
    const words = row.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '').trim()
    for (const stamp of stamps) lines.push({ time: Number(stamp[1]) * 60 + Number(stamp[2]), text: words })
  }
  return lines.sort((a, b) => a.time - b.time)
}

function toLyrics(record: LrcRecord): Lyrics {
  const synced = record.syncedLyrics ? parseLrc(record.syncedLyrics) : []
  return {
    synced: synced.length > 0 ? synced : null,
    plain: record.plainLyrics?.trim() || null,
    instrumental: Boolean(record.instrumental),
  }
}

async function request<T>(path: string, params: Record<string, string>): Promise<T | null> {
  const response = await fetch(`${API}/${path}?${new URLSearchParams(params)}`)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`the lyrics service answered ${response.status}`)
  return (await response.json()) as T
}

async function find(track: MusicTrack): Promise<Lyrics | null> {
  const title = cleanTitle(track.title)
  const artist = firstArtist(track.artist)
  const exact = await request<LrcRecord>('get', {
    track_name: title,
    artist_name: artist,
    ...(track.album ? { album_name: track.album } : {}),
    ...(track.duration ? { duration: String(Math.round(track.duration)) } : {}),
  })
  if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) return toLyrics(exact)

  const results = (await request<LrcRecord[]>('search', { track_name: title, artist_name: artist })) ?? []
  const close = (record: LrcRecord) => !track.duration || !record.duration || Math.abs(record.duration - track.duration) <= 5
  const best =
    results.find((record) => record.syncedLyrics && close(record)) ??
    results.find((record) => record.plainLyrics && close(record)) ??
    results.find((record) => record.syncedLyrics)
  return best ? toLyrics(best) : null
}

export function loadLyrics(track: MusicTrack) {
  const key = trackKey(track)
  const saved = found.get(key)
  if (saved) return saved
  const fresh = find(track).catch((reason: unknown) => {
    found.delete(key)
    throw reason
  })
  found.set(key, fresh)
  return fresh
}

export const activeLine = (lines: LyricLine[], time: number) => lines.findLastIndex((line) => line.time <= time + 0.25)
