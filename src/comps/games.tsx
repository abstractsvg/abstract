import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { COLLECTIONS, gameUrl, loadGames, type Collection, type Game } from '../gmshelf'
import { startProxy, type ProxyFrame } from '../proxy'
import { BackIcon, FullscreenIcon, ReloadIcon, SearchIcon, ShuffleIcon } from './icons'
import './games.css'

let gameTabSeq = 90000

const PAGE = 60

type Filter = 'all' | Collection

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

function Cover({ game }: { game: Game }) {
  const [broken, setBroken] = useState(false)
  if (!game.cover || broken) {
    return <span className="cover__letter">{game.name.charAt(0).toUpperCase()}</span>
  }
  return <img className="cover__image" src={game.cover} alt="" loading="lazy" onError={() => setBroken(true)} />
}

function Player({ game, onClose }: { game: Game; onClose: () => void }) {
  const stageRef = useRef<HTMLDivElement>(null)
  const holderRef = useRef<HTMLDivElement>(null)
  const [tabId] = useState(() => gameTabSeq++)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    let cancelled = false
    let frame: ProxyFrame | null = null
    setLoaded(false)
    setError('')
    startProxy().then(
      (engine) => {
        if (cancelled) return
        frame = engine.createFrame(tabId, () => {})
        const iframe = frame.iframe
        iframe.className = 'player__frame'
        iframe.title = game.name
        iframe.allow = 'autoplay; fullscreen; gamepad; clipboard-write'
        iframe.addEventListener('load', () => {
          if (!cancelled) setLoaded(true)
        })
        holder.replaceChildren(iframe)
        frame.go(gameUrl(game))
      },
      (reason: unknown) => {
        if (!cancelled) setError(messageOf(reason))
      },
    )
    return () => {
      cancelled = true
      frame?.destroy()
      holder.replaceChildren()
    }
  }, [game, tabId, attempt])

  const restart = () => {
    setLoaded(false)
    setError('')
    setAttempt((current) => current + 1)
  }

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else stageRef.current?.requestFullscreen()
  }

  return (
    <section className="player" aria-label={game.name}>
      <div className="player__bar">
        <button type="button" className="player__button" onClick={onClose} aria-label="back to games">
          <BackIcon className="player__icon" />
        </button>
        <h2 className="player__title">{game.name}</h2>
        <button type="button" className="player__button" onClick={restart} aria-label="restart game">
          <ReloadIcon className="player__icon" />
        </button>
        <button type="button" className="player__button" onClick={fullscreen} aria-label="fullscreen">
          <FullscreenIcon className="player__icon" />
        </button>
      </div>
      <div ref={stageRef} className="player__stage">
        <div ref={holderRef} className="player__holder" />
        {!loaded && (
          <div className={`player__loading ${error ? '' : 'player__loading--busy'}`} role={error ? 'alert' : undefined}>
            <span className="cover player__cover">
              <Cover game={game} />
            </span>
            <span className="player__name">{game.name}</span>
            {error && <span className="player__error">couldn't load it: {error}</span>}
          </div>
        )}
      </div>
    </section>
  )
}

function Games() {
  const [games, setGames] = useState<Game[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)
  const [playing, setPlaying] = useState<Game | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    loadGames().then((result) => {
      if (cancelled) return
      setGames(result.games)
      setErrors(result.errors)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const counts = useMemo(() => {
    const totals: Partial<Record<Collection, number>> = {}
    for (const game of games) totals[game.collection] = (totals[game.collection] ?? 0) + 1
    return totals
  }, [games])

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase()
    return games.filter(
      (game) =>
        (filter === 'all' || game.collection === filter) &&
        (!search || game.name.toLowerCase().includes(search)),
    )
  }, [games, filter, query])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || shown >= visible.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setShown((current) => current + PAGE)
      },
      { rootMargin: '600px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [shown, visible.length])

  const chooseFilter = (next: Filter) => {
    setFilter(next)
    setShown(PAGE)
  }

  const shuffle = () => {
    if (visible.length) setPlaying(visible[Math.floor(Math.random() * visible.length)])
  }

  return (
    <main className="games">
      <header className="games__header">
        <h1 className="games__title">games</h1>
        <label className="games__search">
          <SearchIcon className="games__search-icon" />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setShown(PAGE)
            }}
            placeholder={loading ? 'loading games…' : `search ${games.length} games`}
            aria-label="Search games"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button type="button" className="games__shuffle" onClick={shuffle} disabled={!visible.length}>
          <ShuffleIcon className="games__shuffle-icon" />
          random
        </button>
      </header>

      <div className="games__chips" role="tablist" aria-label="Collections">
        {(['all', ...Object.keys(COLLECTIONS)] as Filter[]).map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={filter === option}
            className={`chip ${filter === option ? 'chip--active' : ''}`}
            onClick={() => chooseFilter(option)}
          >
            {option === 'all' ? 'All' : COLLECTIONS[option].name}
            <span className="chip__count">{option === 'all' ? games.length : (counts[option] ?? 0)}</span>
          </button>
        ))}
      </div>

      {errors.length > 0 && <p className="games__note">couldn't load {errors.join(', ')}</p>}

      <div className="games__grid" aria-busy={loading}>
        {loading
          ? Array.from({ length: 18 }, (_, index) => (
              <span key={index} className="game-card game-card--skeleton" aria-hidden="true">
                <span className="cover" />
                <span className="game-card__name" />
              </span>
            ))
          : visible.slice(0, shown).map((game, index) => (
              <button
                key={game.id}
                type="button"
                className="game-card"
                style={{ '--order': index % PAGE } as CSSProperties}
                onClick={() => setPlaying(game)}
              >
                <span className="cover">
                  <Cover game={game} />
                </span>
                <span className="game-card__name">{game.name}</span>
                {filter === 'all' && (
                  <span className="game-card__source">{COLLECTIONS[game.collection].name}</span>
                )}
              </button>
            ))}
      </div>

      {!loading && visible.length === 0 && (
        <p className="games__note">{games.length ? `no games match “${query}”` : "couldn't load any games"}</p>
      )}
      <div ref={sentinelRef} className="games__sentinel" />

      {playing && <Player key={playing.id} game={playing} onClose={() => setPlaying(null)} />}
    </main>
  )
}

export default Games
