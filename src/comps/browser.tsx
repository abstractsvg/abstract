import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { searchUrl, startProxy, type ProxyEngine, type ProxyFrame } from '../proxy'
import { updateSettings, useSettings } from '../settings-store'
import {
  BackIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  ExternalIcon,
  ForwardIcon,
  FullscreenIcon,
  GlobeIcon,
  HomeIcon,
  LinkIcon,
  PlusIcon,
  ReloadIcon,
  SearchIcon,
} from './icons'
import './browser.css'

type VpnCity = { code: string; country: string; city: string }

function BrowserVpn() {
  const { mullvad, mullvadLocation } = useSettings()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [cities, setCities] = useState<VpnCity[]>([])
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/mullvad/locations')
      .then((response) => response.json())
      .then((data: { locations?: VpnCity[] }) => {
        if (alive && Array.isArray(data.locations)) setCities(data.locations)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const activeKey = !mullvad ? 'off' : mullvadLocation
  const label = !mullvad
    ? 'Gcore'
    : mullvadLocation === 'auto'
      ? 'Auto'
      : (cities.find((city) => city.code === mullvadLocation)?.city ?? mullvadLocation)

  const choose = (change: { mullvad: boolean; mullvadLocation?: string }) => {
    updateSettings(change)
    setOpen(false)
    setQuery('')
  }

  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? cities.filter((city) => `${city.country} ${city.city} ${city.code}`.toLowerCase().includes(needle))
    : cities

  return (
    <div className="vpn" ref={rootRef}>
      <button
        type="button"
        className={`vpn__trigger ${mullvad ? '' : 'vpn__trigger--off'}`}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Exit location"
      >
        <GlobeIcon className="vpn__icon" />
        <span className="vpn__label">{label}</span>
        <ChevronDownIcon className="vpn__chevron" />
      </button>

      {open && (
        <div className="vpn__menu" role="listbox" aria-label="Exit location">
          <div className="vpn__search">
            <SearchIcon className="vpn__search-icon" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search locations"
              aria-label="Search locations"
              spellCheck={false}
            />
          </div>
          <div className="vpn__list">
            {!needle && (
              <>
                <button
                  type="button"
                  className={`vpn__option ${activeKey === 'off' ? 'vpn__option--active' : ''}`}
                  onClick={() => choose({ mullvad: false })}
                >
                  <span className="vpn__option-text">
                    <span className="vpn__option-main">Off · my IP</span>
                    <span className="vpn__option-sub">Gcore, no VPN</span>
                  </span>
                  {activeKey === 'off' && <CheckIcon className="vpn__check" />}
                </button>
                <button
                  type="button"
                  className={`vpn__option ${mullvad && activeKey === 'auto' ? 'vpn__option--active' : ''}`}
                  onClick={() => choose({ mullvad: true, mullvadLocation: 'auto' })}
                >
                  <span className="vpn__option-text">
                    <span className="vpn__option-main">Automatic</span>
                    <span className="vpn__option-sub">Mullvad · fastest</span>
                  </span>
                  {mullvad && activeKey === 'auto' && <CheckIcon className="vpn__check" />}
                </button>
                <div className="vpn__divider" />
              </>
            )}
            {filtered.map((city) => (
              <button
                key={city.code}
                type="button"
                className={`vpn__option ${mullvad && activeKey === city.code ? 'vpn__option--active' : ''}`}
                onClick={() => choose({ mullvad: true, mullvadLocation: city.code })}
              >
                <span className="vpn__option-text">
                  <span className="vpn__option-main">{city.city}</span>
                  <span className="vpn__option-sub">{city.country}</span>
                </span>
                {mullvad && activeKey === city.code && <CheckIcon className="vpn__check" />}
              </button>
            ))}
            {needle && filtered.length === 0 && <p className="vpn__empty">No matches</p>}
          </div>
        </div>
      )}
    </div>
  )
}

type Tab = {
  id: number
  url: string | null
  title: string | null
  favicon: string | null
  loading: boolean
}

type ChangeTab = (id: number, change: Partial<Tab>) => void

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

async function faviconFor(engine: ProxyEngine, url: string) {
  try {
    return await engine.route(new URL('/favicon.ico', url).href)
  } catch {
    return null
  }
}

type TabViewProps = {
  tab: Tab
  active: boolean
  frames: RefObject<Map<number, ProxyFrame>>
  onChange: ChangeTab
  onError: (reason: unknown) => void
}

function TabView({ tab, active, frames, onChange, onError }: TabViewProps) {
  const holderRef = useRef<HTMLDivElement>(null)
  const firstUrl = useRef(tab.url)
  const { id } = tab

  useEffect(() => {
    const holder = holderRef.current
    const tabFrames = frames.current
    let cancelled = false
    startProxy().then((engine) => {
      if (cancelled || !holder) return
      const frame = engine.createFrame((url) => {
        onChange(id, { url })
        faviconFor(engine, url).then((favicon) => onChange(id, { favicon }))
      })
      const iframe = frame.iframe
      iframe.className = 'browser__frame'
      iframe.title = 'site'
      iframe.addEventListener('load', () => {
        try {
          const page = iframe.contentWindow
          page?.addEventListener('beforeunload', () => onChange(id, { loading: true }))
          onChange(id, { loading: false, title: page?.document.title || null })
        } catch {
          onChange(id, { loading: false })
        }
      })
      holder.replaceChildren(iframe)
      tabFrames.set(id, frame)
      if (firstUrl.current) {
        frame.go(firstUrl.current)
        faviconFor(engine, firstUrl.current).then((favicon) => onChange(id, { favicon }))
      }
    }, onError)
    return () => {
      cancelled = true
      tabFrames.delete(id)
      holder?.replaceChildren()
    }
  }, [id, frames, onChange, onError])

  const loaded = tab.url !== null && !tab.loading
  return (
    <div
      ref={holderRef}
      className={`browser__page ${loaded ? 'browser__page--loaded' : ''}`}
      hidden={!active}
    />
  )
}

type TabItemProps = {
  tab: Tab
  active: boolean
  onSelect: () => void
  onClose: () => void
}

function TabItem({ tab, active, onSelect, onClose }: TabItemProps) {
  const [brokenIcon, setBrokenIcon] = useState<string | null>(null)
  const title = tab.title || (tab.url ? hostOf(tab.url) : 'new tab')

  let icon = <GlobeIcon className="tab__icon" />
  if (tab.favicon && tab.favicon !== brokenIcon) {
    icon = (
      <img className="tab__icon" src={tab.favicon} alt="" onError={() => setBrokenIcon(tab.favicon)} />
    )
  }

  return (
    <li className={`tab ${active ? 'tab--active' : ''} ${tab.loading ? 'tab--loading' : ''}`}>
      <button
        type="button"
        className="tab__select"
        onClick={onSelect}
        title={title}
        aria-current={active ? 'page' : undefined}
      >
        {icon}
        <span className="tab__title">{title}</span>
      </button>
      <button type="button" className="tab__close" onClick={onClose} aria-label={`close ${title}`}>
        <CloseIcon className="tab__close-icon" />
      </button>
    </li>
  )
}

type BrowserProps = {
  url: string
  onClose: () => void
}

function Browser({ url, onClose }: BrowserProps) {
  const nextId = useRef(2)
  const frames = useRef(new Map<number, ProxyFrame>())
  const viewRef = useRef<HTMLDivElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const [tabs, setTabs] = useState<Tab[]>([
    { id: 1, url, title: null, favicon: null, loading: true },
  ])
  const [activeId, setActiveId] = useState(1)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')

  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  const frame = () => frames.current.get(active.id)

  const changeTab = useCallback<ChangeTab>((id, change) => {
    setTabs((current) => current.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)))
  }, [])

  const fail = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason))
  }, [])

  useEffect(() => {
    if (!active.url) addressRef.current?.focus()
  }, [active.id, active.url])

  const selectTab = (id: number) => {
    setActiveId(id)
    setDraft(null)
  }

  const newTab = () => {
    const id = nextId.current++
    setTabs((current) => [...current, { id, url: null, title: null, favicon: null, loading: false }])
    selectTab(id)
  }

  const closeTab = (id: number) => {
    const index = tabs.findIndex((tab) => tab.id === id)
    const rest = tabs.filter((tab) => tab.id !== id)
    if (rest.length === 0) return onClose()
    setTabs(rest)
    if (id === activeId) selectTab(rest[Math.min(index, rest.length - 1)].id)
  }

  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = (draft ?? active.url ?? '').trim()
    if (!query) return
    const target = searchUrl(query)
    const id = active.id
    changeTab(id, { url: target, title: null, loading: true })
    setDraft(null)
    addressRef.current?.blur()
    startProxy().then((engine) => {
      frames.current.get(id)?.go(target)
      return faviconFor(engine, target).then((favicon) => changeTab(id, { favicon }))
    }, fail)
  }

  const reloadOrStop = () => {
    if (active.loading) {
      changeTab(active.id, { loading: false })
      try {
        frame()?.iframe.contentWindow?.stop()
      } catch {
        return
      }
    } else if (active.url) {
      changeTab(active.id, { loading: true })
      frame()?.reload()
    }
  }

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else viewRef.current?.requestFullscreen()
  }

  return (
    <div className="browser">
      <div className="browser__tabs">
        <ul className="browser__tab-list">
          {tabs.map((tab) => (
            <TabItem
              key={tab.id}
              tab={tab}
              active={tab.id === active.id}
              onSelect={() => selectTab(tab.id)}
              onClose={() => closeTab(tab.id)}
            />
          ))}
        </ul>
        <button type="button" className="browser__new-tab" onClick={newTab} aria-label="new tab">
          <PlusIcon className="browser__icon" />
        </button>
      </div>

      <div className="browser__bar">
        <button type="button" className="browser__button" onClick={() => frame()?.back()} aria-label="back">
          <BackIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={() => frame()?.forward()} aria-label="forward">
          <ForwardIcon className="browser__icon" />
        </button>
        <button
          type="button"
          className="browser__button"
          onClick={reloadOrStop}
          aria-label={active.loading ? 'stop' : 'reload'}
        >
          {active.loading ? <CloseIcon className="browser__icon" /> : <ReloadIcon className="browser__icon" />}
        </button>

        <form className="browser__address" onSubmit={go}>
          <LinkIcon className="browser__address-icon" />
          <input
            ref={addressRef}
            value={draft ?? active.url ?? ''}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            placeholder="search or type a url"
            aria-label="address"
            autoComplete="off"
            spellCheck={false}
          />
        </form>

        <BrowserVpn />

        <button type="button" className="browser__button" onClick={onClose} aria-label="home">
          <HomeIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={fullscreen} aria-label="fullscreen">
          <FullscreenIcon className="browser__icon" />
        </button>
        <a
          className="browser__button"
          href={active.url ?? undefined}
          target="_blank"
          rel="noreferrer"
          aria-label="open without the proxy"
          aria-disabled={!active.url}
        >
          <ExternalIcon className="browser__icon" />
        </a>
      </div>

      <div ref={viewRef} className="browser__view">
        {tabs.map((tab) => (
          <TabView
            key={tab.id}
            tab={tab}
            active={tab.id === active.id}
            frames={frames}
            onChange={changeTab}
            onError={fail}
          />
        ))}

        {!active.url && !error && (
          <div className="browser__empty">
            <img className="browser__empty-logo" src="/logo.png" alt="" />
            <p>search or type a url above</p>
          </div>
        )}

        {error && (
          <div className="browser__error" role="alert">
            <p>couldn't start the proxy: {error}</p>
            {active.url && (
              <a href={active.url} target="_blank" rel="noreferrer">
                open {hostOf(active.url)} without it
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default Browser
