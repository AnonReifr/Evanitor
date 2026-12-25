import { create } from 'zustand'
import { newId } from '@rules/id'
import type { CraftImage, Design, DetailPart, ImageLayer, Layer } from '@shared/types'
import { accentOf, change, complete, FONTS, FULL, newDesign, NO_ADJUST, placeImage, redo, sharpen, START, template, undo, write, type History, type TemplateId } from '@rules/craft'
import { autoAdjust, blur } from '@rules/pixels'
import { api } from '@/platform/api'
import { attempt, go, queryClient, refresh, showError } from '@/lib/state'
import { addFont, canvasOf, dropLive, fitBox, fitText, forget, load, pictureOf, penOf, ready, setLive, toBase64, toCanvas } from './render'

/** move : choisir et déplacer. Les autres peignent sur l'image choisie. */
export type Tool = 'move' | 'erase' | 'restore' | 'blur' | 'area'
interface CraftState {
  history: History | null
  selected: string | null
  tool: Tool
  brush: number
  /** Travail en cours sur la carte graphique, dit en clair ; vide sinon. */
  busy: string
  saving: 'saved' | 'dirty' | 'error'
  /** Compte les traits de pinceau : la toile change sans changer d'adresse. */
  strokes: number
  /** La zone peinte à redessiner, à la taille de l'image choisie. */
  area: HTMLCanvasElement | null
  /** L'avant posé sur l'après, avec un curseur sur l'image. */
  compare: 'upscale' | 'adjust' | null
  /** Les images d'avant leur agrandissement, par calque, le temps de la séance. to : l'image agrandie. */
  small: Record<string, { to: string; image: CraftImage; mask: CraftImage | null }>
}
export const useCraft = create<CraftState>(() => ({ history: null, selected: null, tool: 'move', brush: 60, busy: '', saving: 'saved', strokes: 0, area: null, compare: null, small: {} }))
const set = useCraft.setState, get = useCraft.getState
export const current = (): Design | undefined => get().history?.now
const FONT_NAMES = (): string[] => [...(queryClient.getQueryData<{ name: string }[]>(['fonts']) ?? []).map((f) => f.name), ...FONTS]

/** Mes polices ajoutées, prêtes à servir. */
export async function readFonts(): Promise<{ name: string; src: string }[]> {
  const list = await api.craft.fonts()
  await Promise.all(list.map((f) => addFont(f.name, f.src)))
  return list
}

// ───────────── Enregistrement automatique ─────────────
let timer: number | undefined
let going: Promise<void> = Promise.resolve()
function later(): void {
  set({ saving: 'dirty' })
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void flush(), 900)
}
export function flush(): Promise<void> {
  window.clearTimeout(timer)
  going = going.then(async () => {
    const d = current()
    if (!d || get().saving !== 'dirty') return
    set({ saving: 'saved' })
    try {
      await api.craft.save(d, toBase64(await toCanvas(d, 480), 'image/webp'))
    } catch (error) {
      set({ saving: 'error' })
      showError(error)
    }
  })
  return going
}

// ───────────── Modifier ─────────────
/** key : regroupe un même geste en une seule annulation. */
export function edit(next: (d: Design) => Design, key = ''): void {
  const h = get().history
  if (!h) return
  const now = next(h.now)
  if (now === h.now) return
  set({ history: change(h, now, key) })
  later()
}
/** Pendant un geste : montre, sans rien ajouter à l'historique. */
export const show = (next: (d: Design) => Design): void => set((s) => (s.history ? { history: { ...s.history, now: next(s.history.now) } } : s))
/** Fin d'un geste : before devient l'étape à laquelle revenir. */
export function commit(before: Design): void {
  const h = get().history
  if (!h || h.now === before) return
  set({ history: change({ ...h, now: before }, h.now) })
  later()
}
export const patchLayer = (id: string, next: (l: Layer) => Layer, key = ''): void => edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? next(l) : l)) }), key && `${id}:${key}`)
/** Change un calque ; un texte se remesure. */
export function patch(id: string, part: Partial<Layer>, key = ''): void {
  patchLayer(id, (l) => {
    const next = { ...l, ...part } as Layer
    return next.type === 'text' ? fitBox(next) : next
  }, key)
  const font = 'font' in part && part.font
  // Une police pas encore lue change la taille des mots une fois arrivée.
  if (font) void document.fonts.load(`40px "${font}"`).then(() => patchLayer(id, (l) => (l.type === 'text' ? fitBox(l) : l), 'font'))
}
/** Le texte, et la signature qui va avec, remesurés. */
export const writeText = (id: string, text: string): void => edit((d) => ({ ...d, layers: write(d.layers, id, text).map((l, i) => (l !== d.layers[i] && l.type === 'text' ? fitBox(l) : l)) }), `${id}:text`)
export function add(...layers: Layer[]): void {
  const fit = layers.map((l) => (l.type === 'text' ? fitBox(l) : l))
  edit((d) => ({ ...d, layers: [...d.layers, ...fit] }))
  set({ selected: fit.at(-1)!.id, tool: 'move', area: null })
}
export const pickLayer = (selected: string | null): void => set((s) => (s.selected === selected ? s : { selected, tool: 'move', area: null, compare: null }))
export function removeLayer(id: string): void {
  edit((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }))
  pickLayer(null)
}
export function duplicate(id: string): void {
  const l = current()?.layers.find((x) => x.id === id)
  if (l) add({ ...l, id: newId(), x: l.x + 24, y: l.y + 24 })
}
const step = (to: (h: History) => History): void => {
  const h = get().history
  if (!h || to(h) === h) return
  const next = to(h)
  set((s) => ({ history: next, tool: 'move', area: null, compare: null, selected: next.now.layers.some((l) => l.id === s.selected) ? s.selected : null }))
  void ready(next.now).then(() => set((s) => ({ strokes: s.strokes + 1 })))
  later()
}
export const back = (): void => step(undo)
export const forward = (): void => step(redo)

