/** Dessine une création. Le même code sert à l'écran, à l'aperçu et au fichier final : ce que je vois est ce que j'obtiens. */
import type { CraftImage, Design, ImageLayer, Layer, ShapeLayer, TextLayer } from '@shared/types'
import { blur, isToned, tone } from '@rules/pixels'

type Picture = ImageBitmap | HTMLCanvasElement
type Pen = CanvasRenderingContext2D
export const canvasOf = (width: number, height: number): HTMLCanvasElement => {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(width))
  c.height = Math.max(1, Math.round(height))
  return c
}
export const penOf = (c: HTMLCanvasElement): Pen => c.getContext('2d', { willReadFrequently: true })!

// ───────────── Images et polices en mémoire ─────────────
const pictures = new Map<string, Picture>()
const loading = new Map<string, Promise<Picture>>()
/** Une toile de travail (pinceau) prend la place d'un fichier le temps du geste. */
export const setLive = (src: string, canvas: HTMLCanvasElement): void => { pictures.set(src, canvas) }
export const dropLive = (src: string): void => { pictures.delete(src) }
/** Création fermée : ses images rendent leur mémoire. Une image agrandie en prend beaucoup. */
export const forget = (): void => {
  for (const p of pictures.values()) if ('close' in p) p.close()
  pictures.clear()
}
export const pictureOf = (src: string): Picture | undefined => pictures.get(src)
export function load(src: string): Promise<Picture> {
  const known = pictures.get(src)
  if (known) return Promise.resolve(known)
  const going = loading.get(src) ?? (async () => {
    const answer = await fetch(src)
    if (!answer.ok) throw new Error('An image of this design is missing.')
    const picture = await createImageBitmap(await answer.blob())
    pictures.set(src, picture)
    return picture
  })().finally(() => loading.delete(src))
  loading.set(src, going)
  return going
}
const css = (l: Pick<TextLayer, 'font' | 'bold' | 'italic'>, size: number): string => `${l.italic ? 'italic ' : ''}${l.bold ? '700' : '400'} ${size}px "${l.font}", "Inter Variable", sans-serif`
/** Mes polices ajoutées : chargées une fois, sous leur nom. */
const added = new Set<string>()
export async function addFont(name: string, src: string): Promise<void> {
  if (added.has(name)) return
  added.add(name)
  try {
    const face = new FontFace(name, await (await fetch(src)).arrayBuffer())
    document.fonts.add(await face.load())
  } catch {
    added.delete(name)
  }
}
/** Attend tout ce que la création utilise. Une image perdue ne bloque pas le reste. */
export async function ready(d: Design): Promise<void> {
  const wanted = d.layers.flatMap((l) => (l.type === 'image' ? [l.image, l.mask] : [])).filter((i): i is CraftImage => i !== null)
  await Promise.all([
    ...wanted.map((i) => load(i.src).catch(() => undefined)),
    ...d.layers.map((l) => (l.type === 'text' ? document.fonts.load(css(l, 40), l.text).catch(() => undefined) : undefined))
  ])
}

// ───────────── Texte ─────────────
const ruler = canvasOf(8, 8)
interface Measured { width: number; height: number; lines: { text: string; width: number }[]; rise: number }
function measure(l: Pick<TextLayer, 'text' | 'font' | 'bold' | 'italic' | 'size' | 'spacing' | 'lineHeight' | 'stretch'>): Measured {
  const pen = penOf(ruler)
  pen.font = css(l, l.size)
  let top = 0, low = 0
  const all = (l.text || ' ').split('\n').map((text, i, list) => {
    const m = pen.measureText(text || ' ')
    if (i === 0) top = m.actualBoundingBoxAscent
    if (i === list.length - 1) low = m.actualBoundingBoxDescent
    return { text, width: m.width + l.spacing * Math.max(0, [...text].length - 1) }
  })
  // La boîte serre les lettres : un nom géant se place au bord sans vide au-dessus.
  const height = top + low + l.size * l.lineHeight * (all.length - 1)
  return { width: Math.max(4, ...all.map((x) => x.width)), height: Math.max(4, height) * l.stretch, lines: all, rise: top }
}
/** Le texte garde son bord gauche, son milieu ou son bord droit quand ses mots changent. */
export function fitBox(l: TextLayer): TextLayer {
  const m = measure(l), grow = (m.width - l.width) / 2, side = l.align === 'left' ? 1 : l.align === 'right' ? -1 : 0
  const a = (l.rotation * Math.PI) / 180
  return { ...l, width: m.width, height: m.height, x: l.x + Math.cos(a) * grow * side, y: l.y + Math.sin(a) * grow * side }
}
/** La taille et l'étirement qui remplissent exactement une boîte. */
export function fitText(text: string, font: string, width: number, height: number): Pick<TextLayer, 'size' | 'stretch' | 'width' | 'height'> {
  const one = { text, font, bold: false, italic: false, size: 100, spacing: 0, lineHeight: 1, stretch: 1 }, m = measure(one), size = (100 * width) / m.width
  // Un nom court ne devient pas un mur : au plus une fois et demie la hauteur voulue.
  const natural = (m.height * size) / 100, limited = natural > height * 1.2 ? (size * height * 1.2) / natural : size
  const stretch = Math.min(3.2, Math.max(1, height / ((m.height * limited) / 100)))
  return { size: limited, stretch, width: (m.width * limited) / 100, height: ((m.height * limited) / 100) * stretch }
}

