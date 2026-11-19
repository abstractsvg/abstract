import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BACKGROUNDS, backgroundName } from '../backgrounds'
import { DEFAULT_WISP_URL } from '../proxy'
import {
  clearAllData,
  DIM_LEVELS,
  FONTS,
  isWispUrl,
  PROXIES,
  SEARCH_ENGINES,
  THEMES,
  updateSettings,
  useSettings,
  type Settings as SettingsValues,
} from '../settings-store'
import { CheckIcon, ChevronDownIcon, LinkIcon, SearchIcon } from './icons'
import './settings.css'

const CREDITS = [
  { name: 'Scramjet', role: 'Web proxy, by Mercury Workshop', href: 'https://github.com/MercuryWorkshop/scramjet' },
  { name: 'Stomp', role: 'Second proxy engine (PowerMouse), by sysce', href: 'https://github.com/Fracital/powerMouse' },
  { name: 'wisp-js', role: 'Wisp server, by Mercury Workshop', href: 'https://github.com/MercuryWorkshop/wisp-js' },
  { name: 'bare-mux, libcurl.js and epoxy', role: 'Proxy transports, by Mercury Workshop', href: 'https://github.com/MercuryWorkshop' },
  { name: 'React Bits', role: 'Backgrounds, by David Haz', href: 'https://reactbits.dev' },
  { name: 'three.js and OGL', role: 'WebGL behind the backgrounds', href: 'https://threejs.org' },
  { name: 'GmShelf', role: 'Game collections', href: 'https://github.com/gmshelf' },
  { name: 'oneko.js', role: 'Pixel cat cursor pet, by adryd (MIT)', href: 'https://github.com/adryd325/oneko.js' },
  { name: 'Twemoji', role: 'Chat emoji, by Twitter (CC-BY 4.0)', href: 'https://github.com/jdecked/twemoji' },
  { name: 'Emojibase', role: 'Emoji names and shortcodes for the emoji picker', href: 'https://emojibase.dev' },
  { name: 'x8rr/music', role: 'Music server (search, albums, artists, audio)', href: 'https://github.com/x8rr/music' },
  { name: 'LRCLIB', role: 'Synced song lyrics', href: 'https://lrclib.net' },
  { name: 'api.navy', role: 'AI models behind the AI page', href: 'https://api.navy' },
  { name: 'Lucide', role: 'Icons', href: 'https://lucide.dev' },
  { name: 'Simple Icons', role: 'Brand icons', href: 'https://simpleicons.org' },
  { name: 'Lexend, Inter and JetBrains Mono', role: 'Fonts, from Google Fonts', href: 'https://fonts.google.com' },
  { name: 'React, Vite and Node.js', role: 'What abstract is built on', href: 'https://react.dev' },
]

function Row({ title, subtext, children }: { title: string; subtext: string; children: ReactNode }) {
  return (
    <div className="settings__row">
      <div className="settings__row-text">
        <div className="settings__row-title">{title}</div>
        <div className="settings__row-subtext">{subtext}</div>
      </div>
      <div className="settings__row-control">{children}</div>
    </div>
  )
}

const optionsOf = <T extends string>(map: Record<T, { name: string }>) =>
  (Object.keys(map) as T[]).map((value) => ({ value, label: map[value].name }))

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`toggle ${on ? 'toggle--on' : ''}`}
      onClick={() => onChange(!on)}
    >
      <span className="toggle__thumb" />
    </button>
  )
}

function ThemeSwatches({ value }: { value: SettingsValues['theme'] }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Theme color">
      {(Object.keys(THEMES) as SettingsValues['theme'][]).map((theme) => (
        <button
          key={theme}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={THEMES[theme].name}
          title={THEMES[theme].name}
          className={`swatch ${theme === value ? 'swatch--selected' : ''}`}
          style={{ background: THEMES[theme].color }}
          onClick={() => updateSettings({ theme })}
        />
      ))}
    </div>
  )
}

type SelectProps<T extends string> = {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}

