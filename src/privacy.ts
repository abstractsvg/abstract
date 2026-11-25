import { useSyncExternalStore } from 'react'

const KEY = 'abstract.privacy.v1'
const trackingRestricted = () => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
function saved() {
  try { return trackingRestricted() ? 'none' : localStorage.getItem(KEY) ?? '' } catch { return 'none' }
}
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener('pageshow', notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener('pageshow', notify)
  }
}
export function usePrivacyChoices() {
  const value = useSyncExternalStore(subscribe, saved)
  return { ads: value === 'ads' || value === 'both', publisherAds: value === '' || value === 'ads' || value === 'both' }
}

const measurement = 'G-W120N8M8JD'
function syncAnalytics() {
  const value = saved()
  const enabled = value === 'analytics' || value === 'both'
  Reflect.set(window, 'ga-disable-' + measurement, !enabled)
  if (!enabled || document.getElementById('abstract-analytics')) return
  const queue = Reflect.get(window, 'dataLayer') ?? []
  Reflect.set(window, 'dataLayer', queue)
  function tag(..._args: unknown[]) { queue.push(arguments) }
  tag('js', new Date())
  tag('config', measurement, { allow_google_signals: false, allow_ad_personalization_signals: false })
  const script = document.createElement('script')
  script.async = true
  script.id = 'abstract-analytics'
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurement
  document.head.append(script)
}
subscribe(syncAnalytics)
syncAnalytics()
