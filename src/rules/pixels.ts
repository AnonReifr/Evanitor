/** Retouches faites pixel par pixel : WebKit n'a pas de filtres sur ses canvas. Couleurs en RGBA, 8 bits. */
import type { Adjust } from '@shared/types'

const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v)

/** Flou doux (trois moyennes de suite). Les couleurs sont pesées par leur opacité : pas de bord noir autour d'un détourage. */
export function blur(data: Uint8ClampedArray, width: number, height: number, radius: number): void {
  const r = Math.round(radius)
  if (r < 1) return
  const count = width * height
  let from = new Float32Array(count * 4), to = new Float32Array(count * 4)
  for (let i = 0; i < count * 4; i += 4) {
    const a = data[i + 3]! / 255
    from[i] = data[i]! * a; from[i + 1] = data[i + 1]! * a; from[i + 2] = data[i + 2]! * a; from[i + 3] = data[i + 3]!
  }
  const pass = (length: number, lines: number, step: number, jump: number): void => {
    for (let line = 0; line < lines; line++) {
      const start = line * jump
      for (let c = 0; c < 4; c++) {
        // Au bord, le dernier pixel se répète : l'image ne s'assombrit pas.
        const at = (i: number): number => from[start + (i < 0 ? 0 : i >= length ? length - 1 : i) * step + c]!
        let sum = 0
        for (let i = -r; i <= r; i++) sum += at(i)
        for (let i = 0; i < length; i++) {
          to[start + i * step + c] = sum / (2 * r + 1)
          sum += at(i + r + 1) - at(i - r)
        }
      }
    }
    [from, to] = [to, from]
  }
  for (let n = 0; n < 3; n++) {
    pass(width, height, 4, width * 4)
    pass(height, width, width * 4, 4)
  }
  for (let i = 0; i < count * 4; i += 4) {
    const a = from[i + 3]! / 255
    data[i + 3] = from[i + 3]!
    if (a > 0) { data[i] = from[i]! / a; data[i + 1] = from[i + 1]! / a; data[i + 2] = from[i + 2]! / a }
  }
}

/** Force des hautes et basses lumières, en niveaux sur 255. */
const REACH = 70
const hump = (v: number, at: number): number => Math.exp(-(((v - at) / 0.28) ** 2))
/** Ce qu'il faut ajouter à un pixel selon sa clarté. Un pixel plus clair le reste toujours : jamais d'aplat inversé. */
export function curve(a: Pick<Adjust, 'highlights' | 'shadows' | 'whites' | 'blacks'>): Float32Array {
  const add = new Float32Array(256)
  let last = -Infinity
  for (let i = 0; i < 256; i++) {
    const v = i / 255
    last = Math.max(last, i + REACH * (a.highlights * hump(v, 0.72) + a.shadows * hump(v, 0.28) + a.whites * v ** 3 + a.blacks * (1 - v) ** 3))
    add[i] = last - i
  }
  return add
}
/** Les réglages qu'un bon œil choisirait, tirés d'une petite copie de l'image. L'ambiance du dessin reste : la balance des blancs n'est corrigée qu'en partie. */
export function autoAdjust(rgba: ArrayLike<number>): Pick<Adjust, 'brightness' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'saturation' | 'warmth' | 'tint'> {
  const light = new Uint32Array(256), sum = [0, 0, 0]
  let count = 0, colour = 0
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue
    const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!, l = r * 0.299 + g * 0.587 + b * 0.114
    light[Math.round(l)]!++
    count++
    colour += Math.max(r, g, b) - Math.min(r, g, b)
    // Ni le noir ni le blanc brûlé ne disent la couleur de la lumière.
    if (l > 20 && l < 240) { sum[0]! += r; sum[1]! += g; sum[2]! += b }
  }
  const none = { brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 0, warmth: 0, tint: 0 }
  if (!count) return none
  const level = (share: number): number => {
    let seen = 0
    for (let i = 0; i < 256; i++) if ((seen += light[i]!) >= count * share) return i
    return 255
  }
  const within = (v: number, low: number, high: number): number => Math.round(Math.min(high, Math.max(low, v)) * 50) / 50
  const dark = level(0.01), middle = level(0.5), bright = level(0.99), [r = 0, g = 0, b = 0] = sum, mean = (r + g + b) / 3 || 1
  // Une image presque unie n'a pas de contraste à étirer.
  if (bright - dark < 12) return none
  const whites = within((247 - bright) / (REACH * Math.max(0.12, (bright / 255) ** 3)), 0, 0.8), blacks = within((7 - dark) / (REACH * Math.max(0.12, (1 - dark / 255) ** 3)), -0.8, 0)
  const off = (116 - middle) / 255, vivid = colour / count
  return {
    ...none, whites, blacks,
    brightness: within(off * 0.35, -0.12, 0.15), shadows: within(off * 1.1, 0, 0.45), highlights: within(off * 1.1, -0.4, 0),
    contrast: within((150 - (level(0.9) - level(0.1))) / 900, 0, 0.12), saturation: within((70 - vivid) / 260, 0, 0.18),
    warmth: within(((b - r) / mean) * 0.35, -0.15, 0.15), tint: within(((g - (r + b) / 2) / mean) * 0.5, -0.12, 0.12)
  }
}

/** Lumière, couleurs, grain et vignette, en un passage. Le flou et les gros pixels se font à part. */
export function tone(data: Uint8ClampedArray, width: number, height: number, a: Adjust): void {
  const gain = 1 + a.contrast * (a.contrast > 0 ? 1.2 : 0.8), lift = a.brightness * 110, colour = 1 + a.saturation, warm = a.warmth * 38, tint = a.tint * 26, light = curve(a)
  const cx = width / 2, cy = height / 2, far = cx * cx + cy * cy
  let noise = 1234567
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i + 3] === 0) continue
      const more = light[Math.round(data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114)]!
      let r = (data[i]! + more - 128) * gain + 128 + lift + warm + tint / 2, g = (data[i + 1]! + more - 128) * gain + 128 + lift - tint, b = (data[i + 2]! + more - 128) * gain + 128 + lift - warm + tint / 2
      const grey = r * 0.299 + g * 0.587 + b * 0.114
      r = grey + (r - grey) * colour; g = grey + (g - grey) * colour; b = grey + (b - grey) * colour
      if (a.vignette) {
        const d = ((x - cx) ** 2 + (y - cy) ** 2) / far, dark = 1 - a.vignette * Math.max(0, d - 0.18) * 1.15
        r *= dark; g *= dark; b *= dark
      }
      if (a.grain) {
        noise = (noise * 1103515245 + 12345) & 0x7fffffff
        const n = ((noise >> 12) % 256 / 255 - 0.5) * a.grain * 90
        r += n; g += n; b += n
      }
      data[i] = clamp(r); data[i + 1] = clamp(g); data[i + 2] = clamp(b)
    }
  }
}
export const isToned = (a: Adjust): boolean => Boolean(a.brightness || a.contrast || a.highlights || a.shadows || a.whites || a.blacks || a.saturation || a.warmth || a.tint || a.grain || a.vignette)