// ───────────── Un calque, prêt à poser ─────────────
interface Sprite { canvas: HTMLCanvasElement; pad: number }
function paintText(l: TextLayer, scale: number, pad: number): HTMLCanvasElement {
  const m = measure(l), c = canvasOf(l.width * scale + pad * 2, l.height * scale + pad * 2), pen = penOf(c)
  pen.translate(pad, pad)
  pen.scale(scale, scale * l.stretch)
  pen.font = css(l, l.size)
  const tall = l.height / l.stretch
  if (l.color2) {
    const fill = pen.createLinearGradient(0, 0, 0, tall)
    fill.addColorStop(0, l.color)
    fill.addColorStop(1, l.color2)
    pen.fillStyle = fill
  } else pen.fillStyle = l.color
  m.lines.forEach((line, i) => {
    let x = l.align === 'left' ? 0 : l.align === 'right' ? l.width - line.width : (l.width - line.width) / 2
    const y = m.rise + i * l.size * l.lineHeight
    if (!l.spacing) return pen.fillText(line.text, x, y)
    for (const letter of line.text) {
      pen.fillText(letter, x, y)
      x += pen.measureText(letter).width + l.spacing
    }
  })
  return c
}
function paintShape(l: ShapeLayer, scale: number, pad: number): HTMLCanvasElement {
  const c = canvasOf(l.width * scale + pad * 2, l.height * scale + pad * 2), pen = penOf(c), { width: w, height: h } = l
  pen.translate(pad, pad)
  pen.scale(scale, scale)
  const fill = pen.createLinearGradient(0, 0, 0, h)
  fill.addColorStop(0, l.shape === 'fade' ? `${l.color}00` : l.color)
  fill.addColorStop(1, l.shape === 'fade' ? l.color : l.color2 ?? l.color)
  pen.fillStyle = fill
  pen.strokeStyle = l.color
  pen.lineWidth = l.thickness
  pen.beginPath()
  switch (l.shape) {
    case 'ellipse': pen.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); pen.fill(); break
    case 'line': pen.roundRect(0, 0, w, h, h / 2); pen.fill(); break
    case 'frame': pen.roundRect(l.thickness / 2, l.thickness / 2, w - l.thickness, h - l.thickness, l.radius); pen.stroke(); break
    case 'dots': {
      // Trame d'imprimerie : des points plus gros en haut et en bas, presque rien au milieu.
      const step = Math.max(4, l.thickness)
      pen.fillStyle = l.color
      for (let y = step / 2; y < h; y += step) {
        const v = y / h, size = Math.abs(v - 0.55) * 1.5
        for (let x = step / 2; x < w; x += step) {
          const r = step * 0.48 * Math.min(1, Math.max(0.12, size + 0.22 * Math.sin((x / w) * 5 + v * 4)))
          pen.moveTo(x + r, y)
          pen.arc(x, y, r, 0, Math.PI * 2)
        }
      }
      pen.fill()
      break
    }
    default: pen.roundRect(0, 0, w, h, l.radius); pen.fill()
  }
  return c
}
/** Dessine en petit puis agrandit : un grand flou coûte autant qu'un petit. */
function softened(source: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  const less = Math.max(1, radius / 6), small = canvasOf(source.width / less, source.height / less), pen = penOf(small)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(source, 0, 0, small.width, small.height)
  const data = pen.getImageData(0, 0, small.width, small.height)
  blur(data.data, small.width, small.height, radius / less / 1.6)
  pen.putImageData(data, 0, 0)
  const out = canvasOf(source.width, source.height), back = penOf(out)
  back.imageSmoothingQuality = 'high'
  back.drawImage(small, 0, 0, out.width, out.height)
  return out
}
{ softened }
function paintImage(l: ImageLayer, scale: number, pad: number): HTMLCanvasElement {
  const w = Math.max(1, Math.round(l.width * scale)), h = Math.max(1, Math.round(l.height * scale)), picture = pictures.get(l.image.src)
  let c = canvasOf(w, h)
  const pen = penOf(c)
  pen.imageSmoothingQuality = 'high'
  const lay = (from: Picture, on: Pen): void => {
    on.save()
    if (l.flip) { on.translate(w, 0); on.scale(-1, 1) }
    on.drawImage(from, l.crop.x * from.width, l.crop.y * from.height, l.crop.width * from.width, l.crop.height * from.height, 0, 0, w, h)
    on.restore()
  }
  if (picture) lay(picture, pen)
  const a = l.adjust
  if (a.pixels > 0) {
    const size = Math.max(2, a.pixels * scale), small = canvasOf(w / size, h / size)
    penOf(small).drawImage(c, 0, 0, small.width, small.height)
    pen.clearRect(0, 0, w, h)
    pen.imageSmoothingEnabled = false
    pen.drawImage(small, 0, 0, w, h)
  }
  if (a.blur > 0) c = softened(c, a.blur * scale)
  const top = penOf(c)
  if (isToned(a)) {
    const data = top.getImageData(0, 0, w, h)
    tone(data.data, w, h, a)
    top.putImageData(data, 0, 0)
  }
  const mask = l.mask && pictures.get(l.mask.src)
  if (mask) {
    top.globalCompositeOperation = 'destination-in'
    top.imageSmoothingQuality = 'high'
    lay(mask, top)
  }
  if (!pad) return c
  const out = canvasOf(w + pad * 2, h + pad * 2)
  penOf(out).drawImage(c, pad, pad)
  return out
}
const tinted = (source: HTMLCanvasElement, color: string): HTMLCanvasElement => {
  const c = canvasOf(source.width, source.height), pen = penOf(c)
  pen.drawImage(source, 0, 0)
  pen.globalCompositeOperation = 'source-in'
  pen.fillStyle = color
  pen.fillRect(0, 0, c.width, c.height)
  return c
}
/** Le cœur d'un tube allumé : la couleur du calque, presque blanche, à peine teintée par sa lueur. */
function core(color: string, glow: string): string {
  const read = (c: string): number[] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), [own, lit] = [read(color), read(glow)]
  return `rgb(${own.map((v, i) => Math.round((v * 0.2 + 255 * 0.8) * 0.88 + lit[i]! * 0.12)).join(' ')})`
}
/** Une image garde ses couleurs : seul un texte ou une forme devient un tube. */
function neonLight(canvas: HTMLCanvasElement, l: Layer, scale: number): HTMLCanvasElement {
  const s = l.shadow!, c = canvasOf(canvas.width, canvas.height), pen = penOf(c), shape = tinted(canvas, s.color), size = Math.max(1, s.size * scale)
  const lay = (halo: HTMLCanvasElement, strength: number): void => {
    for (let left = strength; left > 0; left--) { pen.globalAlpha = Math.min(1, left); pen.drawImage(halo, 0, 0) }
  }
  lay(softened(shape, size), s.strength * 1.6)
  lay(softened(shape, size * 0.4), s.strength * 1.6)
  lay(softened(shape, Math.max(1, size * 0.13)), s.strength * 1.8)
  pen.globalAlpha = 1
  pen.drawImage(l.type === 'image' ? canvas : tinted(canvas, core(l.color, s.color)), 0, 0)
  return c
}
function paint(l: Layer, scale: number): Sprite {
  const around = (l.outline?.size ?? 0) + (l.shadow ? l.shadow.size * 1.4 + Math.max(Math.abs(l.shadow.x), Math.abs(l.shadow.y)) : 0)
  // Une police manuscrite dépasse de sa boîte.
  const pad = Math.ceil((around + (l.type === 'text' ? l.size * 0.7 * Math.max(1, l.stretch) : 0)) * scale)
  let canvas = l.type === 'text' ? paintText(l, scale, pad) : l.type === 'shape' ? paintShape(l, scale, pad) : paintImage(l, scale, pad)
  if (l.outline && l.outline.size > 0) {
    const shape = tinted(canvas, l.outline.color), c = canvasOf(canvas.width, canvas.height), pen = penOf(c), r = l.outline.size * scale
    for (const reach of r > 6 ? [r, r / 2] : [r]) for (let i = 0; i < 32; i++) pen.drawImage(shape, Math.cos((i * Math.PI) / 16) * reach, Math.sin((i * Math.PI) / 16) * reach)
    pen.drawImage(canvas, 0, 0)
    canvas = c
  }
  if (l.shadow?.neon && l.shadow.size > 0) canvas = neonLight(canvas, l, scale)
  else if (l.shadow && l.shadow.strength > 0) {
    const s = l.shadow, c = canvasOf(canvas.width, canvas.height), pen = penOf(c)
    const halo = s.size > 0 ? softened(tinted(canvas, s.color), s.size * scale) : tinted(canvas, s.color)
    // Au-delà de 0,5, l'ombre se pose deux fois : une lueur reste vive malgré le flou.
    for (let left = s.strength * 2; left > 0; left--) {
      pen.globalAlpha = Math.min(1, left)
      pen.drawImage(halo, s.x * scale, s.y * scale)
    }
    pen.globalAlpha = 1
    pen.drawImage(canvas, 0, 0)
    canvas = c
  }
  return { canvas, pad }
}

