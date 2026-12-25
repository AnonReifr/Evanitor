import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Copy, Highlighter, Image, ImagePlus, Italic, Link, Palette, Underline, type LucideIcon } from 'lucide-react'
import type { BotImage } from '@shared/types'
import { imageRef, keptBio, shownBio } from '@rules/bio'
import { api } from '@/platform/api'
import { thumb } from '@/platform'
import { attempt, copyText, queryClient, refresh, useBotPart, useEditor, useImages } from '@/lib/state'
import { useTeam } from '@/lib/team'
import { AppSelect } from '@/components/AppSelect'
import { Mixer, Opens } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { CANVAS_PAGE, NO_MARKS, openCanvas, type Canvas, type Marks } from './bioCanvas'
import { Writers } from '@/components/Together'
import { useBioHtml } from './useBioHtml'

const EMPTY = 'What people read on the character’s page.'
const NONE: BotImage[] = []
const imagesOf = (botId: string): BotImage[] => queryClient.getQueryData<BotImage[]>(['images', botId]) ?? NONE

/** Un bouton de la barre. Il ne prend jamais la main : la sélection reste dans le texte. */
function Tool({ label, icon: Icon, on, children, ...props }: { label: string; icon?: LucideIcon; on?: boolean; disabled?: boolean; onClick(): void; children?: ReactNode }): ReactNode {
  return <button type="button" data-bare title={label} aria-label={label} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} className="bio-tool" {...props}>{Icon && <Icon aria-hidden className="size-[18px]" />}{children}</button>
}

const TEXT = ['#ffffff', '#ff8a7a', '#ffb454', '#ffe66d', '#7ee0a1', '#6cc7ff', '#b79cff', '#ff8ad4']
// Assez sombres pour que le texte clair de Janitor se lise dessus.
const PENS = ['#7a3b33', '#7a5a1e', '#5f5f1c', '#2f6044', '#27566f', '#4c3f7a', '#703a5a', '#44444f']
/** Couleur du texte ou du surligneur : une toute prête, ou n'importe laquelle. */
function ColourTool({ label, swatches, icon, disabled, onPick, back }: { label: string; swatches: string[]; icon: LucideIcon; disabled: boolean; onPick(colour: string | null): void; back(): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(swatches[1]!)
  const timer = useRef<number | undefined>(undefined)
  const pick = (colour: string | null): void => { window.clearTimeout(timer.current); if (colour) setValue(colour); onPick(colour); setOpen(false) }
  return (
    <Opens title={label} open={open} setOpen={setOpen} onClosed={back} button={<Tool label={label} icon={icon} disabled={disabled} onClick={() => setOpen(!open)} />}>
      <div className="mb-3 flex justify-between gap-1">
        {swatches.map((c) => <button key={c} type="button" data-bare aria-label={`${label} ${c}`} className="size-6 rounded-full border border-edge-strong small:size-8" style={{ background: c }} onClick={() => pick(c)} />)}
      </div>
      {/* Le doigt glisse : la couleur se pose quand il s'arrête, en une seule étape à annuler. */}
      <Mixer value={value} onChange={(colour) => { setValue(colour); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => onPick(colour), 200) }} />
      <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => pick(null)}>No colour</Button>
    </Opens>
  )
}

