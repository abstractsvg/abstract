import { useEffect, useRef, useState } from 'react'
import type { Extensions, InstalledExtensionSummary } from '../proxy'
import { EXTENSIONS_URL, STORE_URL } from '../web-store'
import { PinIcon, PlusIcon, PuzzleIcon, SettingsIcon } from './icons'

export type PopupRequest = { extId: string; tabId: number | null; anchor: DOMRect }

const UNPINNED_KEY = 'abstract:extensions:unpinned'
const POPUP_MIN = 25
const POPUP_MAX = { width: 800, height: 600 }

function loadUnpinned(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(UNPINNED_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function ExtensionIcon({ ext }: { ext: InstalledExtensionSummary }) {
  if (ext.iconUrl) return <img className="ext__icon" src={ext.iconUrl} alt="" draggable={false} />
  return <span className="ext__icon ext__icon--letter">{ext.name.charAt(0).toUpperCase()}</span>
}

type ToolbarProps = {
  extensions: Extensions
  list: InstalledExtensionSummary[]
  onActivate: (ext: InstalledExtensionSummary, anchor: HTMLElement) => void
  onOpenPage: (url: string) => void
}

export function ExtensionToolbar({ extensions, list, onActivate, onOpenPage }: ToolbarProps) {
  const [unpinned, setUnpinned] = useState(loadUnpinned)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const puzzleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const togglePin = (id: string) => {
    const next = unpinned.includes(id) ? unpinned.filter((item) => item !== id) : [...unpinned, id]
    setUnpinned(next)
    try {
      localStorage.setItem(UNPINNED_KEY, JSON.stringify(next))
    } catch {}
  }

  const pinned = list.filter((ext) => ext.enabled && !unpinned.includes(ext.id) && (ext.hasPopup || ext.manifest.action || ext.manifest.browser_action))

  return (
    <div className="exts" ref={rootRef}>
      {pinned.map((ext) => (
        <button
          key={ext.id}
          type="button"
          className="browser__button ext"
          title={ext.title || ext.name}
          aria-label={ext.title || ext.name}
          aria-disabled={!ext.actionEnabled}
          onClick={(event) => onActivate(ext, event.currentTarget)}
        >
          <ExtensionIcon ext={ext} />
          {ext.badgeText && (
            <span
              className="ext__badge"
              style={{ background: ext.badgeColor ?? undefined, color: ext.badgeTextColor ?? undefined }}
            >
              {ext.badgeText}
            </span>
          )}
        </button>
      ))}

      <button
        ref={puzzleRef}
        type="button"
        className="browser__button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="extensions"
        title="Extensions"
      >
        <PuzzleIcon className="browser__icon" />
      </button>

      {open && (
        <div className="exts__menu" role="menu" aria-label="Extensions">
          <p className="exts__heading">Extensions</p>
          {list.length === 0 && <p className="exts__empty">installing your extensions…</p>}
          {list.map((ext) => (
            <div key={ext.id} className={`exts__row ${ext.enabled ? '' : 'exts__row--off'}`}>
              <button
                type="button"
                className="exts__main"
                disabled={!ext.enabled}
                onClick={() => {
                  setOpen(false)
                  if (puzzleRef.current) onActivate(ext, puzzleRef.current)
                }}
              >
                <ExtensionIcon ext={ext} />
                <span className="exts__name">{ext.name}</span>
              </button>
              {ext.optionsUrl && (
                <button
                  type="button"
                  className="exts__tool"
                  title="Options"
                  aria-label={`${ext.name} options`}
                  onClick={() => {
                    setOpen(false)
                    onOpenPage(ext.optionsUrl!)
                  }}
                >
                  <SettingsIcon className="exts__tool-icon" />
                </button>
              )}
              <button
                type="button"
                className={`exts__tool ${unpinned.includes(ext.id) ? '' : 'exts__tool--on'}`}
                title={unpinned.includes(ext.id) ? 'Pin to toolbar' : 'Unpin from toolbar'}
                aria-pressed={!unpinned.includes(ext.id)}
                aria-label={`pin ${ext.name}`}
                onClick={() => togglePin(ext.id)}
              >
                <PinIcon className="exts__tool-icon" />
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={ext.enabled}
                aria-label={`${ext.enabled ? 'turn off' : 'turn on'} ${ext.name}`}
                className={`exts__switch ${ext.enabled ? 'exts__switch--on' : ''}`}
                onClick={() => void extensions.sapphire.setExtensionEnabled(ext.id, !ext.enabled)}
              />
            </div>
          ))}
          <div className="exts__footer">
            <button
              type="button"
              className="exts__link"
              onClick={() => {
                setOpen(false)
                onOpenPage(EXTENSIONS_URL)
              }}
            >
              <SettingsIcon className="exts__tool-icon" />
              Manage extensions
            </button>
            <button
              type="button"
              className="exts__link"
              onClick={() => {
                setOpen(false)
                onOpenPage(STORE_URL)
              }}
            >
              <PlusIcon className="exts__tool-icon" />
              Find extensions in the web store
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function fitPopup(iframe: HTMLIFrameElement) {
  let doc: Document | null = null
  try {
    doc = iframe.contentDocument
  } catch {
    return
  }
  const root = doc?.documentElement
  if (!root) return
  iframe.style.width = `${POPUP_MAX.width}px`
  iframe.style.height = `${POPUP_MIN}px`
  const previous = root.style.width
  root.style.width = 'max-content'
  const width = clamp(Math.ceil(root.getBoundingClientRect().width), POPUP_MIN, POPUP_MAX.width)
  root.style.width = previous
  iframe.style.width = `${width}px`
  const height = clamp(Math.ceil(root.scrollHeight), POPUP_MIN, POPUP_MAX.height)
  iframe.style.height = `${height}px`
}

type PopupProps = {
  extensions: Extensions
  popup: PopupRequest
  onClose: () => void
}

export function ExtensionPopup({ extensions, popup, onClose }: PopupProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const { extId, tabId } = popup

  useEffect(() => {
    const iframe = frameRef.current
    if (!iframe) return
    let detach = () => {}
    const attach = () => {
      detach()
      let doc: Document | null = null
      try {
        doc = iframe.contentDocument
      } catch {
        return
      }
      const page = doc?.defaultView as (Window & typeof globalThis) | null
      if (!doc?.documentElement || !page) return
      let pending = 0
      const schedule = () => {
        if (!pending) {
          pending = requestAnimationFrame(() => {
            pending = 0
            fitPopup(iframe)
          })
        }
      }
      const resize = new page.ResizeObserver(schedule)
      resize.observe(doc.documentElement)
      if (doc.body) resize.observe(doc.body)
      const mutate = new page.MutationObserver(schedule)
      mutate.observe(doc.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ['class', 'hidden', 'open'],
      })
      const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
      page.addEventListener('keydown', onKey)
      fitPopup(iframe)
      setReady(true)
      detach = () => {
        resize.disconnect()
        mutate.disconnect()
        cancelAnimationFrame(pending)
        page.removeEventListener('keydown', onKey)
      }
    }
    iframe.addEventListener('load', attach)
    void extensions.sapphire.mountExtensionPopup(iframe, extId, tabId).then((ok) => {
      if (!ok) onClose()
    }, onClose)
    return () => {
      iframe.removeEventListener('load', attach)
      detach()
      extensions.sapphire.unmountExtensionPopup(iframe)
    }
  }, [extensions, extId, tabId, onClose])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const right = Math.max(8, window.innerWidth - popup.anchor.right)
  const top = popup.anchor.bottom + 6

  return (
    <>
      <div className="ext-popup__backdrop" onMouseDown={onClose} />
      <div className={`ext-popup ${ready ? 'ext-popup--ready' : ''}`} style={{ top, right }}>
        <iframe ref={frameRef} className="ext-popup__frame" title="extension popup" />
      </div>
    </>
  )
}
