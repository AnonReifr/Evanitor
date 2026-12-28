import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronDown, Coins, Download, Film, Grid2x2, ListFilter, Loader2, RotateCcw, Rows3, X } from 'lucide-react'
import type { StudioGroup, StudioImage, StudioState } from '@shared/types'
import { creditsText, lasts, nameOf, ratio, rowsOf, SITES, siteOf, type Row } from '@rules/create'
import { api } from '@/platform/api'
import { attempt, useHidden } from '@/lib/state'
import { cn } from '@/lib/utils'
import { MOBILE, thumb } from '@/platform'
import { Choice, Empty } from '@/components/common'
import { SheetField } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { ImageMore } from './actions'
import { cancel, reuseImage, useCreate, useGallery } from './store'
import { Viewer } from './Viewer'

const GAP = 10, SIDE = 290
const saveFile = (i: StudioImage): void => void attempt(() => api.studio.download(i.id), (path) => `Saved: ${path}`)

function Tile({ image: i, width, height, onOpen }: { image: StudioImage; width: number; height: number; onOpen(id: string): void }): ReactNode {
  // Trois tailles suffisent : une miniature resservie vaut mieux qu'une de plus.
  const size = width * Math.min(2, devicePixelRatio) > 720 ? 1200 : width * Math.min(2, devicePixelRatio) > 400 ? 720 : 400
  const round = 'bg-shade/60 text-on-chip hover:bg-shade/80 border-0'
  return (
    <figure className="group/tile relative shrink-0 overflow-hidden rounded-[14px] bg-well" style={{ width, height }}>
      <button type="button" aria-label={`Open ${i.file}`} onClick={() => (i.kind === 'video' ? void attempt(() => api.studio.play(i.id)) : onOpen(i.id))} className="block size-full">
        {i.kind === 'video' ? <span className="grid size-full place-items-center text-muted-foreground"><Film className="size-9" /></span> : <img src={thumb(i.src, size)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />}
      </button>
      {i.status === 'failed' && <span className="absolute top-2 left-2 rounded-full bg-destructive px-2.5 py-1 text-xs font-semibold text-on-danger">Failed</span>}
      <div className={cn('absolute right-2 bottom-2 flex gap-1.5', !MOBILE && 'opacity-0 transition-opacity group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 has-[[data-state=open]]:opacity-100')}>
        <Button size={width > 260 && !MOBILE ? 'sm' : 'icon-sm'} variant="secondary" aria-label="Reuse" title="Prompt, model, LoRAs, format and seed" className={round} onClick={() => void reuseImage(i)}><RotateCcw />{width > 260 && !MOBILE && 'Reuse'}</Button>
        {!i.perso && <Button size="icon-sm" variant="secondary" aria-label="Download" title="Download" className={round} onClick={() => saveFile(i)}><Download /></Button>}
        <ImageMore image={i} className={cn('size-8', round)} />
      </div>
    </figure>
  )
}
const Line = ({ row, onOpen }: { row: Row; onOpen(id: string): void }): ReactNode => (
  <div className="flex" style={{ gap: GAP }}>{row.images.map((i) => <Tile key={i.id} image={i} height={row.height} width={Math.floor(row.height * ratio(i))} onOpen={onOpen} />)}</div>
)

/** Les réglages d'une génération, à droite de ses images. */
function Facts({ image: i, count }: { image: StudioImage; count: number }): ReactNode {
  const [open, setOpen] = useState(false)
  const m = i.meta, loras = (m.loras ?? []).filter((l) => l.on !== false)
  const facts: [string, ReactNode][] = [
    ['Size', i.width && i.height ? `${i.width} × ${i.height}` : null], ['Steps', m.steps], ['CFG', m.cfg], ['Sampler', [m.sampler, m.scheduler].filter(Boolean).join(', ') || null],
    ['Seed', count > 1 ? null : m.seed], ['Took', m.seconds ? lasts(m.seconds) : null], ['Credits', m.credits ? m.credits.toLocaleString('en-US') : null], ['Date', new Date(i.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })], ['Folder', i.folder || null]
  ]
  return (
    <div className="min-w-0 text-sm">
      <p className="truncate font-semibold text-heading" title={m.model}>{m.model ? nameOf(m, m.model) : 'Model not written in the file'}</p>
      {m.prompt && <p className="mt-1.5 line-clamp-3 break-words text-muted-foreground" title={m.prompt}>{m.prompt}</p>}
      {loras.length > 0 && <ul aria-label="LoRAs used" className="mt-2.5 flex flex-wrap gap-1.5">{loras.map((l) => <li key={l.name} className="flex max-w-full gap-1.5 rounded-full bg-tint/8 px-2.5 py-1 text-xs text-heading"><span className="truncate">{nameOf(m, l.name)}</span><span className="text-faint tabular-nums">{l.strength}</span></li>)}</ul>}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-2.5 flex h-8 items-center gap-1.5 text-sm font-semibold text-heading"><ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />Details</button>
      {open && <dl className="mt-1 grid grid-cols-[72px_minmax(0,1fr)] gap-y-1 text-muted-foreground">{facts.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <div key={k} className="contents"><dt className="text-faint">{k}</dt><dd className="break-words text-heading tabular-nums">{v}</dd></div>)}</dl>}
    </div>
  )
}
const targetOf = (count: number): number => (count === 1 ? 600 : count === 2 ? 440 : 300)
function Group({ items, width, onOpen }: { items: StudioImage[]; width: number; onOpen(id: string): void }): ReactNode {
  const narrow = width < 700, room = narrow ? width - 20 : width - SIDE - 20 - 16
  const rows = rowsOf(items, room, narrow ? Math.min(560, targetOf(items.length)) : targetOf(items.length), GAP)
  return (
    <article aria-label={`${items.length} image${items.length > 1 ? 's' : ''}`} className={cn('glass-2 flex gap-4 rounded-[22px] p-2.5', narrow && 'flex-col gap-3')}>
      <div className="grid flex-1 content-start justify-items-start" style={{ gap: GAP }}>{rows.map((r) => <Line key={r.images[0]!.id} row={r} onOpen={onOpen} />)}</div>
      <div className={cn(narrow ? 'px-1.5 pb-1' : 'py-1.5 pr-2')} style={narrow ? undefined : { width: SIDE }}><Facts image={items[0]!} count={items.length} /></div>
    </article>
  )
}

