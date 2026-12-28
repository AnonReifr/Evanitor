import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Press, type ReactNode } from 'react'
import { ChevronsLeftRight, Minus, Plus, RotateCw, X } from 'lucide-react'
import type { Design, Layer } from '@shared/types'
import { angleTo, resize, snap, toPixel, type Handle, type Point } from '@rules/craft'
import { useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { MOBILE } from '@/platform'
import { Button } from '@/components/ui/button'
import { Painter, penOf } from './render'
import { back, before as earlier, beginStroke, commit, current, dropStroke, duplicate, endStroke, forward, paintTo, patchLayer, pickLayer, removeLayer, show, useCraft } from './store'

const CORNERS: [Handle, string][] = [['nw', 'nwse'], ['ne', 'nesw'], ['se', 'nwse'], ['sw', 'nesw']]
const SIDES: [Handle, string][] = [['n', 'ns'], ['e', 'ew'], ['s', 'ns'], ['w', 'ew']]
const AT: Record<Handle, [number, number]> = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] }
const sidesOf = (l: Layer): Handle[] => (l.type === 'text' ? ['n', 's'] : l.type === 'shape' && l.shape === 'line' ? ['e', 'w'] : ['n', 'e', 's', 'w'])
/** Ce que fait le doigt ou la souris en ce moment. */
type Gesture =
  | { kind: 'move' | 'turn'; layer: Layer; from: Point; before: Design }
  | { kind: 'size'; handle: Handle; layer: Layer; from: Point; before: Design }
  /** Deux doigts : la vue s'approche et glisse, la création ne change pas. spot : le point tenu entre les doigts. */
  | { kind: 'view'; zoom: number; far: number; spot: Point; middle: Point }
  | { kind: 'paint' }

/** Un champ de texte garde ses propres raccourcis. */
const typing = (): boolean => document.activeElement?.matches('input:not([type="range"], [type="checkbox"]), textarea') ?? false

