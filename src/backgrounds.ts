import type { ComponentType } from 'react'

type BackgroundModule = { default: ComponentType<Record<string, unknown>> }

const MODULES = import.meta.glob<BackgroundModule>('./comps/backgrounds/*.tsx')

export const BACKGROUNDS = Object.keys(MODULES)
  .map((path) => path.slice(path.lastIndexOf('/') + 1, -'.tsx'.length))
  .sort()

export const DEFAULT_BACKGROUND = 'Threads'

export const BACKGROUND_PROPS: Record<string, Record<string, unknown>> = {
  GridDistortion: { imageSrc: '/backgrounds/grid-distortion.svg' },
  LiquidChrome: {
    color: '#9aa0a6',
    speed: 0.12,
    amplitude: 0.25,
    roughness: 0.6,
    exposure: 0.6,
    tilt: 0.5,
  },
  MagicRings: { followMouse: true },
  Threads: { color: '#c4c8cc', opacity: 0.7, enableMouseInteraction: true, parting: 0.6 },
}

export const backgroundName = (id: string) =>
  id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')

export const loadBackground = (id: string) => MODULES[`./comps/backgrounds/${id}.tsx`]?.()
