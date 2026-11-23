import { useCallback, useEffect, useRef, useState } from 'react'
import { chatApi } from './chat-api'
import { usePlayer } from './music-player'
import Ai from './comps/ai'
import Admin from './comps/admin'
import Browser, { type BrowserLaunch } from './comps/browser'
import Chat from './comps/chat'
import ExtensionsPage from './comps/extensions-page'
import Games from './comps/games'
import Home from './comps/home'
import Music, { MiniPlayer } from './comps/music'
import Pet from './comps/pet'
import Profile from './comps/profile'
import Settings from './comps/settings'
import Sidebar from './comps/sidebar'
import Updates from './comps/updates'
import { useForwardPointer } from './forward-pointer'
import { useBackgroundSrc } from './background-src'
import { useSettings } from './settings-store'
import './App.css'

function App() {
  const { interactiveBackground } = useSettings()
  const backgroundSrc = useBackgroundSrc()
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState('home')
  const [launch, setLaunch] = useState<BrowserLaunch | null>(null)
  const [browserShown, setBrowserShown] = useState(false)

  const openBrowser = useCallback((url: string | null) => {
    setLaunch((previous) => ({ url, n: (previous?.n ?? 0) + 1 }))
    setBrowserShown(true)
  }, [])
  const minimizeBrowser = useCallback(() => setBrowserShown(false), [])
  const closeBrowser = useCallback(() => {
    setBrowserShown(false)
    setLaunch(null)
  }, [])
  const openSection = useCallback(
    (id: string) => {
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

  useForwardPointer(backgroundRef, interactiveBackground && !browserShown, backgroundSrc)

  return (
    <div className="app">
      <Sidebar active={browserShown ? 'browser' : section} onSelect={openSection} />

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
      <Updates />
      <Pet />
    </div>
  )
}

export default App
