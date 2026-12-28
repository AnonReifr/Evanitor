import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Brush, Download, FolderOpen, ImagePlus, Star, Trash2 } from 'lucide-react'
import { QC_KEYS, SLOTS, type BotImage, type ImagePatch, type QcKey, type SlotId } from '@shared/types'
import { QC_LABELS, SLOT_SPECS } from '@rules/images'
import { countImages, IMAGE_GOAL } from '@rules/bio'
import { MAX_COUNT, SITES, siteOf } from '@rules/create'
import { api } from '@/platform/api'
import { attempt, refresh, removeLater, sendWrite, useBot, useEditor, useHidden, useImages, useSettings } from '@/lib/state'
import { analyseImage } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ActionButton, Choice, Panel } from '@/components/common'
import { NumberField } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTeam } from '@/lib/team'
import { MOBILE, thumb } from '@/platform'
import { editImage } from '@/features/photocraft/store'
import { generateFor, useComfy, useEngine } from '@/features/images/store'
import { Working } from '@/features/images/Results'
import { useBioHtml } from './useBioHtml'

const update = (id: string, patch: ImagePatch): Promise<unknown> => attempt(() => api.images.update(id, patch)).then(() => refresh('images', 'bots'))
const ALL_GOOD = Object.fromEntries(QC_KEYS.map((k) => [k, true]))
type Quality = 'todo' | 'ok' | 'rejected' | QcKey
const QUALITY: [Quality, string][] = [['todo', 'To check'], ['ok', 'Accepted'], ...QC_KEYS.map((k): [Quality, string] => [k, `Rejected: ${QC_LABELS[k].charAt(0).toLowerCase()}${QC_LABELS[k].slice(1)}`]), ['rejected', 'Rejected']]
const qualityOf = (i: BotImage): Quality => (i.qcStatus !== 'rejected' ? i.qcStatus : QC_KEYS.find((k) => i.qc[k] === false) ?? 'rejected')
const URL_OK = /^https:\/\/([\w-]+\.)*janitorai\.com\/\S+$/

/** Une image : son contrôle, son adresse et ses actions sont visibles sans ouvrir de fenêtre. */
function Tile({ image, siblings, onOpen }: { image: BotImage; siblings: BotImage[]; onOpen(): void }): ReactNode {
  const guest = useTeam(image.botId)?.role === 'friend'
  const at = siblings.indexOf(image)
  const ordered = image.slot === 'gallery' || image.slot === 'scenario'
  const [url, setUrl] = useState(image.mediaUrl)
  const [dark, setDark] = useState(false)
  useEffect(() => { setUrl(image.mediaUrl) }, [image.mediaUrl])
  useEffect(() => {
    if (image.qcStatus !== 'todo' || image.slot === 'design' || image.slot === 'avatar_white') return
    let live = true
    analyseImage(image.src).then((a) => { if (live) setDark(a.dark > 0.55) }, () => undefined)
    return () => { live = false }
  }, [image.src, image.slot, image.qcStatus])
  const urlOk = url.trim() === '' || URL_OK.test(url.trim())
  const move = async (by: number): Promise<void> => {
    const next = [...siblings]
    next.splice(at, 1)
    next.splice(at + by, 0, image)
    for (const [position, item] of next.entries()) if (item.position !== position) await api.images.update(item.id, { position })
    refresh('images')
  }
  return (
    <figure className="w-44 shrink-0">
      <button type="button" onClick={onOpen} className="relative block h-52 w-full overflow-hidden rounded-[14px] bg-well" aria-label={`Enlarge ${image.file}`}>
        <img src={thumb(image.src, 480)} alt="" loading="lazy" className={cn('size-full object-cover', image.qcStatus === 'rejected' && 'opacity-40')} />
        {image.chosen && <span className="absolute top-1.5 left-1.5 rounded-full bg-chip/90 px-2 text-xs text-on-chip">Chosen</span>}
      </button>
      <Choice label={`Quality of ${image.file}`} className="mt-1.5 h-8 w-full" value={qualityOf(image)} options={QUALITY} onChange={(v) => void update(image.id, {
        qcStatus: v === 'ok' || v === 'todo' ? v : 'rejected', qc: v === 'ok' ? ALL_GOOD : v === 'todo' || v === 'rejected' ? {} : { ...ALL_GOOD, [v]: false }
      })} />
      {dark && <p className="mt-1 text-xs text-link">Almost black: check the background.</p>}
      {!image.isPrivate && <Input className="mt-1.5 h-8 text-xs" aria-label={`Janitor URL of ${image.file}`} aria-invalid={!urlOk} placeholder="Janitor URL" value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => urlOk && url.trim() !== image.mediaUrl && void update(image.id, { mediaUrl: url.trim() })} />}
      <div className="mt-1 flex">
        {ordered && siblings.length > 1 && <>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${image.file} earlier`} disabled={at === 0} onClick={() => void attempt(() => move(-1))}><ArrowLeft /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Move ${image.file} later`} disabled={at === siblings.length - 1} onClick={() => void attempt(() => move(1))}><ArrowRight /></Button>
        </>}
        {!ordered && !image.isPrivate && <Button variant="ghost" size="icon-xs" aria-label={image.chosen ? `Unpick ${image.file}` : `Pick ${image.file}`} aria-pressed={image.chosen} onClick={() => void update(image.id, { chosen: !image.chosen })}><Star className={cn(image.chosen && 'fill-primary text-primary')} /></Button>}
        {!image.isPrivate && <Button variant="ghost" size="icon-xs" className="ml-auto" title="Edit in PhotoCraft" aria-label={`Edit ${image.file}`} onClick={() => void editImage({ src: image.src, name: image.file, botId: image.botId, title: '' })}><Brush /></Button>}
        {!image.isPrivate && <Button variant="ghost" size="icon-xs" aria-label={`Download ${image.file}`} onClick={() => void attempt(() => api.images.download(image.id), (path) => `Saved: ${path}`)}><Download /></Button>}
        {/* Chez un ami, seul le propriétaire supprime. */}
        {!guest && <Button variant="ghost" size="icon-xs" className={cn(image.isPrivate && 'ml-auto')} aria-label={`Delete ${image.file}`} onClick={() => removeLater([image.id], `“${image.file}” deleted.`, async () => { await api.images.remove(image.id); refresh('images', 'bots') })}><Trash2 /></Button>}
      </div>
    </figure>
  )
}

