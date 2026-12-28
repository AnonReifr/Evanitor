import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, Minus, Plus, Sparkles, Undo2, WandSparkles, X } from 'lucide-react'
import type { StudioCatalog } from '@shared/types'
import { creditsText, loraQuery, matches, MAX_COUNT, reweigh } from '@rules/create'
import { isSmall, useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Thumb } from './FilePicker'
import { SharedPill } from './Shared'
import { addLoras, change, generate, set, tagsOf, undoPrompt, useCreate, usePrice, write } from './store'

const LINE = 24
/** Nombre d'images et « Generate ». Sur téléphone, fixés en bas. */
export function Go({ disabled, className }: { disabled?: boolean; className?: string }): ReactNode {
  const count = useCreate((s) => s.count)
  const more = (by: number): void => { useCreate.setState({ count: Math.min(MAX_COUNT, Math.max(1, count + by)) }) }
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div role="group" aria-label="Number of images" className="glass-2 flex h-11 items-center rounded-full px-1">
        <Button size="icon-sm" variant="ghost" aria-label="One less" disabled={count <= 1} onClick={() => more(-1)}><Minus /></Button>
        <output aria-label="Images" className="w-6 text-center font-semibold text-heading tabular-nums">{count}</output>
        <Button size="icon-sm" variant="ghost" aria-label="One more" disabled={count >= MAX_COUNT} onClick={() => more(1)}><Plus /></Button>
      </div>
      <Button className="h-11 flex-1 px-6 text-base" disabled={disabled} title="Ctrl+Enter" onClick={() => void generate()}><WandSparkles />Generate</Button>
    </div>
  )
}

