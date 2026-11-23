import type { InstalledExtensionSummary, Sapphire, TabInfo } from '@x8r/sapphire'
import { getSettings, onSettingsChange, SEARCH_ENGINES, type Settings } from './settings-store'

const sameOrigin = (path: string) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`

// The relay gate key, set at build time (VITE_WISP_KEY in .env.local, never committed). The front
// proxy only lets /wisp/<key>/ and /mwisp/<key>/<loc>/ upgrade; unset (local dev) means unkeyed.
const WISP_KEY: string = (import.meta.env.VITE_WISP_KEY ?? '').trim()
const keyed = (segment: string) => `/${segment}/${WISP_KEY ? `${encodeURIComponent(WISP_KEY)}/` : ''}`

export const DEFAULT_WISP_URL: string = import.meta.env.VITE_WISP_URL || sameOrigin(keyed('wisp'))

export const wispUrl = () => {
  const settings = getSettings()
  if (settings.wispServer) return settings.wispServer
  if (!settings.mullvad) return sameOrigin(keyed('wisp'))
  if (settings.mullvadLocation && settings.mullvadLocation !== 'auto') {
    return sameOrigin(`${keyed('mwisp')}${encodeURIComponent(settings.mullvadLocation)}/`)
  }
  return DEFAULT_WISP_URL
}

export type PageChange = { url?: string; title?: string; favicon?: string | null }

export type ProxyFrame = {
  iframe: HTMLIFrameElement
  go: (url: string) => void
  back: () => void
  forward: () => void
  reload: () => void
  destroy: () => void
}

export type BrowserHost = {
  tabIdOf: (win: Window) => number | null
  tab: (id: number) => TabInfo | null
  tabs: () => TabInfo[]
  activeTabId: () => number | null
  tabWindow: (id: number) => Window | null
  createTab: (url: string, active: boolean) => number | null
  navigate: (id: number | null, url: string) => void
  closeTab: (id: number) => void
  reloadTab: (id: number) => void
  activateTab: (id: number) => void
  back: (id: number) => void
  forward: (id: number) => void
  openPopup: (extId: string, tabId: number | null) => boolean
  closePopup: (extId: string) => void
}

export type Extensions = {
  sapphire: Sapphire
  setHost: (host: BrowserHost | null) => void
  list: (tabId: number | null) => InstalledExtensionSummary[]
  displayUrl: (url: string) => string
  resolveUrl: (url: string) => string
  installFromStore: (id: string) => Promise<string>
  installFile: (file: File) => Promise<string>
  uninstall: (id: string) => Promise<void>
  fetchText: (url: string) => Promise<string>
}

export type ProxyEngine = {
  createFrame: (tabId: number, onChange: (change: PageChange) => void) => ProxyFrame
  extensions: Extensions | null
}

export type { InstalledExtensionSummary }

// The browser's cross-origin isolated page (server/index.ts). A proxied site that sends COOP
// same-origin and COEP (Blockshooter, for SharedArrayBuffer) works only in an isolated page, and
// isolation would break the rest of the app (hCaptcha, game frames, ads), so the app is not
// isolated until a tab loads such a site (src/scramjet-engine.ts). Then it reopens the browser
// here, a full page load, and leaves it the same way (App.tsx). On this page Scramjet sets COOP and
// COEP on the proxied documents and workers itself. STomp handles the headers on its own, so it
// does not trigger the reopen, but sites that need isolation work on it from this page.
export const ISOLATED_PAGE = new URLSearchParams(location.search).has('isolated')

export const isolatedPageUrl = (url: string) => `/?isolated#${encodeURIComponent(url)}`

export function reopenIsolated(url: string) {
  if (ISOLATED_PAGE || globalThis.crossOriginIsolated) return
  location.assign(isolatedPageUrl(url))
}

export function searchUrl(query: string) {
  if (/^(https?|chrome-extension|abstract):\/\//i.test(query)) return query
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(query)) return `https://${query}`
  return SEARCH_ENGINES[getSettings().searchEngine].url + encodeURIComponent(query)
}

export function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve()
    const script = document.createElement('script')
    script.src = src
    script.dataset.src = src
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`couldn't load ${src}`))
    document.head.append(script)
  })
}

function requireServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('the proxy only runs over https (or on localhost)')
  }
}

export function whenWispChanges(apply: (url: string) => void) {
  let current = wispUrl()
  onSettingsChange(() => {
    if (wispUrl() === current) return
    current = wispUrl()
    apply(current)
  })
}

export function faviconOf(doc: Document, pageUrl: string) {
  try {
    const link = doc.querySelector<HTMLLinkElement>('link[rel~="icon"]')
    return link?.href || new URL('/favicon.ico', pageUrl).href
  } catch {
    return null
  }
}

async function currentServiceWorker(path: string) {
  const registration = await navigator.serviceWorker.register(path)
  await registration.update().catch(() => {})
  const next = registration.installing ?? registration.waiting
  if (next) {
    await new Promise<void>((resolve) => {
      const settle = () => (next.state === 'activated' || next.state === 'redundant') && resolve()
      next.addEventListener('statechange', settle)
      settle()
    })
  }
  const ready = await navigator.serviceWorker.ready
  if (!ready.active) throw new Error('the proxy service worker did not start')
  return ready.active
}

async function startScramjet(): Promise<ProxyEngine> {
  requireServiceWorker()
  const worker = await currentServiceWorker('/sw.js')
  await loadScript('/scram/scramjet.js')
  await loadScript('/controller/controller.api.js')
  const { startScramjetEngine } = await import('./scramjet-engine')
  return startScramjetEngine(worker)
}

async function startPowerMouse(): Promise<ProxyEngine> {
  requireServiceWorker()
  const { StompController } = await import('@sysce/stomp')
  const registration = await StompController.register('/stomp/')

  const transport = (wisp: string) => ({ module: '/epoxy/index.mjs', options: [{ wisp }] })
  const controller = new StompController({
    serviceworker: registration,
    transport: transport(wispUrl()),
    directory: '/stomp/',
    codec: 'xor',
  })
  await controller.wait()
  whenWispChanges((wisp) => controller.setTransport(transport(wisp)).catch(console.error))

  return {
    extensions: null,
    createFrame(_tabId, onChange) {
      const frame = controller.createFrame()
      const iframe = frame.element
      frame.addEventListener('navigate', (event) => {
        const url = (event as CustomEvent<{ url: string }>).detail.url
        onChange({ url })
        void controller.route(new URL('/favicon.ico', url).href).then((favicon) => onChange({ favicon }), () => {})
      })
      iframe.addEventListener('load', () => {
        try {
          const title = iframe.contentDocument?.title
          if (title) onChange({ title })
        } catch {
          return
        }
      })
      return {
        iframe,
        go: (url) => void frame.go(url).catch(console.error),
        back: () => void frame.back().catch(console.error),
        forward: () => void frame.forward().catch(console.error),
        reload: () => void frame.reload().catch(console.error),
        destroy: () => {},
      }
    },
  }
}

const STARTERS: Record<Settings['proxy'], () => Promise<ProxyEngine>> = {
  scramjet: startScramjet,
  powermouse: startPowerMouse,
}

const engines: Partial<Record<Settings['proxy'], Promise<ProxyEngine>>> = {}

export function startProxy() {
  const name = getSettings().proxy
  engines[name] ??= STARTERS[name]().catch((error: unknown) => {
    delete engines[name]
    throw error
  })
  return engines[name]
}
