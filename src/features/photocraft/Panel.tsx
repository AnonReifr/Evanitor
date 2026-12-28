import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, Brush, ChevronDown, Copy, Droplets, SquareSplitHorizontal, WandSparkles, Eraser, Eye, EyeOff, FlipHorizontal2, Hand, Image as ImageIcon, ImagePlus, Italic, Layers, Lock, LockOpen, Maximize, Plus, RefreshCw, ScanFace, Scissors, Shapes, SlidersHorizontal, Sparkles, Square, Trash2, Type, Undo2, type LucideIcon } from 'lucide-react'
import type { Adjust, Blend, Design, DetailPart, ImageLayer, Layer, ShapeKind, ShapeLayer, TextLayer } from '@shared/types'
import { canUpscale, FONTS, move, NO_ADJUST, newShape, neon, newText, outputSize, placeImage, SHAPE_KINDS, SIZES } from '@rules/craft'
import { api } from '@/platform/api'
import { attempt, refresh } from '@/lib/state'
import { cn } from '@/lib/utils'
import { MOBILE } from '@/platform'
import { AddChoice, Choice, Range } from '@/components/common'
import { Sheet, usePullDown } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { Fold } from '@/components/TestChat'
import { ColourField } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { add, autoTune, blurBackground, cutout, detail, duplicate, edit, patch, patchLayer, pickLayer, readFonts, removeLayer, restoreOriginal, swapImage, upscale, useCraft, writeText, type Tool } from './store'
import { Picker } from './Picker'

const ICONS: Record<Layer['type'], LucideIcon> = { image: ImageIcon, text: Type, shape: Shapes }
const pressed = 'data-[on=true]:bg-selected data-[on=true]:text-on-selected'

function Slide({ label, value, min, max, step = 1, unit = '', shown, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; shown?: number; onChange(v: number): void }): ReactNode {
  return (
    <label className="block text-sm">
      <span className="mb-1 flex justify-between"><span className="text-heading">{label}</span><span className="text-faint tabular-nums">{shown ?? Math.round(value * 100) / 100}{unit}</span></span>
      <Range label={label} min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} onChange={onChange} />
    </label>
  )
}
/** Un réglage centré sur zéro, avec sa valeur à taper. track : ses couleurs, quand il en a. */
function Tune({ label, value, track, onChange }: { label: string; value: number; track?: string; onChange(v: number): void }): ReactNode {
  const shown = Math.round(value * 100), at = 50 + shown / 2, [low, high] = [Math.min(50, at), Math.max(50, at)]
  return (
    <div className="flex items-center gap-3 text-sm">
      <label className="min-w-0 flex-1">
        <span className="mb-1.5 block text-heading">{label}</span>
        <input type="range" aria-label={label} min={-1} max={1} step={0.02} value={value} onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(0)}
          className="tune my-1.5 block w-full cursor-pointer" style={{ background: track ?? `linear-gradient(90deg, color-mix(in srgb, var(--tint) 12%, transparent) ${low}%, var(--accent) 0 ${high}%, color-mix(in srgb, var(--tint) 12%, transparent) 0)` }} />
      </label>
      <Input aria-label={`${label} value`} inputMode="numeric" value={shown} onFocus={(e) => e.target.select()} onChange={(e) => {
        const v = Number(e.target.value.replace(/[^\d-]/g, ''))
        if (Number.isFinite(v)) onChange(Math.min(1, Math.max(-1, v / 100)))
      }} className="h-9 w-13 shrink-0 self-end px-1 text-center tabular-nums" />
    </div>
  )
}
const SWATCHES = ['#ffffff', '#000000', '#f2645a', '#cc0000', '#ff914d', '#6ba2e3', '#59d6c4', '#c79bff']
function Colour({ label, value, onChange, onClear }: { label: string; value: string | null; onChange(v: string): void; onClear?(): void }): ReactNode {
  return (
    <div className="text-sm" role="group" aria-label={label}>
      <p className="mb-1.5 text-heading">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <ColourField label={`${label}: any colour`} value={value ?? '#ffffff'} onChange={onChange} className="h-7 w-10 rounded-[8px] small:h-9 small:w-12" />
        {SWATCHES.map((c) => <button key={c} type="button" aria-label={`${label} ${c}`} aria-pressed={value === c} onClick={() => onChange(c)} className="size-6 rounded-full border border-edge-strong aria-pressed:ring-2 aria-pressed:ring-primary" style={{ background: c }} />)}
        {onClear && value && <Button size="xs" variant="ghost" onClick={onClear}>None</Button>}
      </div>
    </div>
  )
}
function Toggle({ icon: Icon, label, on, onClick, text = true }: { icon: LucideIcon; label: string; on: boolean; onClick(): void; text?: boolean }): ReactNode {
  return <Button size={text ? 'sm' : 'icon-sm'} variant="secondary" data-on={on} aria-pressed={on} aria-label={label} title={label} className={pressed} onClick={onClick}><Icon />{text && label}</Button>
}