/** status : sur téléphone, l'état de ComfyUI se range avec les pastilles. */
export function Prompt({ c, phone = false, status }: { c: StudioCatalog | undefined; phone?: boolean; status?: ReactNode }): ReactNode {
  const { settings: s, tags, tagsOn, past } = useCreate()
  const box = useRef<HTMLTextAreaElement>(null), wanted = useRef<[number, number] | null>(null)
  const [caret, setCaret] = useState(0)
  const [closed, setClosed] = useState(-1)
  const [at, setAt] = useState(0)
  const [negative, setNegative] = useState(false)
  const count = useCreate((x) => x.count), price = usePrice(), wordless = c?.accepts.prompt === false
  const negatives = Boolean(c?.accepts.negative) && !c?.noNegative?.includes(s.model)
  const mine = tagsOf(c, tags), unused = c?.accepts.cfg && s.cfg === 1

  const small = useSmall()
  // Grandit jusqu'à six lignes, puis défile ; sur téléphone la page défile, jamais la case.
  useLayoutEffect(() => {
    const t = box.current!
    t.style.height = 'auto'
    t.style.height = `${Math.min(isSmall() ? Infinity : LINE * 6, Math.max(LINE * 2, t.scrollHeight))}px`
    if (wanted.current) t.setSelectionRange(...wanted.current)
    wanted.current = null
  }, [s.prompt, small])
  useEffect(() => {
    const focus = (): void => box.current?.focus()
    window.addEventListener('studio:new', focus)
    return () => window.removeEventListener('studio:new', focus)
  }, [])

  const query = c?.accepts.loras ? loraQuery(s.prompt, caret) : null
  const found = query && query.from !== closed ? c!.loras.filter((f) => matches(f.title, query.words)).slice(0, 6) : []
  const take = (name: string): void => {
    wanted.current = [query!.from, query!.from]
    change(s.prompt.slice(0, query!.from) + s.prompt.slice(caret))
    setCaret(query!.from)
    addLoras([name])
    box.current?.focus()
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    const mod = e.ctrlKey || e.metaKey, t = e.currentTarget
    const act = (run: () => void): void => { e.preventDefault(); run() }
    if (mod && e.key === 'Enter') return act(() => void generate())
    if (found.length && e.key === 'ArrowDown' && !mod) return act(() => setAt((at + 1) % found.length))
    if (found.length && e.key === 'ArrowUp' && !mod) return act(() => setAt((at + found.length - 1) % found.length))
    if (found.length && (e.key === 'Enter' || e.key === 'Tab')) return act(() => take(found[Math.min(at, found.length - 1)]!.name))
    if (found.length && e.key === 'Escape') return act(() => { e.stopPropagation(); setClosed(query!.from) })
    if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return act(() => {
      const next = reweigh(s.prompt, t.selectionStart, t.selectionEnd, e.key === 'ArrowUp' ? 0.1 : -0.1)
      wanted.current = [next.start, next.end]
      change(next.text)
    })
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') return act(undoPrompt)
  }
  const pill = 'flex h-8 items-center gap-1.5 rounded-full border border-edge px-3 text-sm font-semibold max-[899px]:h-10 max-[519px]:gap-1 max-[519px]:px-2.5'
  return (
    <section aria-label="Prompt" className="glass-2 rounded-[22px] p-3">
      <div className="relative">
        <textarea ref={box} id="studio-prompt" aria-label="Prompt" disabled={wordless} placeholder={wordless ? 'This one needs no prompt, only your image' : c && !c.accepts.loras ? 'What do you want to see?' : 'What do you want to see?  Type < for your LoRAs'} spellCheck={false} value={wordless ? '' : s.prompt}
          onChange={(e) => { write(e.target.value); setCaret(e.target.selectionStart); setAt(0); setClosed(-1) }} onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onKeyDown={keys} onBlur={() => window.setTimeout(() => setCaret(0), 150)}
          className="block w-full resize-none overflow-y-auto bg-transparent px-2 pr-20 text-[15px] text-heading outline-none placeholder:text-faint" style={{ lineHeight: `${LINE}px` }} />
        <div className="absolute top-0 right-0 flex">
          {past.some((p) => p !== s.prompt) && <Button size="icon-sm" variant="ghost" aria-label="Undo the prompt" title="Undo (Ctrl+Z)" onClick={undoPrompt}><Undo2 /></Button>}
          {s.prompt && <Button size="icon-sm" variant="ghost" aria-label="Clear the prompt" title="Clear" onClick={() => { change(''); box.current?.focus() }}><X /></Button>}
        </div>
        {found.length > 0 && (
          <ul role="listbox" aria-label="My LoRAs" className="glass-3 absolute top-full left-0 z-20 mt-2 w-80 max-w-full rounded-[16px] p-1.5">
            {found.map((f, i) => (
              <li key={f.name} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); take(f.name) }} onMouseEnter={() => setAt(i)} className="flex cursor-pointer items-center gap-2.5 rounded-[12px] p-1.5 text-sm text-heading aria-selected:bg-tint/12">
                <Thumb file={f} title={f.title} className="size-9 rounded-[8px] text-xs" /><span className="min-w-0 flex-1 truncate">{f.title}</span><span className="text-xs text-faint">{f.family}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {!wordless && (mine || c?.qualityTags) ? (
          <Popover>
            <PopoverTrigger asChild><button type="button" aria-label={tagsOn ? 'Quality tags' : 'Quality tags off'} className={cn(pill, tagsOn ? 'bg-tint/12 text-heading' : 'text-muted-foreground')}><Sparkles className={cn('size-4', tagsOn && 'text-link')} />{phone ? 'Tags' : 'Quality tags'}{!tagsOn && ' off'}</button></PopoverTrigger>
            <PopoverContent align="start" className="w-[440px] max-w-[92vw]">
              <label className="mb-2 flex items-center justify-between text-sm font-semibold text-heading">Add them in front of every prompt<Switch checked={tagsOn} onCheckedChange={(on) => useCreate.setState({ tagsOn: on })} aria-label="Quality tags on" /></label>
              <Textarea aria-label="Quality tags" rows={6} value={mine} onChange={(e) => useCreate.setState({ tags: e.target.value })} />
              {tags !== null && tags !== c?.qualityTags && <Button size="sm" variant="ghost" className="mt-1" onClick={() => useCreate.setState({ tags: null })}>Back to “{c?.name}”</Button>}
            </PopoverContent>
          </Popover>
        ) : null}
        {negatives && <button type="button" aria-expanded={negative} onClick={() => setNegative(!negative)} className={cn(pill, 'text-muted-foreground hover:text-heading')}>Negative<ChevronDown className={cn('size-4 transition-transform', negative && 'rotate-180')} /></button>}
        {!phone && negatives && unused && <span className="text-xs text-faint">Not used at CFG 1</span>}
        {price.credits !== undefined && <span aria-label="Price" title={price.credits === null || count === 1 ? undefined : `${creditsText(price.credits)} per image`} className={cn('text-sm text-muted-foreground tabular-nums', !phone && 'ml-auto')}>{price.credits === null ? 'Price shown before you pay' : `About ${creditsText(price.credits * count)}`}</span>}
        <SharedPill className={pill} phone={phone} />
        {status && <span className="ml-auto">{status}</span>}
        {!phone && <Go className={cn(price.credits === undefined && 'ml-auto')} disabled={Boolean(c?.missing.length)} />}
      </div>
      {price.error && <p role="alert" className="mt-2 text-sm text-link">{price.error}</p>}
      {phone && negative && unused && <p className="mt-2 text-xs text-faint">Not used at CFG 1</p>}
      {negative && negatives && <Textarea aria-label="Negative prompt" rows={2} className="mt-2.5" disabled={unused} value={s.negative} onChange={(e) => set({ negative: e.target.value })} />}
    </section>
  )
}
