/** Règles de PhotoCraft : calques, modèles, gestes et historique. Rien ici ne touche à l'écran. */
import { newId } from './id'
import type { Adjust, CraftImage, Design, ImageLayer, Layer, ShapeKind, ShapeLayer, TextLayer } from '@shared/types'

export const SIZES = [['poster', 'Portrait', 1024, 1536], ['square', 'Square', 1200, 1200], ['wide', 'Banner', 1536, 864]] as const
export const NO_ADJUST: Adjust = { brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 0, warmth: 0, tint: 0, blur: 0, pixels: 0, grain: 0, vignette: 0 }
export const FULL = { x: 0, y: 0, width: 1, height: 1 }
/** Polices livrées avec l'app, toutes libres. */
export const FONTS = ['League Gothic', 'Bebas Neue', 'Anton', 'Mrs Saint Delafield', 'Great Vibes', 'Dancing Script', 'Berkshire Swash', 'EB Garamond', 'Playfair Display', 'Cinzel', 'Bangers', 'Rock Salt', 'Monoton', 'Lexend', 'Poppins', 'Crimson Text', 'Jura', 'Comic Neue', 'VT323', 'Press Start 2P', 'Inter'] as const
/** Celles de mes affiches, si je les ai ajoutées ; sinon la plus proche. */
const pickFont = (known: readonly string[], ...wanted: string[]): string => wanted.find((f) => known.includes(f)) ?? wanted.at(-1)!
const nameFont = (known: readonly string[]): string => pickFont(known, 'Fatimi', 'League Gothic')
const signFont = (known: readonly string[]): string => pickFont(known, 'Amsterdam Four', 'Mrs Saint Delafield')
const sideFont = (known: readonly string[]): string => pickFont(known, 'New Romantics', 'Playfair Display')

const base = (name: string, x: number, y: number, width: number, height: number): Omit<ImageLayer, 'type' | 'image' | 'mask' | 'original' | 'crop' | 'flip' | 'adjust'> => ({
  id: newId(), name, x, y, width, height, rotation: 0, opacity: 1, blend: 'normal', hidden: false, locked: false, outline: null, shadow: null
})
/** Une création enregistrée par une version plus ancienne : les réglages arrivés depuis sont à zéro. */
export const complete = (d: Design): Design => ({ ...d, layers: d.layers.map((l) => (l.type === 'image' ? { ...l, adjust: { ...NO_ADJUST, ...l.adjust } } : l)) })
export const newDesign = (name: string, width: number, height: number, botId: string | null = null): Design => ({ id: newId(), name, width, height, background: '#10121c', botId, layers: [], updatedAt: '' })
/** cover : remplit la création, le débord est coupé. contain : l'image entière. */
export function placeImage(d: Pick<Design, 'width' | 'height'>, image: CraftImage, name: string, fit: 'cover' | 'contain' = 'contain', share = 1): ImageLayer {
  const ratios = [d.width / image.width, d.height / image.height]
  const zoom = (fit === 'cover' ? Math.max(...ratios) : Math.min(...ratios)) * share
  const width = fit === 'cover' ? d.width : image.width * zoom, height = fit === 'cover' ? d.height : image.height * zoom
  const [cw, ch] = fit === 'cover' ? [d.width / zoom / image.width, d.height / zoom / image.height] : [1, 1]
  // Un portrait se coupe plutôt en bas : la tête reste.
  return { ...base(name, d.width / 2, d.height / 2, width, height), type: 'image', image, mask: null, original: null, crop: { x: (1 - cw) / 2, y: (1 - ch) / 3, width: cw, height: ch }, flip: false, adjust: { ...NO_ADJUST } }
}
export const newText = (d: Pick<Design, 'width' | 'height'>, text: string, font: string, size: number, over: Partial<TextLayer> = {}): TextLayer => ({
  ...base(text, d.width / 2, d.height / 2, size, size), type: 'text', text, font, size, color: '#ffffff', color2: null, bold: false, italic: false, align: 'center', spacing: 0, lineHeight: 1.1, stretch: 1, ...over
})
const SHAPES: Record<ShapeKind, { name: string; width: number; height: number; over: Partial<ShapeLayer> }> = {
  rect: { name: 'Rectangle', width: 0.5, height: 0.25, over: {} }, ellipse: { name: 'Circle', width: 0.4, height: 0, over: {} }, line: { name: 'Line', width: 0.7, height: 0, over: { thickness: 8 } },
  frame: { name: 'Frame', width: 0.94, height: 0.94, over: { thickness: 6 } }, fade: { name: 'Fade', width: 1, height: 0.5, over: { color: '#000000' } }, dots: { name: 'Halftone', width: 1, height: 1, over: { thickness: 12, opacity: 0.25 } }
}
export const SHAPE_KINDS = Object.entries(SHAPES).map(([id, s]) => [id as ShapeKind, s.name] as const)
export function newShape(d: Pick<Design, 'width' | 'height'>, shape: ShapeKind, over: Partial<ShapeLayer> = {}): ShapeLayer {
  const s = SHAPES[shape]
  const thickness = over.thickness ?? s.over.thickness ?? 0
  const width = d.width * s.width
  const height = shape === 'line' ? thickness : shape === 'ellipse' ? width : shape === 'frame' ? d.height - (d.width - width) : d.height * s.height
  return { ...base(s.name, d.width / 2, shape === 'fade' ? d.height - height / 2 : d.height / 2, width, height), type: 'shape', shape, color: '#ffffff', color2: null, thickness, radius: 0, ...s.over, ...over }
}

