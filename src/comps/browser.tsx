import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import {
  searchUrl,
  startProxy,
  type BrowserHost,
  type InstalledExtensionSummary,
  type PageChange,
  type ProxyEngine,
  type ProxyFrame,
} from '../proxy'
import { useBackgroundSrc } from '../background-src'
import { useForwardPointer } from '../forward-pointer'
import { updateSettings, useSettings } from '../settings-store'
import { EXTENSIONS_URL, internalUrlFor, STORE_URL } from '../web-store'
import Bookmarks from './bookmarks'
import { useExtensionList } from '../use-extensions'
import { ExtensionPopup, ExtensionToolbar, type PopupRequest } from './browser-extensions'
import WebStore from './web-store'
import {
  BackIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  DashIcon,
  ExternalIcon,
  ForwardIcon,
  FullscreenIcon,
  GlobeIcon,
  LockIcon,
  MoreIcon,
  PanelIcon,
  PlusIcon,
  PuzzleIcon,
  ReloadIcon,
  SearchIcon,
  SquareIcon,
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

const NEW_TAB_URL = 'chrome://newtab/'
const RAIL_KEY = 'abstract:browser:rail'

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

const isHttps = (url: string | null) => !!url && url.startsWith('https://') && !url.includes('.sapphire-extension.invalid')
const isInternal = (url: string | null) => !!url && url.startsWith('abstract://')
const internalTitle = () => 'Web Store'
const resolveTarget = (url: string) => internalUrlFor(url) ?? url

function newTab(id: number, url: string | null): Tab {
  if (url && isInternal(url)) return { id, url, title: internalTitle(), favicon: null, loading: false }
  return { id, url, title: null, favicon: null, loading: !!url }
}

type PageHistory = { stack: string[]; index: number }

function loadRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === 'open'
  } catch {
    return false
  }
}

type TabViewProps = {
  tab: Tab
  active: boolean
  engine: ProxyEngine | null
  frames: RefObject<Map<number, ProxyFrame>>
  targets: RefObject<Map<number, string>>
  onChange: ChangeTab
}

function TabView({ tab, active, engine, frames, targets, onChange }: TabViewProps) {
  const holderRef = useRef<HTMLDivElement>(null)
  const { id } = tab

  useEffect(() => {
    const holder = holderRef.current
    const tabFrames = frames.current
    if (!engine || !holder) return
    const frame = engine.createFrame(id, (change: PageChange) => {
      if (change.url) targets.current.set(id, change.url)
      onChange(id, change)
    })
    const iframe = frame.iframe
    iframe.className = 'browser__frame'
    iframe.title = 'site'
    iframe.addEventListener('load', () => {
      try {
        const page = iframe.contentWindow
        page?.addEventListener('beforeunload', () => onChange(id, { loading: true }))
        const title = page?.document.title
        onChange(id, title ? { loading: false, title } : { loading: false })
      } catch {
        onChange(id, { loading: false })
      }
    })
    holder.replaceChildren(iframe)
    tabFrames.set(id, frame)
    const url = targets.current.get(id)
    if (url) frame.go(url)
    return () => {
      if (tabFrames.get(id) === frame) tabFrames.delete(id)
      frame.destroy()
      holder.replaceChildren()
    }
  }, [engine, id, frames, targets, onChange])

  const loaded = tab.url !== null && !tab.loading
  return (
    <div
      ref={holderRef}
      className={`browser__page ${loaded ? 'browser__page--loaded' : ''}`}
      hidden={!active || tab.url === null || isInternal(tab.url)}
    />
  )
}

type RailTabProps = {
  tab: Tab
  active: boolean
  title: string
  onSelect: () => void
  onClose: () => void
}

