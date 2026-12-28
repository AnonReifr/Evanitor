import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ClipboardPaste, Dices, History, ImagePlus, Lock, Minus, Plus, RotateCcw, SlidersHorizontal, Trash2, TriangleAlert, X } from 'lucide-react'
import type { StudioCatalog, StudioFormat, StudioMode } from '@shared/types'
import { clash, engineOf, ENGINES, SITES, siteOf, stepsFree, titleOf } from '@rules/create'
import { cn } from '@/lib/utils'
import { thumb } from '@/platform'
import { AddChoice, Choice, Range } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Picker } from '@/features/photocraft/Picker'
import { Family, FilePicker, Thumb } from './FilePicker'
import { PasteData } from './PasteData'
import { addLoras, applyPreset, meet, patchLora, pickEngine, pickFlow, pickModel, removeLora, removePreset, savePreset, set, startOver, useCreate, useEngine, useFlows, write } from './store'

const MODES: [StudioMode, string][] = [['text', 'Text2Img'], ['image', 'Img2Img'], ['edit', 'Edit'], ['video', 'Video']]
const Title = ({ children, action }: { children: ReactNode; action?: ReactNode }): ReactNode => <div className="mb-2 flex min-h-8 items-center justify-between small:mb-1 small:min-h-6"><h2 className="text-base">{children}</h2>{action}</div>

/** Un nombre qu'on peut taper : rien n'est imposé tant que je tape. */
function Num({ label, value, onChange, min = 0, max = 99999, className }: { label: string; value: number; onChange(v: number): void; min?: number; max?: number; className?: string }): ReactNode {
  const [text, setText] = useState<string | null>(null)
  const done = (): void => {
    const v = Number(text?.replace(',', '.'))
    if (text !== null && text.trim() && Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)))
    setText(null)
  }
  return <Input aria-label={label} inputMode="decimal" value={text ?? String(value)} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} className={cn('h-8 px-2 text-center tabular-nums', className)} />
}

