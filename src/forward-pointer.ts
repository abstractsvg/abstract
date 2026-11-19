import { useEffect, type RefObject } from 'react'

const MOVES = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'mouseup', 'click']
const LEAVES = ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']

type FrameWindow = Window & typeof globalThis

export function useForwardPointer(frameRef: RefObject<HTMLIFrameElement | null>, enabled: boolean, key: string) {
  useEffect(() => {
    const frame = frameRef.current
    if (!enabled || !frame) return

    const forward = (event: Event) => {
      const view = frame.contentWindow as FrameWindow | null
      const doc = frame.contentDocument
      if (!view || !doc || !(event instanceof MouseEvent)) return
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: event.clientX,
        clientY: event.clientY,
        screenX: event.screenX,
        screenY: event.screenY,
        button: event.button,
        buttons: event.buttons,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
      }
      const copy =
        event instanceof PointerEvent
          ? new view.PointerEvent(event.type, {
              ...init,
              pointerId: event.pointerId,
              pointerType: event.pointerType,
              isPrimary: event.isPrimary,
              pressure: event.pressure,
              width: event.width,
              height: event.height,
            })
          : new view.MouseEvent(event.type, init)
      const target = doc.elementFromPoint(event.clientX, event.clientY) ?? doc.documentElement
      target.dispatchEvent(copy)
    }

    const leave = () => {
      const view = frame.contentWindow as FrameWindow | null
      const doc = frame.contentDocument
      if (!view || !doc) return
      for (const type of LEAVES) {
        const Event = type.startsWith('pointer') ? view.PointerEvent : view.MouseEvent
        doc.documentElement.dispatchEvent(new Event(type, { bubbles: type.endsWith('out') }))
      }
    }

    for (const type of MOVES) window.addEventListener(type, forward, { capture: true, passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      for (const type of MOVES) window.removeEventListener(type, forward, { capture: true })
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [frameRef, enabled, key])
}
