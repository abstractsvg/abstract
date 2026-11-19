type Rgb = [number, number, number]

const toRgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

const toHex = ([r, g, b]: Rgb) =>
  `#${[r, g, b].map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`

const mix = (from: string, to: string, amount: number) => {
  const a = toRgb(from)
  const b = toRgb(to)
  return toHex([0, 1, 2].map((index) => a[index] + (b[index] - a[index]) * amount) as Rgb)
}

function rotate(hex: string, degrees: number) {
  const [r, g, b] = toRgb(hex).map((channel) => channel / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const light = (max + min) / 2
  if (max === min) return hex
  const delta = max - min
  const saturation = light > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let hue = max === r ? (g - b) / delta + (g < b ? 6 : 0) : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  hue = (((hue * 60 + degrees) % 360) + 360) % 360
  const chroma = (1 - Math.abs(2 * light - 1)) * saturation
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = light - chroma / 2
  const [rr, gg, bb] =
    hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x]
  return toHex([(rr + m) * 255, (gg + m) * 255, (bb + m) * 255])
}

export const RECOLORED = new Set(['Galaxy', 'GridDistortion', 'GridMotion', 'Hyperspeed'])

export function themeProps(id: string, accent: string): Record<string, unknown> {
  const base = accent
  const soft = mix(base, '#000000', 0.2)
  const muted = mix(base, '#000000', 0.35)
  const deep = mix(base, '#000000', 0.45)
  const dark = mix(base, '#000000', 0.75)
  const night = mix(base, '#000000', 0.9)
  const light = mix(base, '#ffffff', 0.45)
  const pale = mix(base, '#ffffff', 0.75)
  const near = rotate(base, 28)
  const far = rotate(base, -28)

  const palettes: Record<string, Record<string, unknown>> = {
    AcidSquares: { accentColor: base, secondaryColor: near },
    Antigravity: { colors: [base, light, near] },
    Aurora: { colorStops: [near, base, far] },
    Balatro: { color1: base, color2: deep, color3: night },
    Ballpit: { colors: [base, light, deep] },
    Beams: { color: base },
    CRTWarp: { color: base },
    ColorBends: { colors: [base, near, far] },
    DarkVeil: { color: base },
    Dither: { waveColor: base },
    DotField: { gradientFrom: base, gradientTo: light, glowColor: pale },
    DotGrid: { baseColor: dark, activeColor: base },
    EvilEye: { eyeColor: base },
    FaultyTerminal: { tint: base },
    Ferrofluid: { colors: [base, light] },
    FloatingLines: { linesGradient: [near, base, far] },
    FluxLines: { colors: [base, light] },
    Galaxy: { saturation: 0 },
    GhostFibers: { glowColor: base, lineColor: light, secondaryColor: near },
    GradientASCII: { colors: [deep, pale, light, base] },
    GradientBlinds: { gradientColors: [near, base, far], lightColor: pale },
    GradientWaves: { horizonColor: deep, waveColor: base, crestColor: pale },
    Grainient: { colors: [night, dark, deep, base, pale] },
    GridScan: { linesColor: dark, scanColor: base },
    Iridescence: { color: light },
    LetterGlitch: { glitchColors: [deep, base, light] },
    LightPillar: { topColor: base, bottomColor: light },
    LightRays: { raysColor: light },
    LightTunnel: { cableColor: light, pulseColor: base, tunnelColor: pale },
    Lightfall: { colors: [base, light] },
    Lightning: { color: base },
    LineWaves: { color1: base, color2: light, color3: near },
    LiquidChrome: { color: muted },
    LiquidEther: { colors: [deep, base, light] },
    MagicRings: { color: base, colorTwo: near },
    MagnetLines: { lineColor: light },
    MicroSlats: { color: base, glintColor: pale },
    MoltenMetal: { colors: [deep, base, near], coreColor: pale },
    Orb: { colors: [base, near, far] },
    Particles: { particleColors: [base, light, pale] },
    PatternWaves: { color: base },
    PixelBlast: { color: base },
    PixelSnow: { color: light },
    Plasma: { color: base },
    PlasmaWave: { colors: [base, near] },
    Prism: { colors: [near, base, far] },
    PrismaticBurst: { colors: [deep, base, light, near] },
    Radar: { color: base },
    RippleGrid: { color: base },
    Scanner: { color1: base, color2: near, color3: pale },
    ShapeGrid: { lineColor: dark, hoverColor: base },
    SideRays: { rayColor1: base, rayColor2: near },
    Silk: { color: deep, sheenColor: pale },
    SlicedWaves: { color1: light, color2: base, color3: far },
    SoftAurora: { color1: pale, color2: base },
    Threads: { color: soft, accentColor: near },
    Topography: { color: base },
    Waves: { lineColor: soft },
    WebThreads: { colors: [deep, base, near], coreColor: pale },
  }

  return palettes[id] ?? {}
}
