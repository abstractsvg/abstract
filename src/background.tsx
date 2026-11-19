import { createRoot } from 'react-dom/client'
import { RECOLORED, themeProps } from './background-theme'
import { BACKGROUND_PROPS, DEFAULT_BACKGROUND, loadBackground } from './backgrounds'
import './background.css'

const params = new URLSearchParams(location.search)
const id = params.get('bg') ?? DEFAULT_BACKGROUND
const still = params.has('still')
const accent = params.get('accent')
const themed = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : null

const matchMedia = window.matchMedia.bind(window)
window.matchMedia = (query: string) => {
  if (!query.includes('prefers-reduced-motion')) return matchMedia(query)
  const matches = query.includes('no-preference') ? !still : still
  return Object.assign(new EventTarget(), {
    media: query,
    matches,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
  }) as MediaQueryList
}

if (themed && RECOLORED.has(id)) {
  document.documentElement.style.setProperty('--accent', themed)
  document.body.classList.add('recolored')
}

loadBackground(id)?.then(({ default: Background }) => {
  const props = { ...BACKGROUND_PROPS[id], ...(themed ? themeProps(id, themed) : {}) }
  createRoot(document.getElementById('root')!).render(<Background {...props} />)
})
