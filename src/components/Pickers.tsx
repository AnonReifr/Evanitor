import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { readNumber } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { hexOf, hsvOf, type Hsv } from '@rules/colour'
import { keepTyping, Sheet } from './Sheet'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

/** Un bouton qui ouvre son panneau : du bas sur téléphone, juste dessous sur ordinateur. onClosed : à qui rendre la main, à la place du bouton. */
export function Opens({ title, open, setOpen, button, children, onClosed, wide = false }: { title: string; wide?: boolean; open: boolean; setOpen(open: boolean): void; button: ReactNode; children: ReactNode; onClosed?(): void }): ReactNode {
  const closed = onClosed && ((e: Event): void => {
    keepTyping(e)
    if (e.defaultPrevented) return
    e.preventDefault()
    onClosed()
  })
  if (useSmall()) return <>{button}<Sheet heading open={open} onClose={() => setOpen(false)} title={title} onCloseAutoFocus={closed}><div className="px-3 pb-3">{children}</div></Sheet></>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="start" aria-label={title} onCloseAutoFocus={closed} className={cn('border-edge bg-sheet p-3', wide ? 'w-96' : 'w-66')}>{children}</PopoverContent>
    </Popover>
  )
}

/** Un nombre à taper : « 0,7 » et « 0.7 » se valent. Il s'enregistre quand on quitte la case. */
export function NumberField({ value, onChange, min, max, whole = false, className, ...props }: { id?: string; 'aria-label'?: string; value: number | null; onChange(value: number | null): void; min: number; max: number; whole?: boolean; placeholder?: string; disabled?: boolean; className?: string }): ReactNode {
  const stored = value === null ? '' : String(value)
  const [text, setText] = useState(stored)
  useEffect(() => { setText(stored) }, [stored])
  return (
    <Input {...props} inputMode={whole && min >= 0 ? 'numeric' : min < 0 ? 'text' : 'decimal'} enterKeyHint="done" autoComplete="off" className={cn('tabular-nums', className)} value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={() => {
        if (text === stored) return
        if (!text.trim()) return onChange(null)
        const n = readNumber(text)
        if (n === null) return setText(stored)
        const kept = Math.min(max, Math.max(min, whole ? Math.trunc(n) : n))
        setText(String(kept))
        if (kept !== value) onChange(kept)
      }} />
  )
}

