import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Copy, Download, ImagePlus, Loader2, MoreHorizontal, Redo2, Save, Trash2, Undo2 } from 'lucide-react'
import { toBase64 } from '@/lib/base64'
import { newId } from '@rules/id'
import { PUBLIC_SLOTS, type DesignCard, type PublicSlot } from '@shared/types'
import { SLOT_SPECS } from '@rules/images'
import { newDesign, placeImage, SIZES, TEMPLATES, type TemplateId } from '@rules/craft'
import { api, onEvent } from '@/platform/api'
import { attempt, go, refresh, removeLater, showError, useBots, useHidden } from '@/lib/state'
import { formatDate, shortDate } from '@/lib/format'
import { MOBILE } from '@/platform'
import { Choice, More, Page } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Sheet, SheetField, SheetItem } from '@/components/Sheet'
import { Input } from '@/components/ui/input'
import { AddBar, Panel, PhoneTools } from './Panel'
import { useSmall } from '@/lib/screen'
import { Picker } from './Picker'
import { imageIn, Stage } from './Stage'
import { add, back, close, download, edit, flush, forward, makeTemplate, open, readFonts, saveTo, start, useCraft } from './store'

const LAST_SLOT = 'jcs.craft.slot'

/** Ce que fait la carte graphique, avec de quoi l'arrêter. */
function Busy(): ReactNode {
  const busy = useCraft((s) => s.busy)
  useEffect(() => onEvent('retouch', ({ message }) => useCraft.setState((s) => (s.busy ? { busy: message } : s))), [])
  useEffect(() => onEvent('comfy', ({ message }) => useCraft.setState((s) => (s.busy && message ? { busy: message } : s))), [])
  if (!busy) return null
  return (
    <div role="status" className="glass-3 fixed top-6 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-full py-2 pr-2 pl-4 text-sm text-heading">
      <Loader2 className="size-4 shrink-0 animate-spin text-link" /><span className="truncate">{busy}</span>
      <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.comfy.cancel())}>Stop</Button>
    </div>
  )
}

