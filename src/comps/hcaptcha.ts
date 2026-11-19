import { useCallback, useEffect, useRef } from 'react'

type HCaptchaResult = { response: string }
type HCaptchaApi = {
  render: (container: HTMLElement, options: { sitekey: string; size: 'invisible' }) => string | number
  execute: (widget: string | number, options: { async: true }) => Promise<HCaptchaResult>
  reset: (widget: string | number) => void
}

declare global {
  interface Window {
    hcaptcha?: HCaptchaApi
  }
}

let scriptPromise: Promise<void> | null = null

function loadScript() {
  if (window.hcaptcha) return Promise.resolve()
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://js.hcaptcha.com/1/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.onload = () => (window.hcaptcha ? resolve() : reject(new Error('hCaptcha did not load')))
      script.onerror = () => reject(new Error('hCaptcha could not load'))
      document.head.appendChild(script)
    })
  }
  return scriptPromise
}

export function useHCaptcha(siteKey: string | null) {
  const container = useRef<HTMLDivElement>(null)
  const widget = useRef<string | number | null>(null)

  useEffect(() => {
    let active = true
    if (!siteKey) return
    void loadScript()
      .then(() => {
        if (active && container.current && window.hcaptcha && widget.current === null) {
          widget.current = window.hcaptcha.render(container.current, { sitekey: siteKey, size: 'invisible' })
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [siteKey])

  const getToken = useCallback(async () => {
    if (!siteKey) return ''
    await loadScript()
    const api = window.hcaptcha
    const id = widget.current
    if (!api || id === null) throw new Error('the security check is not ready yet; try again')
    try {
      const result = await api.execute(id, { async: true })
      return result.response
    } finally {
      api.reset(id)
    }
  }, [siteKey])

  return { container, getToken }
}
