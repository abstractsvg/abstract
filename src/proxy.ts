import { BareMuxConnection } from '@mercuryworkshop/bare-mux'
import type { UrlChangeEvent } from '@mercuryworkshop/scramjet'
import { getSettings, onSettingsChange, SEARCH_ENGINES, type Settings } from './settings-store'

const sameOrigin = (path: string) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`

// The relay gate key, set at build time (VITE_WISP_KEY in .env.local, never committed). The front
// proxy only lets /wisp/<key>/ and /mwisp/<key>/<loc>/ upgrade; unset (local dev) means unkeyed.
const WISP_KEY: string = (import.meta.env.VITE_WISP_KEY ?? '').trim()
const keyed = (segment: string) => `/${segment}/${WISP_KEY ? `${encodeURIComponent(WISP_KEY)}/` : ''}`

export const DEFAULT_WISP_URL: string = import.meta.env.VITE_WISP_URL || sameOrigin(keyed('wisp'))

const wispUrl = () => {
  const settings = getSettings()
  if (settings.wispServer) return settings.wispServer
  if (!settings.mullvad) return sameOrigin(keyed('wisp'))
  if (settings.mullvadLocation && settings.mullvadLocation !== 'auto') {
    return sameOrigin(`${keyed('mwisp')}${encodeURIComponent(settings.mullvadLocation)}/`)
  }
  return DEFAULT_WISP_URL
}

export type ProxyFrame = {
  iframe: HTMLIFrameElement
  go: (url: string) => void
  back: () => void
  forward: () => void
  reload: () => void
}

export type ProxyEngine = {
  route: (url: string) => Promise<string>
  createFrame: (onUrl: (url: string) => void) => ProxyFrame
}

export function searchUrl(query: string) {
  if (/^https?:\/\//i.test(query)) return query
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(query)) return `https://${query}`
  return SEARCH_ENGINES[getSettings().searchEngine].url + encodeURIComponent(query)
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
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

function whenWispChanges(apply: (url: string) => void) {
  let current = wispUrl()
  onSettingsChange(() => {
    if (wispUrl() === current) return
    current = wispUrl()
    apply(current)
  })
}

async function startScramjet(): Promise<ProxyEngine> {
  requireServiceWorker()
  await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  await loadScript('/scram/scramjet.all.js')

  const { ScramjetController } = $scramjetLoadController()
  const scramjet = new ScramjetController({
    files: {
      wasm: '/scram/scramjet.wasm.wasm',
      all: '/scram/scramjet.all.js',
      sync: '/scram/scramjet.sync.js',
    },
  })
  await scramjet.init()

  const connection = new BareMuxConnection('/baremux/worker.js')
  const connectWisp = (wisp: string) =>
    connection.setTransport('/libcurl/index.mjs', [{ websocket: wisp }])
  await connectWisp(wispUrl())
  whenWispChanges((wisp) => connectWisp(wisp).catch(console.error))

  return {
    route: async (url) => scramjet.encodeUrl(url),
    createFrame(onUrl) {
      const frame = scramjet.createFrame()
      frame.addEventListener('urlchange', (event: UrlChangeEvent) => onUrl(event.url))
      return {
        iframe: frame.frame,
        go: (url) => frame.go(url),
        back: () => frame.back(),
        forward: () => frame.forward(),
        reload: () => frame.reload(),
      }
    },
  }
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
    route: (url) => controller.route(url),
    createFrame(onUrl) {
      const frame = controller.createFrame()
      frame.addEventListener('navigate', (event) => {
        onUrl((event as CustomEvent<{ url: string }>).detail.url)
      })
      return {
        iframe: frame.element,
        go: (url) => void frame.go(url).catch(console.error),
        back: () => void frame.back().catch(console.error),
        forward: () => void frame.forward().catch(console.error),
        reload: () => void frame.reload().catch(console.error),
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
