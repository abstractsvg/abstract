import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import type { Extensions, InstalledExtensionSummary } from '../proxy'
import {
  categoryLabel,
  collectionTitle,
  fetchStorePage,
  formatUsers,
  parseDetail,
  parseSections,
  sized,
  STORE_CATEGORIES,
  STORE_URL,
  storeRoute,
  type StoreDetail,
  type StoreItem,
  type StoreSection,
} from '../web-store'
import { BackIcon, CheckIcon, ForwardIcon, PlusIcon, PuzzleIcon, SearchIcon } from './icons'
import './web-store.css'

type Route =
  | { page: 'discover' }
  | { page: 'extensions'; category: string | null }
  | { page: 'collection'; id: string }
  | { page: 'search'; query: string }
  | { page: 'detail'; id: string }

type Titled = StoreSection & { title: string }

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const detailUrl = (id: string) => `${STORE_URL}/detail/${id}`
const EXTENSIONS_TAB = `${STORE_URL}/category/extensions`
const UNTITLED = ['Spotlight', 'Worth a try', 'More to explore']

function parseRoute(url: string): Route {
  const parts = storeRoute(url).split('?')[0].split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  })
  if (parts[0] === 'detail' && parts.length > 1) return { page: 'detail', id: parts[parts.length - 1] }
  if (parts[0] === 'search') return { page: 'search', query: parts.slice(1).join('/') }
  if (parts[0] === 'collection' && parts[1]) return { page: 'collection', id: parts[1] }
  if (parts[0] === 'category') return { page: 'extensions', category: parts.length >= 4 ? `${parts[2]}/${parts[3]}` : null }
  return { page: 'discover' }
}

function remotePath(route: Route) {
  switch (route.page) {
    case 'detail':
      return `/detail/${route.id}`
    case 'search':
      return `/search/${encodeURIComponent(route.query)}`
    case 'collection':
      return `/collection/${route.id}`
    case 'extensions':
      return route.category ? `/category/extensions/${route.category}` : '/category/extensions'
    default:
      return '/'
  }
}

function titleSections(sections: StoreSection[]): Titled[] {
  const merged: (StoreSection & { prefix: string })[] = []
  for (const section of sections) {
    const prefix = section.key.split('.').slice(0, -2).join('.')
    const last = merged[merged.length - 1]
    if (!section.collection && last && !last.collection && last.prefix === prefix) {
      last.items = [...last.items, ...section.items.filter((item) => !last.items.some((seen) => seen.id === item.id))]
      continue
    }
    merged.push({ ...section, prefix })
  }
  let untitled = 0
  return merged.map((section) => {
    if (section.collection) return { ...section, title: collectionTitle(section.collection) }
    const counts = new Map<string, number>()
    for (const item of section.items) if (item.category) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
    const [top, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
    if (top && count >= section.items.length * 0.6) return { ...section, title: categoryLabel(top) ?? top }
    return { ...section, title: UNTITLED[untitled++] ?? UNTITLED[UNTITLED.length - 1] }
  })
}

function useStoreHtml(extensions: Extensions | null, path: string) {
  const [state, setState] = useState<{ path: string; html: string | null; error: string | null }>({
    path,
    html: null,
    error: null,
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!extensions) return
    let alive = true
    fetchStorePage(extensions.fetchText, path).then(
      (html) => alive && setState({ path, html, error: null }),
      (error: unknown) => alive && setState({ path, html: null, error: describe(error) }),
    )
    return () => {
      alive = false
    }
  }, [extensions, path, attempt])

  const current = state.path === path ? state : { path, html: null, error: null }
  const retry = () => {
    setState({ path, html: null, error: null })
    setAttempt((value) => value + 1)
  }
  return { ...current, retry }
}

function Stars({ rating, count }: { rating: number | null; count: number }) {
  if (rating === null || count === 0) return <span className="store-rating store-rating--none">No ratings yet</span>
  return (
    <span className="store-rating" aria-label={`Rated ${rating.toFixed(1)} out of 5 from ${count} ratings`}>
      <span className="store-rating__value">{rating.toFixed(1)}</span>
      <span className="store-rating__star" aria-hidden="true">
        ★
      </span>
      <span className="store-rating__count">({compact.format(count)})</span>
    </span>
  )
}