// ───────────── Ouvrir et créer ─────────────
export async function open(id: string): Promise<void> {
  await flush()
  const design = complete(await api.craft.get(id))
  await readFonts().catch(() => undefined)
  await ready(design)
  set({ history: START(design), selected: null, tool: 'move', saving: 'saved', area: null })
}
export async function start(design: Design): Promise<void> {
  await flush()
  await ready(design)
  const first = await toCanvas(design, 480)
  await api.craft.save(design, toBase64(first, 'image/webp'))
  set({ history: START(design), selected: null, tool: 'move', saving: 'saved', area: null })
  go({ name: 'studio', tab: 'photocraft', design: design.id })
}
export async function close(): Promise<void> {
  await flush()
  set({ history: null, selected: null, area: null, compare: null, small: {} })
  forget()
}
export interface Source { src: string; name: string; botId: string | null; title: string }
/** Une image de l'app, ouverte à sa taille. */
export async function editImage(from: Source): Promise<void> {
  await attempt(async () => {
    const image = await api.craft.use(from.src), design = newDesign(from.title || from.name, image.width, image.height, from.botId), layer = placeImage(design, image, 'Image')
    await start({ ...design, background: null, layers: [layer] })
    set({ selected: layer.id })
  })
}
async function working<T>(task: () => Promise<T>): Promise<T | undefined> {
  if (get().busy) return undefined
  set({ busy: 'Getting ready…' })
  return attempt(task).finally(() => set({ busy: '' }))
}
const accentFrom = async (image: CraftImage): Promise<string> => {
  const small = canvasOf(80, 100), pen = penOf(small)
  pen.drawImage(await load(image.src), 0, 0, 80, 100)
  return accentOf(pen.getImageData(0, 0, 80, 100).data, pen.getImageData(52, 80, 28, 16).data)
}
/** Un modèle complet à partir d'une seule image. */
export const makeTemplate = (id: TemplateId, image: CraftImage, name: string, botId: string | null): Promise<unknown> => working(async () => {
  await readFonts().catch(() => undefined)
  const known = FONT_NAMES(), design = newDesign(name || 'Design', 1024, 1536, botId)
  await Promise.all(['League Gothic', 'Mrs Saint Delafield', 'Playfair Display'].map((f) => document.fonts.load(`40px "${f}"`)))
  const { image: clean, mask } = await api.craft.cutout(image.src)
  const layers = template(design, id, { image, clean, mask, name, accent: await accentFrom(image), fonts: known, fit: fitText })
  await start({ ...design, background: id === 'glow' ? null : design.background, layers: layers.map((l) => (l.type === 'text' ? fitBox(l) : l)) })
})

