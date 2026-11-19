import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { activeLine, loadLyrics, type Lyrics } from '../lyrics'
import {
  artUrl,
  clock,
  GENRES,
  musicApi,
  trackKey,
  type AlbumPage,
  type ArtistPage,
  type Browse,
  type MusicAlbum,
  type MusicArtist,
  type MusicTrack,
  type SearchResults,
} from '../music-api'
import { current, getPlayerState, player, usePlayer } from '../music-player'
import {
  ChevronLeftIcon,
  HeartIcon,
  HomeIcon,
  LibraryIcon,
  LyricsIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  QueueIcon,
  RepeatIcon,
  SearchIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  TrashIcon,
  VolumeIcon,
} from './icons'
import './music.css'

type View =
  | { kind: 'home' }
  | { kind: 'library' }
  | { kind: 'search'; query: string }
  | { kind: 'album'; id: number }
  | { kind: 'artist'; id: number }

type Go = (view: View) => void

const memory = new Map<string, Promise<unknown>>()

function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const saved = memory.get(key) as Promise<T> | undefined
  if (saved) return saved
  const fresh = load().catch((reason: unknown) => {
    memory.delete(key)
    throw reason
  })
  memory.set(key, fresh)
  return fresh
}

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))
const order = (index: number) => ({ '--order': index }) as CSSProperties
const year = (date?: string) => date?.slice(0, 4) ?? ''

function greeting() {
  const hour = new Date().getHours()
  if (hour < 5) return 'late night listening'
  if (hour < 12) return 'good morning'
  if (hour < 18) return 'good afternoon'
  return 'good evening'
}

function useLoad<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ data?: T; error?: string }>({})
  const [attempt, setAttempt] = useState(0)
  const run = useEffectEvent(load)

  useEffect(() => {
    let alive = true
    run().then(
      (data) => alive && setResult({ data }),
      (reason: unknown) => alive && setResult({ error: messageOf(reason) }),
    )
    return () => {
      alive = false
    }
  }, [attempt])

  const retry = () => {
    setResult({})
    setAttempt((value) => value + 1)
  }

  return { ...result, retry }
}

async function openArtistOf(track: MusicTrack, go: Go) {
  if (track.artistId) return go({ kind: 'artist', id: track.artistId })
  try {
    const { id } = await musicApi.lookupArtist(track.artist.split(/,|&| feat/i)[0].trim())
    go({ kind: 'artist', id })
  } catch {}
}

async function openAlbumOf(track: MusicTrack, go: Go) {
  if (track.albumId) return go({ kind: 'album', id: track.albumId })
  if (!track.album) return
  try {
    const { id } = await musicApi.lookupAlbum(track.artist, track.album)
    go({ kind: 'album', id })
  } catch {}
}

async function playAlbum(album: MusicAlbum, shuffle = false) {
  const page = await remember(`album:${album.id}`, () => musicApi.album(album.id))
  if (shuffle && !getPlayerState().shuffle) player.toggleShuffle()
  player.playList(page.tracks, shuffle ? Math.floor(Math.random() * page.tracks.length) : 0)
}