function RailTab({ tab, active, title, onSelect, onClose }: RailTabProps) {
  const [brokenIcon, setBrokenIcon] = useState<string | null>(null)

  let icon = <GlobeIcon className="rail-tab__icon" />
  if (tab.url === null || isInternal(tab.url)) {
    icon = <img className="rail-tab__icon" src="/logo.png" alt="" />
  } else if (tab.favicon && tab.favicon !== brokenIcon) {
    icon = <img className="rail-tab__icon" src={tab.favicon} alt="" onError={() => setBrokenIcon(tab.favicon)} />
  }

  const middleClose = (event: ReactMouseEvent) => {
    if (event.button !== 1) return
    event.preventDefault()
    onClose()
  }

  return (
    <li className={`rail-tab ${active ? 'rail-tab--active' : ''} ${tab.loading ? 'rail-tab--loading' : ''}`}>
      <button
        type="button"
        className="rail-tab__select"
        onClick={onSelect}
        onAuxClick={middleClose}
        title={title}
        aria-current={active ? 'page' : undefined}
      >
        {icon}
        <span className="rail-tab__title">{title}</span>
      </button>
      <button type="button" className="rail-tab__close" onClick={onClose} aria-label={`close ${title}`}>
        <CloseIcon className="rail-tab__close-icon" />
      </button>
    </li>
  )
}

export type BrowserLaunch = { url: string | null; n: number }

type BrowserProps = {
  launch: BrowserLaunch
  visible: boolean
  onMinimize: () => void
  onClose: () => void
  onOpenSection: (section: string) => void
}

