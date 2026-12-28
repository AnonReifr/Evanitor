import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { entryNote, view, type Verdict } from '@rules/lorebook'
import type { LoreEntry } from '@shared/types'
import { MOBILE } from '@/platform'
import { cn } from '@/lib/utils'
import { Choice, More } from '@/components/common'
import { Writers } from '@/components/Together'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

const ROW = MOBILE ? 72 : 60
/** Appui long du doigt avant de déplacer une ligne. */
const HOLD_MS = 380

/** La place d'une personne, telle que l'autre app la montre. */
export const entryPlace = (id: string): string => `entry-${id.replace(/[^\w-]/g, '')}`.slice(0, 80)

interface RowActions {
  open(id: string): void
  toggle(id: string, on: boolean): void
  step(id: string, by: -1 | 1): void
  remove(id: string): void
  grab(e: React.PointerEvent, at: number): void
}
const Row = memo(function Row({ entry, at, last, top, open, lit, held, movable, act, team }: {
  team?: string; entry: LoreEntry; at: number; last: boolean; top: number; open: boolean; lit?: Verdict['state']; held: boolean; movable: boolean; act: RowActions
}): ReactNode {
  const v = view(entry)
  const note = entryNote(entry)
  return (
    <li data-entry={entry.id} data-lit={lit} style={{ height: ROW, transform: `translateY(${top}px)` }}
      onPointerDown={(e) => { if (movable && e.pointerType !== 'mouse') act.grab(e, at) }} onContextMenu={(e) => { if (MOBILE) e.preventDefault() }}
      className={cn('lore-row', open && 'is-open', !v.on && 'is-off', held && 'is-held')}>
      <span aria-hidden title={movable ? 'Drag to change the priority' : undefined} onPointerDown={(e) => { if (movable && e.pointerType === 'mouse' && e.button === 0) act.grab(e, at) }}
        className={cn('grid h-full w-6 shrink-0 place-items-center text-faint', movable ? 'cursor-grab touch-none' : 'opacity-30')}><GripVertical className="size-4" /></span>
      <button type="button" aria-current={open || undefined} aria-label={`Open the entry ${v.label}`} onClick={() => act.open(entry.id)} className="h-full min-w-0 flex-1 rounded-[10px] text-left">
        <span className="block truncate text-sm font-semibold text-heading">{v.label}</span>
        <span className={cn('block truncate text-xs', note ? 'text-link' : 'text-faint')}>{note ?? (v.always ? 'Always on' : v.advanced && !v.keys.length ? 'Script' : v.keys.slice(0, 3).join(', '))}</span>
      </button>
      {team && <Writers bare of={team} field={entryPlace(entry.id)} />}
      <Switch size="sm" checked={v.on} onCheckedChange={(on) => act.toggle(entry.id, on)} aria-label={`${v.label} active`} />
      <More plain label={`Actions for the entry ${v.label}`} className="size-7" items={[
        { label: 'Move up', icon: ArrowUp, disabled: at === 0, run: () => act.step(entry.id, -1) },
        { label: 'Move down', icon: ArrowDown, disabled: last, run: () => act.step(entry.id, 1) },
        { label: 'Delete', icon: Trash2, danger: true, run: () => act.remove(entry.id) }
      ]} />
    </li>
  )
})

