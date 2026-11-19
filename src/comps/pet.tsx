import { useEffect, useRef } from 'react'
import { useSettings } from '../settings-store'
import './pet.css'

type Sprite = [number, number][]

const NEKO: Record<string, Sprite> = {
  idle: [[-3, -3]],
  alert: [[-7, -3]],
  scratchSelf: [[-5, 0], [-6, 0], [-7, 0]],
  scratchWallN: [[0, 0], [0, -1]],
  scratchWallS: [[-7, -1], [-6, -2]],
  scratchWallE: [[-2, -2], [-2, -3]],
  scratchWallW: [[-4, 0], [-4, -1]],
  tired: [[-3, -2]],
  sleeping: [[-2, 0], [-2, -1]],
  N: [[-1, -2], [-1, -3]],
  NE: [[0, -2], [0, -3]],
  E: [[-3, 0], [-3, -1]],
  SE: [[-5, -1], [-5, -2]],
  S: [[-6, -3], [-7, -2]],
  SW: [[-5, -3], [-6, -1]],
  W: [[-4, -2], [-4, -3]],
  NW: [[-1, 0], [-1, -1]],
}

const NEKO_SPEED = 10
const NEKO_TICK = 100

function Neko() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    let x = 32
    let y = 32
    let mouseX = 0
    let mouseY = 0
    let frame = 0
    let idleTime = 0
    let idleAnimation: string | null = null
    let idleFrame = 0
    let last = 0
    let raf = 0

    const show = (name: string, step: number) => {
      const set = NEKO[name]
      const [column, row] = set[step % set.length]
      element.style.backgroundPosition = `${column * 32}px ${row * 32}px`
    }

    const idle = () => {
      idleTime += 1
      if (idleTime > 10 && Math.random() < 0.005 && idleAnimation === null) {
        const options = ['sleeping', 'scratchSelf']
        if (x < 32) options.push('scratchWallW')
        if (y < 32) options.push('scratchWallN')
        if (x > window.innerWidth - 32) options.push('scratchWallE')
        if (y > window.innerHeight - 32) options.push('scratchWallS')
        idleAnimation = options[Math.floor(Math.random() * options.length)]
      }
      if (idleAnimation === 'sleeping') {
        show(idleFrame < 8 ? 'tired' : 'sleeping', Math.floor(idleFrame / 4))
        if (idleFrame > 192) idleAnimation = null
      } else if (idleAnimation) {
        show(idleAnimation, idleFrame)
        if (idleFrame > 9) idleAnimation = null
      } else {
        show('idle', 0)
        idleFrame = 0
        return
      }
      idleFrame = idleAnimation ? idleFrame + 1 : 0
    }

    const step = () => {
      frame += 1
      const dx = x - mouseX
      const dy = y - mouseY
      const distance = Math.hypot(dx, dy)
      if (distance < 48) return idle()

      idleAnimation = null
      idleFrame = 0
      if (idleTime > 1) {
        show('alert', 0)
        idleTime = Math.min(idleTime, 7) - 1
        return
      }

      let direction = dy / distance > 0.5 ? 'N' : dy / distance < -0.5 ? 'S' : ''
      direction += dx / distance > 0.5 ? 'W' : dx / distance < -0.5 ? 'E' : ''
      show(direction || 'idle', frame)
      x = Math.min(Math.max(16, x - (dx / distance) * NEKO_SPEED), window.innerWidth - 16)
      y = Math.min(Math.max(16, y - (dy / distance) * NEKO_SPEED), window.innerHeight - 16)
      element.style.transform = `translate(${x - 16}px, ${y - 16}px)`
    }

    const loop = (time: number) => {
      raf = requestAnimationFrame(loop)
      if (time - last < NEKO_TICK) return
      last = time
      step()
    }

    const follow = (event: PointerEvent) => {
      mouseX = event.clientX
      mouseY = event.clientY
    }

    element.style.transform = `translate(${x - 16}px, ${y - 16}px)`
    show('idle', 0)
    window.addEventListener('pointermove', follow, { passive: true })
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', follow)
    }
  }, [])

  return <div ref={ref} className="pet pet--neko" aria-hidden="true" />
}

function Pet() {
  const { cursorCat, reduceMotion } = useSettings()
  return cursorCat && !reduceMotion ? <Neko /> : null
}

export default Pet