function Lora({ at, c, family }: { at: number; c: StudioCatalog; family: string }): ReactNode {
  const l = useCreate((s) => s.settings.loras[at])
  if (!l) return null
  const site = siteOf(c.engine), [low, high] = site ? SITES[site].weight : [-10, 10]
  const file = c.loras.find((f) => f.name === l.name), title = file?.title ?? titleOf(l.name), step = (by: number): void => patchLora(at, { strength: Math.min(high!, Math.max(low!, Math.round((l.strength + by) * 100) / 100)) })
  return (
    <li className={cn('glass-2 rounded-[18px] px-2.5 py-2', !l.on && 'opacity-60')} aria-label={title}>
      <div className="flex items-center gap-2.5">
        <Thumb file={file} title={title} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-heading" title={l.name}>{title}</p>
          <p className="flex items-center text-xs text-muted-foreground">{file ? <Family file={file} /> : site ? SITES[site].name : 'Missing from ComfyUI'}</p>
        </div>
        <Switch checked={l.on} onCheckedChange={(on) => patchLora(at, { on })} aria-label={`${title} on`} />
        <Button size="icon-sm" variant="ghost" className="hover:text-destructive" aria-label={`Remove ${title}`} onClick={() => removeLora(at)}><Trash2 /></Button>
      </div>
      <div className="mt-0.5 flex items-center gap-2">
        <Range label={`${title} strength`} min={0} max={site ? high : 2} step={0.05} value={l.strength} onChange={(strength) => patchLora(at, { strength })} />
        <Button size="icon-sm" variant="ghost" aria-label={`${title}: weaker`} onClick={() => step(-0.05)}><Minus /></Button>
        <Num label={`${title} strength value`} min={low} max={high} value={l.strength} onChange={(strength) => patchLora(at, { strength })} className="w-14 shrink-0" />
        <Button size="icon-sm" variant="ghost" aria-label={`${title}: stronger`} onClick={() => step(0.05)}><Plus /></Button>
      </div>
      {clash(file?.family, family) && <p className="mt-1.5 flex items-center gap-1.5 text-xs text-link"><TriangleAlert className="size-3.5 shrink-0" />Made for {file!.family}, your model is {family}.</p>}
    </li>
  )
}
function Models({ c }: { c: StudioCatalog }): ReactNode {
  const { model, loras, more } = useCreate((s) => s.settings)
  const [picking, setPicking] = useState<'model' | 'lora' | null>(null)
  const [open, setOpen] = useState(false)
  const site = siteOf(c.engine)
  const base = c.models.find((f) => f.name === model), title = base?.title ?? (titleOf(model) || 'No model'), family = c.family ?? base?.family ?? 'Unknown'
  return (
    <section aria-label="Models">
      <Title>Models</Title>
      <div className="glass-2 flex items-center gap-3 rounded-[18px] p-2.5">
        <button type="button" aria-label={`Model: ${title}`} onClick={() => setPicking('model')} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Thumb file={base} title={title} className="size-16" />
          <span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">Base model</span><span className="block truncate font-semibold text-heading" title={model}>{title}</span></span>
        </button>
        <span className="text-xs text-muted-foreground">{base && <Family file={base} />}</span>
        <Button size="icon-sm" variant="ghost" aria-label="Change the model" onClick={() => setPicking('model')}><ChevronRight /></Button>
      </div>
      {c.accepts.loras && <>
        <ul aria-label="LoRAs" className="mt-2 grid gap-2">{loras.map((l, i) => <Lora key={l.name} at={i} c={c} family={family} />)}</ul>
        <div className="mt-2 flex gap-2">
          <Button variant="secondary" size="sm" className="flex-1" onClick={() => setPicking('lora')}><Plus />Add LoRA</Button>
          {!site && (c.more.length > 0 || c.embeddings.length > 0) && <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>More<ChevronDown className={cn('transition-transform', open && 'rotate-180')} /></Button>}
        </div>
      </>}
      {site === 'tensor' && !c.accepts.loras && c.mode !== 'edit' && <p className="mt-2 text-sm text-muted-foreground">{c.mode === 'video' ? 'No LoRAs with this one. MiniMax H3 takes them.' : 'No LoRAs, steps or CFG with this one. Models that show a family, like Krea 2 Turbo or Illustrious, have them.'}</p>}
      {open && <div className="mt-2 grid gap-2">
        {c.more.map((m) => <Choice key={m.key} label={m.label} showLabel value={more[m.key] ?? m.value} options={m.options.map((o) => [o, titleOf(o)] as const)} onChange={(v) => set({ more: { ...more, [m.key]: v } })} />)}
        {c.embeddings.length > 0 && <AddChoice label="Add an embedding" options={c.embeddings.map((e) => [e, e] as const)} onPick={(v) => { const p = useCreate.getState().settings.prompt; write(`${p}${p.trim() ? ', ' : ''}embedding:${v}`) }} />}
      </div>}
      {picking === 'model' && <FilePicker title="Choose a model" site={site} what="model" files={c.models} onClose={() => setPicking(null)} onPick={pickModel} />}
      {picking === 'lora' && <FilePicker title="Add LoRAs" many site={site} what="lora" files={c.loras} family={family} model={model} taken={loras.map((l) => l.name)} onClose={() => setPicking(null)} onPick={(file) => { const at = loras.findIndex((l) => l.name === file.name); if (at >= 0) return removeLora(at); if (site) meet(site, 'lora', [file]); addLoras([file.name]) }} />}
    </section>
  )
}