const web = (text: string): string | null => {
  const url = /^[a-z][a-z0-9+.-]*:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`
  return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url) ? url : null
}
/** Une adresse à taper, puis Entrée. */
function Address({ label, action, start = '', onDone }: { label: string; action: string; start?: string; onDone(url: string): void }): ReactNode {
  const [text, setText] = useState(start)
  const url = web(text)
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (url) onDone(url) }}>
      <Input aria-label={label} placeholder="https://…" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="h-9 min-w-0 flex-1" value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" size="sm" className="h-9" variant="secondary" disabled={!url}>{action}</Button>
    </form>
  )
}
function LinkTool({ link, disabled, onLink, back }: { link: string; disabled: boolean; onLink(url: string | null): void; back(): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const done = (url: string | null): void => { onLink(url); setOpen(false) }
  return (
    <Opens title="Link" open={open} setOpen={setOpen} onClosed={back} button={<Tool label="Link" icon={Link} on={link !== ''} disabled={disabled} onClick={() => setOpen(!open)} />}>
      <Address label="Link address" action={link ? 'Change' : 'Add'} start={link} onDone={done} />
      {link && <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => done(null)}>Remove the link</Button>}
    </Opens>
  )
}
/** Les images du personnage, un fichier de l'ordinateur, ou une adresse. Une image pas encore en ligne part avec la bio. */
function ImageTool({ botId, disabled, onImage, back }: { botId: string; disabled: boolean; onImage(src: string): void; back(): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const guest = useTeam(botId)?.role === 'friend'
  const images = (useImages(botId).data ?? NONE).filter((i) => !i.isPrivate && i.slot !== 'perso' && i.qcStatus !== 'rejected')
  const done = (srcs: string[]): void => { for (const src of srcs) onImage(src); setOpen(false) }
  const add = async (): Promise<void> => {
    const known = new Set(imagesOf(botId).map((i) => i.id))
    if (!(await attempt(() => api.images.import(botId, 'gallery')))) return
    const list = await attempt(() => api.images.list(botId))
    if (!list) return
    queryClient.setQueryData(['images', botId], list)
    refresh('bots')
    done(list.filter((i) => i.slot === 'gallery' && !known.has(i.id)).map(imageRef))
  }
  return (
    <Opens title="Image" open={open} setOpen={setOpen} onClosed={back} button={<Tool label="Image" icon={Image} disabled={disabled} onClick={() => setOpen(!open)} />}>
      {images.length > 0 && (
        <div role="group" aria-label="This character’s images" className="mb-3 grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto small:max-h-72">
          {images.map((i) => <button key={i.id} type="button" data-bare aria-label={`Insert ${i.file}`} className="aspect-square overflow-hidden rounded-[10px] bg-well" onClick={() => done([imageRef(i)])}><img src={thumb(i.src, 160)} alt="" loading="lazy" className="size-full object-cover" /></button>)}
        </div>
      )}
      {!guest && <Button variant="secondary" size="sm" className="mb-3 w-full" onClick={() => void add()}><ImagePlus />Choose a file</Button>}
      <Address label="Image address" action="Add" onDone={(url) => done([url])} />
    </Opens>
  )
}

const BLOCKS = [['p', 'Paragraph'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3']] as const
const STYLES = [['bold', 'Bold', Bold], ['italic', 'Italic', Italic], ['underline', 'Underline', Underline]] as const
const ALIGN = [['left', 'justifyLeft', 'Align left', AlignLeft], ['center', 'justifyCenter', 'Align centre', AlignCenter], ['right', 'justifyRight', 'Align right', AlignRight], ['justify', 'justifyFull', 'Justify', AlignJustify]] as const
const quoted = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** La bio, écrite comme sur Janitor : ce que je vois est ce que les gens verront. « HTML » montre son code. */
export const BioField = memo(function BioField(): ReactNode {
  const { id } = useBotPart((b) => ({ id: b.id }))
  const draft = useBioHtml(true), final = useBioHtml(false)
  const images = useImages(id).data ?? NONE
  const shown = useMemo(() => shownBio(draft, images), [draft, images])
  const [code, setCode] = useState(false)
  const [marks, setMarks] = useState<Marks>(NO_MARKS)
  const [height, setHeight] = useState(240)
  const [ready, setReady] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const canvas = useRef<Canvas | null>(null)

  const write = (manualHtml: string): void => {
    const { bot, patch } = useEditor.getState()
    if (bot?.id === id) patch({ bio: { ...bot.bio, manualHtml } })
  }
  useEffect(() => {
    // Le cadre qui revient après le code n'a pas encore sa page.
    if (!frame.current?.contentDocument?.getElementById('bio')) return
    const open = openCanvas(frame.current, { input: (html) => write(keptBio(html, imagesOf(id))), marks: setMarks, height: setHeight }, EMPTY)
    canvas.current = open
    return () => { canvas.current = null; open.close() }
  }, [ready, id, code])
  useEffect(() => { canvas.current?.show(shown) }, [ready, id, code, shown])

  const run = (command: string, value?: string): void => canvas.current?.run(command, value)
  // Un menu qui se ferme rend la main au texte.
  const back = (): void => canvas.current?.focus()
  return (
    <div>
      <div className="mb-1.5 flex min-h-8 items-center gap-2">
        <h2 className="text-sm font-medium text-white">Bio<span className="font-normal text-muted-foreground"> (optional)</span></h2>
        <Writers field="bio" />
        {final.trim() !== '' && <Button variant="ghost" size="icon-sm" className="ml-auto" title="Copy the HTML" aria-label="Copy: Bio" onClick={() => void copyText(final)}><Copy /></Button>}
      </div>
      <div className="overflow-hidden rounded-[18px] border border-input bg-card focus-within:border-edge-strong">
        <div role="toolbar" aria-label="Bio" className="flex flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-edge p-1.5">
          <AppSelect label="Text style" className="app-select mr-1" disabled={code} value={marks.block} options={BLOCKS} onChange={(block) => run('formatBlock', `<${block}>`)} onClosed={back} />
          {STYLES.map(([command, label, icon]) => <Tool key={command} label={label} icon={icon} on={!code && marks[command]} disabled={code} onClick={() => run(command)} />)}
          <span aria-hidden className="bio-gap" />
          <ColourTool label="Highlight" swatches={PENS} icon={Highlighter} disabled={code} back={back} onPick={(c) => canvas.current?.colour('hiliteColor', c)} />
          <ColourTool label="Text colour" swatches={TEXT} icon={Palette} disabled={code} back={back} onPick={(c) => canvas.current?.colour('foreColor', c)} />
          <span aria-hidden className="bio-gap" />
          <ImageTool botId={id} disabled={code} back={back} onImage={(src) => canvas.current?.insert(shownBio(`<img src="${quoted(src)}">`, imagesOf(id)))} />
          <LinkTool link={code ? '' : marks.link} disabled={code} back={back} onLink={(url) => canvas.current?.link(url)} />
          <span aria-hidden className="bio-gap" />
          {ALIGN.map(([align, command, label, icon]) => <Tool key={align} label={label} icon={icon} on={!code && marks.align === align} disabled={code} onClick={() => run(command)} />)}
          <span aria-hidden className="bio-gap" />
          <Tool label="Show the HTML" on={code} onClick={() => setCode(!code)}><span className="px-1.5 text-[13px] font-semibold">HTML</span></Tool>
        </div>
        {code
          ? <Textarea id="bio" aria-label="Bio HTML" spellCheck={false} value={draft} placeholder="<p>…</p>" onChange={(e) => write(e.target.value)} className="max-h-[70vh] min-h-60 rounded-none border-0 bg-transparent font-mono text-[13px] leading-relaxed" />
          : <iframe id="bio" ref={frame} title="Bio" sandbox="allow-same-origin allow-scripts" srcDoc={CANVAS_PAGE} onLoad={() => setReady((n) => n + 1)} style={{ height }} className="block max-h-[70vh] min-h-60 w-full border-0" />}
      </div>
    </div>
  )
})