// ───────────── Image ─────────────
const PARTS: [DetailPart, string, LucideIcon][] = [['face', 'Face', ScanFace], ['eyes', 'Eyes', Eye], ['hands', 'Hands', Hand]]
const Versus = ({ kind }: { kind: 'upscale' | 'adjust' }): ReactNode => {
  const { compare } = useCraft()
  return <Toggle icon={SquareSplitHorizontal} label={kind === 'upscale' ? 'Before and after the upscale' : 'Before and after'} text={false} on={compare === kind} onClick={() => useCraft.setState({ compare: compare === kind ? null : kind, tool: 'move', area: null })} />
}
function AdjustTools({ layer: l }: { layer: ImageLayer }): ReactNode {
  const adjust = (key: keyof Adjust, value: number): void => patchLayer(l.id, (x) => (x.type === 'image' ? { ...x, adjust: { ...x.adjust, [key]: value } } : x), `adjust-${key}`)
  const tune = (key: keyof Adjust, label: string, track?: string): ReactNode => <Tune label={label} track={track} value={l.adjust[key]} onChange={(v) => adjust(key, v)} />
  return (
    <div className="grid gap-3">
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" className="flex-1" onClick={() => void autoTune(l.id)}><WandSparkles />Auto-adjust</Button>
        <Versus kind="adjust" />
      </div>
      <p className="mt-1 text-xs text-faint">White balance</p>
      {tune('warmth', 'Temperature', 'linear-gradient(90deg, #7ea6ff, #e8e8ee, #ffb066)')}{tune('tint', 'Tint', 'linear-gradient(90deg, #b4f09a, #e8e8ee, #dca4ff)')}
      <p className="mt-1 text-xs text-faint">Light</p>
      {tune('brightness', 'Brightness')}{tune('contrast', 'Contrast')}{tune('highlights', 'Highlights')}{tune('shadows', 'Shadows')}{tune('whites', 'Whites')}{tune('blacks', 'Blacks')}
      <p className="mt-1 text-xs text-faint">Colour and texture</p>
      {tune('saturation', 'Saturation')}
      <Slide label="Blur" min={0} max={80} value={l.adjust.blur} onChange={(v) => adjust('blur', v)} />
      <Slide label="Vignette" min={0} max={1} step={0.02} value={l.adjust.vignette} shown={Math.round(l.adjust.vignette * 100)} onChange={(v) => adjust('vignette', v)} />
      <Slide label="Grain" min={0} max={1} step={0.02} value={l.adjust.grain} shown={Math.round(l.adjust.grain * 100)} onChange={(v) => adjust('grain', v)} />
      <Slide label="Pixels" min={0} max={60} value={l.adjust.pixels} onChange={(v) => adjust('pixels', v)} />
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => patch(l.id, { adjust: NO_ADJUST })}>Reset</Button>
    </div>
  )
}
/** apart : les réglages de couleur ont leur propre panneau, sur téléphone. */
function ImageTools({ layer: l, design, apart = false }: { layer: ImageLayer; design: Design; apart?: boolean }): ReactNode {
  const { tool, brush, busy, area, small } = useCraft()
  const [parts, setParts] = useState<DetailPart[]>(['face'])
  const [strength, setStrength] = useState(0.25)
  const [prompt, setPrompt] = useState('')
  const [swapping, setSwapping] = useState(false)
  const use = (next: Tool): void => useCraft.setState({ tool: tool === next ? 'move' : next, area: null })
  return (
    <>
      <div className="grid gap-2">
        {!MOBILE && <div className="grid grid-cols-2 gap-2">
          <Button size="sm" variant="secondary" className="gap-1 px-1 text-xs" disabled={busy !== ''} onClick={() => void cutout(l.id)}><Scissors />Remove background</Button>
          <Button size="sm" variant="secondary" className="gap-1 px-1 text-xs" disabled={busy !== ''} onClick={() => void blurBackground(l.id)}><Droplets />Blur background</Button>
        </div>}
        {!MOBILE && <div className="flex items-center gap-2 text-sm" role="group" aria-label="Upscale">
          <span className="min-w-0 flex-1"><span className="block text-heading">Upscale</span><span className="block text-xs text-faint tabular-nums">{l.image.width} × {l.image.height} px</span></span>
          {([2, 4] as const).map((n) => <Button key={n} size="sm" variant="secondary" aria-label={`Upscale ${n}×`} title={canUpscale(l.image, n) ? `${l.image.width * n} × ${l.image.height * n} px` : 'This image is already very large'} disabled={busy !== '' || !canUpscale(l.image, n)} onClick={() => void upscale(l.id, n)}>{n}×</Button>)}
          {small[l.id]?.to === l.image.src && <Versus kind="upscale" />}
        </div>}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Brush">
          <Toggle icon={Eraser} label="Erase" on={tool === 'erase'} onClick={() => use('erase')} />
          {l.mask && <Toggle icon={Undo2} label="Restore" on={tool === 'restore'} onClick={() => use('restore')} />}
          <Toggle icon={Droplets} label="Blur brush" on={tool === 'blur'} onClick={() => use('blur')} />
          {l.mask && <Button size="sm" variant="ghost" onClick={() => restoreOriginal(l.id)}>Original</Button>}
        </div>
        {tool !== 'move' && <Slide label="Brush size" min={6} max={240} value={brush} unit=" px" onChange={(v) => useCraft.setState({ brush: v })} />}
      </div>
      {!MOBILE && (
        <Fold label="Redraw details" open>
          <div className="grid gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="What to redraw">
              {PARTS.map(([id, label, icon]) => <Toggle key={id} icon={icon} label={label} on={tool !== 'area' && parts.includes(id)} onClick={() => {
                useCraft.setState({ tool: 'move', area: null })
                setParts((p) => (tool === 'area' ? [id] : p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
              }} />)}
              <Toggle icon={Brush} label="Paint an area" on={tool === 'area'} onClick={() => use('area')} />
            </div>
            <Slide label="Strength" min={0.1} max={0.8} step={0.05} value={strength} shown={Math.round(strength * 100)} unit="%" onChange={setStrength} />
            <Input aria-label="What it should look like" placeholder="What it should look like (optional)" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            <Button size="sm" variant="secondary" className="justify-self-start" disabled={busy !== '' || (tool === 'area' ? !area : parts.length === 0)} onClick={() => void detail(l.id, parts, strength, prompt)}><Sparkles />Redraw</Button>
          </div>
        </Fold>
      )}
      {!apart && <Fold label="Adjust"><AdjustTools layer={l} /></Fold>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => patchLayer(l.id, (x) => {
          if (x.type !== 'image') return x
          const { x: px, y: py, width, height, crop } = placeImage(design, x.image, x.name, 'cover')
          return { ...x, x: px, y: py, width, height, crop, rotation: 0 }
        })}><Maximize />Fill</Button>
        <Button size="sm" variant="ghost" onClick={() => patch(l.id, { flip: !l.flip })}><FlipHorizontal2 />Flip</Button>
        <Button size="sm" variant="ghost" onClick={() => setSwapping(true)}><RefreshCw />Replace</Button>
      </div>
      {swapping && <Picker title="Replace the image" onClose={() => setSwapping(false)} onPick={(image) => void swapImage(l.id, image)} />}
    </>
  )
}

// ───────────── Texte ─────────────
function TextTools({ layer: l }: { layer: TextLayer }): ReactNode {
  const mine = useQuery({ queryKey: ['fonts'], queryFn: readFonts })
  const own = (mine.data ?? []).map((f) => f.name), known = [...own, ...FONTS]
  const addFonts = async (): Promise<void> => {
    const names = await attempt(() => api.craft.addFonts(), (n) => (n.length ? `Added: ${n.join(', ')}.` : 'No font added.'))
    if (!names?.length) return
    refresh('fonts')
    await readFonts()
    patch(l.id, { font: names[0]! })
  }
  const small = useSmall(), [picking, setPicking] = useState(false)
  const fonts = (
    <ul role="listbox" aria-label="Font" className="rounded-[14px] border border-edge bg-well p-1 min-[700px]:max-h-44 min-[700px]:overflow-y-auto small:border-0 small:bg-transparent">
      {known.map((f) => (
        <li key={f} role="option" aria-selected={l.font === f} tabIndex={0} onClick={() => { patch(l.id, { font: f }); setPicking(false) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); patch(l.id, { font: f }) } }}
          className="flex h-9 cursor-pointer small:h-12 items-center justify-between gap-2 overflow-hidden rounded-[10px] px-2.5 text-heading hover:bg-hover aria-selected:bg-tint/15">
          <span className="truncate text-lg leading-none" style={{ fontFamily: `"${f}"` }}>{f}</span>{own.includes(f) && <span className="shrink-0 text-[11px] text-faint">Mine</span>}
        </li>
      ))}
    </ul>
  )
  return (
    <>
      <Textarea aria-label="Text" rows={2} value={l.text} onChange={(e) => writeText(l.id, e.target.value)} />
      <div>
        <div className="mb-1.5 flex items-center justify-between text-sm"><span className="text-heading">Font</span><Button size="xs" variant="ghost" title="Font files, or a Canva design exported as PowerPoint" onClick={() => void addFonts()}><Plus />Add my fonts</Button></div>
        {small ? <>
          <button type="button" aria-haspopup="dialog" aria-label={`Font: ${l.font}`} className="app-select w-full" onClick={() => setPicking(true)}><span className="flex-1 truncate text-left text-lg leading-none" style={{ fontFamily: `"${l.font}"` }}>{l.font}</span><ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /></button>
          <Sheet heading open={picking} onClose={() => setPicking(false)} title="Font">{fonts}</Sheet>
        </> : fonts}
      </div>
      <Colour label="Colour" value={l.color} onChange={(color) => patch(l.id, { color }, 'color')} />
      <div className="flex flex-wrap gap-1.5">
        <Toggle icon={Bold} label="Bold" text={false} on={l.bold} onClick={() => patch(l.id, { bold: !l.bold })} />
        <Toggle icon={Italic} label="Italic" text={false} on={l.italic} onClick={() => patch(l.id, { italic: !l.italic })} />
        {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([align, icon]) => <Toggle key={align} icon={icon} label={`Align ${align}`} text={false} on={l.align === align} onClick={() => patch(l.id, { align })} />)}
        <Button size="sm" variant="ghost" onClick={() => patch(l.id, { rotation: l.rotation === 90 ? 0 : 90 })}>{l.rotation === 90 ? 'Horizontal' : 'Vertical'}</Button>
      </div>
      <Slide label="Size" min={10} max={900} value={l.size} shown={Math.round(l.size)} onChange={(size) => patch(l.id, { size }, 'size')} />
      <Slide label="Letter height" min={0.5} max={4} step={0.05} value={l.stretch} unit="×" onChange={(stretch) => patch(l.id, { stretch }, 'stretch')} />
      <Slide label="Letter spacing" min={-20} max={120} value={l.spacing} shown={Math.round(l.spacing)} onChange={(spacing) => patch(l.id, { spacing }, 'spacing')} />
      {l.text.includes('\n') && <Slide label="Line height" min={0.7} max={2.5} step={0.05} value={l.lineHeight} onChange={(lineHeight) => patch(l.id, { lineHeight }, 'line')} />}
      <Colour label="Fade to" value={l.color2} onChange={(color2) => patch(l.id, { color2 }, 'color2')} onClear={() => patch(l.id, { color2: null })} />
    </>
  )
}
function ShapeTools({ layer: l }: { layer: ShapeLayer }): ReactNode {
  return (
    <>
      <Colour label="Colour" value={l.color} onChange={(color) => patch(l.id, { color }, 'color')} />
      {(l.shape === 'rect' || l.shape === 'ellipse') && <Colour label="Fade to" value={l.color2} onChange={(color2) => patch(l.id, { color2 }, 'color2')} onClear={() => patch(l.id, { color2: null })} />}
      {(l.shape === 'line' || l.shape === 'frame') && <Slide label="Thickness" min={1} max={80} value={l.thickness} shown={Math.round(l.thickness)} onChange={(thickness) => patch(l.id, l.shape === 'line' ? { thickness, height: thickness } : { thickness }, 'thick')} />}
      {l.shape === 'dots' && <Slide label="Dot spacing" min={5} max={60} value={l.thickness} shown={Math.round(l.thickness)} onChange={(thickness) => patch(l.id, { thickness }, 'thick')} />}
      {(l.shape === 'rect' || l.shape === 'frame') && <Slide label="Round corners" min={0} max={300} value={l.radius} shown={Math.round(l.radius)} onChange={(radius) => patch(l.id, { radius }, 'radius')} />}
    </>
  )
}