/** Les entrées, la plus influente en haut. Seules les lignes à l'écran existent : 200 entrées défilent comme trois. */
export function EntryList({ team, entries, open, verdicts, onOpen, onAdd, onToggle, onMove, onRemove }: {
  /** Le partage, pour voir qui est sur quelle entrée. */
  team?: string; entries: LoreEntry[]; open: string | null; verdicts: Map<string, Verdict> | null
  onOpen(id: string): void; onAdd(): void; onToggle(id: string, on: boolean): void; onMove(from: number, to: number): void; onRemove(id: string): void
}): ReactNode {
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('')
  const [sort, setSort] = useState<'rank' | 'name'>('rank')
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState({ top: 0, height: 800 })
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number } | null>(null)
  const tags = useMemo(() => [...new Set(entries.flatMap((e) => view(e).tags))].sort((a, b) => a.localeCompare(b)), [entries])
  const filter = tags.includes(tag) ? tag : ''
  const q = search.trim().toLowerCase()
  const rows = useMemo(() => {
    const kept = entries.map((e, at) => ({ e, at })).filter(({ e }) => {
      const v = view(e)
      return (!filter || v.tags.includes(filter)) && (!q || `${v.name} ${v.label} ${v.keys.join(' ')} ${v.secondary.join(' ')} ${v.content}`.toLowerCase().includes(q))
    })
    return sort === 'name' ? kept.sort((a, b) => view(a.e).label.localeCompare(view(b.e).label, 'en', { sensitivity: 'base', numeric: true })) : kept
  }, [entries, q, filter, sort])
  // Le rang ne se change à la main que dans la liste entière et dans son ordre.
  const movable = sort === 'rank' && rows.length === entries.length && entries.length > 1

  useLayoutEffect(() => {
    const el = box.current!
    const look = (): void => setSeen((s) => {
      const top = Math.floor(el.scrollTop / ROW)
      return s.top === top && s.height === el.clientHeight ? s : { top, height: el.clientHeight }
    })
    const size = new ResizeObserver(look)
    size.observe(el)
    el.addEventListener('scroll', look, { passive: true })
    return () => { size.disconnect(); el.removeEventListener('scroll', look) }
  }, [])
  // L'entrée ouverte reste à l'écran, par exemple celle que je viens d'ajouter.
  const shownAt = rows.findIndex((r) => r.e.id === open)
  useEffect(() => {
    const el = box.current!
    if (shownAt < 0) return
    if (shownAt * ROW < el.scrollTop) el.scrollTop = shownAt * ROW
    else if ((shownAt + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (shownAt + 1) * ROW - el.clientHeight
  }, [open, shownAt])

  const latest = useRef({ entries, onOpen, onToggle, onMove, onRemove })
  useEffect(() => { latest.current = { entries, onOpen, onToggle, onMove, onRemove } })
  const act = useMemo<RowActions>(() => {
    const at = (id: string): number => latest.current.entries.findIndex((e) => e.id === id)
    let quiet = 0
    return {
      // Le doigt qui vient de déposer une ligne ne l'ouvre pas.
      open: (id) => { if (Date.now() > quiet) latest.current.onOpen(id) },
      toggle: (id, on) => latest.current.onToggle(id, on),
      step: (id, by) => latest.current.onMove(at(id), at(id) + by),
      remove: (id) => latest.current.onRemove(id),
      grab: (e, from) => {
        const el = box.current!
        const mouse = e.pointerType === 'mouse'
        const id = e.pointerId
        const [x0, y0, scroll0] = [e.clientX, e.clientY, el.scrollTop]
        let y = y0
        let held = false
        let to = from
        let frame = 0
        const place = (): void => {
          const dy = y - y0 + el.scrollTop - scroll0
          to = Math.min(latest.current.entries.length - 1, Math.max(0, from + Math.round(dy / ROW)))
          setDrag({ from, to, dy })
        }
        // Près d'un bord, la liste défile toute seule.
        const roll = (): void => {
          const r = el.getBoundingClientRect()
          const by = y < r.top + 36 ? -9 : y > r.bottom - 36 ? 9 : 0
          if (by) { el.scrollTop += by; place() }
          frame = requestAnimationFrame(roll)
        }
        const lift = (): void => {
          held = true
          if (!mouse) navigator.vibrate?.(12)
          place()
          frame = requestAnimationFrame(roll)
        }
        const timer = mouse ? 0 : window.setTimeout(lift, HOLD_MS)
        const onMoveBy = (m: PointerEvent): void => {
          if (m.pointerId !== id) return
          y = m.clientY
          if (held) place()
          else if (mouse && Math.abs(y - y0) > 3) lift()
          else if (!mouse && Math.hypot(m.clientX - x0, y - y0) > 8) end(false)
        }
        const still = (t: TouchEvent): void => { if (held) t.preventDefault() }
        const end = (drop: boolean): void => {
          window.clearTimeout(timer)
          cancelAnimationFrame(frame)
          window.removeEventListener('pointermove', onMoveBy)
          window.removeEventListener('pointerup', up)
          window.removeEventListener('pointercancel', cancel)
          window.removeEventListener('keydown', escape, true)
          el.removeEventListener('touchmove', still)
          if (held) {
            quiet = Date.now() + 80
            setDrag(null)
            if (drop && to !== from) latest.current.onMove(from, to)
          }
          held = false
        }
        const up = (): void => end(true)
        const cancel = (): void => end(false)
        const escape = (k: KeyboardEvent): void => { if (k.key === 'Escape') { k.stopPropagation(); end(false) } }
        window.addEventListener('pointermove', onMoveBy)
        window.addEventListener('pointerup', up)
        window.addEventListener('pointercancel', cancel)
        window.addEventListener('keydown', escape, true)
        el.addEventListener('touchmove', still, { passive: false })
        if (mouse) e.preventDefault()
      }
    }
  }, [])

  const first = Math.max(0, seen.top - 6)
  const end = seen.top + Math.ceil(seen.height / ROW) + 6
  const topOf = (i: number): number => {
    if (!drag) return i * ROW
    if (i === drag.from) return i * ROW + drag.dy
    if (i > drag.from && i <= drag.to) return (i - 1) * ROW
    if (i < drag.from && i >= drag.to) return (i + 1) * ROW
    return i * ROW
  }
  return (
    <section aria-label="Entries" id="lb-entries" className="flex h-full min-h-0 flex-col">
      <div className="grid shrink-0 gap-2 border-b border-edge p-3">
        <div className="flex gap-2">
          <Input type="search" placeholder="Search entries" aria-label="Search entries" value={search} onChange={(e) => setSearch(e.target.value)} className="flex-1" />
          <Button variant="secondary" onClick={() => { setSearch(''); setTag(''); onAdd() }}><Plus />Entry</Button>
        </div>
        <div className="flex items-center gap-2">
          <Choice list label="Sort entries" className="h-8 flex-1" value={sort} onChange={setSort} options={[['rank', 'By priority'], ['name', 'A to Z']]} />
          {tags.length > 0 && <Choice<string> list label="Filter by tag" className="h-8 min-w-0 flex-1" value={filter} onChange={setTag} options={[['', 'All tags'], ...tags.map((t) => [t, t] as const)]} />}
        </div>
      </div>
      <div ref={box} className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-2', drag && 'select-none')}>
        <ul className="relative my-2" style={{ height: rows.length * ROW }}>
          {rows.map(({ e, at }, i) => ((i >= first && i <= end) || i === drag?.from ? (
            <Row key={e.id} entry={e} at={at} last={at === entries.length - 1} top={topOf(i)} open={e.id === open} held={i === drag?.from} movable={movable} act={act} team={team}
              lit={((s) => (s === 'off' ? undefined : s))(verdicts?.get(e.id)?.state)} />
          ) : null))}
        </ul>
        {entries.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No entry yet. “+ Entry” adds one.</p>}
        {entries.length > 0 && rows.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No entry matches.</p>}
      </div>
      <p className="shrink-0 border-t border-edge px-4 py-2 text-xs text-faint">{entries.length} {entries.length === 1 ? 'entry' : 'entries'}. {MOBILE ? 'Hold one to move it.' : 'The top one has the most influence.'}</p>
    </section>
  )
}
