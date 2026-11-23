import { THEMES, useSettings } from './settings-store'

export function useBackgroundSrc() {
  const { background, reduceMotion, tintBackground, theme } = useSettings()
  const params = new URLSearchParams({ bg: background })
  if (tintBackground) params.set('accent', THEMES[theme].color)
  if (reduceMotion) params.set('still', '')
  return `/background.html?${params}`
}