// ───────────── Communs ─────────────
const BLENDS: [Blend, string][] = [['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['soft-light', 'Soft light']]
function Effects({ layer: l, design }: { layer: Layer; design: Design }): ReactNode {
  const unit = design.width / 1000, { outline, shadow } = l
  return (
    <>
      <Slide label="Opacity" min={0} max={1} step={0.01} value={l.opacity} shown={Math.round(l.opacity * 100)} unit="%" onChange={(opacity) => patch(l.id, { opacity }, 'opacity')} />
      <Fold label="Outline, glow, blend">
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <Toggle icon={Square} label="Outline" on={outline !== null} onClick={() => patch(l.id, { outline: outline ? null : { color: '#ffffff', size: 7 * unit } })} />
            <Toggle icon={Sparkles} label="Glow" on={shadow !== null && !shadow.x && !shadow.y} onClick={() => patch(l.id, { shadow: shadow && !shadow.x && !shadow.y ? null : neon('#ff8f4d', l.type === 'text' ? l.size * Math.max(1, l.stretch) : l.type === 'image' ? 190 * unit : 120 * unit) })} />
            <Toggle icon={Copy} label="Shadow" on={shadow !== null && Boolean(shadow.x || shadow.y)} onClick={() => patch(l.id, { shadow: shadow?.x || shadow?.y ? null : { color: '#000000', size: 14 * unit, x: 9 * unit, y: 9 * unit, strength: 0.4 } })} />
          </div>
          {outline && <>
            <Colour label="Outline colour" value={outline.color} onChange={(color) => patch(l.id, { outline: { ...outline, color } }, 'outline')} />
            <Slide label="Outline size" min={1} max={60 * unit} value={outline.size} shown={Math.round(outline.size)} onChange={(size) => patch(l.id, { outline: { ...outline, size } }, 'outline')} />
          </>}
          {shadow && <>
            <Colour label="Glow or shadow colour" value={shadow.color} onChange={(color) => patch(l.id, { shadow: { ...shadow, color } }, 'shadow')} />
            <Slide label="Softness" min={0} max={160 * unit} value={shadow.size} shown={Math.round(shadow.size)} onChange={(size) => patch(l.id, { shadow: { ...shadow, size } }, 'shadow')} />
            <Slide label="Intensity" min={0.05} max={1} step={0.05} value={shadow.strength} shown={Math.round(shadow.strength * 100)} onChange={(strength) => patch(l.id, { shadow: { ...shadow, strength } }, 'shadow')} />
          </>}
          <Choice label="Blend" showLabel value={l.blend} options={BLENDS} onChange={(blend) => patch(l.id, { blend })} />
        </div>
      </Fold>
    </>
  )
}
/** Toujours sous la main, posé sur la toile. */
export function AddBar({ design }: { design: Design }): ReactNode {
  const [picking, setPicking] = useState(false)
  return (
    <div role="group" aria-label="Add" className="glass-3 absolute bottom-3 left-3 flex items-center gap-1 rounded-full p-1">
      <Button size="sm" variant="ghost" onClick={() => setPicking(true)}><ImagePlus />Image</Button>
      <Button size="sm" variant="ghost" onClick={() => add(newText(design, 'Your text', FONTS[0], design.width * 0.14))}><Type />Text</Button>
      <AddChoice label="Shape" options={SHAPE_KINDS} onPick={(kind) => add(newShape(design, kind as ShapeKind))} />
      {picking && <Picker title="Add an image" onClose={() => setPicking(false)} onPick={(image, from) => add(placeImage(design, image, from.name.replace(/\.\w+$/, ''), 'contain', design.layers.length ? 0.7 : 1))} />}
    </div>
  )
}
/** Changer l'ordre, dupliquer, supprimer. */
function LayerActions({ layer }: { layer: Layer }): ReactNode {
  const order = (by: 1 | -1): void => edit((d) => ({ ...d, layers: move(d.layers, layer.id, by) }))
  return <>
    <Button size="icon-sm" variant="ghost" aria-label="Bring forward" title="Bring forward" onClick={() => order(1)}><ArrowUp /></Button>
    <Button size="icon-sm" variant="ghost" aria-label="Send backward" title="Send backward" onClick={() => order(-1)}><ArrowDown /></Button>
    <Button size="icon-sm" variant="ghost" aria-label="Duplicate" title="Duplicate (Ctrl+D)" onClick={() => duplicate(layer.id)}><Copy /></Button>
    <Button size="icon-sm" variant="ghost" aria-label="Delete the layer" title="Delete" className="hover:text-destructive" onClick={() => removeLayer(layer.id)}><Trash2 /></Button>
  </>
}
function LayerList({ design, titled = true }: { design: Design; titled?: boolean }): ReactNode {
  const { selected } = useCraft()
  return (
    <div className="grid gap-1.5">
      {titled && <p className="text-sm text-heading">Layers</p>}
      {design.layers.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet. Add an image or some text.</p>}
      <ul aria-label="Layers" className="grid gap-1">
        {[...design.layers].reverse().map((l) => {
          const Icon = ICONS[l.type]
          return (
            <li key={l.id} className={cn('flex items-center gap-1 rounded-[12px] pr-1', l.id === selected ? 'bg-tint/12' : 'hover:bg-hover')}>
              <button type="button" onClick={() => pickLayer(l.id)} aria-pressed={l.id === selected} className={cn('flex h-9 min-w-0 flex-1 items-center gap-2 pl-2.5 text-left text-sm max-[899px]:h-12 small:h-10', l.hidden ? 'text-faint' : 'text-heading')}><Icon className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{l.name || 'Layer'}</span></button>
              <Button size="icon-xs" variant="ghost" aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} className={cn(!l.locked && 'opacity-40')} onClick={() => patch(l.id, { locked: !l.locked })}>{l.locked ? <Lock /> : <LockOpen />}</Button>
              <Button size="icon-xs" variant="ghost" aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`} onClick={() => patch(l.id, { hidden: !l.hidden })}>{l.hidden ? <EyeOff /> : <Eye />}</Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
function Backdrop({ design }: { design: Design }): ReactNode {
  return <>
    <Colour label="Background" value={design.background} onChange={(background) => edit((d) => ({ ...d, background }), 'background')} onClear={() => edit((d) => ({ ...d, background: null }))} />
    <Choice list label="Format" showLabel className="self-start" value={SIZES.find(([, , w, h]) => !design.sharp && w === design.width && h === design.height)?.[0] ?? 'own'} options={[...SIZES.map(([id, name]) => [id, name] as const), ['own', `${outputSize(design).width} × ${outputSize(design).height}`]]} onChange={(id) => {
      const size = SIZES.find(([x]) => x === id)
      if (size) edit((d) => ({ ...d, sharp: undefined, width: size[2], height: size[3], layers: d.layers.map((l) => ({ ...l, x: l.x + (size[2] - d.width) / 2, y: l.y + (size[3] - d.height) / 2 })) }))
    }} />
  </>
}
/** Tout ce qui agit sur le calque choisi ; sans choix, les calques, le fond et le format. */
export function Panel({ design }: { design: Design }): ReactNode {
  const { selected } = useCraft()
  const layer = design.layers.find((l) => l.id === selected)
  return (
    <aside aria-label="Tools" className="glass-2 craft-panel flex w-[352px] shrink-0 flex-col gap-4 overflow-y-auto rounded-[22px] p-4">
      {layer ? (
        <>
          <div className="flex items-center gap-0.5"><h2 className="mr-auto min-w-0 truncate text-base">{layer.name || 'Layer'}</h2><LayerActions layer={layer} /></div>
          {layer.type === 'image' ? <ImageTools key={layer.id} layer={layer} design={design} /> : layer.type === 'text' ? <TextTools layer={layer} /> : <ShapeTools layer={layer} />}
          <Effects layer={layer} design={design} />
          <LayerList design={design} />
        </>
      ) : <><LayerList design={design} /><Backdrop design={design} /></>}
    </aside>
  )
}

// ───────────── Téléphone ─────────────
type Tab = 'image' | 'text' | 'shape' | 'adjust' | 'layers'
const TABS: [Tab, string, LucideIcon][] = [['image', 'Image', ImageIcon], ['text', 'Text', Type], ['shape', 'Shape', Shapes], ['adjust', 'Adjust', SlidersHorizontal], ['layers', 'Layers', Layers]]
/** Une rangée d'outils. En toucher un ouvre son panneau à la place de la rangée ; glisser vers le bas la rend. */
export function PhoneTools({ design }: { design: Design }): ReactNode {
  const { selected } = useCraft()
  const [tab, setTab] = useState<Tab | null>(null)
  const [picking, setPicking] = useState(false)
  const layer = design.layers.find((l) => l.id === selected)
  const close = (): void => { useCraft.setState({ tool: 'move', area: null, compare: null }); setTab(null) }
  const pull = usePullDown(close)
  useEffect(() => {
    if (!tab) return
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.querySelector('[role="listbox"], [data-slot="dialog-content"]')) close() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [tab])
  const write = (): void => add(newText(design, 'Your text', FONTS[0], design.width * 0.14))
  const choose = (next: Tab): void => {
    // Sans calque de ce genre, l'outil commence par en poser un.
    if (next === 'image' && layer?.type !== 'image') { const top = design.layers.findLast((l) => l.type === 'image' && !l.hidden); if (top) pickLayer(top.id); else return setPicking(true) }
    if (next === 'text' && layer?.type !== 'text') write()
    if (next === 'adjust' && !layer) pickLayer(design.layers.findLast((l) => !l.hidden)?.id ?? null)
    setTab(next)
  }
  const more = (icon: LucideIcon, label: string, run: () => void): ReactNode => { const Icon = icon; return <Button size="sm" variant="secondary" onClick={run}><Icon />{label}</Button> }
  return (
    <>
      {tab ? (
        <div role="dialog" aria-label={TABS.find(([id]) => id === tab)![1]} data-state="open" className="craft-drawer" {...pull}>
          <button type="button" data-bare aria-label="Close the tools" onClick={close} className="relative flex h-6 w-full shrink-0 items-center justify-center after:absolute after:-inset-3"><span className="sheet-handle m-0" /></button>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4">
            {tab === 'image' && <>{layer?.type === 'image' && <ImageTools key={layer.id} apart layer={layer} design={design} />}<div className="flex flex-wrap gap-2">{more(ImagePlus, 'Add an image', () => setPicking(true))}</div></>}
            {tab === 'text' && <>{layer?.type === 'text' && <TextTools layer={layer} />}<div>{more(Plus, 'Another text', write)}</div></>}
            {tab === 'shape' && <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Add a shape">{SHAPE_KINDS.map(([kind, label]) => <Button key={kind} size="sm" variant="secondary" onClick={() => add(newShape(design, kind))}><Plus />{label}</Button>)}</div>
              {layer?.type === 'shape' && <ShapeTools layer={layer} />}
            </>}
            {tab === 'adjust' && (layer ? <>{layer.type === 'image' && <AdjustTools layer={layer} />}<Effects layer={layer} design={design} /></> : <p className="text-sm text-muted-foreground">Nothing to adjust yet. Add an image or some text.</p>)}
            {tab === 'layers' && <>{layer && <div className="flex items-center gap-0.5"><p className="mr-auto min-w-0 truncate text-sm font-semibold text-heading">{layer.name || 'Layer'}</p><LayerActions layer={layer} /></div>}<LayerList design={design} titled={!layer} /><Backdrop design={design} /></>}
          </div>
        </div>
      ) : (
        <div role="toolbar" aria-label="Tools" className="craft-tools">
          {TABS.map(([id, label, Icon]) => <button key={id} type="button" onClick={() => choose(id)}><Icon aria-hidden />{label}</button>)}
        </div>
      )}
      {picking && <Picker title="Add an image" onClose={() => setPicking(false)} onPick={(image, from) => { add(placeImage(design, image, from.name.replace(/\.\w+$/, ''), 'contain', design.layers.length ? 0.7 : 1)); setTab('image') }} />}
    </>
  )
}