function Browser({ launch, visible, onMinimize, onClose, onOpenSection }: BrowserProps) {
  const firstUrl = launch.url ? resolveTarget(launch.url) : null
  const nextId = useRef(2)
  const frames = useRef(new Map<number, ProxyFrame>())
  const targets = useRef(new Map<number, string>(firstUrl && !isInternal(firstUrl) ? [[1, firstUrl]] : []))
  const pages = useRef(new Map<number, PageHistory>(firstUrl && isInternal(firstUrl) ? [[1, { stack: [firstUrl], index: 0 }]] : []))
  const rootRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const ntpBackgroundRef = useRef<HTMLIFrameElement>(null)
  const anchorRef = useRef<DOMRect | null>(null)
  const launched = useRef(launch.n)
  const { interactiveBackground } = useSettings()
  const backgroundSrc = useBackgroundSrc()
  const [tabs, setTabs] = useState<Tab[]>(() => [newTab(1, firstUrl)])
  const [activeId, setActiveId] = useState(1)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [engine, setEngine] = useState<ProxyEngine | null>(null)
  const [railOpen, setRailOpen] = useState(loadRail)
  const [menuOpen, setMenuOpen] = useState(false)
  const [popup, setPopup] = useState<PopupRequest | null>(null)
  const tabsRef = useRef(tabs)
  const activeRef = useRef(activeId)

  const extensions = engine?.extensions ?? null
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  const extensionList = useExtensionList(extensions, active.id)
  const displayUrl = useCallback((url: string) => (extensions ? extensions.displayUrl(url) : url), [extensions])

  useEffect(() => {
    tabsRef.current = tabs
    activeRef.current = activeId
  }, [tabs, activeId])

  useEffect(() => {
    let alive = true
    startProxy().then(
      (started) => alive && setEngine(started),
      (reason: unknown) => alive && setError(reason instanceof Error ? reason.message : String(reason)),
    )
    return () => {
      alive = false
    }
  }, [])

  const changeTab = useCallback<ChangeTab>((id, change) => {
    setTabs((current) => {
      let changed = false
      const next = current.map((tab) => {
        if (tab.id !== id) return tab
        if ((Object.keys(change) as (keyof Tab)[]).every((key) => tab[key] === change[key])) return tab
        changed = true
        return { ...tab, ...change }
      })
      return changed ? next : current
    })
  }, [])

  const selectTab = useCallback((id: number) => {
    activeRef.current = id
    setActiveId(id)
    setDraft(null)
  }, [])

  const showInternal = useCallback(
    (id: number, url: string) => changeTab(id, { url, title: internalTitle(), favicon: null, loading: false }),
    [changeTab],
  )

  const navigateTab = useCallback(
    (id: number, url: string) => {
      const target = resolveTarget(url)
      if (target.startsWith(EXTENSIONS_URL)) return onOpenSection('extensions')
      if (isInternal(target)) {
        const history = pages.current.get(id) ?? { stack: [], index: -1 }
        const stack = [...history.stack.slice(0, history.index + 1), target]
        pages.current.set(id, { stack, index: stack.length - 1 })
        showInternal(id, target)
        return
      }
      pages.current.delete(id)
      changeTab(id, { url: target, title: null, favicon: null, loading: true })
      targets.current.set(id, target)
      frames.current.get(id)?.go(target)
    },
    [changeTab, showInternal, onOpenSection],
  )

  const pageChange = useCallback<ChangeTab>(
    (id, change) => {
      if (change.url && internalUrlFor(change.url)) return navigateTab(id, change.url)
      if (isInternal(tabsRef.current.find((tab) => tab.id === id)?.url ?? null)) return
      changeTab(id, change)
    },
    [changeTab, navigateTab],
  )

  const goBack = useCallback(
    (id: number) => {
      const history = pages.current.get(id)
      if (history && isInternal(tabsRef.current.find((tab) => tab.id === id)?.url ?? null)) {
        if (history.index > 0) {
          history.index -= 1
          return showInternal(id, history.stack[history.index])
        }
        const web = targets.current.get(id)
        if (web) {
          history.index = -1
          changeTab(id, { url: web, title: null, favicon: null, loading: false })
        }
        return
      }
      frames.current.get(id)?.back()
    },
    [changeTab, showInternal],
  )

  const goForward = useCallback(
    (id: number) => {
      const history = pages.current.get(id)
      if (history && history.index < history.stack.length - 1) {
        history.index += 1
        return showInternal(id, history.stack[history.index])
      }
      frames.current.get(id)?.forward()
    },
    [showInternal],
  )

  const openTab = useCallback(
    (url: string | null, activate = true) => {
      const target = url ? resolveTarget(url) : null
      if (target?.startsWith(EXTENSIONS_URL)) {
        onOpenSection('extensions')
        return null
      }
      const id = nextId.current++
      const tab = newTab(id, target)
      if (target && isInternal(target)) pages.current.set(id, { stack: [target], index: 0 })
      else if (target) targets.current.set(id, target)
      tabsRef.current = [...tabsRef.current, tab]
      setTabs((current) => [...current, tab])
      if (activate) selectTab(id)
      return id
    },
    [selectTab, onOpenSection],
  )

  const closeTab = useCallback(
    (id: number) => {
      const current = tabsRef.current
      const index = current.findIndex((tab) => tab.id === id)
      if (index < 0) return
      const rest = current.filter((tab) => tab.id !== id)
      if (rest.length === 0) return onClose()
      tabsRef.current = rest
      targets.current.delete(id)
      pages.current.delete(id)
      setTabs(rest)
      if (id === activeRef.current) selectTab(rest[Math.min(index, rest.length - 1)].id)
    },
    [onClose, selectTab],
  )

  useEffect(() => {
    if (launch.n === launched.current) return
    launched.current = launch.n
    if (launch.url) openTab(launch.url)
  }, [launch, openTab])

  useEffect(() => {
    if (visible && !active.url && !popup) addressRef.current?.focus()
  }, [visible, active.id, active.url, popup])

  useEffect(() => {
    if (!extensions) return
    const tabInfo = (tab: Tab, index: number) => ({
      id: tab.id,
      windowId: 1,
      index,
      url: tab.url ?? NEW_TAB_URL,
      title: tab.title ?? (tab.url ? hostOf(tab.url) : 'New Tab'),
      active: tab.id === activeRef.current,
      favIconUrl: tab.favicon ?? undefined,
      status: tab.loading ? ('loading' as const) : ('complete' as const),
    })
    const host: BrowserHost = {
      tabIdOf: (win) => {
        let top = win
        try {
          while (top.parent && top.parent !== top && top.parent !== window) top = top.parent
        } catch {
          return null
        }
        for (const [id, frame] of frames.current) if (frame.iframe.contentWindow === top) return id
        return null
      },
      tab: (id) => {
        const index = tabsRef.current.findIndex((tab) => tab.id === id)
        return index < 0 ? null : tabInfo(tabsRef.current[index], index)
      },
      tabs: () => tabsRef.current.map(tabInfo),
      activeTabId: () => activeRef.current,
      tabWindow: (id) => frames.current.get(id)?.iframe.contentWindow ?? null,
      createTab: (url, activate) => openTab(url, activate),
      navigate: (id, url) => {
        if (id === null) openTab(url)
        else navigateTab(id, url)
      },
      closeTab,
      reloadTab: (id) => frames.current.get(id)?.reload(),
      activateTab: selectTab,
      back: goBack,
      forward: goForward,
      openPopup: (extId, tabId) => {
        const anchor = anchorRef.current ?? rootRef.current?.querySelector('.exts')?.getBoundingClientRect()
        if (!anchor) return false
        setPopup({ extId, tabId, anchor })
        return true
      },
      closePopup: () => setPopup(null),
    }
    extensions.setHost(host)
    return () => extensions.setHost(null)
  }, [extensions, openTab, navigateTab, closeTab, selectTab, goBack, goForward])

  const known = useRef(new Set<number>())
  useEffect(() => {
    if (!extensions) return
    const ids = new Set(tabs.map((tab) => tab.id))
    for (const id of ids) if (!known.current.has(id)) extensions.sapphire.notifyTabCreated(id)
    for (const id of known.current) if (!ids.has(id)) extensions.sapphire.notifyTabRemoved(id)
    known.current = ids
  }, [extensions, tabs])

  useEffect(() => {
    extensions?.sapphire.notifyTabActivated(activeId)
  }, [extensions, activeId])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const frame = () => frames.current.get(active.id)

  const toggleRail = () => {
    setRailOpen((value) => {
      try {
        localStorage.setItem(RAIL_KEY, value ? 'closed' : 'open')
      } catch {}
      return !value
    })
  }

  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = (draft ?? (active.url ? displayUrl(active.url) : '')).trim()
    if (!query) return
    setDraft(null)
    addressRef.current?.blur()
    navigateTab(active.id, searchUrl(query))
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

  const fullscreen = (element: HTMLElement | null) => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void element?.requestFullscreen()
  }

  const closePopup = useCallback(() => setPopup(null), [])

  const activateExtension = (ext: InstalledExtensionSummary, anchor: HTMLElement) => {
    if (!extensions) return
    anchorRef.current = anchor.getBoundingClientRect()
    if (popup?.extId === ext.id) {
      setPopup(null)
      return
    }
    extensions.sapphire.clickAction(ext.id, active.id)
  }

  const openSection = (section: string) => {
    if (section === 'browser') openTab(null)
    else onOpenSection(section)
  }

  const tabTitle = (tab: Tab) => tab.title || (tab.url ? hostOf(displayUrl(tab.url)) : 'New Tab')
  const shownUrl = active.url ? displayUrl(active.url) : ''
  const activeTabId = active.id
  const setPageTitle = useCallback((title: string) => changeTab(activeTabId, { title }), [changeTab, activeTabId])
  const onNtp = active.url === null
  const internalUrl = active.url && isInternal(active.url) ? active.url : null

  useForwardPointer(ntpBackgroundRef, interactiveBackground && visible && onNtp, backgroundSrc, true)

  return (
    <div ref={rootRef} className={`browser ${railOpen ? 'browser--rail-open' : ''}`} hidden={!visible}>
      <header className="browser__bar">
        <button
          type="button"
          className="browser__button"
          onClick={toggleRail}
          aria-label={railOpen ? 'collapse tabs' : 'expand tabs'}
          aria-pressed={railOpen}
          title="Tabs"
        >
          <PanelIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={() => goBack(active.id)} aria-label="back">
          <BackIcon className="browser__icon" />
        </button>
        <button type="button" className="browser__button" onClick={() => goForward(active.id)} aria-label="forward">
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
          {isHttps(active.url) && draft === null ? (
            <LockIcon className="browser__address-icon" />
          ) : (
            <SearchIcon className="browser__address-icon" />
          )}
          <input
            ref={addressRef}
            value={draft ?? shownUrl}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            onBlur={() => setDraft(null)}
            placeholder="Search or type a URL"
            aria-label="address"
            autoComplete="off"
            spellCheck={false}
          />
        </form>

        <BrowserVpn />

        {extensions && (
          <ExtensionToolbar
            extensions={extensions}
            list={extensionList}
            onActivate={activateExtension}
            onOpenPage={(url) => openTab(url)}
          />
        )}

        <div className="browser__menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="browser__button"
            onClick={() => setMenuOpen((value) => !value)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="menu"
          >
            <MoreIcon className="browser__icon" />
          </button>
          {menuOpen && (
            <div className="browser__menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  openTab(null)
                }}
              >
                <PlusIcon className="browser__menu-icon" />
                New tab
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  openTab(EXTENSIONS_URL)
                }}
              >
                <PuzzleIcon className="browser__menu-icon" />
                Extensions
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  openTab(STORE_URL)
                }}
              >
                <GlobeIcon className="browser__menu-icon" />
                Web store
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  fullscreen(viewRef.current)
                }}
              >
                <FullscreenIcon className="browser__menu-icon" />
                Full screen page
              </button>
              <a
                role="menuitem"
                href={active.url && !internalUrl && !active.url.includes('.sapphire-extension.invalid') ? active.url : undefined}
                target="_blank"
                rel="noreferrer"
                aria-disabled={!active.url || !!internalUrl}
                onClick={() => setMenuOpen(false)}
              >
                <ExternalIcon className="browser__menu-icon" />
                Open without the proxy
              </a>
            </div>
          )}
        </div>

        <div className="browser__window">
          <button type="button" className="browser__window-button" onClick={onMinimize} aria-label="minimize" title="Minimize">
            <DashIcon className="browser__icon" />
          </button>
          <button
            type="button"
            className="browser__window-button"
            onClick={() => fullscreen(rootRef.current)}
            aria-label="maximize"
            title="Maximize"
          >
            <SquareIcon className="browser__icon" />
          </button>
          <button
            type="button"
            className="browser__window-button browser__window-button--close"
            onClick={onClose}
            aria-label="close browser"
            title="Close"
          >
            <CloseIcon className="browser__icon" />
          </button>
        </div>
      </header>

      <div className="browser__body">
        <nav className="browser__rail" aria-label="tabs">
          <ul className="browser__tab-list">
            {tabs.map((tab) => (
              <RailTab
                key={tab.id}
                tab={tab}
                active={tab.id === active.id}
                title={tabTitle(tab)}
                onSelect={() => selectTab(tab.id)}
                onClose={() => closeTab(tab.id)}
              />
            ))}
          </ul>
          <button type="button" className="browser__new-tab" onClick={() => openTab(null)} aria-label="new tab" title="New tab">
            <PlusIcon className="browser__icon" />
            <span className="rail-tab__title">New tab</span>
          </button>
        </nav>

        <div ref={viewRef} className="browser__view">
          {tabs.map((tab) => (
            <TabView
              key={tab.id}
              tab={tab}
              active={tab.id === active.id}
              engine={engine}
              frames={frames}
              targets={targets}
              onChange={pageChange}
            />
          ))}

          <div className="browser__ntp" hidden={!onNtp}>
            <iframe
              key={backgroundSrc}
              ref={ntpBackgroundRef}
              className="browser__ntp-background"
              src={backgroundSrc}
              title="background"
              tabIndex={-1}
              aria-hidden="true"
            />
            <div className="browser__ntp-shade" />
            <div className="browser__ntp-content">
              <Bookmarks onOpen={openSection} onNavigate={(url) => navigateTab(active.id, url)} />
            </div>
          </div>

          {internalUrl?.startsWith(STORE_URL) && (
            <WebStore
              extensions={extensions}
              url={internalUrl}
              installed={extensionList}
              onNavigate={(url) => navigateTab(active.id, url)}
              onOpenTab={(url) => openTab(url)}
              onTitle={setPageTitle}
            />
          )}

          {error && active.url && !internalUrl && (
            <div className="browser__error" role="alert">
              <p>couldn't start the proxy: {error}</p>
              <a href={active.url} target="_blank" rel="noreferrer">
                open {hostOf(active.url)} without it
              </a>
            </div>
          )}
        </div>
      </div>

      {extensions && popup && visible && (
        <ExtensionPopup key={popup.extId} extensions={extensions} popup={popup} onClose={closePopup} />
      )}
    </div>
  )
}

export default Browser
