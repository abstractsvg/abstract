import { useEffect, useRef } from 'react'
import './ad-notice.css'

const STORAGE_KEY = 'abstract:ad-notice:v1'

export default function AdNotice({ onDismiss }: { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    try {
      if (sessionStorage.getItem(STORAGE_KEY) === 'seen') {
        onDismiss()
        return
      }
    } catch (error) {
      console.warn('Could not read the ad notice preference', error)
    }
    dialog.current?.showModal()
  }, [onDismiss])

  const dismiss = () => {
    try {
      sessionStorage.setItem(STORAGE_KEY, 'seen')
    } catch (error) {
      console.warn('Could not save the ad notice preference', error)
    }
    onDismiss()
  }

  return (
    <dialog ref={dialog} className="ad-notice" aria-labelledby="ad-notice-title" aria-describedby="ad-notice-description" onClose={dismiss}>
      <h2 id="ad-notice-title">Before you get started</h2>
      <div id="ad-notice-description">
        <p>Ads help cover hosting costs and keep Abstract free. You may see advertisements while exploring the site.</p>
        <p>Advertisements come from third parties. Do not download files, install extensions, or enable notifications at an ad's request. None of these are required to use Abstract.</p>
      </div>
      <form method="dialog"><button type="submit" autoFocus>Got it</button></form>
    </dialog>
  )
}
