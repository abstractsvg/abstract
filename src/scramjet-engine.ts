import EpoxyTransport from '@mercuryworkshop/epoxy-transport'
import { rewriteUrl } from '@mercuryworkshop/scramjet'
import { Controller, ManagedPlugin, type Frame } from '@mercuryworkshop/scramjet-controller'
import type { ProxyTransport, RawHeaders } from '@mercuryworkshop/proxy-transports'
import { Sapphire, type SapphireHostBindings } from '@x8r/sapphire'
import {
  faviconOf,
  reopenIsolated,
  whenWispChanges,
  wispUrl,
  type BrowserHost,
  type Extensions,
  type PageChange,
  type ProxyEngine,
} from './proxy'

export const DEFAULT_EXTENSIONS = [
  { id: 'ddkjiahejlhfcafbddmgiahcphecmpfh', name: 'uBlock Origin Lite' },
  { id: 'jplgfhpmjnbigmhklmmbgecoobifkmpa', name: 'Proton VPN' },
  { id: 'cbghhgpcnddeihccjmnadmkaejncjndb', name: 'Vencord Web' },
]

const PREINSTALLED_KEY = 'abstract:extensions:preinstalled'

async function epoxyTransport(wisp: string) {
  const transport = new EpoxyTransport({ wisp })
  await transport.init()
  return transport
}

class PageWatch extends ManagedPlugin {
  onChange: (change: PageChange) => void

  constructor(onChange: (change: PageChange) => void) {
    super('abstract-page-watch', [])
    this.onChange = onChange
  }

  install(frame: Frame) {
    super.install(frame)
    this.tap(frame.hooks.init.post, ({ window: page, client, isTopLevel }) => {
      if (!isTopLevel) return
      const doc = page.document
      const current = () => {
        try {
          return String(client.url)
        } catch {
          return null
        }
      }
      const stillHere = () => {
        try {
          return page.document === doc
        } catch {
          return false
        }
      }
      const reportUrl = () => {
        const url = current()
        if (url && stillHere()) this.onChange({ url })
      }
      const reportTitle = () => {
        if (stillHere() && doc.title) this.onChange({ title: doc.title })
      }
      reportUrl()
      try {
        const Observer = (page as Window & typeof globalThis).MutationObserver
        new Observer(reportTitle).observe(doc, { subtree: true, childList: true, characterData: true })
      } catch {
        return
      }
      page.addEventListener('load', () => {
        reportTitle()
        const url = current()
        const icon = url && !url.includes('.sapphire-extension.invalid') ? faviconOf(doc, url) : null
        if (!icon) return this.onChange({ favicon: null })
        this.onChange({ favicon: new URL(icon).origin === location.origin ? icon : routeFor(frame, icon) })
      })
      page.addEventListener('popstate', reportUrl)
      page.addEventListener('hashchange', reportUrl)
      const history = page.history
      for (const method of ['pushState', 'replaceState'] as const) {
        const original = history[method]
        history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
          const result = original.apply(this, args)
          queueMicrotask(reportUrl)
          return result
        }
      }
    })
  }
}

// Sites that asked for cross-origin isolation: a document whose upstream response sends COOP
// same-origin and COEP require-corp or credentialless. Scramjet strips those headers, so they are
// read from the raw response in preresponse. When such a site becomes a tab's top-level page, the
// app reopens the browser as its isolated page (reopenIsolated, src/proxy.ts); a frame nested in
// another site does not, since only the tab's own page decides isolation.
const wantsIsolation = new Set<string>()

type RawResponse = { rawHeaders?: RawHeaders }
type PreresponseContext = { request: { rawDestination?: string }; parsed: { url: URL } }

class IsolationWatch extends ManagedPlugin {
  constructor() {
    super('abstract-isolation-watch', [])
  }

  install(frame: Frame) {
    super.install(frame)
    if (globalThis.crossOriginIsolated) return
    const hooks = frame.hooks.fetch as unknown as { preresponse: Parameters<ManagedPlugin['tap']>[0] }
    this.tap(hooks.preresponse, (context: unknown, props: unknown) => {
      const { request, parsed } = context as PreresponseContext
      if (request.rawDestination !== 'document' && request.rawDestination !== 'iframe') return
      const headers = (props as { response?: RawResponse }).response?.rawHeaders ?? []
      const opener = (headerValue(headers, 'cross-origin-opener-policy') ?? '').trim().toLowerCase()
      const embedder = (headerValue(headers, 'cross-origin-embedder-policy') ?? '').trim().toLowerCase()
      if (opener.startsWith('same-origin') && /^(require-corp|credentialless)\b/.test(embedder)) {
        wantsIsolation.add(parsed.url.href)
      }
    })
    this.tap(frame.hooks.init.post, ({ client, isTopLevel }) => {
      if (!isTopLevel) return
      let url: string
      try {
        url = String(client.url)
      } catch {
        return
      }
      if (wantsIsolation.has(url)) reopenIsolated(url)
    })
  }
}