export function Stage({ design, children }: { design: Design; children?: ReactNode }): ReactNode {
  const { selected, tool, brush, strokes, area, compare, small } = useCraft()
  const room = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), painter = useRef(new Painter())
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({})
  const [ring, setRing] = useState<Point | null>(null)
  const phone = useSmall()
  const gesture = useRef<Gesture | null>(null)
  const fingers = useRef(new Map<number, Point>())
  const layer = design.layers.find((l) => l.id === selected)
  const painting = tool !== 'move' && layer?.type === 'image'

  useLayoutEffect(() => {
    const box = room.current!
    const read = (): void => setSpace({ width: box.clientWidth, height: box.clientHeight })
    const eye = new ResizeObserver(read)
    eye.observe(box)
    read()
    return () => eye.disconnect()
  }, [])
  const margin = MOBILE ? 20 : 44
  const view = Math.max(0.02, Math.min((space.width - margin) / design.width, (space.height - margin) / design.height)) * zoom
  // De près, une création agrandie montre ses vrais pixels ; au-delà de 16 millions, la carte graphique peinerait.
  const sharp = Math.min(design.sharp ?? 1, view * Math.min(2, devicePixelRatio), Math.max(1, Math.sqrt(16e6 / (design.width * design.height))))
  const was = useMemo(() => earlier(design, { compare, selected, small }), [design, compare, selected, small])
  const old = useRef<HTMLCanvasElement>(null), oldPainter = useRef(new Painter())
  const [split, setSplit] = useState(50)

  // Un agrandissement ne se voit que de près : la vue s'approche, sur le haut du milieu.
  useLayoutEffect(() => {
    if (compare !== 'upscale' || !space.width) return
    const fit = Math.min((space.width - margin) / design.width, (space.height - margin) / design.height)
    setSplit(50)
    setZoom(Math.min(4, Math.max(1, (design.sharp ?? 1) / Math.min(2, devicePixelRatio) / fit)))
    const near = requestAnimationFrame(() => {
      const box = room.current!
      box.scrollTo({ left: (box.scrollWidth - box.clientWidth) / 2, top: (box.scrollHeight - box.clientHeight) * 0.2 })
    })
    // Fermée, la comparaison rend la vue entière.
    return () => { cancelAnimationFrame(near); setZoom(1) }
  }, [compare, small]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!was) { oldPainter.current = new Painter(); return }
    const frame = requestAnimationFrame(() => {
      const c = old.current
      if (!c || !space.width) return
      c.width = Math.round(design.width * sharp)
      c.height = Math.round(design.height * sharp)
      oldPainter.current.draw(penOf(c), was, sharp)
    })
    return () => cancelAnimationFrame(frame)
  }, [was, sharp, design.width, design.height, space.width])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const c = canvas.current
      if (!c || !space.width) return
      const w = Math.round(design.width * sharp), h = Math.round(design.height * sharp)
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      painter.current.strokes = strokes
      painter.current.draw(penOf(c), design, sharp)
      if (area && layer?.type === 'image') painter.current.drawArea(penOf(c), layer, area, sharp)
    })
    return () => cancelAnimationFrame(frame)
  }, [design, sharp, strokes, area, layer, space.width])

  const at = (e: { clientX: number; clientY: number }): Point => {
    const box = canvas.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left) / view, y: (e.clientY - box.top) / view }
  }
  const brushPixels = (): number => (layer?.type === 'image' ? (brush / view) * ((layer.crop.width * layer.image.width) / layer.width) : brush)
  const slide = (e: Press): void => {
    const seen = canvas.current!.getBoundingClientRect()
    setSplit(Math.min(100, Math.max(0, ((e.clientX - seen.left) / seen.width) * 100)))
  }
  const down = (e: Press): void => {
    if (e.button > 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const p = at(e), now = current()
    if (!now) return
    if (painting) {
      if (beginStroke(layer.id)) {
        gesture.current = { kind: 'paint' }
        paintTo(toPixel(layer, p), brushPixels())
      }
      return
    }
    const found = painter.current.hit(now, p.x, p.y, sharp)
    pickLayer(found?.id ?? null)
    if (found) gesture.current = { kind: 'move', layer: found, from: p, before: now }
  }
  /** Le point tenu reste entre les doigts, quel que soit le zoom. */
  const hold = (): void => {
    const g = gesture.current, box = canvas.current?.getBoundingClientRect()
    if (g?.kind === 'view' && box) room.current!.scrollBy(box.left + g.spot.x * (box.width / design.width) - g.middle.x, box.top + g.spot.y * (box.height / design.height) - g.middle.y)
  }
  useLayoutEffect(hold, [zoom]) // eslint-disable-line react-hooks/exhaustive-deps
  const touch = {
    onPointerDownCapture: (e: Press): void => {
      if (e.button > 0) return
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (fingers.current.size < 2) return
      e.stopPropagation()
      const g = gesture.current
      if (g?.kind === 'paint') dropStroke()
      else if (g && g.kind !== 'view') { show(() => g.before); setGuides({}) }
      setRing(null)
      const [a, b] = [...fingers.current.values()] as [Point, Point], middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      gesture.current = { kind: 'view', zoom, far: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), spot: at({ clientX: middle.x, clientY: middle.y }), middle }
    },
    onPointerMoveCapture: (e: Press): void => {
      if (!fingers.current.has(e.pointerId)) return
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const g = gesture.current, [a, b] = [...fingers.current.values()]
      if (g?.kind !== 'view') return
      e.stopPropagation()
      if (!a || !b) return
      g.middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      setZoom(Math.min(6, Math.max(1, (g.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / g.far)))
      hold()
    },
    onPointerUpCapture: (e: Press): void => {
      fingers.current.delete(e.pointerId)
      if (gesture.current?.kind !== 'view') return
      e.stopPropagation()
      // Le doigt qui reste ne déplace rien : le geste finit quand les deux sont levés.
      if (fingers.current.size === 0) gesture.current = null
    }
  }
  const put = (id: string, next: Layer): void => show((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? next : l)) }))
  const drag = (e: Press): void => {
    if (painting) setRing(at(e))
    const g = gesture.current
    if (!g || g.kind === 'view') return
    const p = at(e)
    if (g.kind === 'paint') {
      if (layer?.type === 'image') paintTo(toPixel(layer, p), brushPixels())
    } else if (g.kind === 'move') {
      const free = { ...g.layer, x: g.layer.x + p.x - g.from.x, y: g.layer.y + p.y - g.from.y }
      // Un simple appui ne déplace rien.
      if (Math.hypot(p.x - g.from.x, p.y - g.from.y) * view < 3 && current() === g.before) return
      const { guides: lines, ...spot } = e.altKey ? { x: free.x, y: free.y, guides: {} } : snap(design, free, 7 / view)
      setGuides(lines)
      put(g.layer.id, { ...free, ...spot })
    } else if (g.kind === 'turn') put(g.layer.id, { ...g.layer, rotation: angleTo(g.layer, p) })
    else if (g.kind === 'size') put(g.layer.id, resize(g.layer, g.handle, { x: p.x - g.from.x, y: p.y - g.from.y }, e.shiftKey))
  }
  const up = (): void => {
    const g = gesture.current
    if (!g || g.kind === 'view') return
    gesture.current = null
    setGuides({})
    if (g.kind === 'paint') void endStroke()
    else commit(g.before)
  }
  const grab = (e: Press, make: (l: Layer, from: Point, before: Design) => Gesture): void => {
    const now = current()
    // Un second doigt posé sur une poignée sert à pincer : la toile s'en charge.
    if (!layer || !now || e.button > 0 || fingers.current.size > 1) return
    e.stopPropagation()
    canvas.current!.parentElement!.setPointerCapture(e.pointerId)
    gesture.current = make(layer, at(e), now)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (typing() || document.querySelector('[role="dialog"], [role="menu"]')) return
      const run = (fn: () => void): void => { e.preventDefault(); fn() }
      if (mod && k === 'z') return run(e.shiftKey ? forward : back)
      if (mod && k === 'y') return run(forward)
      if (e.key === 'Escape') return useCraft.getState().compare ? useCraft.setState({ compare: null }) : pickLayer(null)
      const id = useCraft.getState().selected
      if (!id) return
      if (mod && k === 'd') return run(() => duplicate(id))
      if (e.key === 'Delete' || e.key === 'Backspace') return run(() => removeLayer(id))
      // Les flèches d'un curseur règlent le curseur, pas la place du calque.
      if (document.activeElement?.matches('input')) return
      const by = e.shiftKey ? 20 : 2, to = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[e.key]
      if (to) run(() => patchLayer(id, (l) => (l.locked ? l : { ...l, x: l.x + to[0], y: l.y + to[1] }), 'nudge'))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const box = layer && !layer.hidden && !painting && !was ? layer : undefined
  /** Trop petit pour ses poignées, un calque n'en garde qu'une : le doigt doit pouvoir le prendre. */
  const grips = (l: Layer): (typeof CORNERS[number] | typeof SIDES[number])[] => {
    const room = MOBILE ? 150 : 44, wide = l.width * view > room, tall = l.height * view > room
    return [...CORNERS.filter(([h]) => h === 'se' || (wide && tall) || (!MOBILE && (wide || tall))), ...SIDES.filter(([h]) => sidesOf(l).includes(h) && (h === 'n' || h === 's' ? wide && (tall || !MOBILE) : tall && (wide || !MOBILE)))]
  }
  return (
    <div className="craft-room relative min-h-0 min-w-0 flex-1">
      <div ref={room} {...touch} onPointerCancelCapture={touch.onPointerUpCapture} className={cn('absolute inset-x-0 top-0 bottom-12 overflow-auto max-[899px]:bottom-14 small:bottom-0', phone && 'touch-none')} onPointerDown={(e) => { if (e.target === e.currentTarget) pickLayer(null) }}>
        <div className="grid min-h-full min-w-full place-items-center" style={{ width: zoom > 1 ? design.width * view + margin : undefined, height: zoom > 1 ? design.height * view + margin : undefined }} onPointerDown={(e) => { if (e.target === e.currentTarget) pickLayer(null) }}>
          <div className={cn('relative touch-none select-none', painting ? 'cursor-none' : 'cursor-default')} style={{ width: design.width * view, height: design.height * view }}
            onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setRing(null)}
            onWheel={(e) => { if (e.ctrlKey) setZoom((z) => Math.min(6, Math.max(1, z * (e.deltaY < 0 ? 1.15 : 0.87)))) }}>
            <canvas ref={canvas} role="img" aria-label={`Design ${design.name}`} className={cn('size-full rounded-[4px] shadow-[0_18px_60px_color-mix(in_srgb,var(--shade)_50%,transparent)]', !design.background && 'craft-clear')} style={was && { clipPath: `inset(0 0 0 ${split}%)` }} />
            {guides.x !== undefined && <span className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: guides.x * view }} />}
            {guides.y !== undefined && <span className="pointer-events-none absolute inset-x-0 h-px bg-primary" style={{ top: guides.y * view }} />}
            {was && (
              <div className="absolute inset-0 cursor-ew-resize touch-none" onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); slide(e) }} onPointerMove={(e) => { e.stopPropagation(); if (e.buttons) slide(e) }} onPointerUp={(e) => e.stopPropagation()}>
                <canvas ref={old} aria-label="Before" role="img" className={cn('pointer-events-none size-full rounded-[4px]', !design.background && 'craft-clear')} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
                <span className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-on-chip shadow-[0_0_8px_color-mix(in_srgb,var(--shade)_70%,transparent)]" style={{ left: `${split}%` }} />
                <input type="range" aria-label="Before and after" min={0} max={100} value={Math.round(split)} onChange={(e) => setSplit(Number(e.target.value))} className="peer sr-only" />
                <span className="craft-split pointer-events-none" style={{ left: `${split}%` }}><b><ChevronsLeftRight className="size-5" /></b></span>
              </div>
            )}
            {painting && ring && <span className="pointer-events-none absolute rounded-full border-2 border-on-chip mix-blend-difference" style={{ left: ring.x * view - brush / 2, top: ring.y * view - brush / 2, width: brush, height: brush }} />}
            {box && (
              <div className="pointer-events-none absolute border-2 border-primary" style={{ left: (box.x - box.width / 2) * view, top: (box.y - box.height / 2) * view, width: box.width * view, height: box.height * view, transform: `rotate(${box.rotation}deg)` }}>
                {!box.locked && <>
                  {grips(box).map(([h, cursor]) => (
                    <span key={h} data-handle={h} className="craft-grip" style={{ left: `${AT[h][0]}%`, top: `${AT[h][1]}%`, cursor: `${cursor}-resize` }}
                      onPointerDown={(e) => grab(e, (l, from, before) => ({ kind: 'size', handle: h, layer: l, from, before }))}><i className={AT[h].includes(50) ? 'side' : ''} /></span>
                  ))}
                  <span data-handle="turn" className="craft-grip cursor-grab" style={{ left: '50%', top: (box.y - box.height / 2) * view < 24 ? 34 : -30 }} onPointerDown={(e) => grab(e, (l, from, before) => ({ kind: 'turn', layer: l, from, before }))}>
                    <b><RotateCw className="size-3.5" /></b>
                  </span>
                </>}
              </div>
            )}
          </div>
        </div>
      </div>
      {was ? (
        <div className="glass-3 absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full py-1 pr-1 pl-4 text-sm font-semibold text-heading">
          Before<ChevronsLeftRight className="size-4 text-link" />After
          <Button size="icon-sm" variant="ghost" aria-label="Close before and after" onClick={() => useCraft.setState({ compare: null })}><X /></Button>
        </div>
      ) : children}
      {!phone && <div className="glass-2 absolute right-3 bottom-3 max-[899px]:top-2 max-[899px]:right-2 max-[899px]:bottom-auto flex items-center rounded-full p-0.5 text-xs text-muted-foreground tabular-nums">
        <Button size="icon-xs" variant="ghost" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z / 1.4))}><Minus /></Button>
        <span className="w-11 text-center">{Math.round(view * 100)}%</span>
        <Button size="icon-xs" variant="ghost" aria-label="Zoom in" disabled={zoom >= 6} onClick={() => setZoom((z) => Math.min(6, z * 1.4))}><Plus /></Button>
      </div>}
    </div>
  )
}
/** Une image du presse-papiers ou déposée. */
export const imageIn = (data: DataTransfer | null): File | undefined => [...(data?.files ?? [])].find((f) => f.type.startsWith('image/'))
