import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { MEDIA_ROOT, type BotCard, type BotImage } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, offerUndo, refresh, showError, useImages, useMedia } from '@/lib/state'
import { fromBase64, toBase64 } from '@/lib/base64'
import { composeStrip, STRIP_LAYOUTS, type StripLayout } from './strip'
import { thumb } from '@/platform'
import { Choice } from '@/components/common'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface Source { id: string; name: string; src: string; remote: boolean }
const MAX = 9
const START = 4

/** Images du bot : celles du disque, puis celles de sa bio et de son dossier Janitor. Jamais le dossier perso. */
function sourcesOf(bot: BotCard, images: BotImage[], online: { url: string; name: string }[]): Source[] {
  const local = images.filter((i) => !i.isPrivate && i.slot !== 'perso' && i.qcStatus !== 'rejected' && !['design', 'avatar_white'].includes(i.slot))
  const bio = [...(bot.bio.manualHtml ?? '').matchAll(/<img[^>]+src="(https:\/\/[\w-]+\.janitorai\.com\/[^"]+)"/gi)].map((m, i) => ({ url: m[1]!, name: `Bio image ${i + 1}` }))
  const known = new Set(local.map((i) => i.mediaUrl).filter(Boolean))
  const remote = [...new Map([...online, ...bio].map((r) => [r.url, r])).values()].filter((r) => !known.has(r.url))
  return [...local.map((i) => ({ id: i.id, name: i.file, src: i.src, remote: false })), ...remote.map((r) => ({ id: r.url, name: r.name, src: r.url, remote: true }))]
}

/** Assemble les images dès l'ouverture et range le strip dans la galerie du bot. Chaque changement le remplace. */
export function StripMaker({ bot, onClose }: { bot: BotCard; onClose(): void }): ReactNode {
  const images = useImages(bot.id)
  const media = useMedia()
  const [picked, setPicked] = useState<string[] | null>(null)
  const [layout, setLayout] = useState<StripLayout>('row')
  const [gap, setGap] = useState('8')
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const made = useRef<string | null>(null)
  const loaded = useRef(new Map<string, ImageBitmap>())
  // Le strip produit ici ne doit pas devenir une source du suivant.
  const first = useRef<Source[] | null>(null)
  if (!first.current && images.isSuccess && !images.isFetching && media.isSuccess) {
    first.current = sourcesOf(bot, images.data, media.data.find((f) => f.janitorId !== MEDIA_ROOT && f.janitorId === bot.mediaFolderId)?.files ?? [])
  }
  const sources = first.current
  const chosen = picked ?? sources?.slice(0, START).map((s) => s.id) ?? []
  const key = chosen.join('|')

  useEffect(() => {
    const list = key.split('|').flatMap((id) => sources?.find((s) => s.id === id) ?? [])
    if (list.length < 2) return
    let live = true
    setBusy(true)
    void (async () => {
      for (const s of list) {
        if (!live || loaded.current.has(s.id)) continue
        const blob = s.remote ? fromBase64(await api.media.read(s.src)) : await (await fetch(s.src)).blob()
        loaded.current.set(s.id, await createImageBitmap(blob))
      }
      if (!live) return
      const blob = await composeStrip(list.map((s) => loaded.current.get(s.id)!), layout, Number(gap))
      const base64 = await toBase64(blob)
      if (!live) return
      const old = made.current
      made.current = await api.images.saveComposed(bot.id, 'gallery', base64)
      if (old) await api.images.remove(old)
      setPreview(`data:${blob.type};base64,${base64}`)
      refresh('images')
    })().catch((error: unknown) => { if (live) showError(error) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [key, layout, gap, bot.id, sources])

  const toggle = (id: string): void => setPicked(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id].slice(0, MAX))
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-xl">Strip Maker</DialogTitle>
          <DialogDescription>{preview ? `Saved in the gallery of “${bot.title}”. Changes below replace it.` : sources && sources.length < 2 ? 'A strip needs at least two images.' : 'Putting the images together…'}</DialogDescription>
        </DialogHeader>
        {sources && sources.length < 2
          ? <p className="rounded-[18px] bg-well p-6 text-muted-foreground">Add images to this character first: open its card, then Tools, Images. The perso folder is never used.</p>
          : (
            <>
              <div className="relative grid min-h-48 place-items-center overflow-auto rounded-[18px] bg-well p-2">
                {preview && <img src={preview} alt="Strip" className="max-h-[46vh] max-w-full object-contain" />}
                {busy && <Loader2 className="absolute size-6 animate-spin text-link" aria-label="Working" />}
              </div>
              <div className="flex flex-wrap gap-2">
                <Choice label="Layout" showLabel value={layout} onChange={setLayout} options={STRIP_LAYOUTS} />
                <Choice label="Gap" showLabel value={gap} onChange={setGap} options={[['0', 'None'], ['8', 'Thin'], ['24', 'Wide']]} />
              </div>
              <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Images of the strip">
                {sources?.map((s) => (
                  <li key={s.id} className="shrink-0">
                    <label className="relative block cursor-pointer">
                      <img src={thumb(s.src, 160)} alt={s.name} loading="lazy" className="h-24 w-18 rounded-[10px] object-cover" />
                      <Checkbox className="absolute top-1 left-1 bg-chip/80" checked={chosen.includes(s.id)} onCheckedChange={() => toggle(s.id)} aria-label={`Use ${s.name}`} />
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
      </DialogContent>
    </Dialog>
  )
}
/** Recharge la fiche depuis Janitor ; la version d'avant est gardée et « Undo » la ramène. */
export async function reloadFromJanitor(bot: BotCard): Promise<void> {
  const done = await attempt(async () => {
    await api.bots.snapshot(bot.id, 'Before a reload from Janitor')
    const [before] = (await api.bots.versions(bot.id)).filter((v) => v.origin === 'local')
    await api.sync.definition(bot.id)
    return before!.id
  })
  if (!done) return
  refresh('bots', 'versions')
  offerUndo(`“${bot.title}” reloaded from Janitor.`, () => attempt(() => api.bots.restoreLocal(done)))
}