/** Une couleur : la teinte, puis sa nuance au doigt, ou son code. */
export function ColourField({ label, value, onChange, id, className }: { label: string; value: string; onChange(colour: string): void; id?: string; className?: string }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <Opens title={label} open={open} setOpen={setOpen} button={<button type="button" id={id} data-bare aria-label={label} aria-haspopup="dialog" data-value={value} onClick={() => setOpen(!open)} className={cn('relative size-9 shrink-0 rounded-full border border-edge-strong after:absolute after:-inset-1.5', className)} style={{ background: value }} />}>
      <Mixer value={value} onChange={onChange} />
    </Opens>
  )
}
export function Mixer({ value, onChange }: { value: string; onChange(colour: string): void }): ReactNode {
  // Le gris et le noir n'ont pas de teinte : celle du curseur se garde ici.
  const [at, setAt] = useState<Hsv>(() => hsvOf(value))
  const [text, setText] = useState(value)
  const sent = useRef(value)
  useEffect(() => {
    setText(value)
    if (value.toLowerCase() !== sent.current.toLowerCase()) { sent.current = value; setAt(hsvOf(value)) }
  }, [value])
  const move = (next: Hsv): void => {
    setAt(next)
    sent.current = hexOf(next)
    onChange(sent.current)
  }
  const clamp = (n: number): number => Math.min(1, Math.max(0, n))
  const drag = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const box = e.currentTarget.getBoundingClientRect()
    move({ ...at, s: clamp((e.clientX - box.left) / box.width), v: 1 - clamp((e.clientY - box.top) / box.height) })
  }
  const keys = (e: KeyboardEvent): void => {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [0, 0]
    if (!x && !y) return
    e.preventDefault()
    move({ ...at, s: clamp(at.s + x! * 0.02), v: clamp(at.v + y! * 0.02) })
  }
  return (
    <div className="grid gap-3">
      <div data-hold role="slider" tabIndex={0} aria-label="Shade" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at.s * 100)} aria-valuetext={`${Math.round(at.s * 100)}% colour, ${Math.round(at.v * 100)}% light`} onPointerDown={drag} onPointerMove={drag} onKeyDown={keys}
        className="relative h-40 cursor-crosshair touch-none rounded-[14px]" style={{ background: `linear-gradient(0deg, #000, transparent), linear-gradient(90deg, #fff, hsl(${at.h} 100% 50%))` }}>
        <span aria-hidden className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-on-chip shadow-[0_0_0_1px_color-mix(in_srgb,var(--shade)_50%,transparent)]" style={{ left: `${at.s * 100}%`, top: `${(1 - at.v) * 100}%`, background: value }} />
      </div>
      <input type="range" aria-label="Hue" min={0} max={359} value={Math.round(at.h)} onChange={(e) => move({ ...at, h: Number(e.target.value) })} className="tune h-2 w-full cursor-pointer" style={{ borderRadius: 999, background: 'linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }} />
      <Input aria-label="Colour code" className="h-9 font-mono text-[13px]" value={text} maxLength={7} onChange={(e) => {
        setText(e.target.value)
        const code = e.target.value.trim().replace(/^#?/, '#')
        if (/^#[0-9a-f]{6}$/i.test(code)) { sent.current = code; setAt(hsvOf(code)); onChange(code.toLowerCase()) }
      }} onBlur={() => setText(value)} />
    </div>
  )
}

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Un jour, choisi sur un calendrier. value : 2026-12-24, ou vide. */
export function DateField({ id, label, value, onChange }: { id?: string; label: string; value: string; onChange(day: string): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(() => new Date(value ? `${value}T12:00:00` : Date.now()))
  const year = shown.getFullYear(), month = shown.getMonth()
  const first = new Date(year, month, 1), days = new Date(year, month + 1, 0).getDate(), today = iso(new Date())
  const pick = (day: string): void => { onChange(day); setOpen(false) }
  const toggle = (on: boolean): void => { if (on) setShown(new Date(value ? `${value}T12:00:00` : Date.now())); setOpen(on) }
  return (
    <Opens title={label} open={open} setOpen={toggle} button={
      <button type="button" id={id} aria-label={label} aria-haspopup="dialog" data-value={value} className="app-select w-full" onClick={() => toggle(!open)}>
        <span className={cn('flex-1 text-left', !value && 'text-faint')}>{value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : 'Choose a day'}</span><CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
    }>
      <div className="flex items-center justify-between">
        <Button size="icon-sm" variant="ghost" aria-label="Previous month" onClick={() => setShown(new Date(year, month - 1, 1))}><ChevronLeft /></Button>
        <p aria-live="polite" className="text-sm font-semibold text-heading">{shown.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
        <Button size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => setShown(new Date(year, month + 1, 1))}><ChevronRight /></Button>
      </div>
      <div className="mt-1 grid grid-cols-7 text-center text-sm">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} aria-hidden className="py-1 text-xs text-faint">{d}</span>)}
        {Array.from({ length: days }, (_, i) => {
          const at = new Date(year, month, i + 1), day = iso(at)
          return <button key={day} type="button" data-bare aria-pressed={day === value} aria-label={at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} onClick={() => pick(day)} style={i ? undefined : { gridColumnStart: first.getDay() + 1 }}
            className={cn('h-9 rounded-[10px] text-foreground tabular-nums hover:bg-hover small:h-11', day === today && 'font-bold text-heading', day === value && 'bg-primary/15 font-semibold text-link')}>{i + 1}</button>
        })}
      </div>
      {value && <Button size="sm" variant="ghost" className="mt-1" onClick={() => pick('')}>Clear the date</Button>}
    </Opens>
  )
}