/** Un seul générateur : on choisit l'usage dans la liste. */
function Generator({ slot, rejected }: { slot: SlotId; rejected: number }): ReactNode {
  const bot = useBot()
  const settings = useSettings()
  const spec = SLOT_SPECS[slot], site = siteOf(useEngine())
  const [hint, setHint] = useState('')
  const [prompt, setPrompt] = useState('')
  const [count, setCount] = useState(Math.min(spec.goal || 1, 4))
  const look = (bot.concept?.look || bot.sections.appearance).replace(/\s*\n\s*/g, ', ')
  const fill = (): string => (settings.data?.slotPrompts[slot] || spec.prompt).replace('{look}', () => look || 'original character').replace('{hint}', () => hint).replace(/[,\s]+$/, '')
  const run = (n: number): Promise<unknown> => generateFor(bot.id, slot, prompt || fill(), Math.min(MAX_COUNT, n), spec)
  return (
    <div className="grid gap-3">
      <label className="grid gap-1.5 text-sm font-medium">Scene<Input className="font-normal" value={hint} onChange={(e) => setHint(e.target.value)} placeholder="in English, e.g. rainy kitchen at night, holding a candle" /></label>
      <label className="grid gap-1.5 text-sm font-medium">Prompt<Textarea className="font-normal" rows={3} value={prompt || fill()} onChange={(e) => setPrompt(e.target.value)} /></label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">Count<NumberField whole className="h-9 w-16" min={1} max={MAX_COUNT} value={count} onChange={(n) => setCount(n ?? 1)} /></label>
        <ActionButton size="sm" variant="secondary" action={() => run(count)}>Generate</ActionButton>
        {rejected > 0 && <ActionButton size="sm" variant="secondary" action={() => run(rejected)}>Regenerate the {rejected} rejected</ActionButton>}
        {prompt && <Button size="sm" variant="ghost" onClick={() => setPrompt('')}>Reset the prompt</Button>}
        {site && <span className="text-xs text-faint">Made by {SITES[site].name}, with your credits</span>}
      </div>
    </div>
  )
}

