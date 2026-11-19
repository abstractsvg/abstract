import { useEffect, useEffectEvent, useLayoutEffect } from 'react'

export type Anchor = { x: number; y: number }

export function useOutside(ref: { current: HTMLElement | null }, onClose: () => void) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [ref])
}

export function useFitOnScreen(ref: { current: HTMLElement | null }, layout: unknown) {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    if (rect.bottom > window.innerHeight - 8) element.style.top = `${Math.max(8, window.innerHeight - 8 - rect.height)}px`
    else if (rect.top < 8) element.style.top = '8px'
    if (rect.right > window.innerWidth - 8) element.style.left = `${Math.max(8, window.innerWidth - 8 - rect.width)}px`
    else if (rect.left < 8) element.style.left = '8px'
  }, [ref, layout])
}