/** Garde chaque calque dessiné : le déplacer, le tourner ou le mêler au reste ne le redessine pas. */
export class Painter {
  private kept = new Map<string, { key: string; sprite: Sprite }>()
  /** Change à chaque trait de pinceau : la toile a la même adresse, pas le même contenu. */
  strokes = 0
  sprite(l: Layer, scale: number): Sprite {
    const { x: _x, y: _y, rotation: _r, opacity: _o, blend: _b, name: _n, hidden: _h, locked: _l, ...look } = l
    const live = l.type === 'image' && [l.image.src, l.mask?.src].some((s) => s?.startsWith('live:'))
    const missing = l.type === 'image' && (!pictures.has(l.image.src) || (l.mask !== null && !pictures.has(l.mask.src)))
    const key = `${scale}|${live ? this.strokes : ''}|${missing}|${JSON.stringify(look)}`
    const old = this.kept.get(l.id)
    if (old?.key === key) return old.sprite
    const sprite = paint(l, scale)
    this.kept.set(l.id, { key, sprite })
    return sprite
  }
  draw(pen: Pen, d: Design, scale: number): void {
    pen.setTransform(1, 0, 0, 1, 0, 0)
    pen.globalAlpha = 1
    pen.globalCompositeOperation = 'source-over'
    pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height)
    if (d.background) {
      pen.fillStyle = d.background
      pen.fillRect(0, 0, pen.canvas.width, pen.canvas.height)
    }
    pen.imageSmoothingQuality = 'high'
    for (const l of d.layers) {
      if (l.hidden || l.opacity <= 0) continue
      const { canvas, pad } = this.sprite(l, scale)
      pen.setTransform(1, 0, 0, 1, 0, 0)
      pen.translate(l.x * scale, l.y * scale)
      pen.rotate((l.rotation * Math.PI) / 180)
      pen.globalAlpha = l.opacity
      pen.globalCompositeOperation = l.blend === 'normal' ? 'source-over' : l.blend
      pen.drawImage(canvas, (-l.width * scale) / 2 - pad, (-l.height * scale) / 2 - pad)
    }
    pen.setTransform(1, 0, 0, 1, 0, 0)
    pen.globalAlpha = 1
    pen.globalCompositeOperation = 'source-over'
    for (const id of this.kept.keys()) if (!d.layers.some((l) => l.id === id)) this.kept.delete(id)
  }
  /** La zone peinte à redessiner, posée sur son image. */
  drawArea(pen: Pen, l: ImageLayer, area: HTMLCanvasElement, scale: number): void {
    const w = l.width * scale, h = l.height * scale
    pen.save()
    pen.translate(l.x * scale, l.y * scale)
    pen.rotate((l.rotation * Math.PI) / 180)
    if (l.flip) pen.scale(-1, 1)
    pen.globalAlpha = 0.6
    pen.drawImage(area, l.crop.x * area.width, l.crop.y * area.height, l.crop.width * area.width, l.crop.height * area.height, -w / 2, -h / 2, w, h)
    pen.restore()
  }
  /** Le calque visible sous ce point : pas seulement sa boîte, ses vrais pixels. */
  hit(d: Design, x: number, y: number, scale: number): Layer | undefined {
    for (const l of [...d.layers].reverse()) {
      if (l.hidden || l.locked) continue
      const { canvas, pad } = this.sprite(l, scale), a = (-l.rotation * Math.PI) / 180, dx = x - l.x, dy = y - l.y
      const px = (dx * Math.cos(a) - dy * Math.sin(a) + l.width / 2) * scale + pad, py = (dx * Math.sin(a) + dy * Math.cos(a) + l.height / 2) * scale + pad
      const near = l.type === 'image' ? 1 : 10
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue
      const seen = penOf(canvas).getImageData(Math.round(px) - near, Math.round(py) - near, near * 2, near * 2).data
      for (let i = 3; i < seen.length; i += 4) if (seen[i]! > 24) return l
    }
    return undefined
  }
}
/** La création entière en fichier. */
export async function toCanvas(d: Design, longest?: number): Promise<HTMLCanvasElement> {
  await ready(d)
  const scale = longest ? Math.min(1, longest / Math.max(d.width, d.height)) : (d.sharp ?? 1), c = canvasOf(d.width * scale, d.height * scale)
  new Painter().draw(penOf(c), d, scale)
  return c
}
export const toBase64 = (c: HTMLCanvasElement, type = 'image/png'): string => c.toDataURL(type, 0.86).split(',')[1]!