/** Une génération en route, ou ce qui n'est pas sorti. */
export function Working({ group: g, state }: { group: StudioGroup; state: StudioState }): ReactNode {
  const [detail, setDetail] = useState(false)
  const failed = g.waiting === 0, step = g.engine === 'comfy' && g.running && state.steps ? state.step / state.steps : 0
  const site = siteOf(g.engine), online = site !== undefined, left = online ? g.waiting - g.unsent : 0
  // Rien n'est parti : l'app me demande d'abord si ce prix me va.
  const ask = failed && typeof g.settings.ask === 'number' ? g.settings.ask : null
  const line = site
    ? state.online[site].note || (g.running ? `${SITES[site].name} is drawing…` : left ? `Waiting at ${SITES[site].name}…` : `Sending to ${SITES[site].name}…`)
    : state.note || (g.running ? (state.steps ? `${state.step} / ${state.steps} steps` : 'Loading the model…') : g.position > 0 ? `In line: ${g.position} image${g.position > 1 ? 's' : ''} ahead` : 'Next in line')
  const done = g.count - g.waiting - g.failed, memory = g.error.includes('ran out of memory') && /Try (\d+) × (\d+)/.exec(g.error)
  return (
    <article aria-label={ask !== null ? 'Price to accept' : failed ? 'Failed generation' : 'Generation in progress'} className="glass-2 flex gap-4 rounded-[22px] p-2.5">
      <div className="relative grid h-36 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-well" style={{ aspectRatio: `${g.settings.width || 3} / ${g.settings.height || 4}`, maxWidth: '45%' }}>
        {!online && g.running && state.preview ? <img src={state.preview} alt="Preview" className="size-full object-cover" /> : ask !== null ? <Coins className="size-7 text-link" /> : failed ? <X className="size-7 text-link" /> : <Loader2 className={cn('size-7 text-faint', g.running && 'animate-spin text-link')} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-1.5 pr-2" role="status">
        {failed ? (
          <>
            <p className="font-semibold text-heading">{ask !== null ? `This costs ${creditsText(ask * g.failed)}` : <>Failed{g.count > 1 && `: ${g.failed} of ${g.count}`}</>}</p>
            <p className="mt-1 text-sm text-muted-foreground">{g.error}</p>
          </>
        ) : (
          <>
            <p className="font-semibold text-heading tabular-nums">{line}</p>
            <p className="mt-1 text-sm text-muted-foreground tabular-nums">{[g.count > 1 && `Image ${Math.min(g.count, done + g.failed + 1)} of ${g.count}`, g.secondsLeft ? `about ${lasts(g.secondsLeft)} left` : ''].filter(Boolean).join(' · ')}</p>
          </>
        )}
        <p className="mt-1 truncate text-sm text-faint">{g.settings.prompt}</p>
        {!failed && <div role="progressbar" aria-label="Progress" aria-valuenow={Math.round(((done + step) / g.count) * 100)} className="mt-auto mb-2 h-1.5 overflow-hidden rounded-full bg-tint/10"><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${((done + step) / g.count) * 100}%` }} /></div>}
        <div className={cn('flex flex-wrap items-center gap-2', failed && 'mt-auto pt-2')}>
          {failed ? <>
            <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.retry(g.id))}>{ask !== null ? <>{g.failed > 1 ? 'Make them' : 'Make it'}</> : <><RotateCcw />Retry</>}</Button>
            {memory && <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.retry(g.id, { width: Number(memory[1]), height: Number(memory[2]) }))}>Retry at {memory[1]} × {memory[2]}</Button>}
            {g.detail && <Button size="sm" variant="ghost" aria-expanded={detail} onClick={() => setDetail(!detail)}>{detail ? 'Hide details' : 'Show details'}</Button>}
            <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="Dismiss" onClick={() => void attempt(() => api.studio.forget(g.id))}><X /></Button>
          </> : online && !g.unsent
            // Sur un site, une image est payée dès l'envoi et ne s'arrête plus.
            ? null : <Button size="sm" variant="secondary" onClick={() => void cancel(g)}><X />Cancel{left > 0 && ' the rest'}</Button>}
        </div>
        {detail && <pre className="mt-2 max-h-48 overflow-auto rounded-[12px] bg-well p-3 text-xs whitespace-pre-wrap text-muted-foreground select-text">{g.detail}</pre>}
      </div>
    </article>
  )
}

const LOOK = [['list', 'List'], ['grid', 'Grid']] as const
/** Sur téléphone, tout ce qui trie tient dans le panneau de l'icône de filtre. */
export function useFilters(): { on: boolean; body: ReactNode } {
  const { kind, view, words, folder, perso } = useCreate()
  const folders = useGallery().data?.pages[0]?.folders ?? []
  const clear = (): void => void useCreate.setState({ kind: '', words: '', folder: '', perso: false })
  const on = Boolean(kind || words.trim() || folder || perso)
  return { on, body: <>
    <SheetField label="Show"><Choice label="Kind" className="w-full" value={kind} options={[['', 'All'], ['image', 'Image'], ['video', 'Video']]} onChange={(v) => useCreate.setState({ kind: v })} /></SheetField>
    <SheetField label="View"><Choice label="View" className="w-full" value={view} options={LOOK} onChange={(v) => useCreate.setState({ view: v })} /></SheetField>
    <SheetField label="Words"><Input aria-label="Words in the prompt" placeholder="Words in the prompt or name" value={words} onChange={(e) => useCreate.setState({ words: e.target.value })} /></SheetField>
    {folders.length > 0 && <SheetField label="Folder"><Choice list label="Folder" className="w-full" value={folder} options={[['', 'All folders'], ...folders.map((f) => [f.name, `${f.name} (${f.count})`] as const)]} onChange={(v) => useCreate.setState({ folder: v })} /></SheetField>}
    <label className="flex min-h-12 items-center justify-between gap-3 px-3 text-sm text-heading"><span>Show perso folders<span className="block text-xs text-faint">They stay on this device.</span></span><Switch checked={perso} onCheckedChange={(v) => useCreate.setState({ perso: v })} aria-label="Show perso folders" /></label>
    {on && <Button size="sm" variant="ghost" className="mt-1 self-start" onClick={clear}>Clear the filter</Button>}
  </> }
}
function Tools({ folders }: { folders: { name: string; count: number }[] }): ReactNode {
  const { kind, view, words, folder, perso } = useCreate()
  const on = Boolean(words.trim() || folder || perso), pressed = 'data-[on=true]:bg-selected data-[on=true]:text-on-selected'
  return (
    <div className="flex items-center gap-2">
      <div role="group" aria-label="Kind" className="glass-2 inline-flex rounded-full p-1">
        {([['', 'All'], ['image', 'Image'], ['video', 'Video']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => useCreate.setState({ kind: id })} className={cn('h-8 rounded-full px-4 text-sm font-semibold max-[899px]:h-10 max-[519px]:px-3', kind === id ? 'bg-selected text-on-selected' : 'text-muted-foreground hover:text-heading')}>{label}</button>)}
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <Button size="icon-sm" variant="ghost" aria-label="List" aria-pressed={view === 'list'} data-on={view === 'list'} className={pressed} onClick={() => useCreate.setState({ view: 'list' })}><Rows3 /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Grid" aria-pressed={view === 'grid'} data-on={view === 'grid'} className={pressed} onClick={() => useCreate.setState({ view: 'grid' })}><Grid2x2 /></Button>
        <Popover>
          <PopoverTrigger asChild><Button size="sm" variant="ghost" aria-label="Filter" data-on={on} className={pressed}><ListFilter /><span className="max-[519px]:hidden">Filter</span></Button></PopoverTrigger>
          <PopoverContent align="end" className="grid gap-3">
            <Input aria-label="Words in the prompt" placeholder="Words in the prompt or name" value={words} onChange={(e) => useCreate.setState({ words: e.target.value })} />
            {folders.length > 0 && <Choice list label="Folder" showLabel value={folder} options={[['', 'All folders'], ...folders.map((f) => [f.name, `${f.name} (${f.count})`] as const)]} onChange={(v) => useCreate.setState({ folder: v })} />}
            <label className="flex items-center justify-between gap-3 text-sm text-heading"><span>Show perso folders<span className="block text-xs text-faint">They stay on this computer.</span></span><Switch checked={perso} onCheckedChange={(v) => useCreate.setState({ perso: v })} aria-label="Show perso folders" /></label>
            {on && <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => useCreate.setState({ words: '', folder: '', perso: false })}>Clear the filter</Button>}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}

type Item = { key: string; items: StudioImage[] } | { key: string; row: Row }
/** Les images défilent ici ; seules celles proches de l'écran existent dans la page. top : ce qui défile avec elles, sur téléphone. */
export function Results({ state, top, className }: { state: StudioState; top?: ReactNode; className?: string }): ReactNode {
  const view = useCreate((s) => s.view), q = useGallery(), hidden = useHidden()
  const room = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0), [margin, setMargin] = useState(0), [open, setOpen] = useState<string | null>(null)
  useLayoutEffect(() => {
    const read = (): void => { setWidth(list.current!.clientWidth); setMargin(list.current!.offsetTop) }
    const eye = new ResizeObserver(read)
    eye.observe(room.current!)
    eye.observe(list.current!.parentElement!)
    read()
    return () => eye.disconnect()
  }, [])
  const groups = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.groups).map((g) => ({ ...g, items: g.items.filter((i) => !hidden.has(i.id)) })).filter((g) => g.items.length), [q.data, hidden])
  const images = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const shown = useMemo((): Item[] => {
    if (!width) return []
    return view === 'list' ? groups.map((g) => ({ key: g.id, items: g.items })) : rowsOf(images, width, width < 600 ? 190 : 260, GAP).map((row) => ({ key: row.images[0]!.id, row }))
  }, [view, groups, images, width])
  const virtual = useVirtualizer({
    count: shown.length, getScrollElement: () => room.current, scrollMargin: margin, gap: view === 'list' ? 14 : GAP, overscan: view === 'list' ? 2 : 4, getItemKey: (i) => `${view}${shown[i]!.key}`,
    estimateSize: (i) => { const one = shown[i]!; return 'row' in one ? one.row.height : (one.items.length === 1 ? targetOf(1) : targetOf(one.items.length) * Math.ceil(one.items.length / 3)) + 20 }
  })
  const seen = virtual.getVirtualItems(), last = seen.at(-1)?.index ?? 0
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  useEffect(() => { if (hasNextPage && !isFetchingNextPage && last >= shown.length - 4) void fetchNextPage() }, [hasNextPage, isFetchingNextPage, fetchNextPage, last, shown.length])
  const close = useCallback(() => setOpen(null), [])
  const page = q.data?.pages[0], active = state.groups.filter((g) => g.waiting > 0 || g.failed > 0).sort((a, b) => Number(b.running) - Number(a.running) || a.createdAt - b.createdAt)
  const small = useSmall()
  const tools = <Tools folders={page?.folders ?? []} />
  return (
    <>
    {!top && tools}
    <div ref={room} className={cn('min-h-0 flex-1 overflow-y-auto', className)}>
      <div className="relative">
        {top && <>{top}<div className={cn(small ? 'pt-4' : 'py-3')}>{!small && tools}</div></>}
        {active.length > 0 && <div className="mb-3.5 grid gap-3">{active.map((g) => <Working key={g.id} group={g} state={state} />)}</div>}
        <div ref={list} data-slide aria-label="Results" role="region" className="relative" style={{ height: virtual.getTotalSize() }}>
          {seen.map((v) => {
            const one = shown[v.index]!
            return (
              <div key={v.key} ref={view === 'list' ? virtual.measureElement : undefined} data-index={v.index} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${v.start - margin}px)` }}>
                {'row' in one ? <Line row={one.row} onOpen={setOpen} /> : <Group items={one.items} width={width} onOpen={setOpen} />}
              </div>
            )
          })}
        </div>
        {q.isSuccess && images.length === 0 && active.length === 0 && <Empty title="Nothing here yet">{page?.root ? 'Images from your ComfyUI output folder show up here, with the ones you make.' : 'Write a prompt, then Generate.'}</Empty>}
      </div>
      {open && <Viewer images={images.filter((i) => i.kind === 'image')} at={open} onMove={setOpen} onClose={close} />}
    </div>
    </>
  )
}
