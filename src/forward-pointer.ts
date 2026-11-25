import { useEffect, type RefObject } from 'react'

const MOVES = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'mouseup', 'click']
const LEAVES = ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']

type FrameWindow = Window & typeof globalThis

export function useForwardPointer(
  frameRef: RefObject<HTMLIFrameElement | null>,
  enabled: boolean,
  key: string,
  relative = false,
) {
  useEffect(() => {
    const frame = frameRef.current
    if (!enabled || !frame) return

    const pending = new Map<string, MouseEvent>()
    let animation = 0
    const dispatch = (event: Event) => {
      const view = frame.contentWindow as FrameWindow | null
      const doc = frame.contentDocument
      if (!view || !doc || !(event instanceof MouseEvent)) return
      const box = relative ? frame.getBoundingClientRect() : null
      const clientX = event.clientX - (box?.left ?? 0)
      const clientY = event.clientY - (box?.top ?? 0)
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX,
        clientY,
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
      const target = doc.elementFromPoint(clientX, clientY) ?? doc.documentElement
      target.dispatchEvent(copy)
    }

    const flush = () => {
      cancelAnimationFrame(animation)
      animation = 0
      for (const event of pending.values()) dispatch(event)
      pending.clear()
    }

    const forward = (event: Event) => {
      if (!(event instanceof MouseEvent)) return
      if (event.type === 'pointermove' || event.type === 'mousemove') {
        pending.set(event.type, event)
        if (!animation) animation = requestAnimationFrame(flush)
      } else {
        flush()
        dispatch(event)
      }
    }

    const leave = () => {
      cancelAnimationFrame(animation)
      animation = 0
      pending.clear()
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
      cancelAnimationFrame(animation)
      pending.clear()
      for (const type of MOVES) window.removeEventListener(type, forward, { capture: true })
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [frameRef, enabled, key, relative])
}
