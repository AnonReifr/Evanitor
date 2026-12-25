import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Minus, Plus, X } from 'lucide-react'
import { useEscape } from '@/lib/escape'

interface Box { x: number; y: number; w: number }
const EDGE = 8
const SMALLEST = 130
/** La fenêtre reste entière à l'écran, et l'image entière dans la fenêtre. ratio : largeur sur hauteur. */
function fit({ x, y, w }: Box, ratio: number): Box {
  const width = Math.max(SMALLEST, Math.min(w, innerWidth - 2 * EDGE, (innerHeight - 2 * EDGE) * ratio))
  const height = width / ratio
  return { w: width, x: Math.min(Math.max(EDGE, x), innerWidth - EDGE - width), y: Math.min(Math.max(EDGE, y), innerHeight - EDGE - height) }
}
/** Grandit autour de son centre. */
const grown = (b: Box, by: number, ratio: number): Box => {
  const w = b.w * by
  return fit({ w, x: b.x - (w - b.w) / 2, y: b.y - (w - b.w) / ratio / 2 }, ratio)
}
/** La taille choisie sert à l'image suivante. */
let lastWidth = 0

/** L'image du bot dans une petite fenêtre au-dessus du chat : elle se glisse, s'agrandit au coin, à la molette ou à deux doigts. */
export function PictureWindow({ src, name, onClose }: { src: string; name: string; onClose(): void }): ReactNode {
  const [ratio, setRatio] = useState(4 / 5)
  const [box, setBox] = useState<Box>(() => {
    const w = lastWidth || Math.min(300, innerWidth * 0.62)
    return fit({ w, x: innerWidth - w - 24, y: 72 }, 4 / 5)
  })
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const frame = useRef<HTMLDivElement>(null)
  useEscape(onClose)
  useEffect(() => { lastWidth = box.w }, [box.w])
  useEffect(() => {
    const again = (): void => setBox((b) => fit(b, ratio))
    again()
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [ratio])
  useEffect(() => {
    const el = frame.current!
    const wheel = (e: WheelEvent): void => { e.preventDefault(); setBox((b) => grown(b, e.deltaY < 0 ? 1.08 : 1 / 1.08, ratio)) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [ratio])

  const down = (e: PointerEvent<HTMLDivElement>): void => {
    if ((e.target as Element).closest('button') || e.button > 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }
  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const all = fingers.current, was = all.get(e.pointerId)
    if (!was) return
    const now = { x: e.clientX, y: e.clientY }
    const other = [...all].find(([id]) => id !== e.pointerId)?.[1]
    all.set(e.pointerId, now)
    if (!other) return setBox((b) => fit({ ...b, x: b.x + now.x - was.x, y: b.y + now.y - was.y }, ratio))
    const apart = (p: { x: number; y: number }): number => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y))
    setBox((b) => grown(b, apart(now) / apart(was), ratio))
  }
  const up = (e: PointerEvent<HTMLDivElement>): void => { fingers.current.delete(e.pointerId) }
  /** Le coin suit le pointeur ; l'autre coin ne bouge pas. */
  const pull = (e: PointerEvent<HTMLSpanElement>): void => {
    e.stopPropagation()
    if (e.type === 'pointerdown') return e.currentTarget.setPointerCapture(e.pointerId)
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const x = e.clientX, y = e.clientY
    setBox((b) => fit({ ...b, w: Math.min(Math.max(x - b.x, (y - b.y) * ratio), innerWidth - EDGE - b.x, (innerHeight - EDGE - b.y) * ratio) }, ratio))
  }
  return createPortal(
    <div ref={frame} role="dialog" data-state="open" aria-label={`Picture of ${name}`} className="chat-picture" style={{ left: box.x, top: box.y, width: box.w, height: box.w / ratio }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img src={src} alt={name} draggable={false} onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h) setRatio(w / h) }} />
      <div className="chat-picture-tools">
        <button type="button" aria-label="Smaller" title="Smaller" onClick={() => setBox((b) => grown(b, 1 / 1.25, ratio))}><Minus /></button>
        <button type="button" aria-label="Bigger" title="Bigger" onClick={() => setBox((b) => grown(b, 1.25, ratio))}><Plus /></button>
        <button type="button" aria-label="Close the picture" title="Close" onClick={onClose}><X /></button>
      </div>
      <span aria-hidden className="chat-picture-corner" onPointerDown={pull} onPointerMove={pull} />
    </div>,
    document.body
  )
}