function Icon({ item, size, className }: { item: StoreItem; size: number; className: string }) {
  const [broken, setBroken] = useState(false)
  if (!item.icon || broken) return <span className={`${className} store-letter`}>{item.name.charAt(0)}</span>
  return (
    <img
      className={className}
      src={sized(item.icon, `s${size * 2}`) ?? undefined}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  )
}

type OpenItem = (item: StoreItem) => void

function Card({ item, onOpen }: { item: StoreItem; onOpen: OpenItem }) {
  const [broken, setBroken] = useState(false)
  const open = (event: MouseEvent) => {
    event.preventDefault()
    onOpen(item)
  }
  return (
    <a className="store-card" href={detailUrl(item.id)} onClick={open}>
      <div className="store-card__tile">
        {item.tile && !broken ? (
          <img
            src={sized(item.tile, 'w440-h280') ?? undefined}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
        ) : (
          <Icon item={item} size={64} className="store-card__tile-icon" />
        )}
      </div>
      <div className="store-card__body">
        <Icon item={item} size={28} className="store-card__icon" />
        <div className="store-card__text">
          <p className="store-card__name">{item.name}</p>
          <Stars rating={item.rating} count={item.ratingCount} />
        </div>
      </div>
    </a>
  )
}

function Hero({ items, onOpen }: { items: StoreItem[]; onOpen: OpenItem }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (paused || items.length < 2) return
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % items.length), 6000)
    return () => window.clearInterval(timer)
  }, [paused, items.length])

  if (!items.length) return null
  const step = (delta: number) => setIndex((value) => (value + delta + items.length) % items.length)

  return (
    <section
      className="store-hero"
      aria-roledescription="carousel"
      aria-label="Featured"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="store-hero__track" style={{ transform: `translateX(-${index * 100}%)` }}>
        {items.map((item, slide) => (
          <button
            key={item.id}
            type="button"
            className="store-hero__slide"
            onClick={() => onOpen(item)}
            tabIndex={slide === index ? 0 : -1}
            aria-hidden={slide !== index}
          >
            <img
              className="store-hero__image"
              src={sized(item.marquee ?? item.tile, 'w1400-h560') ?? undefined}
              alt=""
              referrerPolicy="no-referrer"
              loading={slide === 0 ? 'eager' : 'lazy'}
            />
            <span className="store-hero__shade" />
            <span className="store-hero__text">
              <Icon item={item} size={40} className="store-hero__icon" />
              <span className="store-hero__name">{item.name}</span>
              <span className="store-hero__description">{item.description}</span>
              <span className="store-hero__cta">View extension</span>
            </span>
          </button>
        ))}
      </div>
      {items.length > 1 && (
        <>
          <button type="button" className="store-hero__arrow store-hero__arrow--prev" onClick={() => step(-1)} aria-label="previous">
            <BackIcon className="store-hero__arrow-icon" />
          </button>
          <button type="button" className="store-hero__arrow store-hero__arrow--next" onClick={() => step(1)} aria-label="next">
            <ForwardIcon className="store-hero__arrow-icon" />
          </button>
          <div className="store-hero__dots">
            {items.map((item, dot) => (
              <button
                key={item.id}
                type="button"
                className={`store-hero__dot ${dot === index ? 'store-hero__dot--active' : ''}`}
                onClick={() => setIndex(dot)}
                aria-label={`show ${item.name}`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function Grid({ items, onOpen }: { items: StoreItem[]; onOpen: OpenItem }) {
  return (
    <div className="store-grid">
      {items.map((item) => (
        <Card key={item.id} item={item} onOpen={onOpen} />
      ))}
    </div>
  )
}

function Row({ section, onOpen, onNavigate }: { section: Titled; onOpen: OpenItem; onNavigate: (url: string) => void }) {
  return (
    <section className="store-section">
      <header className="store-section__header">
        <h2>{section.title}</h2>
        {section.collection && (
          <button type="button" className="store-link" onClick={() => onNavigate(`${STORE_URL}/collection/${section.collection}`)}>
            See more
          </button>
        )}
      </header>
      <Grid items={section.items.slice(0, 8)} onOpen={onOpen} />
    </section>
  )
}

function Categories({ active, onNavigate }: { active?: string | null; onNavigate: (url: string) => void }) {
  return (
    <div className="store-chips" role="list">
      <button
        type="button"
        role="listitem"
        className={`store-chip ${active === null ? 'store-chip--active' : ''}`}
        onClick={() => onNavigate(EXTENSIONS_TAB)}
      >
        All
      </button>
      {STORE_CATEGORIES.map((category) => (
        <button
          key={category.path}
          type="button"
          role="listitem"
          className={`store-chip ${active === category.path ? 'store-chip--active' : ''}`}
          onClick={() => onNavigate(`${EXTENSIONS_TAB}/${category.path}`)}
        >
          {category.label}
        </button>
      ))}
    </div>
  )
}

function Results({ items, query, onOpen }: { items: StoreItem[]; query: string; onOpen: OpenItem }) {
  if (!items.length) return <p className="store-note">No extensions found for “{query}”.</p>
  return (
    <ul className="store-results">
      {items.map((item) => (
        <li key={item.id}>
          <a
            className="store-result"
            href={detailUrl(item.id)}
            onClick={(event) => {
              event.preventDefault()
              onOpen(item)
            }}
          >
            <Icon item={item} size={48} className="store-result__icon" />
            <span className="store-result__text">
              <span className="store-result__name">{item.name}</span>
              <span className="store-result__description">{item.description}</span>
              <span className="store-result__meta">
                <Stars rating={item.rating} count={item.ratingCount} />
                {item.users !== null && <span>{formatUsers(item.users)}</span>}
                {item.category && <span>{categoryLabel(item.category)}</span>}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function Skeleton({ hero }: { hero?: boolean }) {
  return (
    <div className="store-skeleton" aria-busy="true" aria-label="loading">
      {hero && <div className="store-skeleton__hero" />}
      <div className="store-skeleton__title" />
      <div className="store-grid">
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="store-skeleton__card" />
        ))}
      </div>
    </div>
  )
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

type DetailProps = {
  detail: StoreDetail
  installed: boolean
  busy: boolean
  error: string | null
  onInstall: () => void
  onRemove: () => void
  onOpen: OpenItem
  onNavigate: (url: string) => void
  onOpenTab: (url: string) => void
}

function Detail({ detail, installed, busy, error, onInstall, onRemove, onOpen, onNavigate, onOpenTab }: DetailProps) {
  const { item } = detail
  const [expanded, setExpanded] = useState(false)
  const long = detail.overview.length > 600 || detail.overview.split('\n').length > 10
  const category = categoryLabel(item.category)

  let action = (
    <button type="button" className="store-install" onClick={onInstall} disabled={busy}>
      <PlusIcon className="store-install__icon" />
      {busy ? 'Adding…' : 'Add to abstract'}
    </button>
  )
  if (item.isTheme) {
    action = (
      <button type="button" className="store-install store-install--muted" disabled>
        Themes can't be installed
      </button>
    )
  } else if (installed) {
    action = (
      <button type="button" className="store-install store-install--installed" onClick={onRemove} disabled={busy}>
        <CheckIcon className="store-install__icon" />
        {busy ? 'Removing…' : 'Remove from abstract'}
      </button>
    )
  }

  return (
    <article className="store-detail">
      <header className="store-detail__head">
        <Icon item={item} size={96} className="store-detail__icon" />
        <div className="store-detail__meta">
          <h1 className="store-detail__name">{item.name}</h1>
          {item.website ? (
            <button type="button" className="store-link store-detail__site" onClick={() => onOpenTab(item.website!)}>
              {hostOf(item.website)}
            </button>
          ) : (
            detail.developer && <p className="store-detail__site">{detail.developer}</p>
          )}
          <div className="store-detail__stats">
            <Stars rating={item.rating} count={item.ratingCount} />
            {category && item.category && (
              <button type="button" className="store-chip store-chip--small" onClick={() => onNavigate(`${EXTENSIONS_TAB}/${item.category}`)}>
                {category}
              </button>
            )}
            {item.users !== null && <span>{formatUsers(item.users)}</span>}
          </div>
        </div>
        <div className="store-detail__action">
          {action}
          {error && (
            <p className="store-detail__error" role="alert">
              {error}
            </p>
          )}
        </div>
      </header>

      {detail.screenshots.length > 0 && (
        <div className="store-detail__shots">
          {detail.screenshots.map((shot) => (
            <img key={shot} src={sized(shot, 'w640-h400') ?? undefined} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ))}
        </div>
      )}

      <div className="store-detail__columns">
        <section className="store-detail__overview">
          <h2>Overview</h2>
          <p className={`store-detail__text ${long && !expanded ? 'store-detail__text--clamped' : ''}`}>{detail.overview}</p>
          {long && (
            <button type="button" className="store-link" onClick={() => setExpanded((value) => !value)}>
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </section>

        <section className="store-detail__facts">
          <h2>Details</h2>
          <dl>
            {detail.version && (
              <>
                <dt>Version</dt>
                <dd>{detail.version}</dd>
              </>
            )}
            {detail.updated && (
              <>
                <dt>Updated</dt>
                <dd>{new Date(detail.updated).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</dd>
              </>
            )}
            {detail.size && (
              <>
                <dt>Size</dt>
                <dd>{detail.size}</dd>
              </>
            )}
            {detail.languages.length > 0 && (
              <>
                <dt>Languages</dt>
                <dd>{detail.languages.length === 1 ? detail.languages[0] : `${detail.languages.length} languages`}</dd>
              </>
            )}
            {detail.developer && (
              <>
                <dt>Developer</dt>
                <dd>{detail.developer}</dd>
              </>
            )}
          </dl>
          <div className="store-detail__links">
            {detail.support && (
              <button type="button" className="store-link" onClick={() => onOpenTab(detail.support!)}>
                Support
              </button>
            )}
            {detail.privacy && (
              <button type="button" className="store-link" onClick={() => onOpenTab(detail.privacy!)}>
                Privacy policy
              </button>
            )}
          </div>
        </section>
      </div>

      {detail.related.length > 0 && (
        <section className="store-section">
          <header className="store-section__header">
            <h2>Related</h2>
          </header>
          <Grid items={detail.related.slice(0, 8)} onOpen={onOpen} />
        </section>
      )}
    </article>
  )
}

function StoreSearch({ initial, onSearch }: { initial: string; onSearch: (text: string) => void }) {
  const [query, setQuery] = useState(initial)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = query.trim()
    if (text) onSearch(text)
  }
  return (
    <form className="store__search" role="search" onSubmit={submit}>
      <SearchIcon className="store__search-icon" />
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search extensions"
        aria-label="Search extensions"
        spellCheck={false}
      />
    </form>
  )
}

type WebStoreProps = {
  extensions: Extensions | null
  url: string
  installed: InstalledExtensionSummary[]
  onNavigate: (url: string) => void
  onOpenTab: (url: string) => void
  onTitle: (title: string) => void
}

function WebStore({ extensions, url, installed, onNavigate, onOpenTab, onTitle }: WebStoreProps) {
  const route = useMemo(() => parseRoute(url), [url])
  const path = remotePath(route)
  const { html, error, retry } = useStoreHtml(extensions, path)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [installError, setInstallError] = useState<{ id: string; text: string } | null>(null)

  const sections = useMemo(() => (html && route.page !== 'detail' ? titleSections(parseSections(html)) : []), [html, route.page])
  const detail = useMemo(() => (html && route.page === 'detail' ? parseDetail(html, route.id) : null), [html, route])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [url])

  useEffect(() => {
    if (route.page === 'detail') onTitle(detail?.item.name ?? 'Web Store')
    else if (route.page === 'search') onTitle(`${route.query} - Web Store`)
    else onTitle('Web Store')
  }, [route, detail, onTitle])

  const open: OpenItem = (item) => onNavigate(detailUrl(item.id))

  const install = async (id: string, job: () => Promise<unknown>) => {
    setBusy(id)
    setInstallError(null)
    try {
      await job()
    } catch (reason) {
      setInstallError({ id, text: describe(reason) })
    } finally {
      setBusy(null)
    }
  }

  let body
  if (!extensions) {
    body = (
      <div className="store-empty">
        <PuzzleIcon className="store-empty__icon" />
        <p>The web store needs the Scramjet engine. Switch the proxy engine in Settings to use it.</p>
      </div>
    )
  } else if (error) {
    body = (
      <div className="store-empty" role="alert">
        <p>Couldn't reach the web store: {error}</p>
        <button type="button" className="store-install" onClick={retry}>
          Try again
        </button>
      </div>
    )
  } else if (!html) {
    body = <Skeleton hero={route.page === 'discover'} />
  } else if (route.page === 'detail') {
    body = detail ? (
      <Detail
        detail={detail}
        installed={installed.some((ext) => ext.id === detail.item.id)}
        busy={busy === detail.item.id}
        error={installError?.id === detail.item.id ? installError.text : null}
        onInstall={() => void install(detail.item.id, () => extensions.installFromStore(detail.item.id))}
        onRemove={() => void install(detail.item.id, () => extensions.uninstall(detail.item.id))}
        onOpen={open}
        onNavigate={onNavigate}
        onOpenTab={onOpenTab}
      />
    ) : (
      <p className="store-note">This extension isn't available.</p>
    )
  } else if (route.page === 'discover') {
    const [hero, ...rest] = sections
    body = (
      <>
        {hero && <Hero items={hero.items.filter((item) => item.marquee || item.tile).slice(0, 8)} onOpen={open} />}
        <section className="store-section">
          <header className="store-section__header">
            <h2>Top categories</h2>
          </header>
          <Categories onNavigate={onNavigate} />
        </section>
        {rest.map((section) => (
          <Row key={section.key} section={section} onOpen={open} onNavigate={onNavigate} />
        ))}
      </>
    )
  } else {
    const items = sections.flatMap((section) => section.items).filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
    let heading = 'Extensions'
    if (route.page === 'collection') heading = collectionTitle(route.id)
    if (route.page === 'search') heading = `Results for “${route.query}”`
    if (route.page === 'extensions' && route.category) heading = categoryLabel(route.category) ?? 'Extensions'
    body = (
      <>
        {route.page === 'extensions' && <Categories active={route.category} onNavigate={onNavigate} />}
        <h1 className="store-heading">{heading}</h1>
        {route.page === 'search' ? (
          <Results items={items} query={route.query} onOpen={open} />
        ) : route.page === 'extensions' && !route.category && sections.length > 1 ? (
          sections.map((section) => <Row key={section.key} section={section} onOpen={open} onNavigate={onNavigate} />)
        ) : items.length ? (
          <Grid items={items} onOpen={open} />
        ) : (
          <p className="store-note">Nothing here yet.</p>
        )}
      </>
    )
  }

  const onExtensionsTab = route.page === 'extensions' || route.page === 'collection'

  return (
    <div className="store" ref={scrollRef}>
      <header className="store__bar">
        <button type="button" className="store__brand" onClick={() => onNavigate(STORE_URL)}>
          <img src="/logo.png" alt="" />
          <span>
            <b>abstract</b> web store
          </span>
        </button>
        <nav className="store__tabs" aria-label="Web store sections">
          <button
            type="button"
            className={`store__tab ${route.page === 'discover' ? 'store__tab--active' : ''}`}
            onClick={() => onNavigate(STORE_URL)}
          >
            Discover
          </button>
          <button
            type="button"
            className={`store__tab ${onExtensionsTab ? 'store__tab--active' : ''}`}
            onClick={() => onNavigate(EXTENSIONS_TAB)}
          >
            Extensions
          </button>
        </nav>
        <StoreSearch
          key={route.page === 'search' ? route.query : ''}
          initial={route.page === 'search' ? route.query : ''}
          onSearch={(text) => onNavigate(`${STORE_URL}/search/${encodeURIComponent(text)}`)}
        />
      </header>
      <main className="store__main">{body}</main>
    </div>
  )
}

export default WebStore