// ───────────── Modèles ─────────────
export type TemplateId = 'poster' | 'framed' | 'glow'
export const TEMPLATES: { id: TemplateId; name: string; hint: string }[] = [
  { id: 'poster', name: 'Name poster', hint: 'Her name, huge, behind her' }, { id: 'framed', name: 'Framed', hint: 'She steps out of the frame' }, { id: 'glow', name: 'Glow cutout', hint: 'Transparent, with an outline' }
]
export interface Ingredients { image: CraftImage; clean: CraftImage; mask: CraftImage; name: string; accent: string; fonts: readonly string[]; fit(text: string, font: string, width: number, height: number): Pick<TextLayer, 'size' | 'stretch' | 'width' | 'height'> }
/** Mes affiches : le décor, une trame légère, le nom géant, le personnage détouré par-dessus, puis sa signature. */
export function template(d: Design, id: TemplateId, use: Ingredients): Layer[] {
  const { width: w, height: h } = d
  const back = placeImage(d, use.image, 'Background', 'cover')
  const front: ImageLayer = { ...back, id: newId(), name: use.name || 'Character', image: use.clean, mask: use.mask, original: use.image }
  const word = use.name.trim() || 'Name'
  const sign = signFont(use.fonts)
  if (id === 'glow') {
    const whole = placeImage(d, use.clean, front.name, 'contain', 0.96)
    return [{ ...whole, mask: use.mask, original: use.image, outline: { color: '#ffffff', size: w * 0.008 }, shadow: { color: use.accent, size: w * 0.05, x: 0, y: 0, strength: 0.9 } }]
  }
  if (id === 'framed') {
    const side = sideFont(use.fonts), tall = use.fit(word, side, h * 0.32, w * 0.13)
    return [
      { ...back, adjust: { ...NO_ADJUST, blur: 24, brightness: -0.12 } }, newShape(d, 'frame', { thickness: Math.round(w * 0.006) }), front,
      newText(d, word, side, tall.size, { ...tall, x: w * 0.115, y: h * 0.06 + tall.width / 2, rotation: 90, name: 'Name' }), signature(d, word, sign, use.accent, 0.14)
    ]
  }
  const big = use.fit(word.toUpperCase(), nameFont(use.fonts), w * 0.95, h * 0.56)
  return [back, newShape(d, 'dots'), newText(d, word.toUpperCase(), nameFont(use.fonts), big.size, { ...big, y: h * 0.055 + big.height / 2, name: 'Big name' }), front, signature(d, word, sign, use.accent, 0.1)]
}
/** Un néon : cœur presque blanc, halo serré puis halo large. size : la taille des lettres, ou un cinquième d'une image. */
export const neon = (color: string, size: number): NonNullable<Layer['shadow']> => ({ color, size: size * 0.24, x: 0, y: 0, strength: 0.8, neon: true })
const signature = (d: Design, text: string, font: string, color: string, size: number): TextLayer => newText(d, text, font, d.width * size, { x: d.width * 0.83, y: d.height * 0.87, name: 'Signature', shadow: neon(color, d.width * size) })
const light = ([r = 0, g = 0, b = 0]: number[]): number => [r, g, b].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
/** Une couleur vive tirée de l'image. rgba : octets d'une petite copie ; behind : l'endroit où elle s'écrira, pour qu'elle s'y lise. */
export function accentOf(rgba: ArrayLike<number>, behind: ArrayLike<number> = []): string {
  const spot = [0, 0, 0], count = behind.length / 4
  for (let i = 0; i < behind.length; i++) if (i % 4 < 3) spot[i % 4]! += behind[i]! / count
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }))
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!, max = Math.max(r, g, b), min = Math.min(r, g, b), gap = max - min
    if (rgba[i + 3]! < 200 || max < 60 || gap < 40) continue
    const hue = max === r ? ((g - b) / gap + 6) % 6 : max === g ? (b - r) / gap + 2 : (r - g) / gap + 4
    // La peau et les ombres orangées ne disent rien du personnage.
    const weight = (gap / 255) ** 2 * (hue > 0.15 && hue < 1 && gap < 130 ? 0.15 : 1), bin = bins[Math.floor(hue * 4) % 24]!
    bin.weight += weight; bin.r += r * weight; bin.g += g * weight; bin.b += b * weight
  }
  const colours = bins.filter((b) => b.weight > 0).map((b) => {
    const mean = [b.r, b.g, b.b].map((v) => v / b.weight), lift = Math.max(1, 235 / Math.max(...mean)), rgb = mean.map((v) => v * lift)
    const far = count ? Math.hypot(...rgb.map((v, i) => v - spot[i]!)) / 441 : 1
    return { rgb, score: b.weight * far * far }
  })
  if (colours.length === 0) return '#ffffff'
  let { rgb } = colours.reduce((a, b) => (b.score > a.score ? b : a))
  // Encore trop proche du décor : elle pâlit jusqu'à se détacher.
  const contrast = (c: number[]): number => { const [a, b] = [light(c), light(spot)]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
  for (let i = 0; count && i < 8 && contrast(rgb) < 3; i++) rgb = rgb.map((v) => v + (255 - v) * 0.25)
  return `#${rgb.map((v) => Math.min(255, Math.round(v)).toString(16).padStart(2, '0')).join('')}`
}

