import { useEffect, useRef, useState } from 'react'
import { chatApi } from './chat-api'
import { usePlayer } from './music-player'
import Ai from './comps/ai'
import Admin from './comps/admin'
import Browser from './comps/browser'
import Chat from './comps/chat'
import Games from './comps/games'
import Home from './comps/home'
import Music, { MiniPlayer } from './comps/music'
import Pet from './comps/pet'
import Profile from './comps/profile'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import Updates from './comps/updates'
import { useForwardPointer } from './forward-pointer'
import { ISOLATED_PAGE } from './proxy'
import { THEMES, useSettings } from './settings-store'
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
  const { background, reduceMotion, interactiveBackground, tintBackground, theme } = useSettings()
  const backgroundParams = new URLSearchParams({ bg: background })
  if (tintBackground) backgroundParams.set('accent', THEMES[theme].color)
  if (reduceMotion) backgroundParams.set('still', '')
  const backgroundSrc = `/background.html?${backgroundParams}`
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState(START_SECTION)
  const [site, setSite] = useState<string | null>(ISOLATED_SITE)

  const player = usePlayer()
  const track = player.queue[player.index] ?? null
  let activity = 'online'
  let detail = ''
  if (site) activity = 'browsing'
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

  useForwardPointer(backgroundRef, interactiveBackground && site === null, backgroundSrc)

  const select = (id: string) => {
    if (ISOLATED_PAGE) return leaveIsolatedPage(id)
    setSection(id)
    setSite(null)
  }
  const closeSite = () => (ISOLATED_PAGE ? leaveIsolatedPage(section) : setSite(null))

  return (
    <div className="app">
      <Sidebar active={section} onSelect={select} />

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
            hidden={site !== null}
          />
          <div className="app_dim" />

          {section === 'settings' && <Settings />}
          {section === 'admin' && <Admin />}
          {section === 'games' && <Games />}
          {section === 'ai' && <Ai onNavigate={setSite} />}
          {section === 'chat' && <Chat onNavigate={setSite} onOpenProfile={() => setSection('profile')} />}
          {section === 'profile' && <Profile />}
          {section === 'music' && <Music />}
          {!['settings', 'admin', 'games', 'ai', 'chat', 'profile', 'music'].includes(section) && (
            <Home onOpen={setSection} onNavigate={setSite} />
          )}
        </>
      )}

      {site && <Browser key={site} url={site} onClose={closeSite} />}
      {section !== 'music' && <MiniPlayer onOpen={() => select('music')} />}
      <Updates />
      <Pet />
    </div>
  )
}

export default App
