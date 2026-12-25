import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSmall } from '@/lib/screen'
import { keepTyping, Sheet } from './Sheet'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

export type Options<T extends string> = readonly (readonly [NoInfer<T>, string])[]
/** Au-delà, la liste a une recherche en haut. */
const MANY = 10
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Les choix d'un menu ouvert : flèches, Entrée, première lettre, et la recherche quand ils sont nombreux. */
function List<T extends string>({ id, label, value, options, small, focus, onPick }: { id: string; label: string; value: T; options: Options<T>; small: boolean; focus: RefObject<HTMLElement | null>; onPick(value: T): void }): ReactNode {
  const many = options.length > MANY
  const [query, setQuery] = useState('')
  const shown = query.trim() ? options.filter(([, name]) => plain(name).includes(plain(query.trim()))) : options
  const [at, setAt] = useState(() => Math.max(0, options.findIndex(([v]) => v === value)))
  const list = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', when: 0 })
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [at, query])
  const onKey = (e: KeyboardEvent): void => {
    const last = shown.length - 1
    const move = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), PageDown: Math.min(last, at + 8), PageUp: Math.max(0, at - 8) }[e.key]
      ?? (e.target === list.current ? { Home: 0, End: last }[e.key] : undefined)
    if (move !== undefined) {
      e.preventDefault()
      setAt(move)
    } else if (e.key === 'Enter' || (e.key === ' ' && e.target === list.current)) {
      e.preventDefault()
      if (shown[at]) onPick(shown[at][0])
    } else if (e.target === list.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now()
      const same = typed.current.text === e.key
      typed.current = { text: now - typed.current.when < 700 && !same ? typed.current.text + e.key : e.key, when: now }
      const start = typed.current.text.length === 1 ? at + 1 : at
      const found = [...shown.keys()].map((i) => (i + start) % shown.length).find((i) => plain(shown[i]![1]).startsWith(plain(typed.current.text)))
      if (found !== undefined) setAt(found)
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); onKey(e) }} onClick={(e) => e.stopPropagation()}>
      {many && (
        <label className="app-find">
          <Search aria-hidden className="size-4 shrink-0" />
          <input ref={(el) => { if (!small) focus.current = el }} type="search" aria-label={`Search in ${label}`} aria-controls={id} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined} placeholder="Search" autoComplete="off" spellCheck={false} value={query}
            onChange={(e) => { setQuery(e.target.value); setAt(0) }} />
        </label>
      )}
      <div ref={(el) => { list.current = el; if (small || !many) focus.current = el }} id={id} role="listbox" data-state="open" aria-label={label} tabIndex={0} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined} className="app-list">
        {shown.map(([v, name], i) => (
          <div key={v} id={`${id}-${i}`} role="option" aria-selected={v === value} data-value={v} data-at={i === at || undefined} onPointerMove={() => { if (!small && i !== at) setAt(i) }} onClick={() => onPick(v)}>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {v === value && <Check aria-hidden className="size-[18px] shrink-0" />}
          </div>
        ))}
        {shown.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Nothing matches “{query.trim()}”.</p>}
      </div>
    </div>
  )
}

/**
 * Le menu de choix de toute l'app : un panneau qui monte du bas sur téléphone, un petit menu sous son bouton sur ordinateur.
 * face : ce que montre le bouton, à la place du choix en cours. onClosed : à qui rendre la main, à la place du bouton.
 */