// ───────────── Retouches ─────────────
const imageOf = (id: string): ImageLayer | undefined => {
  const l = current()?.layers.find((x) => x.id === id)
  return l?.type === 'image' ? l : undefined
}
/** Le calque a pu changer pendant l'attente : seule l'image est remplacée. */
async function replace(id: string, part: Partial<ImageLayer>): Promise<void> {
  await Promise.all([part.image, part.mask].map((i) => (i ? load(i.src) : undefined)))
  patchLayer(id, (l) => (l.type === 'image' ? { ...l, ...part } : l))
}
export const cutout = (id: string): Promise<unknown> => working(async () => {
  const l = imageOf(id)
  if (!l) return
  const from = l.original ?? l.image, { image, mask } = await api.craft.cutout(from.src)
  await replace(id, { image, mask, original: from })
})
/** Le décor devient flou, le personnage reste net : deux calques, encore modifiables. */
export const blurBackground = (id: string): Promise<unknown> => working(async () => {
  const l = imageOf(id)
  if (!l) return
  const from = l.original ?? l.image, { image, mask } = await api.craft.cutout(from.src), front = newId()
  await Promise.all([load(image.src), load(mask.src), load(from.src)])
  edit((d) => ({ ...d, layers: d.layers.flatMap((x) => (x.id !== id || x.type !== 'image' ? [x] : [
    { ...x, name: 'Background', image: from, mask: null, original: null, outline: null, shadow: null, adjust: { ...x.adjust, blur: Math.round(x.width / 60) } }, { ...x, id: front, name: 'Subject', image, mask, original: from }
  ])) }))
  set({ selected: front })
})
export const restoreOriginal = (id: string): void => {
  const l = imageOf(id)
  if (l) void replace(id, { image: l.original ?? l.image, mask: null, original: null })
}
export const detail = (id: string, parts: DetailPart[], strength: number, prompt: string): Promise<unknown> => working(async () => {
  const l = imageOf(id), painted = get().area
  if (!l) return
  const mask = painted ? (await api.craft.keep(toBase64(painted))).src : undefined
  const { image } = await api.craft.detail(l.image.src, { parts, mask, strength, prompt })
  await replace(id, { image })
  set({ area: null, tool: 'move' })
})
/** L'image, sa découpe et son original grandissent ensemble : revenir en arrière ou détourer encore ne perd rien. */
export const upscale = (id: string, factor: 2 | 4): Promise<unknown> => working(async () => {
  const l = imageOf(id)
  if (!l) return
  const wanted = [l.image, l.mask, l.original].filter((i): i is CraftImage => i !== null)
  const made = await api.craft.upscale(wanted.map((i) => i.src), factor), of = (i: CraftImage | null): CraftImage | null => (i ? made[wanted.indexOf(i)]! : null)
  await Promise.all([l.image, l.mask].map((i) => (i ? load(of(i)!.src) : undefined)))
  set((s) => ({ small: { ...s.small, [id]: { to: of(l.image)!.src, image: l.image, mask: l.mask } } }))
  edit((d) => {
    const next = d.layers.map((x) => (x.id === id && x.type === 'image' ? { ...x, image: of(l.image)!, mask: of(l.mask), original: of(l.original) } : x)), grown = next.find((x) => x.id === id)
    return grown?.type === 'image' ? sharpen({ ...d, layers: next }, grown, factor) : d
  })
  set({ selected: id, tool: 'move', area: null, compare: 'upscale' })
})
/** La création telle qu'elle était avant : même mise en page, seul le calque choisi change. */
export function before(d: Design, s: Pick<CraftState, 'compare' | 'selected' | 'small'>): Design | undefined {
  const l = d.layers.find((x) => x.id === s.selected), old = s.small[s.selected ?? '']
  if (!s.compare || l?.type !== 'image' || (s.compare === 'upscale' && old?.to !== l.image.src)) return undefined
  const was: ImageLayer = s.compare === 'upscale' ? { ...l, image: old!.image, mask: old!.mask } : { ...l, adjust: NO_ADJUST }
  return { ...d, layers: d.layers.map((x) => (x === l ? was : x)) }
}
/** Un clic : la lumière et les couleurs se règlent d'après l'image. Le flou, le grain et la vignette restent. */
export const autoTune = (id: string): Promise<unknown> => attempt(async () => {
  const l = imageOf(id)
  if (!l) return
  const picture = await load(l.image.src), k = Math.min(1, 200 / Math.max(picture.width, picture.height)), small = canvasOf(picture.width * k, picture.height * k), pen = penOf(small)
  pen.drawImage(picture, 0, 0, small.width, small.height)
  const mask = l.mask && await load(l.mask.src)
  if (mask) {
    pen.globalCompositeOperation = 'destination-in'
    pen.drawImage(mask, 0, 0, small.width, small.height)
  }
  const found = autoAdjust(pen.getImageData(0, 0, small.width, small.height).data)
  patchLayer(id, (x) => (x.type === 'image' ? { ...x, adjust: { ...x.adjust, ...found } } : x))
})
export const swapImage = async (id: string, image: CraftImage): Promise<void> => {
  const l = imageOf(id)
  if (l) await replace(id, { image, mask: null, original: null, crop: FULL, height: (l.width * image.height) / image.width })
}