/** L'image de départ d'Img2Img. */
function StartImage({ c }: { c: StudioCatalog }): ReactNode {
  const { image, denoise = 0.55 } = useCreate((s) => s.settings)
  const [picking, setPicking] = useState(false)
  return (
    <section aria-label="Start image">
      <Title>Start image</Title>
      <div className="glass-2 flex items-center gap-3 rounded-[18px] p-2.5">
        <button type="button" aria-label={image ? 'Change the start image' : 'Choose the start image'} onClick={() => setPicking(true)} className="lift grid size-24 shrink-0 place-items-center overflow-hidden rounded-[12px] border border-dashed border-edge-strong bg-well text-link">
          {image ? <img src={thumb(image, 256)} alt="Start" className="size-full object-cover" /> : <ImagePlus className="size-6" />}
        </button>
        {c.accepts.denoise ? <div className="min-w-0 flex-1 text-sm">
          <p className="mb-1.5 flex justify-between text-heading"><span>Change</span><span className="text-faint tabular-nums">{Math.round(denoise * 100)}%</span></p>
          <Range label="How much it changes" min={0.05} max={1} step={0.05} value={denoise} onChange={(v) => set({ denoise: v })} />
          <p className="mt-1.5 text-xs text-muted-foreground">Low keeps the image, high redraws it.</p>
        </div> : <p className="min-w-0 flex-1 text-sm text-muted-foreground">{c.mode === 'video' ? 'Optional: the video starts from it.' : 'The image to change.'}</p>}
        {c.mode === 'video' && image && <Button size="icon-sm" variant="ghost" aria-label="Remove the start image" onClick={() => set({ image: undefined })}><X /></Button>}
      </div>
      {picking && <Picker title="Start from which image?" onClose={() => setPicking(false)} onPick={(i) => set({ image: i.src })} />}
    </section>
  )
}
function Shape({ f }: { f: { ratio: string | null } }): ReactNode {
  const [w = 1, h = 1] = (f.ratio ?? '1:1').split(':').map(Number), k = 22 / Math.max(w, h)
  return <span aria-hidden className="rounded-[4px] border-2 border-current" style={{ width: w * k, height: h * k }} />
}
function Settings({ c, last }: { c: StudioCatalog; last: number | null }): ReactNode {
  const s = useCreate((x) => x.settings)
  const [open, setOpen] = useState(false)
  const pick = (f: StudioFormat): void => set({ format: f.value, width: f.width ?? s.width, height: f.height ?? s.height })
  const site = siteOf(c.engine), online = site !== undefined, seeds = site ? SITES[site].seeds : Number.MAX_SAFE_INTEGER, modes = c.modes?.[s.model] ?? [], steps = c.accepts.steps && stepsFree(s), advanced = steps || c.accepts.cfg || c.samplers.length > 0
  const nothing = !c.accepts.size && !c.accepts.seed && !advanced && !c.more.length && !modes.length
  const custom = !c.formats.some((f) => f.value === s.format), warning = c.warnings['scheduler']?.[s.scheduler]
  if (nothing) return null
  const tile = (on: boolean): string => cn('glass-2 flex h-[92px] flex-col items-center justify-center gap-1.5 rounded-[16px] small:h-[70px] small:gap-1 small:text-xs text-sm font-semibold transition-colors', on ? 'border-primary bg-primary/15 text-heading' : 'text-muted-foreground hover:text-heading')
  return (
    <section aria-label="Settings">
      <Title>Settings</Title>
      {c.accepts.size && <>
        <div role="group" aria-label="Format" className="grid grid-cols-4 gap-2">
          {c.formats.map((f) => <button key={f.value} type="button" aria-pressed={s.format === f.value} onClick={() => pick(f)} className={tile(s.format === f.value)}><Shape f={f} /><span className="leading-tight">{f.label}</span><span className="text-[11px] leading-none font-normal opacity-70">{f.ratio}</span></button>)}
          {(!online || c.otherFormats.length > 0) && <button type="button" aria-pressed={custom} onClick={() => (online ? pick(c.otherFormats[0]!) : set({ format: 'custom' }))} className={tile(custom)}><SlidersHorizontal className="size-5" /><span className="leading-tight">{online ? 'Other' : 'Custom'}</span></button>}
        </div>
        {custom && <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          {c.otherFormats.length > 0 && <Choice label="Other format" className="min-w-0 flex-1" value={c.otherFormats.some((f) => f.value === s.format) ? s.format : 'custom'} options={[...(online ? [] : [['custom', 'My size'] as const]), ...c.otherFormats.map((f) => [f.value, online ? `${f.label} (${f.ratio})` : f.label] as const)]} onChange={(v) => { const f = c.otherFormats.find((x) => x.value === v); if (f) pick(f); else set({ format: 'custom' }) }} />}
          {!online && <><Num label="Width" min={256} max={2048} value={s.width} onChange={(v) => set({ format: 'custom', width: Math.round(v / 8) * 8 })} className="w-18" />×<Num label="Height" min={256} max={2048} value={s.height} onChange={(v) => set({ format: 'custom', height: Math.round(v / 8) * 8 })} className="w-18" /></>}
        </div>}
      </>}
      {online && (c.more.length > 0 || modes.length > 0) && <div className="mt-3 flex flex-wrap gap-2">
        {c.more.map((m) => <Choice key={m.key} label={m.label} showLabel className="min-w-max! flex-1" value={m.options.includes(s.more[m.key] ?? '') ? s.more[m.key]! : m.value} options={m.options.map((o) => [o, o.toUpperCase().replace('_', ' ')] as const)} onChange={(v) => set({ more: { ...s.more, [m.key]: v } })} />)}
        {modes.length > 0 && <Choice label="Quality" showLabel className="min-w-max flex-1" value={modes.includes(s.more.mode ?? '') ? s.more.mode! : ''} options={['', ...modes].map((m) => [m, m ? m[0]!.toUpperCase() + m.slice(1) : 'Default'] as const)} onChange={(mode) => set({ more: { ...s.more, mode } })} />}
      </div>}
      {c.accepts.seed && <div className="mt-4">
        <p className="mb-1.5 text-sm text-heading">Seed</p>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Seed" className="glass-2 inline-flex shrink-0 rounded-full p-1">
            {([[false, 'Random', Dices], [true, 'Fixed', Lock]] as const).map(([fixed, label, Icon]) => <button key={label} type="button" aria-pressed={(s.seed !== null) === fixed} onClick={() => set({ seed: fixed ? s.seed ?? last ?? Math.floor(Math.random() * Math.min(seeds, 2 ** 40)) : null })} className={cn('flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-semibold', (s.seed !== null) === fixed ? 'bg-selected text-on-selected' : 'text-muted-foreground hover:text-heading')}><Icon className="size-4" />{label}</button>)}
          </div>
          {s.seed !== null && <Num label="Seed value" max={seeds} value={s.seed} onChange={(v) => set({ seed: Math.round(v) })} className="min-w-0 flex-1" />}
          <Button size="icon-sm" variant="ghost" className={cn(s.seed === null && 'ml-auto')} aria-label="Use the last seed" title={last === null ? 'No image yet' : `Last seed: ${last}`} disabled={last === null} onClick={() => set({ seed: last })}><History /></Button>
        </div>
      </div>}
      {advanced && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-4 flex h-9 w-full items-center gap-2 text-sm font-semibold text-heading"><ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />Advanced<span className="ml-auto truncate font-normal text-faint">{[steps && `${s.steps} steps`, c.accepts.cfg && `CFG ${s.cfg}`, s.sampler !== 'default' && titleOf(s.sampler)].filter(Boolean).join(' · ')}</span></button>}
      {advanced && open && <div className="mt-2 grid gap-3">
        {([['steps', 'Steps', 1, Math.min(60, c.limits?.steps[1] ?? 60), 1], ['cfg', 'CFG', 1, Math.min(15, c.limits?.cfg[1] ?? 15), 0.5]] as const).map(([key, label, min, max, step]) => (key === 'steps' ? steps : c.accepts.cfg) && (
          <div key={key} className="flex items-center gap-3 text-sm"><span className="w-12 text-heading">{label}</span><Range label={label} min={min} max={max} step={step} value={s[key]} onChange={(v) => set({ [key]: v })} /><Num label={`${label} value`} min={key === 'steps' || c.limits ? 1 : 0} max={c.limits?.[key][1] ?? (key === 'steps' ? 150 : 30)} value={s[key]} onChange={(v) => set({ [key]: key === 'steps' ? Math.round(v) : v })} className="w-14 shrink-0" /></div>
        ))}
        {c.samplers.length > 0 && <Choice label="Sampler" showLabel value={s.sampler} options={c.samplers.map((x) => [x, x === 'default' ? 'Default' : x] as const)} onChange={(sampler) => set({ sampler })} />}
        {c.schedulers.length > 0 && <Choice label="Scheduler" showLabel value={s.scheduler} options={c.schedulers.map((x) => [x, x === 'default' ? 'Default' : x] as const)} onChange={(scheduler) => set({ scheduler })} />}
      </div>}
      {warning && <p role="alert" className="mt-2 flex items-start gap-2 text-sm text-link"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{warning}</p>}
    </section>
  )
}

function Presets(): ReactNode {
  const engine = useEngine(), flows = useFlows().filter((f) => f.engine === engine), all = useCreate((s) => s.presets), presets = all.filter((p) => engineOf(p.settings.flow) === engine)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const save = (): void => { if (name.trim()) { savePreset(name.trim()); setNaming(false); setName('') } }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="secondary" size="sm" className="flex-1"><SlidersHorizontal />Presets</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="max-h-96 w-72 overflow-y-auto p-1.5">
          {flows.map((f) => <DropdownMenuItem key={f.id} onSelect={() => void startOver(f.id, `“${f.name}” is on.`)}><span className="min-w-0 flex-1 truncate">{f.name}</span></DropdownMenuItem>)}
          {presets.length > 0 && <DropdownMenuSeparator />}
          {presets.map((p) => (
            <DropdownMenuItem key={p.name} onSelect={(e) => { if ((e.target as Element).closest('[data-remove]')) return; void applyPreset(p) }} className="pr-1">
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <button type="button" data-remove tabIndex={-1} aria-label={`Delete ${p.name}`} className="grid size-8 place-items-center rounded-full hover:bg-tint/10" onClick={(e) => { e.stopPropagation(); removePreset(p.name) }}><Trash2 className="size-4" /></button>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setNaming(true)}><Plus />Save these settings</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Name this preset</DialogTitle><DialogDescription>Model, LoRAs, format, prompt and quality tags are kept.</DialogDescription></DialogHeader>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save() }}><Input autoFocus aria-label="Preset name" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" disabled={!name.trim()}>Save</Button></form>
        </DialogContent>
      </Dialog>
    </>
  )
}
/** Tous les réglages. La barre du bas reste en place pendant que le reste défile. */
export function Side({ c, last }: { c: StudioCatalog | undefined; last: number | null }): ReactNode {
  const engine = useEngine(), flows = useFlows().filter((f) => f.engine === engine), flow = useCreate((s) => s.settings.flow)
  const [pasting, setPasting] = useState(false)
  const mode = flows.find((f) => f.id === flow)?.mode ?? 'text', modes = MODES.filter(([id]) => flows.some((f) => f.mode === id))
  return (
    <>
      <div className="grid min-h-0 flex-1 auto-rows-min gap-6 overflow-y-auto p-4 small:gap-4 small:px-2 small:pt-0 small:pb-3">
        <Choice list label="Engine" showLabel className="h-11 w-full" value={engine} options={ENGINES} onChange={pickEngine} />
        {modes.length > 1 && <div role="group" aria-label="Mode" className="glass-2 flex rounded-full p-1">
          {modes.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => { if (mode !== id) void pickFlow(flows.find((f) => f.mode === id)!.id) }} className={cn('h-9 flex-1 rounded-full text-sm font-semibold max-[899px]:h-11', mode === id ? 'bg-selected text-on-selected' : 'text-muted-foreground hover:text-heading')}>{label}</button>)}
        </div>}
        {!c ? <p className="text-sm text-muted-foreground">Your models and LoRAs show up here once ComfyUI answers.</p> : <>
          {c.missing.length > 0 && <p role="alert" className="flex items-start gap-2 text-sm text-link"><TriangleAlert className="mt-0.5 size-4 shrink-0" /><span>Missing from ComfyUI: {c.missing.join(', ')}. “{c.name}” can’t run without {c.missing.length > 1 ? 'them' : 'it'}.</span></p>}
          {c.absent.length > 0 && <p role="alert" className="flex items-start gap-2 text-sm text-link"><TriangleAlert className="mt-0.5 size-4 shrink-0" /><span>Files of “{c.name}” not found: {c.absent.join(', ')}.</span></p>}
          {c.accepts.image && <StartImage c={c} />}
          <Models c={c} />
          <Settings c={c} last={last} />
        </>}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-edge p-3 small:gap-1.5 small:p-2 small:pb-0 small:[&_button]:h-9 small:[&_button]:text-[13px]">
        <Presets />
        <Button variant="secondary" size="sm" className="flex-1" onClick={() => setPasting(true)}><ClipboardPaste />Paste data</Button>
        <Button variant="ghost" size="sm" onClick={() => void startOver()}><RotateCcw />Reset</Button>
      </div>
      {pasting && <PasteData onClose={() => setPasting(false)} />}
    </>
  )
}