function Editor({ id }: { id: string }): ReactNode {
  const design = useCraft((s) => s.history?.now)
  const past = useCraft((s) => (s.history?.past.length ?? 0) > 0), future = useCraft((s) => (s.history?.future.length ?? 0) > 0)
  const saving = useCraft((s) => s.saving)
  const bots = useBots().data ?? []
  const [slot, setSlot] = useState<PublicSlot>(() => PUBLIC_SLOTS.find((s) => s === localStorage.getItem(LAST_SLOT)) ?? 'gallery')
  const [sending, setSending] = useState(false)
  const phone = useSmall()
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (useCraft.getState().history?.now.id !== id) void open(id).catch((error: unknown) => { showError(error); go({ name: 'studio', tab: 'photocraft' }) })
    return () => void flush()
  }, [id])
  useEffect(() => {
    const drop = (file: File | undefined): void => {
      if (!file) return
      void attempt(async () => {
        const image = await api.craft.keep(await toBase64(file)), d = useCraft.getState().history?.now
        if (d) add(placeImage(d, image, file.name.replace(/\.\w+$/, '') || 'Image', 'contain', 0.7))
      })
    }
    const paste = (e: ClipboardEvent): void => { if (!(e.target as Element).closest('input, textarea')) drop(imageIn(e.clipboardData)) }
    const over = (e: DragEvent): void => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    const dropped = (e: DragEvent): void => { if (e.dataTransfer?.files.length) { e.preventDefault(); drop(imageIn(e.dataTransfer)) } }
    window.addEventListener('paste', paste)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', dropped)
    return () => { window.removeEventListener('paste', paste); window.removeEventListener('dragover', over); window.removeEventListener('drop', dropped) }
  }, [])
  if (design?.id !== id) return <div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin text-link" aria-label="Opening" /></div>
  const target = bots.find((b) => b.id === design.botId)?.id ?? bots[0]?.id
  const leave = async (): Promise<void> => { await close(); go({ name: 'studio', tab: 'photocraft' }) }
  const save = (): void => { if (!target) return void download(); setSending(true); void saveTo(target, slot).finally(() => setSending(false)) }
  const copyIt = (): void => void start({ ...design, id: newId(), name: `${design.name} copy` })
  const removeIt = (): void => { void leave(); removeLater([id], `“${design.name}” deleted.`, () => api.craft.remove(id)) }
  const said = saving === 'error' ? 'Not saved' : saving === 'dirty' ? 'Saving…' : 'Saved'
  const toBot = target && <Choice list label="Character" className="max-w-52 max-[899px]:min-w-0 max-[899px]:flex-1 small:w-full small:max-w-none" value={target} options={bots.map((b) => [b.id, b.title || 'Untitled'] as const)} onChange={(botId) => edit((d) => ({ ...d, botId }), 'bot')} />
  const asType = target && <Choice label="Image type" className="max-[899px]:min-w-0 max-[899px]:flex-1 small:w-full" value={slot} options={PUBLIC_SLOTS.map((s) => [s, SLOT_SPECS[s].label] as const)} onChange={(s) => { setSlot(s); localStorage.setItem(LAST_SLOT, s) }} />
  if (phone) {
    const then = (run: () => unknown) => (): void => { setMore(false); void run() }
    return (
      <div className="flex h-full min-h-0 flex-col">
        <header className="phone-head shrink-0 px-2">
          <Button size="icon" variant="ghost" aria-label="Back to PhotoCraft" onClick={() => void leave()}><ArrowLeft /></Button>
          <span role="status" className={saving === 'error' ? 'min-w-0 flex-1 truncate pl-1 text-xs text-link' : 'sr-only'}>{said}</span>
          <span className="flex-1" />
          <Button size="icon" variant="ghost" aria-label="Undo" disabled={!past} onClick={back}><Undo2 /></Button>
          <Button size="icon" variant="ghost" aria-label="Redo" disabled={!future} onClick={forward}><Redo2 /></Button>
          <Button size="icon" variant="ghost" aria-label="More options" onClick={() => setMore(true)}><MoreHorizontal /></Button>
          <Button aria-label={target ? 'Save to character' : 'Save as PNG'} className="ml-1" disabled={sending} onClick={save}>{sending && <Loader2 className="animate-spin" />}Save</Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col"><Stage design={design} /></div>
        <PhoneTools design={design} />
        <Sheet heading open={more} onClose={() => setMore(false)} title="This design">
          <SheetField label="Name"><Input aria-label="Design name" value={design.name} onChange={(e) => edit((d) => ({ ...d, name: e.target.value }), 'name')} /></SheetField>
          {target && <><SheetField label="Save to">{toBot}</SheetField><SheetField label="Image type">{asType}</SheetField></>}
          <SheetItem icon={Download} onClick={then(download)}>Download as PNG</SheetItem>
          <SheetItem icon={Copy} onClick={then(copyIt)}>Duplicate this design</SheetItem>
          <SheetItem icon={Trash2} danger onClick={then(removeIt)}>Delete this design</SheetItem>
        </Sheet>
        <Busy />
      </div>
    )
  }
  return (
    <div className="craft flex h-full min-h-0 flex-col gap-3 p-4 pl-6">
      <header className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="ghost" aria-label="Back to PhotoCraft" onClick={() => void leave()}><ArrowLeft /></Button>
        <input aria-label="Design name" value={design.name} onChange={(e) => edit((d) => ({ ...d, name: e.target.value }), 'name')} className="h-9 w-56 min-w-0 flex-1 truncate rounded-[10px] bg-transparent px-2 text-lg font-bold text-heading outline-none hover:bg-hover focus:bg-well sm:max-w-72" />
        <Button size="icon-sm" variant="ghost" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!past} onClick={back}><Undo2 /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!future} onClick={forward}><Redo2 /></Button>
        <span className="text-xs text-faint max-[899px]:hidden" role="status">{said}</span>
        <div className="ml-auto flex min-w-0 items-center gap-2 max-[899px]:w-full">
          {target && <>
            {toBot}
            {asType}
            <Button aria-label="Save to character" disabled={sending} onClick={save}>{sending ? <Loader2 className="animate-spin" /> : <Save />}Save<span className="max-[899px]:hidden">to character</span></Button>
          </>}
          <More label="More options" items={[
            { label: 'Download as PNG', icon: Download, run: download },
            { label: 'Duplicate this design', icon: Copy, run: copyIt },
            { label: 'Delete this design', icon: Trash2, danger: true, run: removeIt }
          ]} />
        </div>
      </header>
      <div className="craft-body flex min-h-0 flex-1 gap-3"><Stage design={design}><AddBar design={design} /></Stage><Panel design={design} /></div>
      <Busy />
    </div>
  )
}

