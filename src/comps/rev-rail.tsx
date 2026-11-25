import { useEffect } from 'react'
import { usePrivacyChoices } from '../privacy'
import './rev-rail.css'

function RevRail({ enabled }: { enabled: boolean }) {
  const { publisherAds } = usePrivacyChoices()
  const source = document.querySelector<HTMLMetaElement>('meta[name="abstract-ad-script"]')?.content
  useEffect(() => {
    const existing = document.getElementById('abstract-reviq')
    if (!publisherAds) {
      // Removing the script cannot stop bidders already running in this document.
      if (existing) window.location.reload()
      return
    }
    if (!enabled || existing || !source) return
    const script = document.createElement('script')
    script.id = 'abstract-reviq'
    script.src = source
    script.async = true
    script.onerror = () => console.warn('Advertising could not load; Abstract is still available.')
    document.head.append(script)
  }, [enabled, publisherAds, source])

  if (!publisherAds || !source) return null

  return (
    <aside className="rev-rail" aria-label="advertisements">
      <div className="rev-rail__unit"><span>Advertisement</span><div className="rev-rail__slot" data-ad="left-rail-1" /></div>
      <div className="rev-rail__unit"><span>Advertisement</span><div className="rev-rail__slot" data-ad="right-rail-1" /></div>
    </aside>
  )
}

export default RevRail