/** Écrit dans un texte. Sur une affiche, le nom et la signature restent d'accord tant qu'ils disent la même chose. */
const NAMES = ['Big name', 'Name', 'Signature']
export function write(layers: Layer[], id: string, text: string): Layer[] {
  const from = layers.find((l): l is TextLayer => l.id === id && l.type === 'text')
  if (!from) return layers
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
  const title = text.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
  return layers.map((l) => {
    if (l === from) return { ...from, text, name: NAMES.includes(from.name) ? from.name : text.split('\n')[0]!.slice(0, 40) || 'Text' }
    if (l.type !== 'text' || !NAMES.includes(from.name) || !NAMES.includes(l.name) || !same(l.text, from.text)) return l
    return { ...l, text: l.name === 'Big name' ? text.toUpperCase() : text === text.toUpperCase() ? title : text }
  })
}

// ───────────── Gestes ─────────────
export interface Point { x: number; y: number }
const turn = (p: Point, degrees: number): Point => {
  const a = (degrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}
/** Un point de la création, vu depuis le centre du calque. */
const toLocal = (l: Layer, p: Point): Point => turn({ x: p.x - l.x, y: p.y - l.y }, -l.rotation)
/** Un point de la création, en pixels de l'image du calque. */
export function toPixel(l: ImageLayer, p: Point): Point {
  const q = toLocal(l, p), u = q.x / l.width + 0.5, v = q.y / l.height + 0.5
  return { x: (l.crop.x + (l.flip ? 1 - u : u) * l.crop.width) * l.image.width, y: (l.crop.y + v * l.crop.height) * l.image.height }
}
/** Coins : agrandir. Côtés : recadrer une image, étirer un texte ou une forme. */
export type Handle = 'nw' | 'ne' | 'se' | 'sw' | 'n' | 'e' | 's' | 'w'
const MIN = 12
export function resize(l: Layer, handle: Handle, move: Point, free = false): Layer {
  const d = turn(move, -l.rotation)
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0, sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0
  let width = Math.max(MIN, l.width + d.x * sx), height = Math.max(l.type === 'shape' && l.shape === 'line' ? 1 : MIN, l.height + d.y * sy)
  const corner = sx !== 0 && sy !== 0
  let next: Layer = l
  if (corner && !(l.type === 'shape' && free)) {
    const zoom = Math.max(width / l.width, height / l.height)
    width = l.width * zoom
    height = l.height * zoom
    next = scaled(l, zoom)
  } else if (l.type === 'image' && !corner) {
    const crop = { ...l.crop }
    // Le bord tiré ne va pas plus loin que l'image.
    if (sx) {
      const left = (sx < 0) !== l.flip, room = left ? crop.x + crop.width : 1 - crop.x
      const part = Math.min(room, (crop.width * width) / l.width)
      width = (l.width * part) / crop.width
      if (left) crop.x += crop.width - part
      crop.width = part
    } else {
      const room = sy < 0 ? crop.y + crop.height : 1 - crop.y, part = Math.min(room, (crop.height * height) / l.height)
      height = (l.height * part) / crop.height
      if (sy < 0) crop.y += crop.height - part
      crop.height = part
    }
    next = { ...l, crop }
  } else if (l.type === 'text') {
    if (sx) return l
    next = { ...l, stretch: Math.min(12, Math.max(0.2, (l.stretch * height) / l.height)) }
    height = (l.height * (next as TextLayer).stretch) / l.stretch
  } else if (l.type === 'shape' && l.shape === 'line') {
    if (sy) return l
    height = l.height
  }
  // Le bord opposé ne bouge pas.
  const shift = turn({ x: ((width - l.width) / 2) * sx, y: ((height - l.height) / 2) * sy }, l.rotation)
  return { ...next, width, height, x: l.x + shift.x, y: l.y + shift.y }
}
/** Le calque entier à une autre taille, contour et lueur compris. */
function scaled(l: Layer, zoom: number): Layer {
  const common = {
    width: l.width * zoom, height: l.height * zoom, outline: l.outline && { ...l.outline, size: l.outline.size * zoom },
    shadow: l.shadow && { ...l.shadow, size: l.shadow.size * zoom, x: l.shadow.x * zoom, y: l.shadow.y * zoom }
  }
  if (l.type === 'text') return { ...l, ...common, size: l.size * zoom, spacing: l.spacing * zoom }
  return l.type === 'shape' ? { ...l, ...common, thickness: l.thickness * zoom, radius: l.radius * zoom } : { ...l, ...common }
}
/** Au-delà, l'éditeur ne suivrait plus. La même règle que fits (retouch.rs). */
export const canUpscale = (i: Pick<CraftImage, 'width' | 'height'>, factor: number): boolean => Math.max(i.width, i.height) * factor <= 8192 && i.width * i.height * factor ** 2 <= 26_000_000
/** Taille du fichier final. */
export const outputSize = (d: Pick<Design, 'width' | 'height' | 'sharp'>): { width: number; height: number } => ({ width: Math.round(d.width * (d.sharp ?? 1)), height: Math.round(d.height * (d.sharp ?? 1)) })
/** L'image d'un calque vient de grandir. Si elle remplit la création, le fichier final grandit avec elle : sinon ses nouveaux pixels seraient perdus. */
export function sharpen(d: Design, l: ImageLayer, factor: number): Design {
  const flat = l.rotation % 180 === 0, whole = flat && l.width * l.height >= d.width * d.height * 0.9 && Math.abs(l.x - d.width / 2) < d.width * 0.1 && Math.abs(l.y - d.height / 2) < d.height * 0.1
  if (!whole) return d
  const now = d.sharp ?? 1, room = Math.min(8192 / Math.max(d.width, d.height), Math.sqrt(26_000_000 / (d.width * d.height)))
  const sharp = Math.min(room, now * factor, (l.image.width * l.crop.width) / l.width)
  return sharp > now ? { ...d, sharp } : d
}
/** Colle un calque droit aux bords et au milieu de la création ; rend les repères à montrer. */
export function snap(d: Pick<Design, 'width' | 'height'>, l: Layer, reach: number): { x: number; y: number; guides: { x?: number; y?: number } } {
  const flat = Math.abs(l.rotation % 180) < 0.5, half = { x: flat ? l.width / 2 : 0, y: flat ? l.height / 2 : 0 }
  const near = (at: number, half: number, size: number): [number, number | undefined] => {
    const stops: [number, number][] = [[size / 2, size / 2], ...(half ? [[half, 0], [size - half, size]] as [number, number][] : [])]
    const best = stops.map(([to, guide]) => ({ to, guide, gap: Math.abs(at - to) })).sort((a, b) => a.gap - b.gap)[0]!
    return best.gap <= reach ? [best.to, best.guide] : [at, undefined]
  }
  const [x, gx] = near(l.x, half.x, d.width), [y, gy] = near(l.y, half.y, d.height)
  return { x, y, guides: { ...(gx === undefined ? {} : { x: gx }), ...(gy === undefined ? {} : { y: gy }) } }
}
/** Tourne vers un point ; les angles droits et les 45° attirent. */
export function angleTo(l: Layer, p: Point): number {
  const raw = (Math.atan2(p.y - l.y, p.x - l.x) * 180) / Math.PI + 90, near = Math.round(raw / 45) * 45
  return ((Math.abs(raw - near) < 4 ? near : Math.round(raw * 10) / 10) + 540) % 360 - 180
}
export const move = (layers: Layer[], id: string, by: 1 | -1 | 'top' | 'bottom'): Layer[] => {
  const at = layers.findIndex((l) => l.id === id)
  if (at < 0) return layers
  const next = [...layers], [one] = next.splice(at, 1)
  next.splice(by === 'top' ? next.length : by === 'bottom' ? 0 : Math.min(next.length, Math.max(0, at + by)), 0, one!)
  return next
}

// ───────────── Historique ─────────────
export interface History { past: Design[]; now: Design; future: Design[]; key: string; at: number }
export const START = (now: Design): History => ({ past: [], now, future: [], key: '', at: 0 })
/** key : un même geste (glisser un curseur, taper un mot) ne compte que pour une annulation. */
export function change(h: History, now: Design, key = '', at = Date.now()): History {
  const same = key !== '' && key === h.key && at - h.at < 900
  return { past: same ? h.past : [...h.past, h.now].slice(-80), now, future: [], key, at }
}
export const undo = (h: History): History => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future], key: '', at: 0 } : h)
export const redo = (h: History): History => (h.future.length ? { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1), key: '', at: 0 } : h)