function Library({ images }: { images: BotImage[] }): ReactNode {
  const bot = useBot()
  const patch = useEditor((s) => s.patch)
  const ready = images.filter((i) => !i.isPrivate && i.qcStatus === 'ok' && !i.mediaUrl && !['design', 'avatar', 'avatar_white'].includes(i.slot))
  const match = (read: () => ReturnType<typeof api.janitor.readMediaPage>) => async (): Promise<void> => {
    await attempt(async () => {
      const media = await read()
      const count = await api.images.matchUrls(bot.id, media)
      refresh('images', 'bots')
      return { count, total: media.length }
    }, ({ count, total }) => `${total} images read, ${count} new URL(s) matched by file name.`)
  }
  return (
    <Panel title="Media Library folder">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1.5 text-sm font-medium">Folder<Input className="w-56 font-normal" value={bot.mediaFolder} onChange={(e) => patch({ mediaFolder: e.target.value, mediaFolderId: null })} /></label>
        <ActionButton variant="secondary" disabled={ready.length === 0} action={() => sendWrite({ kind: 'upload', botId: bot.id, imageIds: ready.map((i) => i.id) })}>Upload {ready.length} image(s)</ActionButton>
        <ActionButton variant="secondary" action={match(() => api.sync.mediaFolder(bot.id))}>Collect the folder’s URLs</ActionButton>
      </div>
      <p className="mt-3 max-w-[72ch] text-sm text-muted-foreground">Uploading creates or links the folder, then fills in each image’s URL. For files you uploaded yourself, collect the URLs: images are matched by file name.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!MOBILE && <ActionButton size="sm" variant="ghost" action={() => attempt(() => api.app.openStorage(bot.id))}><FolderOpen />Open my files</ActionButton>}
        <ActionButton size="sm" variant="ghost" action={() => attempt(() => api.janitor.openPage('media', ''))}>Open the Media Library</ActionButton>
        <ActionButton size="sm" variant="ghost" action={match(() => api.janitor.readMediaPage())}>Read the open page</ActionButton>
      </div>
    </Panel>
  )
}

export function Images(): ReactNode {
  const bot = useBot()
  const images = useImages(bot.id)
  const hidden = useHidden()
  const [slot, setSlot] = useState<SlotId>('gallery')
  const [enlarged, setEnlarged] = useState<string | null>(null)
  const html = useBioHtml(true)
  const comfy = useComfy(), active = comfy.groups.filter((g) => g.botId === bot.id && (g.waiting > 0 || g.failed > 0))
  const list = (images.data ?? []).filter((i) => !hidden.has(i.id))
  const current = list.find((i) => i.id === enlarged)
  const count = countImages(html)
  const here = list.filter((i) => i.slot === slot)
  return (
    <div className="grid gap-5">
      <Panel title="Images" actions={
        <>
          <Choice label="Image type" value={slot} onChange={setSlot} options={SLOTS.map((s) => [s, SLOT_SPECS[s].label] as const)} />
          <ActionButton variant="secondary" size="sm" action={async () => { if (await attempt(() => api.images.import(bot.id, slot))) refresh('images', 'bots') }}><ImagePlus />Import</ActionButton>
        </>
      }>
        <p className="mb-3 text-sm text-muted-foreground">{SLOT_SPECS[slot].hint} The bio has {count} images, goal {IMAGE_GOAL.min} to {IMAGE_GOAL.max}.</p>
        {slot !== 'perso' && <Generator key={slot} slot={slot} rejected={here.filter((i) => i.qcStatus === 'rejected').length} />}
        {active.length > 0 && <div className="mt-4 grid gap-3">{active.map((g) => <Working key={g.id} group={g} state={comfy} />)}</div>}
      </Panel>
      {SLOTS.map((s) => [s, list.filter((i) => i.slot === s)] as const).filter(([, items]) => items.length > 0).map(([s, items]) => {
        const accepted = items.filter((i) => i.qcStatus === 'ok').length
        return (
          <Panel key={s} title={<>{SLOT_SPECS[s].label} {SLOT_SPECS[s].goal > 0 && <span className="ml-1 text-sm font-normal text-muted-foreground">{accepted} of {SLOT_SPECS[s].goal} accepted</span>}</>}>
            <div className="flex gap-3 overflow-x-auto pb-2">{items.map((i) => <Tile key={i.id} image={i} siblings={items} onOpen={() => setEnlarged(i.id)} />)}</div>
          </Panel>
        )
      })}
      <Library images={list} />
      {current && (
        <Dialog open onOpenChange={(open) => !open && setEnlarged(null)}>
          <DialogContent className="sm:max-w-4xl">
            <DialogHeader><DialogTitle>{SLOT_SPECS[current.slot].label}</DialogTitle><DialogDescription className="break-all">{current.file}</DialogDescription></DialogHeader>
            <img src={current.src} alt={current.file} className="max-h-[78vh] w-full rounded-[18px] bg-well object-contain" />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