function Select<T extends string>({ label, value, options, onChange }: SelectProps<T>) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={ref} className={`select ${open ? 'select--open' : ''}`}>
      <button
        type="button"
        className="select__trigger"
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
      >
        <span className="select__label">{options.find((option) => option.value === value)?.label}</span>
        <ChevronDownIcon className="select__chevron" />
      </button>
      <ul className="select__menu" role="listbox" aria-label={label} inert={!open}>
        {options.map((option) => (
          <li key={option.value} role="option" aria-selected={option.value === value}>
            <button
              type="button"
              className="select__option"
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
            >
              {option.label}
              {option.value === value && <CheckIcon className="select__check" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function BackgroundPicker({ value }: { value: string }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const shown = BACKGROUNDS.filter((id) =>
    backgroundName(id).toLowerCase().includes(filter.trim().toLowerCase()),
  )

  return (
    <>
      <Row
        title="Background"
        subtext={`The animated scene behind every page. ${BACKGROUNDS.length} to pick from, and none of them follow your cursor.`}
      >
        <button
          type="button"
          className={`select__trigger ${open ? 'select__trigger--open' : ''}`}
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="background-picker"
        >
          <span className="select__label">{backgroundName(value)}</span>
          <ChevronDownIcon className="select__chevron" />
        </button>
      </Row>

      <div id="background-picker" className={`picker ${open ? 'picker--open' : ''}`} inert={!open}>
        <div className="picker__inner">
          <label className="field">
            <SearchIcon className="field__icon" />
            <input
              className="field__input"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Find a background"
              aria-label="Find a background"
            />
          </label>
          <div className="picker__grid" role="listbox" aria-label="Backgrounds">
            {shown.map((id) => (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={id === value}
                className={`picker__option ${id === value ? 'picker__option--selected' : ''}`}
                onClick={() => updateSettings({ background: id })}
              >
                {backgroundName(id)}
                {id === value && <CheckIcon className="picker__check" />}
              </button>
            ))}
            {shown.length === 0 && <p className="picker__empty">No backgrounds match “{filter}”</p>}
          </div>
        </div>
      </div>
    </>
  )
}

type LocationOption = { value: string; label: string }
const AUTO_LOCATION: LocationOption = { value: 'auto', label: 'Automatic (fastest)' }

function MullvadControls({ on, location }: { on: boolean; location: string }) {
  const [options, setOptions] = useState<LocationOption[]>([AUTO_LOCATION])

  useEffect(() => {
    if (!on) return
    let alive = true
    fetch('/api/mullvad/locations')
      .then((response) => response.json())
      .then((data: { locations?: { code: string; country: string; city: string }[] }) => {
        if (!alive || !Array.isArray(data.locations)) return
        setOptions([
          AUTO_LOCATION,
          ...data.locations.map((item) => ({ value: item.code, label: `${item.country} — ${item.city}` })),
        ])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [on])

  return (
    <>
      <Row
        title="Mullvad VPN"
        subtext="Route browsing through Mullvad so sites see a VPN IP, not the server's."
      >
        <Toggle label="Mullvad VPN" on={on} onChange={(mullvad) => updateSettings({ mullvad })} />
      </Row>
      {on && (
        <Row title="Location" subtext="Where your browsing exits. Automatic picks a fast nearby relay.">
          <Select
            label="Location"
            value={location}
            options={options}
            onChange={(mullvadLocation) => updateSettings({ mullvadLocation })}
          />
        </Row>
      )}
    </>
  )
}

function WispServerField({ value }: { value: string }) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')

  const save = () => {
    const url = draft.trim()
    if (url && !isWispUrl(url)) {
      setError('Use a ws:// or wss:// address')
      return
    }
    setError('')
    setDraft(url)
    if (url !== value) updateSettings({ wispServer: url })
  }

  return (
    <div className="wisp">
      <label className="field wisp__field">
        <LinkIcon className="field__icon" />
        <input
          className="field__input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          placeholder={DEFAULT_WISP_URL}
          aria-label="Wisp server"
          aria-invalid={error !== ''}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {error && (
        <p className="wisp__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function ClearDataButton() {
  const [armed, setArmed] = useState(false)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    if (!armed) return
    const timer = window.setTimeout(() => setArmed(false), 4000)
    return () => window.clearTimeout(timer)
  }, [armed])

  const click = async () => {
    if (!armed) {
      setArmed(true)
      return
    }
    setClearing(true)
    await clearAllData()
    location.reload()
  }

  return (
    <button
      type="button"
      className={`settings__danger ${armed ? 'settings__danger--armed' : ''}`}
      onClick={click}
      disabled={clearing}
    >
      {clearing ? 'Clearing…' : armed ? 'Click again to confirm' : 'Clear all data'}
    </button>
  )
}

function Settings() {
  const settings = useSettings()
  const [creditsOpen, setCreditsOpen] = useState(false)

  return (
    <main className="settings">
      <div className="settings__list">
        <h1 className="settings__title">Settings</h1>

        <section className="settings__card">
          <h2 className="settings__card-header">Appearance</h2>
          <Row title="Theme color" subtext="Accent for selections and switches, and the background's colors.">
            <ThemeSwatches value={settings.theme} />
          </Row>
          <BackgroundPicker value={settings.background} />
          <Row title="Interactive background" subtext="The background reacts to your cursor and clicks.">
            <Toggle
              label="Interactive background"
              on={settings.interactiveBackground}
              onChange={(interactiveBackground) => updateSettings({ interactiveBackground })}
            />
          </Row>
          <Row title="Match theme color" subtext="Draws the background in your theme color. Turn off for its original colors.">
            <Toggle
              label="Match theme color"
              on={settings.tintBackground}
              onChange={(tintBackground) => updateSettings({ tintBackground })}
            />
          </Row>
          <Row title="Cursor cat" subtext="A little pixel cat that chases your cursor around.">
            <Toggle
              label="Cursor cat"
              on={settings.cursorCat}
              onChange={(cursorCat) => updateSettings({ cursorCat })}
            />
          </Row>
          <Row title="Dim background" subtext="Darkens the background so pages are easier to read.">
            <Select
              label="Dim background"
              value={settings.dim}
              options={optionsOf(DIM_LEVELS)}
              onChange={(dim) => updateSettings({ dim })}
            />
          </Row>
          <Row title="Font" subtext="Used for all text on the site.">
            <Select
              label="Font"
              value={settings.font}
              options={optionsOf(FONTS)}
              onChange={(font) => updateSettings({ font })}
            />
          </Row>
          <Row title="Reduce motion" subtext="Turns off the site's animations and holds the background still.">
            <Toggle
              label="Reduce motion"
              on={settings.reduceMotion}
              onChange={(reduceMotion) => updateSettings({ reduceMotion })}
            />
          </Row>
        </section>

        <section className="settings__card">
          <h2 className="settings__card-header">Homepage</h2>
          <Row title="Search bar quotes" subtext="Rotating lines in the search bar before you type.">
            <Toggle label="Search bar quotes" on={settings.quotes} onChange={(quotes) => updateSettings({ quotes })} />
          </Row>
          <Row title="Bookmarks" subtext="Show your bookmarks under the search bar.">
            <Toggle
              label="Bookmarks"
              on={settings.showBookmarks}
              onChange={(showBookmarks) => updateSettings({ showBookmarks })}
            />
          </Row>
        </section>

        <section className="settings__card">
          <h2 className="settings__card-header">Browsing</h2>
          <Row title="Search engine" subtext="Used when what you type in the search bar isn't a web address.">
            <Select
              label="Search engine"
              value={settings.searchEngine}
              options={optionsOf(SEARCH_ENGINES)}
              onChange={(searchEngine) => updateSettings({ searchEngine })}
            />
          </Row>
          <Row title="Proxy" subtext="The engine that loads sites. New tabs use the one picked here.">
            <Select
              label="Proxy"
              value={settings.proxy}
              options={optionsOf(PROXIES)}
              onChange={(proxy) => updateSettings({ proxy })}
            />
          </Row>
          <MullvadControls on={settings.mullvad} location={settings.mullvadLocation} />
          <Row
            title="Wisp server"
            subtext="Relays the proxy's traffic. Leave empty to use this site's own server."
          >
            <WispServerField value={settings.wispServer} />
          </Row>
        </section>

        <section className="settings__card">
          <h2 className="settings__card-header">Data</h2>
          <Row
            title="Clear all data"
            subtext="Removes your bookmarks, settings, and the cookies of sites you opened through the proxy, on this device."
          >
            <ClearDataButton />
          </Row>
        </section>

        <section className={`settings__card credits ${creditsOpen ? 'credits--open' : ''}`}>
          <button
            type="button"
            className="credits__trigger"
            onClick={() => setCreditsOpen(!creditsOpen)}
            aria-expanded={creditsOpen}
          >
            <span className="credits__title">Credits</span>
            <ChevronDownIcon className="select__chevron" />
          </button>
          <div className="credits__body" inert={!creditsOpen}>
            <ul className="credits__list">
              {CREDITS.map((credit) => (
                <li key={credit.name} className="credits__item">
                  <a className="credits__name" href={credit.href} target="_blank" rel="noreferrer">
                    {credit.name}
                  </a>
                  <span className="credits__role">{credit.role}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <footer className="settings__footer">abstract · v2</footer>
      </div>
    </main>
  )
}

export default Settings