export function AppSelect<T extends string>({ label, value, options, onChange, showLabel = false, disabled, className, id, face, onClosed }: {
  label: string; value: T; options: Options<T>; onChange(value: NoInfer<T>): void; showLabel?: boolean; disabled?: boolean; className?: string; id?: string; face?: ReactNode; onClosed?(): void
}): ReactNode {
  const small = useSmall()
  const list = useId()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const focus = useRef<HTMLElement>(null)
  const name = options.find(([v]) => v === value)?.[1] ?? ''
  const longest = options.reduce((most, [, n]) => (n.length > most.length ? n : most), '')
  const pick = (next: T): void => {
    setOpen(false)
    if (next !== value) onChange(next)
  }
  const onOpenAutoFocus = (e: Event): void => {
    e.preventDefault()
    focus.current?.focus({ preventScroll: true })
  }
  const onCloseAutoFocus = (e: Event): void => {
    keepTyping(e)
    if (e.defaultPrevented) return
    e.preventDefault()
    if (onClosed) onClosed()
    else button.current?.focus({ preventScroll: true })
  }
  const trigger = (
    <button ref={button} id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? list : undefined} aria-label={label} data-value={value} disabled={disabled}
      onClick={small ? () => setOpen(true) : undefined}
      onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) } }}
      className={cn(face ? 'min-w-0' : 'app-select', className)}>
      {face ?? <>
        {showLabel && <span className="shrink-0 text-muted-foreground">{label}</span>}
        {/* La plus longue ligne, invisible, donne sa largeur au bouton, jusqu'à 28 lettres : il ne bouge pas quand le choix change. */}
        <span className="grid min-w-0 flex-1 text-left"><span className="col-start-1 row-start-1 w-0 min-w-full truncate">{name}</span><span aria-hidden className="invisible col-start-1 row-start-1 truncate">{longest.slice(0, 28)}</span></span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </>}
    </button>
  )
  const body = <List id={list} label={label} value={value} options={options} small={small} focus={focus} onPick={pick} />
  if (small) return <>{trigger}<Sheet heading open={open} onClose={() => setOpen(false)} title={label} className="is-list" onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}>{body}</Sheet></>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild aria-haspopup="listbox" aria-controls={open ? list : undefined}>{trigger}</PopoverTrigger>
      <PopoverContent role="presentation" align="start" sideOffset={6} className="app-menu" onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}>{body}</PopoverContent>
    </Popover>
  )
}

/** Deux ou trois choix courts : des boutons côte à côte, sans menu à ouvrir. */
function Segments<T extends string>({ label, value, options, onChange, showLabel = false, disabled, className, id }: { label: string; value: T; options: Options<T>; onChange(value: NoInfer<T>): void; showLabel?: boolean; disabled?: boolean; className?: string; id?: string }): ReactNode {
  const box = useRef<HTMLDivElement>(null)
  const step = (e: KeyboardEvent, i: number): void => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!by) return
    e.preventDefault()
    const next = (i + by + options.length) % options.length
    onChange(options[next]![0])
    box.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }
  const bar = (
    <div ref={box} id={id} role="radiogroup" aria-label={label} aria-disabled={disabled} className={cn('segments', showLabel ? 'min-w-0' : className)}>
      {options.map(([v, name], i) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} data-value={v} tabIndex={v === value ? 0 : -1} disabled={disabled} onKeyDown={(e) => step(e, i)} onClick={() => { if (v !== value) onChange(v) }}><span className="truncate">{name}</span></button>
      ))}
    </div>
  )
  return showLabel ? <div className={cn('inline-flex min-w-0 items-center gap-2 text-sm text-muted-foreground', className)}><span aria-hidden className="shrink-0">{label}</span>{bar}</div> : bar
}

/** Un choix : des boutons s'il y en a deux ou trois courts, un menu sinon. list : toujours un menu, pour ce qui grandit (dossiers, personnages…). */
export function Choice<T extends string>({ list = false, ...props }: { label: string; value: T; options: Options<T>; onChange(value: NoInfer<T>): void; showLabel?: boolean; disabled?: boolean; className?: string; id?: string; list?: boolean }): ReactNode {
  const { options, value } = props
  const short = !list && options.length > 1 && options.length <= 3 && options.some(([v]) => v === value) && options.reduce((sum, [, name]) => sum + name.length, 0) <= 26
  return short ? <Segments<T> {...props} /> : <AppSelect<T> {...props} />
}
/** Menu qui ajoute ce que l'on choisit : son bouton garde son titre. */
export function AddChoice({ label, options, onPick, disabled, className }: { label: string; options: readonly (readonly [string, string])[]; onPick(value: string): void; disabled?: boolean; className?: string }): ReactNode {
  return <AppSelect<string> label={label} className={cn('app-select', className)} value="" disabled={disabled} options={options} onChange={onPick}
    face={<><span className="min-w-0 flex-1 truncate text-left">{label}</span><ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /></>} />
}
