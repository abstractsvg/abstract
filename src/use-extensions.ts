import { useEffect, useState } from 'react'
import { startProxy, type Extensions, type InstalledExtensionSummary, type ProxyEngine } from './proxy'

export function useProxyEngine() {
  const [engine, setEngine] = useState<ProxyEngine | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    startProxy().then(
      (started) => alive && setEngine(started),
      (reason: unknown) => alive && setError(reason instanceof Error ? reason.message : String(reason)),
    )
    return () => {
      alive = false
    }
  }, [])
  return { engine, error }
}

export function useExtensionList(extensions: Extensions | null, tabId: number | null) {
  const [list, setList] = useState<InstalledExtensionSummary[]>([])
  useEffect(() => {
    if (!extensions) return
    const read = () => setList(extensions.list(tabId))
    read()
    return extensions.sapphire.onChange(read)
  }, [extensions, tabId])
  return extensions ? list : []
}