function Art({ src, round = false, className = '' }: { src: string; round?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={`music-art ${round ? 'music-art--round' : ''} ${className}`}>
      {src && !broken && <img src={artUrl(src)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />}
    </span>
  )
}

function Bars() {
  return (
    <span className="music-bars" aria-label="playing">
      <i />
      <i />
      <i />
    </span>
  )
}

function Status({ error, onRetry }: { error?: string; onRetry: () => void }) {
  if (error) {
    return (
      <div className="music-status music-status--error" role="alert">
        <p>couldn't reach the music server: {error}</p>
        <button type="button" className="music-pill" onClick={onRetry}>
          try again
        </button>
      </div>
    )
  }
  return (
    <div className="music-status">
      <img className="music-status_logo" src="/logo.png" alt="" />
      <p>loading…</p>
    </div>
  )
}

function Shelf({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="music-shelf">
      <h2 className="music-shelf_title">{title}</h2>
      <div className="music-shelf_row">{children}</div>
    </section>
  )
}

function AlbumCard({ album, go, index }: { album: MusicAlbum; go: Go; index: number }) {
  return (
    <div className="music-card" style={order(index)}>
      <button type="button" className="music-card_open" onClick={() => go({ kind: 'album', id: album.id })}>
        <Art src={album.cover} />
        <span className="music-card_title">{album.title}</span>
        <span className="music-card_sub">
          {album.artist.name}
          {album.releaseDate ? ` · ${year(album.releaseDate)}` : ''}
        </span>
      </button>
      <span className="music-card_spot">
        <button type="button" className="music-card_play" onClick={() => void playAlbum(album)} aria-label={`play ${album.title}`}>
          <PlayIcon className="music-card_play-icon" />
        </button>
      </span>
    </div>
  )
}

function ArtistCard({ artist, go, index }: { artist: MusicArtist; go: Go; index: number }) {
  return (
    <div className="music-card music-card--artist" style={order(index)}>
      <button type="button" className="music-card_open" onClick={() => go({ kind: 'artist', id: artist.id })}>
        <Art src={artist.picture} round />
        <span className="music-card_title">{artist.name}</span>
        <span className="music-card_sub">artist</span>
      </button>
    </div>
  )
}

function TrackCard({ track, list, index, go }: { track: MusicTrack; list: MusicTrack[]; index: number; go: Go }) {
  const state = usePlayer()
  const now = current()
  const active = now !== null && trackKey(now) === trackKey(track)
  return (
    <div className={`music-card ${active ? 'music-card--active' : ''}`} style={order(index)}>
      <button type="button" className="music-card_open" onClick={() => player.playList(list, index)}>
        <Art src={track.artwork} />
        <span className="music-card_title">
          {track.title}
          {track.explicit && <span className="music-explicit">E</span>}
        </span>
      </button>
      <button type="button" className="music-card_sub music-card_link" onClick={() => void openArtistOf(track, go)}>
        {track.artist}
      </button>
      <span className="music-card_spot">
        <button
          type="button"
          className="music-card_play"
          onClick={() => (active ? player.toggle() : player.playList(list, index))}
          aria-label={active && state.playing ? 'pause' : `play ${track.title}`}
        >
          {active && state.playing ? <PauseIcon className="music-card_play-icon" /> : <PlayIcon className="music-card_play-icon" />}
        </button>
      </span>
    </div>
  )
}

type RowProps = {
  track: MusicTrack
  list: MusicTrack[]
  index: number
  go: Go
  number?: boolean
  art?: boolean
  album?: boolean
}

function TrackRow({ track, list, index, go, number = false, art = true, album = true }: RowProps) {
  const state = usePlayer()
  const now = current()
  const active = now !== null && trackKey(now) === trackKey(track)
  const liked = state.liked.some((item) => trackKey(item) === trackKey(track))

  return (
    <div
      className={`music-row ${active ? 'music-row--active' : ''} ${art ? '' : 'music-row--plain'} ${album ? '' : 'music-row--no-album'}`}
      style={order(index)}
      onDoubleClick={() => player.playList(list, index)}
    >
      <button
        type="button"
        className="music-row_lead"
        onClick={() => (active ? player.toggle() : player.playList(list, index))}
        aria-label={active && state.playing ? 'pause' : `play ${track.title}`}
      >
        {art ? <Art src={track.artwork} className="music-row_art" /> : null}
        {number && <span className="music-row_number">{index + 1}</span>}
        <span className="music-row_hover">
          {active && state.playing ? <PauseIcon className="music-row_hover-icon" /> : <PlayIcon className="music-row_hover-icon" />}
        </span>
        {active && state.playing && <Bars />}
      </button>
      <span className="music-row_text">
        <span className="music-row_title">
          {track.title}
          {track.explicit && <span className="music-explicit">E</span>}
        </span>
        <button type="button" className="music-row_link" onClick={() => void openArtistOf(track, go)}>
          {track.artist}
        </button>
      </span>
      {album && (
        <button type="button" className="music-row_link music-row_album" onClick={() => void openAlbumOf(track, go)}>
          {track.album}
        </button>
      )}
      <span className="music-row_actions">
        <button
          type="button"
          className={`music-icon music-icon--heart ${liked ? 'music-icon--on' : ''}`}
          onClick={() => player.toggleLike(track)}
          aria-label={liked ? 'unlike' : 'like'}
          aria-pressed={liked}
        >
          <HeartIcon className="music-icon_svg" />
        </button>
        <button type="button" className="music-icon" onClick={() => player.addToQueue(track)} aria-label="add to queue" title="add to queue">
          <PlusIcon className="music-icon_svg" />
        </button>
      </span>
      <span className="music-row_time">{clock(track.duration)}</span>
    </div>
  )
}

function HomeView({ go }: { go: Go }) {
  const state = usePlayer()
  const [genre, setGenre] = useState('pop')
  const browse = useLoad(() => remember<Browse>('browse', musicApi.browse))
  if (!browse.data) return <Status error={browse.error} onRetry={browse.retry} />
  const { rows, albums } = browse.data
  const hits = rows.hits ?? []
  const genreTracks = rows[genre] ?? []

  return (
    <div className="music-view">
      <h1 className="music-view_title">{greeting()}</h1>

      {albums.length > 0 && (
        <Shelf title="new releases">
          {albums.map((album, index) => (
            <AlbumCard key={album.id} album={album} go={go} index={index} />
          ))}
        </Shelf>
      )}

      {hits.length > 0 && (
        <section className="music-shelf">
          <div className="music-shelf_head">
            <h2 className="music-shelf_title">top hits</h2>
            <button type="button" className="music-pill" onClick={() => player.playList(hits)}>
              <PlayIcon className="music-pill_icon" />
              play all
            </button>
          </div>
          <div className="music-grid">
            {hits.map((track, index) => (
              <TrackRow key={trackKey(track)} track={track} list={hits} index={index} go={go} album={false} />
            ))}
          </div>
        </section>
      )}

      <section className="music-shelf">
        <div className="music-chips" role="tablist" aria-label="genres">
          {GENRES.filter((item) => item.key !== 'hits' && (rows[item.key]?.length ?? 0) > 0).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={genre === item.key}
              className="music-chip"
              onClick={() => setGenre(item.key)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <div className="music-shelf_row" key={genre}>
          {genreTracks.map((track, index) => (
            <TrackCard key={trackKey(track)} track={track} list={genreTracks} index={index} go={go} />
          ))}
        </div>
      </section>

      {state.recent.length > 0 && (
        <Shelf title="recently played">
          {state.recent.slice(0, 20).map((track, index) => (
            <TrackCard key={trackKey(track)} track={track} list={state.recent} index={index} go={go} />
          ))}
        </Shelf>
      )}
    </div>
  )
}

function SearchView({ query, go }: { query: string; go: Go }) {
  const search = useLoad(() => remember<SearchResults>(`search:${query.toLowerCase()}`, () => musicApi.search(query)))
  if (!search.data) return <Status error={search.error} onRetry={search.retry} />
  const { items, albums, artists } = search.data
  const top = artists.find((artist) => artist.name.toLowerCase() === query.trim().toLowerCase())

  if (items.length + albums.length + artists.length === 0) {
    return (
      <div className="music-status">
        <p>nothing found for “{query}”</p>
      </div>
    )
  }

  return (
    <div className="music-view">
      <div className="music-top">
        {top ? (
          <button type="button" className="music-top_card" onClick={() => go({ kind: 'artist', id: top.id })}>
            <Art src={top.picture} round className="music-top_art" />
            <span className="music-top_name">{top.name}</span>
            <span className="music-top_kind">artist</span>
          </button>
        ) : (
          items[0] && (
            <button type="button" className="music-top_card" onClick={() => player.playList(items, 0)}>
              <Art src={items[0].artwork} className="music-top_art" />
              <span className="music-top_name">{items[0].title}</span>
              <span className="music-top_kind">song · {items[0].artist}</span>
            </button>
          )
        )}
        <section className="music-top_songs">
          <h2 className="music-shelf_title">songs</h2>
          {items.slice(0, 6).map((track, index) => (
            <TrackRow key={trackKey(track)} track={track} list={items} index={index} go={go} album={false} />
          ))}
        </section>
      </div>

      {items.length > 6 && (
        <section className="music-shelf">
          <h2 className="music-shelf_title">more songs</h2>
          <div className="music-list">
            {items.slice(6).map((track, index) => (
              <TrackRow key={trackKey(track)} track={track} list={items} index={index + 6} go={go} />
            ))}
          </div>
        </section>
      )}

      {albums.length > 0 && (
        <Shelf title="albums">
          {albums.map((album, index) => (
            <AlbumCard key={album.id} album={album} go={go} index={index} />
          ))}
        </Shelf>
      )}

      {artists.length > 0 && (
        <Shelf title="artists">
          {artists.map((artist, index) => (
            <ArtistCard key={artist.id} artist={artist} go={go} index={index} />
          ))}
        </Shelf>
      )}
    </div>
  )
}

function AlbumView({ id, go }: { id: number; go: Go }) {
  const page = useLoad(() => remember<AlbumPage>(`album:${id}`, () => musicApi.album(id)))
  const similar = useLoad(() => remember(`album-similar:${id}`, () => musicApi.similarAlbums(id)))
  if (!page.data) return <Status error={page.error} onRetry={page.retry} />
  const { album, tracks } = page.data
  const total = tracks.reduce((sum, track) => sum + (track.duration || 0), 0)
  const kind = album.type === 'SINGLE' ? 'single' : album.type === 'EP' ? 'ep' : 'album'

  return (
    <div className="music-view">
      <header className="music-hero">
        <div className="music-hero_backdrop" style={{ backgroundImage: `url("${artUrl(album.cover)}")` }} />
        <Art src={album.cover} className="music-hero_art" />
        <div className="music-hero_text">
          <span className="music-hero_kind">{kind}</span>
          <h1 className="music-hero_title">{album.title}</h1>
          <p className="music-hero_meta">
            <button type="button" className="music-row_link music-hero_artist" onClick={() => go({ kind: 'artist', id: album.artist.id })}>
              {album.artist.name}
            </button>
            {album.releaseDate && ` · ${year(album.releaseDate)}`} · {tracks.length} {tracks.length === 1 ? 'song' : 'songs'} ·{' '}
            {Math.round(total / 60)} min
          </p>
          <div className="music-hero_actions">
            <button type="button" className="music-play" onClick={() => player.playList(tracks)} aria-label="play">
              <PlayIcon className="music-play_icon" />
            </button>
            <button type="button" className="music-pill" onClick={() => void playAlbum(album, true)}>
              <ShuffleIcon className="music-pill_icon" />
              shuffle
            </button>
          </div>
        </div>
      </header>

      <div className="music-list">
        {tracks.map((track, index) => (
          <TrackRow key={trackKey(track)} track={track} list={tracks} index={index} go={go} number art={false} album={false} />
        ))}
      </div>

      {(similar.data?.albums.length ?? 0) > 0 && (
        <Shelf title="you might also like">
          {similar.data!.albums.map((item, index) => (
            <AlbumCard key={item.id} album={item} go={go} index={index} />
          ))}
        </Shelf>
      )}
    </div>
  )
}

function ArtistView({ id, go }: { id: number; go: Go }) {
  const page = useLoad(() => remember<ArtistPage>(`artist:${id}`, () => musicApi.artist(id)))
  const similar = useLoad(() => remember(`artist-similar:${id}`, () => musicApi.similarArtists(id)))
  if (!page.data) return <Status error={page.error} onRetry={page.retry} />
  const { artist, albums, eps, tracks } = page.data

  return (
    <div className="music-view">
      <header className="music-hero music-hero--artist">
        <div className="music-hero_backdrop" style={{ backgroundImage: `url("${artUrl(artist.picture)}")` }} />
        <Art src={artist.picture} round className="music-hero_art" />
        <div className="music-hero_text">
          <span className="music-hero_kind">artist</span>
          <h1 className="music-hero_title">{artist.name}</h1>
          <div className="music-hero_actions">
            <button type="button" className="music-play" onClick={() => player.playList(tracks)} disabled={!tracks.length} aria-label="play">
              <PlayIcon className="music-play_icon" />
            </button>
          </div>
        </div>
      </header>

      {tracks.length > 0 && (
        <section className="music-shelf">
          <h2 className="music-shelf_title">popular</h2>
          <div className="music-list">
            {tracks.slice(0, 10).map((track, index) => (
              <TrackRow key={trackKey(track)} track={track} list={tracks} index={index} go={go} number />
            ))}
          </div>
        </section>
      )}

      {albums.length > 0 && (
        <Shelf title="albums">
          {albums.map((album, index) => (
            <AlbumCard key={album.id} album={album} go={go} index={index} />
          ))}
        </Shelf>
      )}

      {eps.length > 0 && (
        <Shelf title="singles and eps">
          {eps.map((album, index) => (
            <AlbumCard key={album.id} album={album} go={go} index={index} />
          ))}
        </Shelf>
      )}

      {(similar.data?.artists.length ?? 0) > 0 && (
        <Shelf title="fans also like">
          {similar.data!.artists.map((item, index) => (
            <ArtistCard key={item.id} artist={item} go={go} index={index} />
          ))}
        </Shelf>
      )}
    </div>
  )
}

function LibraryView({ go }: { go: Go }) {
  const { liked, recent } = usePlayer()
  return (
    <div className="music-view">
      <header className="music-hero music-hero--liked">
        <span className="music-hero_heart">
          <HeartIcon className="music-hero_heart-icon" />
        </span>
        <div className="music-hero_text">
          <span className="music-hero_kind">your library</span>
          <h1 className="music-hero_title">liked songs</h1>
          <p className="music-hero_meta">
            {liked.length} {liked.length === 1 ? 'song' : 'songs'}, saved in this browser
          </p>
          <div className="music-hero_actions">
            <button type="button" className="music-play" onClick={() => player.playList(liked)} disabled={!liked.length} aria-label="play">
              <PlayIcon className="music-play_icon" />
            </button>
          </div>
        </div>
      </header>

      {liked.length === 0 ? (
        <div className="music-status">
          <p>tap the heart on any song to keep it here</p>
        </div>
      ) : (
        <div className="music-list">
          {liked.map((track, index) => (
            <TrackRow key={trackKey(track)} track={track} list={liked} index={index} go={go} />
          ))}
        </div>
      )}

      {recent.length > 0 && (
        <section className="music-shelf">
          <h2 className="music-shelf_title">recently played</h2>
          <div className="music-list">
            {recent.map((track, index) => (
              <TrackRow key={trackKey(track)} track={track} list={recent} index={index} go={go} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Slider({ value, max, label, onCommit }: { value: number; max: number; label: string; onCommit: (value: number) => void }) {
  const [dragging, setDragging] = useState<number | null>(null)
  const shown = dragging ?? value
  const percent = max > 0 ? Math.min(100, (shown / max) * 100) : 0

  return (
    <input
      type="range"
      className="music-slider"
      min={0}
      max={max || 1}
      step="any"
      value={shown}
      aria-label={label}
      style={{ '--fill': `${percent}%` } as CSSProperties}
      onChange={(event) => setDragging(Number(event.target.value))}
      onPointerUp={() => {
        if (dragging !== null) onCommit(dragging)
        setDragging(null)
      }}
      onKeyUp={() => {
        if (dragging !== null) onCommit(dragging)
        setDragging(null)
      }}
    />
  )
}

function useLyrics(track: MusicTrack | undefined) {
  const key = track ? trackKey(track) : ''
  const [result, setResult] = useState<{ key: string; lyrics?: Lyrics | null; error?: string }>({ key: '' })
  const load = useEffectEvent(() => (track ? loadLyrics(track) : Promise.resolve(null)))

  useEffect(() => {
    if (!key) return
    let alive = true
    load().then(
      (lyrics) => alive && setResult({ key, lyrics }),
      (reason: unknown) => alive && setResult({ key, error: messageOf(reason) }),
    )
    return () => {
      alive = false
    }
  }, [key])

  return result.key === key ? result : { key }
}

function LyricsPanel() {
  const state = usePlayer()
  const track = state.queue[state.index]
  const result = useLyrics(track)
  const listRef = useRef<HTMLDivElement>(null)
  const holdRef = useRef(0)
  const lines = result.lyrics?.synced ?? null
  const active = lines ? activeLine(lines, state.time) : -1

  useEffect(() => {
    if (active < 0 || Date.now() < holdRef.current) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-line="${active}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [active])

  const hold = () => {
    holdRef.current = Date.now() + 3000
  }

  if (!track) {
    return (
      <div className="music-lyrics">
        <div className="music-status">
          <p>play a song to see its lyrics</p>
        </div>
      </div>
    )
  }

  return (
    <div className="music-lyrics">
      <div className="music-lyrics_backdrop" style={{ backgroundImage: `url("${artUrl(track.artwork)}")` }} />
      <div ref={listRef} className="music-lyrics_scroll" onWheel={hold} onTouchMove={hold}>
        {!result.lyrics && !result.error && result.lyrics !== null && <p className="music-lyrics_note">finding lyrics…</p>}
        {result.error && <p className="music-lyrics_note">couldn't load lyrics: {result.error}</p>}
        {result.lyrics === null && <p className="music-lyrics_note">no lyrics found for this song</p>}
        {result.lyrics?.instrumental && !lines && <p className="music-lyrics_note">♪ instrumental ♪</p>}

        {lines?.map((line, index) => (
          <button
            key={`${line.time}-${index}`}
            type="button"
            data-line={index}
            className={`music-lyric ${index === active ? 'music-lyric--now' : index < active ? 'music-lyric--past' : ''}`}
            onClick={() => {
              holdRef.current = 0
              player.seek(line.time)
            }}
          >
            {line.text || '♪'}
          </button>
        ))}

        {!lines && result.lyrics?.plain && (
          <>
            <p className="music-lyrics_note">these lyrics aren't synced to the song</p>
            <p className="music-lyrics_plain">{result.lyrics.plain}</p>
          </>
        )}

        {result.lyrics && <p className="music-lyrics_credit">lyrics from LRCLIB</p>}
      </div>
    </div>
  )
}

function QueuePanel({ go, onClose }: { go: Go; onClose: () => void }) {
  const state = usePlayer()
  const playing = state.queue[state.index]
  const upcoming = state.queue.slice(state.index + 1)

  return (
    <aside className="music-queue" aria-label="queue">
      <div className="music-queue_head">
        <h2 className="music-shelf_title">queue</h2>
        {upcoming.length > 0 && (
          <button type="button" className="music-pill" onClick={() => player.clearUpcoming()}>
            clear
          </button>
        )}
        <button type="button" className="music-icon" onClick={onClose} aria-label="close queue">
          <QueueIcon className="music-icon_svg" />
        </button>
      </div>
      {playing ? (
        <>
          <p className="music-queue_label">now playing</p>
          <div className="music-queue_item music-queue_item--now">
            <Art src={playing.artwork} className="music-queue_art" />
            <span className="music-queue_text">
              <span className="music-queue_title">{playing.title}</span>
              <button type="button" className="music-row_link" onClick={() => void openArtistOf(playing, go)}>
                {playing.artist}
              </button>
            </span>
            {state.playing && <Bars />}
          </div>
          <p className="music-queue_label">up next</p>
          {upcoming.length === 0 && <p className="music-queue_empty">nothing queued. use + on a song to add it</p>}
          {upcoming.map((track, offset) => {
            const index = state.index + 1 + offset
            return (
              <div key={`${trackKey(track)}-${index}`} className="music-queue_item" style={order(offset)}>
                <button type="button" className="music-queue_jump" onClick={() => player.jump(index)}>
                  <Art src={track.artwork} className="music-queue_art" />
                  <span className="music-queue_text">
                    <span className="music-queue_title">{track.title}</span>
                    <span className="music-queue_artist">{track.artist}</span>
                  </span>
                </button>
                <button type="button" className="music-icon" onClick={() => player.remove(index)} aria-label={`remove ${track.title}`}>
                  <TrashIcon className="music-icon_svg" />
                </button>
              </div>
            )
          })}
        </>
      ) : (
        <p className="music-queue_empty">play something to start a queue</p>
      )}
    </aside>
  )
}

type BarProps = { go: Go; queueOpen: boolean; onQueue: () => void; lyricsOpen: boolean; onLyrics: () => void }

function PlayerBar({ go, queueOpen, onQueue, lyricsOpen, onLyrics }: BarProps) {
  const state = usePlayer()
  const track = state.queue[state.index]
  const liked = track ? state.liked.some((item) => trackKey(item) === trackKey(track)) : false
  const waiting = state.loading && state.time < 0.5

  return (
    <footer className={`music-player ${track ? '' : 'music-player--idle'}`}>
      <div className="music-player_now">
        {track ? (
          <>
            <button type="button" className="music-player_art-button" onClick={() => void openAlbumOf(track, go)} aria-label="open album">
              <Art src={track.artwork} className="music-player_art" />
            </button>
            <span className="music-player_text">
              <span className="music-player_title">{track.title}</span>
              {state.error ? (
                <span className="music-player_error">{state.error}</span>
              ) : waiting ? (
                <span className="music-player_hint">getting this song ready…</span>
              ) : (
                <button type="button" className="music-row_link" onClick={() => void openArtistOf(track, go)}>
                  {track.artist}
                </button>
              )}
            </span>
            <button
              type="button"
              className={`music-icon music-icon--heart ${liked ? 'music-icon--on' : ''}`}
              onClick={() => player.toggleLike(track)}
              aria-label={liked ? 'unlike' : 'like'}
              aria-pressed={liked}
            >
              <HeartIcon className="music-icon_svg" />
            </button>
          </>
        ) : (
          <span className="music-player_hint">pick a song to start listening</span>
        )}
      </div>

      <div className="music-player_center">
        <div className="music-player_controls">
          <button
            type="button"
            className={`music-icon ${state.shuffle ? 'music-icon--on' : ''}`}
            onClick={() => player.toggleShuffle()}
            aria-label="shuffle"
            aria-pressed={state.shuffle}
          >
            <ShuffleIcon className="music-icon_svg" />
          </button>
          <button type="button" className="music-icon" onClick={() => player.previous()} disabled={!track} aria-label="previous">
            <SkipBackIcon className="music-icon_svg" />
          </button>
          <button
            type="button"
            className={`music-play music-play--small ${waiting ? 'music-play--loading' : ''}`}
            onClick={() => player.toggle()}
            disabled={!track}
            aria-label={state.playing ? 'pause' : 'play'}
          >
            {state.playing ? <PauseIcon className="music-play_icon" /> : <PlayIcon className="music-play_icon" />}
          </button>
          <button type="button" className="music-icon" onClick={() => player.next()} disabled={!track} aria-label="next">
            <SkipForwardIcon className="music-icon_svg" />
          </button>
          <button
            type="button"
            className={`music-icon ${state.repeat !== 'off' ? 'music-icon--on' : ''}`}
            onClick={() => player.cycleRepeat()}
            aria-label={`repeat ${state.repeat}`}
          >
            <RepeatIcon className="music-icon_svg" one={state.repeat === 'one'} />
          </button>
        </div>
        <div className={`music-player_progress ${waiting ? 'music-player_progress--waiting' : ''}`}>
          <span className="music-player_clock">{clock(state.time)}</span>
          <Slider value={state.time} max={state.duration} label="seek" onCommit={(value) => player.seek(value)} />
          <span className="music-player_clock">{clock(state.duration)}</span>
        </div>
      </div>

      <div className="music-player_side">
        <button
          type="button"
          className={`music-icon ${lyricsOpen ? 'music-icon--on' : ''}`}
          onClick={onLyrics}
          aria-label="lyrics"
          aria-pressed={lyricsOpen}
          title="lyrics"
        >
          <LyricsIcon className="music-icon_svg" />
        </button>
        <button
          type="button"
          className={`music-icon ${queueOpen ? 'music-icon--on' : ''}`}
          onClick={onQueue}
          aria-label="queue"
          aria-pressed={queueOpen}
        >
          <QueueIcon className="music-icon_svg" />
        </button>
        <button type="button" className="music-icon" onClick={() => player.toggleMute()} aria-label={state.muted ? 'unmute' : 'mute'}>
          <VolumeIcon className="music-icon_svg" muted={state.muted || state.volume === 0} />
        </button>
        <span className="music-player_volume">
          <Slider value={state.muted ? 0 : state.volume} max={1} label="volume" onCommit={(value) => player.setVolume(value)} />
        </span>
      </div>
    </footer>
  )
}

function Music() {
  const [history, setHistory] = useState<View[]>([{ kind: 'home' }])
  const [query, setQuery] = useState('')
  const [queueOpen, setQueueOpen] = useState(false)
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const view = history[history.length - 1]

  const go: Go = (next) => {
    setLyricsOpen(false)
    setHistory((list) => {
      const top = list[list.length - 1]
      if (JSON.stringify(top) === JSON.stringify(next)) return list
      return [...list, next].slice(-30)
    })
    scrollRef.current?.scrollTo({ top: 0 })
  }

  const back = () => {
    setHistory((list) => (list.length > 1 ? list.slice(0, -1) : list))
    scrollRef.current?.scrollTo({ top: 0 })
  }

  useEffect(() => {
    const text = query.trim()
    if (!text) return
    const timer = window.setTimeout(() => {
      setHistory((list) =>
        list[list.length - 1].kind === 'search'
          ? [...list.slice(0, -1), { kind: 'search', query: text }]
          : [...list, { kind: 'search', query: text }],
      )
    }, 350)
    return () => window.clearTimeout(timer)
  }, [query])

  const spacebar = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.code !== 'Space' || target.closest('input, textarea, button, [contenteditable]')) return
    event.preventDefault()
    player.toggle()
  })

  useEffect(() => {
    window.addEventListener('keydown', spacebar)
    return () => window.removeEventListener('keydown', spacebar)
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = query.trim()
    if (text) go({ kind: 'search', query: text })
  }

  return (
    <main className="music">
      <section className="music-main">
        <header className="music-head" hidden={lyricsOpen}>
          <button type="button" className="music-icon music-icon--boxed" onClick={back} disabled={history.length < 2} aria-label="back">
            <ChevronLeftIcon className="music-icon_svg" />
          </button>
          <nav className="music-tabs">
            <button
              type="button"
              className="music-tab"
              aria-current={view.kind === 'home' ? 'page' : undefined}
              onClick={() => go({ kind: 'home' })}
            >
              <HomeIcon className="music-tab_icon" />
              home
            </button>
            <button
              type="button"
              className="music-tab"
              aria-current={view.kind === 'library' ? 'page' : undefined}
              onClick={() => go({ kind: 'library' })}
            >
              <LibraryIcon className="music-tab_icon" />
              library
            </button>
          </nav>
          <form className="music-search" role="search" onSubmit={submit}>
            <SearchIcon className="music-search_icon" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="songs, albums, artists"
              aria-label="search music"
              autoComplete="off"
              spellCheck={false}
            />
          </form>
        </header>

        <div className="music-body">
          {lyricsOpen && <LyricsPanel />}
          <div ref={scrollRef} className="music-scroll" hidden={lyricsOpen}>
            {view.kind === 'home' && <HomeView go={go} />}
            {view.kind === 'library' && <LibraryView go={go} />}
            {view.kind === 'search' && <SearchView key={view.query} query={view.query} go={go} />}
            {view.kind === 'album' && <AlbumView key={view.id} id={view.id} go={go} />}
            {view.kind === 'artist' && <ArtistView key={view.id} id={view.id} go={go} />}
          </div>
          {queueOpen && <QueuePanel go={go} onClose={() => setQueueOpen(false)} />}
        </div>
      </section>

      <PlayerBar
        go={go}
        queueOpen={queueOpen}
        onQueue={() => setQueueOpen(!queueOpen)}
        lyricsOpen={lyricsOpen}
        onLyrics={() => setLyricsOpen(!lyricsOpen)}
      />
    </main>
  )
}

type MiniPlace = { right: number; bottom: number; collapsed: boolean }
type Drag = { x: number; y: number; right: number; bottom: number; moved: boolean }

const MINI_KEY = 'abstract:mini-player'

function loadMiniPlace(): MiniPlace {
  try {
    const saved = JSON.parse(localStorage.getItem(MINI_KEY) ?? 'null') as Partial<MiniPlace> | null
    if (saved && Number.isFinite(saved.right) && Number.isFinite(saved.bottom)) {
      return { right: Number(saved.right), bottom: Number(saved.bottom), collapsed: Boolean(saved.collapsed) }
    }
  } catch {}
  return { right: 16, bottom: 16, collapsed: false }
}

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const state = usePlayer()
  const track = state.queue[state.index]
  const lyrics = useLyrics(track)
  const [place, setPlace] = useState(loadMiniPlace)
  const [dragging, setDragging] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const swallowClick = useRef(false)
  if (!track) return null

  const waiting = state.loading && state.time < 0.5
  const percent = state.duration > 0 ? (state.time / state.duration) * 100 : 0
  const lines = lyrics.lyrics?.synced ?? null
  const line = lines ? lines[activeLine(lines, state.time)]?.text : ''

  const save = (next: MiniPlace) => {
    setPlace(next)
    try {
      localStorage.setItem(MINI_KEY, JSON.stringify(next))
    } catch {}
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    drag.current = { x: event.clientX, y: event.clientY, right: place.right, bottom: place.bottom, moved: false }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    const element = ref.current
    if (!start || !element) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!start.moved) {
      if (Math.hypot(dx, dy) < 5) return
      start.moved = true
      setDragging(true)
      element.setPointerCapture(event.pointerId)
    }
    const rect = element.getBoundingClientRect()
    setPlace((current) => ({
      ...current,
      right: within(start.right - dx, 8, window.innerWidth - rect.width - 8),
      bottom: within(start.bottom - dy, 8, window.innerHeight - rect.height - 8),
    }))
  }

  const onPointerUp = () => {
    const start = drag.current
    drag.current = null
    if (!start?.moved) return
    swallowClick.current = true
    setDragging(false)
    save(place)
  }

  const style = {
    '--fill': `${percent}%`,
    right: `clamp(8px, ${place.right}px, calc(100vw - 80px))`,
    bottom: `clamp(8px, ${place.bottom}px, calc(100vh - 80px))`,
  } as CSSProperties

  return (
    <div
      ref={ref}
      className={`music-mini ${place.collapsed ? 'music-mini--collapsed' : ''} ${dragging ? 'music-mini--dragging' : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={(event) => {
        if (!swallowClick.current) return
        swallowClick.current = false
        event.stopPropagation()
        event.preventDefault()
      }}
    >
      {place.collapsed ? (
        <>
          <button
            type="button"
            className="music-mini_bubble"
            onClick={() => save({ ...place, collapsed: false })}
            aria-label={`expand player, ${track.title}`}
            title={`${track.title} · ${track.artist}`}
          >
            <Art src={track.artwork} className="music-mini_disc" />
          </button>
          <button
            type="button"
            className={`music-mini_badge ${waiting ? 'music-play--loading' : ''}`}
            onClick={() => player.toggle()}
            aria-label={state.playing ? 'pause' : 'play'}
          >
            {state.playing ? <PauseIcon className="music-mini_badge-icon" /> : <PlayIcon className="music-mini_badge-icon" />}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="music-mini_open" onClick={onOpen} title="open music">
            <Art src={track.artwork} className="music-mini_art" />
            <span className="music-mini_text">
              <span className="music-mini_title">{track.title}</span>
              <span className={`music-mini_artist ${line ? 'music-mini_artist--lyric' : ''}`} key={line || track.artist}>
                {waiting ? 'getting this song ready…' : line || track.artist}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={`music-play music-play--tiny ${waiting ? 'music-play--loading' : ''}`}
            onClick={() => player.toggle()}
            aria-label={state.playing ? 'pause' : 'play'}
          >
            {state.playing ? <PauseIcon className="music-play_icon" /> : <PlayIcon className="music-play_icon" />}
          </button>
          <button type="button" className="music-icon" onClick={() => player.next()} aria-label="next">
            <SkipForwardIcon className="music-icon_svg" />
          </button>
          <button
            type="button"
            className="music-icon"
            onClick={() => save({ ...place, collapsed: true })}
            aria-label="collapse player"
            title="collapse"
          >
            <MinimizeIcon className="music-icon_svg" />
          </button>
        </>
      )}
    </div>
  )
}

export default Music
