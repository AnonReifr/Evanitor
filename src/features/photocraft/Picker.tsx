import type { ReactNode } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import type { CraftImage } from '@shared/types'
import { engineName, engineOf } from '@rules/create'
import { api } from '@/platform/api'
import { attempt, useBots, useMedia } from '@/lib/state'
import { thumb } from '@/platform'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Source } from './store'

interface Shown extends Source { at: string }
/** Toutes mes images utilisables, les plus récentes d'abord : celles des bots, de ComfyUI et de ma Media Library. Jamais les images perso. */
function useSources(): Shown[] {
  const bots = useBots().data ?? []
  const media = useMedia().data ?? []
  const lists = useQueries({ queries: bots.map((b) => ({ queryKey: ['images', b.id], queryFn: () => api.images.list(b.id) })) })
  const title = (id: string): string => { const b = bots.find((x) => x.id === id); return b?.chatName || b?.title || '' }
  const local = lists.flatMap((q) => q.data ?? []).filter((i) => !i.isPrivate && i.slot !== 'perso' && !i.src.endsWith('.svg'))
    .map((i): Shown => ({ src: i.src, name: i.file, botId: i.botId, title: title(i.botId), at: i.createdAt }))
  const comfy = (useQuery({ queryKey: ['studioImages', 'recent'], queryFn: () => api.studio.images({ kind: 'image' }) }).data?.groups ?? []).flatMap((g) => g.items).filter((i) => !i.perso && i.status === 'done')
    .map((i): Shown => ({ src: i.src, name: i.file, botId: null, title: engineName(engineOf(i.meta.flow)), at: new Date(i.at).toISOString() }))
  const online = media.flatMap((f) => {
    const bot = bots.find((b) => b.mediaFolderId === f.janitorId)
    return f.files.map((x): Shown => ({ src: x.url, name: x.name || 'Image', botId: bot?.id ?? null, title: bot ? title(bot.id) : '', at: x.createdAt ?? '' }))
  })
  return [...local, ...comfy, ...online].sort((a, b) => b.at.localeCompare(a.at))
}

export function Picker({ title, onPick, onClose }: { title: string; onPick(image: CraftImage, from: Source): void; onClose(): void }): ReactNode {
  const sources = useSources()
  const take = async (load: () => Promise<CraftImage | undefined>, from: Source): Promise<void> => {
    onClose()
    const image = await attempt(load)
    if (image) onPick(image, from)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-xl">{title}</DialogTitle>
          <DialogDescription>Your characters’ images, the latest from ComfyUI and your Media Library. The perso folder stays out.</DialogDescription>
        </DialogHeader>
        <ul className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3 overflow-y-auto pr-1" aria-label="Images">
          <li>
            <button type="button" onClick={() => void take(async () => (await api.craft.pick())[0], { src: '', name: 'Image', botId: null, title: '' })} className="lift grid aspect-[4/5] w-full place-content-center justify-items-center gap-2 rounded-[14px] border border-dashed border-edge-strong bg-well p-2 text-center text-sm text-heading"><Upload className="size-6 stroke-[1.5] text-link" />From my files</button>
          </li>
          {sources.slice(0, 300).map((s) => (
            <li key={s.src}>
              <button type="button" aria-label={`Use ${s.name}`} title={s.title ? `${s.title} · ${s.name}` : s.name} onClick={() => void take(() => api.craft.use(s.src), s)} className="lift block aspect-[4/5] w-full overflow-hidden rounded-[14px] bg-well">
                <img src={thumb(s.src, 320)} alt="" loading="lazy" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
        {sources.length === 0 && <p className="text-muted-foreground">No image yet. Take one from your files.</p>}
      </DialogContent>
    </Dialog>
  )
}
