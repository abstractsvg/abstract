import { useSyncExternalStore } from 'react'
import { artUrl, streamUrl, trackKey, type MusicTrack } from './music-api'

export type Repeat = 'off' | 'all' | 'one'

export type PlayerState = {
  queue: MusicTrack[]
  index: number
  playing: boolean
  loading: boolean
  time: number
  duration: number
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: Repeat
  error: string
  liked: MusicTrack[]
  recent: MusicTrack[]
}

const LIKED_KEY = 'abstract:music-liked'
const RECENT_KEY = 'abstract:music-recent'
const VOLUME_KEY = 'abstract:music-volume'

function read<T>(key: string, fallback: T): T {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return saved === null ? fallback : (saved as T)
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

const audio = new Audio()
audio.preload = 'auto'
const listeners = new Set<() => void>()
const prefetched = new Set<string>()
let skipTimer = 0

let state: PlayerState = {
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  time: 0,
  duration: 0,
  volume: Math.min(1, Math.max(0, Number(read(VOLUME_KEY, 0.8)) || 0)),
  muted: false,
  shuffle: false,
  repeat: 'off',
  error: '',
  liked: read<MusicTrack[]>(LIKED_KEY, []),
  recent: read<MusicTrack[]>(RECENT_KEY, []),
}
audio.volume = state.volume

function set(change: Partial<PlayerState>) {
  state = { ...state, ...change }
  listeners.forEach((listener) => listener())
}

export const current = () => state.queue[state.index] ?? null
export const getPlayerState = () => state

function shuffled<T>(items: T[]) {
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

function describe(track: MusicTrack) {
  if (!('mediaSession' in navigator)) return
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album ?? '',
    artwork: track.artwork ? [{ src: artUrl(track.artwork), sizes: '640x640', type: 'image/jpeg' }] : [],
  })
}

function prefetch(track: MusicTrack | undefined) {
  if (!track || prefetched.has(trackKey(track))) return
  prefetched.add(trackKey(track))
  fetch(streamUrl(track), { headers: { range: 'bytes=0-1' } })
    .then((response) => response.body?.cancel())
    .catch(() => prefetched.delete(trackKey(track)))
}

function load(index: number) {
  const track = state.queue[index]
  if (!track) return
  window.clearTimeout(skipTimer)
  const recent = [track, ...state.recent.filter((item) => trackKey(item) !== trackKey(track))].slice(0, 50)
  set({ index, time: 0, duration: track.duration || 0, loading: true, error: '', recent })
  save(RECENT_KEY, recent)
  prefetched.add(trackKey(track))
  audio.src = streamUrl(track)
  prefetch(state.queue[index + 1])
  audio.play().catch((reason: unknown) => {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    set({ loading: false, playing: false })
  })
  describe(track)
}

export const player = {
  playList(tracks: MusicTrack[], start = 0) {
    if (tracks.length === 0) return
    const first = tracks[start]
    const queue = state.shuffle ? [first, ...shuffled(tracks.filter((_, index) => index !== start))] : tracks
    set({ queue })
    load(state.shuffle ? 0 : start)
  },
  playNext(track: MusicTrack) {
    if (state.index < 0) return player.playList([track])
    const queue = [...state.queue]
    queue.splice(state.index + 1, 0, track)
    set({ queue })
    prefetch(track)
  },
  addToQueue(track: MusicTrack) {
    if (state.index < 0) return player.playList([track])
    set({ queue: [...state.queue, track] })
  },
  toggle() {
    if (!audio.src) return
    if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  },
  next(auto = false) {
    if (auto && state.repeat === 'one') {
      audio.currentTime = 0
      audio.play().catch(() => {})
      return
    }
    if (state.index + 1 < state.queue.length) load(state.index + 1)
    else if (state.repeat === 'all' && state.queue.length > 0) load(0)
    else if (auto) set({ playing: false })
  },
  previous() {
    if (audio.currentTime > 3 || state.index <= 0) audio.currentTime = 0
    else load(state.index - 1)
  },
  jump(index: number) {
    load(index)
  },
  remove(index: number) {
    if (index === state.index) return
    const queue = state.queue.filter((_, position) => position !== index)
    set({ queue, index: index < state.index ? state.index - 1 : state.index })
  },
  clearUpcoming() {
    set({ queue: state.queue.slice(0, state.index + 1) })
  },
  seek(seconds: number) {
    if (Number.isFinite(seconds)) audio.currentTime = Math.max(0, seconds)
  },
  setVolume(volume: number) {
    audio.volume = Math.min(1, Math.max(0, volume))
    audio.muted = false
  },
  toggleMute() {
    audio.muted = !audio.muted
  },
  toggleShuffle() {
    const shuffle = !state.shuffle
    const upcoming = state.queue.slice(state.index + 1)
    set({
      shuffle,
      queue: shuffle ? [...state.queue.slice(0, state.index + 1), ...shuffled(upcoming)] : state.queue,
    })
  },
  cycleRepeat() {
    set({ repeat: state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off' })
  },
  toggleLike(track: MusicTrack) {
    const key = trackKey(track)
    const liked = state.liked.some((item) => trackKey(item) === key)
      ? state.liked.filter((item) => trackKey(item) !== key)
      : [track, ...state.liked].slice(0, 500)
    set({ liked })
    save(LIKED_KEY, liked)
  },
  isLiked(track: MusicTrack) {
    const key = trackKey(track)
    return state.liked.some((item) => trackKey(item) === key)
  },
}

audio.addEventListener('play', () => set({ playing: true }))
audio.addEventListener('pause', () => set({ playing: false }))
audio.addEventListener('waiting', () => set({ loading: true }))
audio.addEventListener('playing', () => {
  set({ loading: false, playing: true })
  prefetch(state.queue[state.index + 1])
  prefetch(state.queue[state.index + 2])
})
audio.addEventListener('canplay', () => set({ loading: false }))
audio.addEventListener('timeupdate', () => set({ time: audio.currentTime }))
audio.addEventListener('durationchange', () => {
  if (Number.isFinite(audio.duration)) set({ duration: audio.duration })
})
audio.addEventListener('volumechange', () => {
  set({ volume: audio.volume, muted: audio.muted })
  save(VOLUME_KEY, audio.volume)
})
audio.addEventListener('ended', () => player.next(true))
audio.addEventListener('error', () => {
  if (!audio.src) return
  set({ loading: false, playing: false, error: "couldn't play this one" })
  if (state.index + 1 < state.queue.length) skipTimer = window.setTimeout(() => player.next(), 2500)
})

if ('mediaSession' in navigator) {
  const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => player.toggle()],
    ['pause', () => player.toggle()],
    ['previoustrack', () => player.previous()],
    ['nexttrack', () => player.next()],
    ['seekto', (details) => player.seek(details.seekTime ?? 0)],
  ]
  for (const [action, handler] of actions) {
    try {
      navigator.mediaSession.setActionHandler(action, handler)
    } catch {}
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const usePlayer = () => useSyncExternalStore(subscribe, () => state)
