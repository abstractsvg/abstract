import { useCallback, useEffect, useRef, useState } from 'react'
import { chatApi } from './chat-api'
import { usePlayer } from './music-player'
import Ai from './comps/ai'
import Admin from './comps/admin'
import AdNotice from './comps/ad-notice'
import Browser, { type BrowserLaunch } from './comps/browser'
import Chat from './comps/chat'
import ExtensionsPage from './comps/extensions-page'
import Games from './comps/games'
import Home from './comps/home'
import Music, { MiniPlayer } from './comps/music'
import Pet from './comps/pet'
import Profile from './comps/profile'
import RevRail from './comps/rev-rail'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import Updates from './comps/updates'
import { useForwardPointer } from './forward-pointer'
import { useBackgroundSrc } from './background-src'
import { ISOLATED_PAGE } from './proxy'
import { useSettings } from './settings-store'
import './App.css'

// The browser's isolated page (/?isolated#<url>, src/proxy.ts) shows only the browser: the rest of
// the app breaks under isolation, so leaving the browser is a full page load back to the app.
const isolatedSite = () => {
  try {
    return decodeURIComponent(location.hash.slice(1)) || null
  } catch {
    return null
  }
}
const ISOLATED_SITE = ISOLATED_PAGE ? isolatedSite() : null
const START_SECTION = new URLSearchParams(location.search).get('section') ?? 'home'
if (ISOLATED_PAGE && !ISOLATED_SITE) location.replace('/')
if (new URLSearchParams(location.search).has('section')) history.replaceState(null, '', '/')

const leaveIsolatedPage = (section: string) =>
  location.assign(section === 'home' ? '/' : `/?section=${encodeURIComponent(section)}`)

function App() {
  const [noticeOpen, setNoticeOpen] = useState(!ISOLATED_PAGE)
  const dismissNotice = useCallback(() => setNoticeOpen(false), [])
  const { interactiveBackground } = useSettings()
  const backgroundSrc = useBackgroundSrc()
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState(START_SECTION)
  const [launch, setLaunch] = useState<BrowserLaunch | null>(ISOLATED_SITE ? { url: ISOLATED_SITE, n: 1 } : null)
  const [browserShown, setBrowserShown] = useState(ISOLATED_SITE !== null)

  const openBrowser = useCallback((url: string | null) => {
    setLaunch((previous) => ({ url, n: (previous?.n ?? 0) + 1 }))
    setBrowserShown(true)
  }, [])
  const minimizeBrowser = useCallback(() => (ISOLATED_PAGE ? leaveIsolatedPage(section) : setBrowserShown(false)), [section])
  const closeBrowser = useCallback(() => {
    if (ISOLATED_PAGE) return leaveIsolatedPage(section)
    setBrowserShown(false)
    setLaunch(null)
  }, [section])
  const openSection = useCallback(
    (id: string) => {
      if (ISOLATED_PAGE) return id === 'browser' ? undefined : leaveIsolatedPage(id)
      if (id === 'browser') return openBrowser(null)
      setSection(id)
      setBrowserShown(false)
    },
    [openBrowser],
  )

  const player = usePlayer()
  const track = player.queue[player.index] ?? null
  let activity = 'online'
  let detail = ''
  if (browserShown) activity = 'browsing'
  else if (section === 'games') activity = 'games'
  else if (section === 'ai') activity = 'ai'
  else if (section === 'chat') activity = 'chat'
  else if (section === 'music') activity = 'music'
  if (player.playing && track) {
    activity = section === 'music' ? 'music' : 'listening'
    detail = track.artist ? `${track.title} — ${track.artist}` : track.title
  }

  const [canReport, setCanReport] = useState(false)
  useEffect(() => {
    chatApi.me().then(({ profile }) => setCanReport(Boolean(profile))).catch(() => {})
  }, [])
  useEffect(() => {
    if (!canReport) return
    const report = () => chatApi.presence(activity, detail).catch(() => {})
    report()
    const timer = window.setInterval(report, 30_000)
    return () => window.clearInterval(timer)
  }, [canReport, activity, detail])

  useForwardPointer(backgroundRef, interactiveBackground && !browserShown && !noticeOpen, backgroundSrc)

  return (
    <div className="app">
      <Sidebar active={browserShown ? 'browser' : section} onSelect={openSection} />

      {!ISOLATED_PAGE && (
        <>
          <iframe
            key={backgroundSrc}
            ref={backgroundRef}
            className="app_background"
            src={backgroundSrc}
            title="background"
            tabIndex={-1}
            aria-hidden="true"
            hidden={browserShown}
          />
          <div className="app_dim" />

          {section === 'settings' && <Settings />}
          {section === 'admin' && <Admin />}
          {section === 'games' && <Games />}
          {section === 'ai' && <Ai onNavigate={openBrowser} />}
          {section === 'chat' && <Chat onNavigate={openBrowser} onOpenProfile={() => setSection('profile')} />}
          {section === 'profile' && <Profile />}
          {section === 'music' && <Music />}
          {section === 'extensions' && <ExtensionsPage onOpenInBrowser={openBrowser} />}
          {!['settings', 'admin', 'games', 'ai', 'chat', 'profile', 'music', 'extensions'].includes(section) && (
            <Home onOpen={openSection} onNavigate={openBrowser} />
          )}
        </>
      )}

      {launch && (
        <Browser
          launch={launch}
          visible={browserShown}
          onMinimize={minimizeBrowser}
          onClose={closeBrowser}
          onOpenSection={openSection}
        />
      )}
      {section !== 'music' && <MiniPlayer onOpen={() => openSection('music')} />}
      {!ISOLATED_PAGE && <RevRail enabled={!noticeOpen} />}
      {noticeOpen ? <AdNotice onDismiss={dismissNotice} /> : <Updates />}
      <Pet />
    </div>
  )
}

export default App