/** Petit croquis d'un modèle : le fond, le nom, le personnage. */
function Sketch({ id }: { id: TemplateId }): ReactNode {
  const body = <path d="M50 46c11 0 16 9 15 20 13 5 23 18 24 44H11c1-26 11-39 24-44-1-11 4-20 15-20Z" />
  return (
    <svg viewBox="0 0 100 110" className="h-28 w-full" aria-hidden="true">
      {id === 'poster' && <><rect width="100" height="110" rx="6" fill="#2a2540" /><text x="50" y="62" textAnchor="middle" fontSize="66" fontFamily="League Gothic" textLength="90" lengthAdjust="spacingAndGlyphs" fill="#fff">NAME</text><g fill="#f2645a">{body}</g><text x="72" y="100" fontSize="17" fontFamily="Mrs Saint Delafield" fill="#fff">Name</text></>}
      {id === 'framed' && <><rect width="100" height="110" rx="6" fill="#1d2233" /><rect x="8" y="8" width="84" height="94" fill="none" stroke="#fff" strokeWidth="1.5" /><g fill="#f2645a">{body}</g><text transform="translate(14 16) rotate(90)" fontSize="13" fontFamily="Playfair Display" fill="#fff">Name</text></>}
      {id === 'glow' && <g fill="#f2645a" stroke="#fff" strokeWidth="3" style={{ filter: 'drop-shadow(0 0 7px #f2645a)' }}>{body}</g>}
    </svg>
  )
}
type Wanted = { template: TemplateId } | 'edit'
function Home({ tabs }: { tabs: ReactNode }): ReactNode {
  const designs = useQuery({ queryKey: ['designs'], queryFn: () => api.craft.list() })
  const hidden = useHidden()
  const [wanted, setWanted] = useState<Wanted | null>(null)
  useEffect(() => { void readFonts().catch(() => undefined) }, [])
  const list = (designs.data ?? []).filter((d) => !hidden.has(d.id))
  const phone = useSmall()
  const tile = 'glass-2 lift flex flex-col overflow-hidden rounded-[18px] p-3 text-left'
  const blank = (w: number, h: number): unknown => attempt(() => start(newDesign('Untitled', w, h)))
  return (
    <Page jp="写真" title="PhotoCraft" tabs={tabs} tools={{}}>
      {phone ? <>
        <Button size="lg" className="w-full" onClick={() => setWanted('edit')}><ImagePlus />Edit an image</Button>
        <h2 className="mt-5 mb-2 text-sm font-medium text-muted-foreground">New design</h2>
        <section aria-label="New design" className="grid grid-cols-3 gap-2">
          {!MOBILE && TEMPLATES.map((t) => <button key={t.id} type="button" className="craft-mini" onClick={() => setWanted({ template: t.id })}><span><Sketch id={t.id} /></span>{t.name}</button>)}
          {SIZES.map(([id, name, w, h]) => (
            <button key={id} type="button" aria-label={`Blank: ${name.toLowerCase()}, ${w} × ${h}`} className="craft-mini" onClick={() => void blank(w, h)}>
              <span><i style={{ aspectRatio: `${w} / ${h}`, height: Math.min(48, (64 * h) / w) }} /></span>{name}
            </button>
          ))}
        </section>
      </> : <section aria-label="New design" className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
        <button type="button" className={tile} onClick={() => setWanted('edit')}>
          <span className="grid h-28 place-items-center"><ImagePlus className="size-10 stroke-[1.25] text-link" /></span>
          <span className="mt-2 font-semibold text-heading">Edit an image</span><span className="text-sm text-muted-foreground">Cut out, blur, redraw, write on it</span>
        </button>
        {!MOBILE && TEMPLATES.map((t) => (
          <button key={t.id} type="button" className={tile} onClick={() => setWanted({ template: t.id })}>
            <Sketch id={t.id} /><span className="mt-2 font-semibold text-heading">{t.name}</span><span className="text-sm text-muted-foreground">{t.hint}</span>
          </button>
        ))}
        {SIZES.map(([id, name, w, h]) => (
          <button key={id} type="button" className={tile} onClick={() => void blank(w, h)}>
            <span className="grid h-28 place-items-center"><span className="max-h-24 rounded-[6px] border border-dashed border-edge-strong" style={{ aspectRatio: `${w} / ${h}`, height: Math.min(96, (120 * h) / w) }} /></span>
            <span className="mt-2 font-semibold text-heading">Blank: {name.toLowerCase()}</span><span className="text-sm text-muted-foreground">{w} × {h}</span>
          </button>
        ))}
      </section>}
      <h2 className="mt-8 mb-4 text-xl font-extrabold tracking-tight text-heading small:mt-5 small:mb-2 small:text-sm small:font-medium small:text-muted-foreground">Your designs <span className="text-sm font-normal text-faint">{list.length}</span></h2>
      {list.length === 0
        ? <p className="text-muted-foreground">They appear here and save themselves.</p>
        : <ul className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4 small:grid-cols-2 small:gap-3" aria-label="Your designs">{list.map((d) => <Card key={d.id} design={d} />)}</ul>}
      {wanted && (
        <Picker title={wanted === 'edit' ? 'Which image?' : `${TEMPLATES.find((t) => t.id === wanted.template)!.name}: which image?`} onClose={() => setWanted(null)} onPick={(image, from) => {
          if (wanted === 'edit') void attempt(async () => {
            const design = newDesign(from.title || from.name, image.width, image.height, from.botId), layer = placeImage(design, image, 'Image')
            await start({ ...design, background: null, layers: [layer] })
            useCraft.setState({ selected: layer.id })
          })
          else void makeTemplate(wanted.template, image, from.title.split(/[\s,|:–-]+/)[0] ?? '', from.botId)
        }} />
      )}
      <Busy />
    </Page>
  )
}
function Card({ design: d }: { design: DesignCard }): ReactNode {
  const phone = useSmall()
  const remove = (): void => removeLater([d.id], `“${d.name}” deleted.`, async () => { await api.craft.remove(d.id); refresh('designs') })
  return (
    <li className="glass-2 relative overflow-hidden rounded-[18px]">
      <button type="button" aria-label={`Open ${d.name}`} onClick={() => go({ name: 'studio', tab: 'photocraft', design: d.id })} className="craft-clear lift block aspect-[4/5] w-full small:aspect-square">{d.thumb && <img src={d.thumb} alt="" loading="lazy" className="size-full object-contain" />}</button>
      {phone && <More plain className="absolute top-1 right-1 border border-edge-strong bg-chip/75 text-on-chip" label={`Actions for ${d.name}`} items={[{ label: 'Delete', icon: Trash2, danger: true, run: remove }]} />}
      <div className="flex items-center gap-1 py-2 pr-1.5 pl-3">
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-heading">{d.name || 'Untitled'}</p><p className="text-xs text-faint">{phone ? shortDate(d.updatedAt) : formatDate(d.updatedAt)}</p></div>
        {!phone && <Button size="icon-sm" variant="ghost" className="hover:text-destructive" aria-label={`Delete ${d.name}`} onClick={remove}><Trash2 /></Button>}
      </div>
    </li>
  )
}

export default function PhotoCraft({ tabs, design }: { tabs: ReactNode; design?: string }): ReactNode {
  return design ? <Editor key={design} id={design} /> : <Home tabs={tabs} />
}
