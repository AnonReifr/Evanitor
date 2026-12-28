import { useState, type ReactNode } from 'react'
import { Brush, Copy, FolderOpen, ImagePlus, ImageUp, Play, Trash2, Users } from 'lucide-react'
import { PUBLIC_SLOTS, type PublicSlot, type StudioImage } from '@shared/types'
import { SLOT_SPECS } from '@rules/images'
import { api } from '@/platform/api'
import { attempt, copyText, refresh, removeLater, useBots } from '@/lib/state'
import { MOBILE, thumb } from '@/platform'
import { editImage } from '@/features/photocraft/store'
import { Choice, More } from '@/components/common'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { sharePrompt, toImg2Img, useFlows } from './store'

const LAST = 'jcs.studio.slot'
/** Cliquer un personnage suffit : le type d'image choisi la dernière fois reste. */
function ForCharacter({ image, onClose }: { image: StudioImage; onClose(): void }): ReactNode {
  const bots = useBots().data ?? []
  const [slot, setSlot] = useState<PublicSlot>(() => PUBLIC_SLOTS.find((t) => t === localStorage.getItem(LAST)) ?? 'gallery')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-md">
        <DialogHeader><DialogTitle className="text-xl">Use as bot image</DialogTitle><DialogDescription>A copy joins the character’s images.</DialogDescription></DialogHeader>
        <Choice label="Image type" showLabel value={slot} options={PUBLIC_SLOTS.map((t) => [t, SLOT_SPECS[t].label] as const)} onChange={(t) => { setSlot(t); localStorage.setItem(LAST, t) }} />
        <ul aria-label="Characters" className="min-h-0 flex-1 overflow-y-auto">
          {bots.map((b) => (
            <li key={b.id}><button type="button" className="flex w-full items-center gap-3 rounded-[14px] p-2 text-left text-heading hover:bg-hover" onClick={() => { onClose(); void attempt(() => api.studio.useFor(image.id, b.id, slot), `Added to ${b.title || 'this character'}.`).then(() => refresh('images', 'bots')) }}>
              <span className="size-10 shrink-0 overflow-hidden rounded-[10px] bg-well">{b.avatarImage && <img src={thumb(b.avatarImage, 128)} alt="" className="size-full object-cover" />}</span><span className="truncate font-semibold">{b.title || 'Untitled'}</span>
            </button></li>
          ))}
        </ul>
        {bots.length === 0 && <p className="text-muted-foreground">No character yet.</p>}
      </DialogContent>
    </Dialog>
  )
}
const removeImages = (images: StudioImage[]): void => removeLater(images.map((i) => i.id), images.length > 1 ? `${images.length} images deleted.` : 'Image deleted.', async () => {
  for (const i of images) await api.studio.remove(i.id)
  refresh('studioImages')
})
/** Le « ⋯ » d'une image. Une image perso reste où elle est : ni copie, ni retouche, ni envoi. */
export function ImageMore({ image, className, onGone }: { image: StudioImage; className?: string; onGone?(): void }): ReactNode {
  const [using, setUsing] = useState(false)
  const flows = useFlows(), still = image.kind === 'image' && !image.perso
  const words = [image.meta.tags, image.meta.prompt].filter(Boolean).join(',\n')
  return (
    <>
      <More label="More actions" className={className} items={[
        image.kind === 'video' && { label: 'Play', icon: Play, run: () => attempt(() => api.studio.play(image.id)) },
        still && flows.some((f) => f.mode === 'image') && { label: 'Send to Img2Img', icon: ImageUp, run: () => { onGone?.(); void toImg2Img(image) } },
        words !== '' && { label: 'Copy prompt', icon: Copy, run: () => copyText(words, 'Prompt copied.') },
        !image.perso && Boolean(image.meta.prompt) && { label: 'Share prompt', icon: Users, run: () => sharePrompt(image.meta) },
        still && { label: 'Use as bot image', icon: ImagePlus, run: () => setUsing(true) },
        still && { label: 'Edit in PhotoCraft', icon: Brush, run: () => { onGone?.(); void editImage({ src: image.src, name: image.file, botId: null, title: '' }) } },
        !MOBILE && { label: 'Open folder', icon: FolderOpen, run: () => attempt(() => api.studio.openFolder(image.id)) },
        { label: 'Delete', icon: Trash2, danger: true, run: () => { onGone?.(); removeImages([image]) } }
      ]} />
      {using && <ForCharacter image={image} onClose={() => setUsing(false)} />}
    </>
  )
}