function routeFor(frame: Frame, url: string) {
  const here = new URL(location.href)
  return rewriteUrl(url, frame.context, { origin: here, base: here } as unknown as Parameters<typeof rewriteUrl>[2])
}

function headerValue(headers: RawHeaders, name: string) {
  return headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? null
}

const REQUEST_HEADERS: RawHeaders = [
  ['user-agent', navigator.userAgent],
  ['accept-language', 'en-US,en;q=0.9'],
]

async function download(transport: ProxyTransport, url: string, hops = 0): Promise<ArrayBuffer> {
  const response = await transport.request(new URL(url), 'GET', null, REQUEST_HEADERS, undefined)
  const headers = (Array.isArray(response.headers) ? response.headers : Object.entries(response.headers).flatMap(
    ([key, values]) => (Array.isArray(values) ? values : [values]).map((value) => [key, String(value)] as [string, string]),
  )) as RawHeaders
  if (response.status >= 300 && response.status < 400) {
    const location = headerValue(headers, 'location')
    if (!location || hops >= 5) throw new Error(`bad redirect from ${url}`)
    return download(transport, new URL(location, url).href, hops + 1)
  }
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`)
  return new Response(response.body as BodyInit).arrayBuffer()
}

function webStoreUrl(id: string) {
  const chrome = /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '142.0.0.0'
  return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chrome}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`
}

function readPreinstalled(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PREINSTALLED_KEY) ?? '{}')
    return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {}
  } catch {
    return {}
  }
}

async function preinstall(sapphire: Sapphire, controller: Controller) {
  const done = readPreinstalled()
  for (const { id, name } of DEFAULT_EXTENSIONS) {
    if (done[id] || sapphire.registry.get(id)) continue
    try {
      const crx = await download(controller.transport, webStoreUrl(id))
      done[id] = await sapphire.installExtension(crx, `${id}.crx`)
    } catch (error) {
      console.error(`couldn't install ${name}`, error)
      continue
    }
    try {
      localStorage.setItem(PREINSTALLED_KEY, JSON.stringify(done))
    } catch {}
  }
}

export async function startScramjetEngine(serviceworker: ServiceWorker): Promise<ProxyEngine> {
  const controller = new Controller({
    serviceworker,
    transport: await epoxyTransport(wispUrl()),
    config: {
      scramjetPath: '/scram/scramjet.js',
      wasmPath: '/scram/scramjet.wasm',
      injectPath: '/controller/controller.inject.js',
    },
  })
  await controller.wait()
  whenWispChanges((wisp) => {
    epoxyTransport(wisp).then((transport) => controller.setTransport(transport), console.error)
  })

  let host: BrowserHost | null = null
  const bindings: SapphireHostBindings = {
    getTabId: (win) => host?.tabIdOf(win) ?? null,
    getTab: (id) => host?.tab(id) ?? null,
    getAllTabs: () => host?.tabs() ?? [],
    getActiveTabId: () => host?.activeTabId() ?? null,
    getTabWindow: (id) => host?.tabWindow(id) ?? null,
    navigateTab: (id, url) => host?.navigate(id, url),
    createTab: (url, { active }) => host?.createTab(url, active) ?? null,
    closeTab: (id) => host?.closeTab(id),
    reloadTab: (id) => host?.reloadTab(id),
    activateTab: (id) => host?.activateTab(id),
    goBack: (id) => host?.back(id),
    goForward: (id) => host?.forward(id),
    openPopup: (extId, tabId) => host?.openPopup(extId, tabId) ?? false,
    closePopup: (extId) => host?.closePopup(extId),
  }
  const sapphire = new Sapphire({ host: bindings, controller })
  await sapphire.init()
  void preinstall(sapphire, controller)

  const extensions: Extensions = {
    sapphire,
    setHost: (next) => {
      host = next
    },
    list: (tabId) => sapphire.getInstalledExtensions(tabId),
    displayUrl: (url) => sapphire.displayUrl(url),
    resolveUrl: (url) => sapphire.resolveUrl(url),
    installFromStore: async (id) => sapphire.installExtension(await download(controller.transport, webStoreUrl(id)), `${id}.crx`),
    installFile: async (file) => sapphire.installExtension(await file.arrayBuffer(), file.name),
    uninstall: (id) => sapphire.uninstallExtension(id),
    fetchText: async (url) => new TextDecoder().decode(await download(controller.transport, url)),
  }

  return {
    extensions,
    createFrame(tabId, onChange) {
      const iframe = document.createElement('iframe')
      const frame = controller.createFrame(iframe, {
        plugins: [sapphire.createPlugin(tabId), new PageWatch(onChange), new IsolationWatch()],
      })
      return {
        iframe,
        go: (url) => frame.go(sapphire.resolveUrl(url)),
        back: () => frame.back(),
        forward: () => frame.forward(),
        reload: () => frame.reload(),
        destroy: () => {
          const index = controller.frames.indexOf(frame)
          if (index > -1) controller.frames.splice(index, 1)
        },
      }
    },
  }
}
