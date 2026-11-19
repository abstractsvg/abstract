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
import { THEMES, useSettings } from './settings-store'
import './App.css'

function App() {
  const { background, reduceMotion, interactiveBackground, tintBackground, theme } = useSettings()
  const backgroundParams = new URLSearchParams({ bg: background })
  if (tintBackground) backgroundParams.set('accent', THEMES[theme].color)
  if (reduceMotion) backgroundParams.set('still', '')
  const backgroundSrc = `/background.html?${backgroundParams}`
  const backgroundRef = useRef<HTMLIFrameElement>(null)
  const [section, setSection] = useState('home')
  const [site, setSite] = useState<string | null>(null)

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
    setSection(id)
    setSite(null)
  }

  return (
    <div className="app">
      <Sidebar active={section} onSelect={select} />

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

      {site && <Browser key={site} url={site} onClose={() => setSite(null)} />}
      {section !== 'music' && <MiniPlayer onOpen={() => select('music')} />}
      <Updates />
      <Pet />
    </div>
  )
}

export default App