// ───────────── Pinceau ─────────────
interface Stroke { id: string; before: Design; canvas: HTMLCanvasElement; src: string; soft?: HTMLCanvasElement; last?: { x: number; y: number } }
let stroke: Stroke | null = null
const copy = (width: number, height: number, from?: string): HTMLCanvasElement => {
  const c = canvasOf(width, height), pen = penOf(c), picture = from ? pictureOf(from) : undefined
  if (picture) pen.drawImage(picture, 0, 0, c.width, c.height)
  else if (!from) { pen.fillStyle = '#fff'; pen.fillRect(0, 0, c.width, c.height) }
  return c
}
export function beginStroke(id: string): boolean {
  const l = imageOf(id), before = current(), { tool } = get()
  if (!l || !before || tool === 'move' || stroke) return false
  const { width, height } = l.image, src = `live:${newId()}`
  if (tool === 'area') {
    const canvas = get().area ?? canvasOf(width, height)
    stroke = { id, before, canvas, src: '' }
    set({ area: canvas })
    return true
  }
  const canvas = tool === 'blur' ? copy(width, height, l.image.src) : copy(width, height, l.mask?.src)
  stroke = { id, before, canvas, src }
  if (tool === 'blur') {
    // L'image entière floutée une fois ; le pinceau en découvre un morceau.
    const less = Math.max(1, Math.max(width, height) / 700), small = copy(width / less, height / less, l.image.src), pen = penOf(small), data = pen.getImageData(0, 0, small.width, small.height)
    blur(data.data, small.width, small.height, 5)
    pen.putImageData(data, 0, 0)
    stroke.soft = small
  }
  setLive(src, canvas)
  const file: CraftImage = { src, width, height }
  show((d) => ({ ...d, layers: d.layers.map((x) => (x.id === id && x.type === 'image' ? { ...x, ...(tool === 'blur' ? { image: file } : { mask: file }) } : x)) }))
  return true
}
/** Un second doigt se pose pour zoomer : le trait commencé n'a pas eu lieu. Une zone peinte garde ses traits d'avant. */
export function dropStroke(): void {
  if (!stroke) return
  const { before, src } = stroke
  stroke = null
  if (src) show(() => before)
}
/** to : en pixels de l'image ; size : diamètre du pinceau, idem. */
export function paintTo(to: { x: number; y: number }, size: number): void {
  if (!stroke) return
  const { tool } = get(), { canvas, last = to } = stroke, r = Math.max(1, size / 2), pen = penOf(canvas)
  const dabs = Math.max(1, Math.ceil(Math.hypot(to.x - last.x, to.y - last.y) / (r * 0.3)))
  for (let i = 1; i <= dabs; i++) {
    const x = last.x + ((to.x - last.x) * i) / dabs, y = last.y + ((to.y - last.y) * i) / dabs
    pen.save()
    if (stroke.soft) {
      pen.beginPath()
      pen.arc(x, y, r, 0, Math.PI * 2)
      pen.clip()
      pen.globalAlpha = 0.5
      const k = stroke.soft.width / canvas.width
      pen.drawImage(stroke.soft, (x - r) * k, (y - r) * k, 2 * r * k, 2 * r * k, x - r, y - r, 2 * r, 2 * r)
    } else {
      const edge = pen.createRadialGradient(x, y, r * 0.55, x, y, r)
      // Seule l'opacité compte ; le corail se voit sur toutes les images.
      edge.addColorStop(0, '#f2645aff')
      edge.addColorStop(1, '#f2645a00')
      pen.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over'
      pen.fillStyle = edge
      pen.fillRect(x - r, y - r, r * 2, r * 2)
    }
    pen.restore()
  }
  stroke.last = to
  set((s) => ({ strokes: s.strokes + 1 }))
}
export async function endStroke(): Promise<void> {
  const done = stroke
  stroke = null
  if (!done || !done.src) return
  await attempt(async () => {
    const file = await api.craft.keep(toBase64(done.canvas))
    setLive(file.src, done.canvas)
    // L'adresse de travail laisse place au fichier, partout où elle est encore montrée.
    const settle = (i: CraftImage | null): CraftImage | null => (i?.src === done.src ? file : i)
    show((d) => ({ ...d, layers: d.layers.map((x) => (x.type === 'image' ? { ...x, image: settle(x.image)!, mask: settle(x.mask) } : x)) }))
    commit(done.before)
    dropLive(done.src)
  })
}

// ───────────── Sortie ─────────────
export async function saveTo(botId: string, slot: Parameters<typeof api.images.saveComposed>[1]): Promise<boolean> {
  const d = current()
  if (!d) return false
  const id = await attempt(async () => api.images.saveComposed(botId, slot, toBase64(await toCanvas(d))), 'Saved with this character’s images.')
  if (id) {
    refresh('images', 'bots')
    if (d.botId !== botId) edit((x) => ({ ...x, botId }), 'bot')
  }
  return Boolean(id)
}
export const download = (): Promise<unknown> => attempt(async () => {
  const d = current()!
  return api.craft.download(d.name || 'design', toBase64(await toCanvas(d)))
}, (path) => `Saved: ${path}`)
