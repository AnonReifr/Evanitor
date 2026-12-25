import { useEffect, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Download, RotateCcw, X } from 'lucide-react'
import { Dialog as Primitive } from 'radix-ui'
import type { StudioImage } from '@shared/types'
import { api } from '@/platform/api'
import { attempt } from '@/lib/state'
import { Button } from '@/components/ui/button'
import { ImageMore } from './actions'
import { reuseImage } from './store'

/** L'image en grand ; les flèches passent à la suivante. */
export function Viewer({ images, at, onMove, onClose }: { images: StudioImage[]; at: string; onMove(id: string): void; onClose(): void }): ReactNode {
  const index = images.findIndex((i) => i.id === at), image = images[index]
  useEffect(() => { if (!image) onClose() }, [image, onClose])
  useEffect(() => {
    // La suivante est déjà là quand j'appuie.
    for (const next of [images[index + 1], images[index - 1]]) if (next?.kind === 'image') new Image().src = next.src
  }, [images, index])
  if (!image) return null
  const go = (by: number): void => { const next = images[index + by]; if (next) onMove(next.id) }
  return (
    <Primitive.Root open onOpenChange={(open) => !open && onClose()}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Primitive.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col outline-none" onKeyDown={(e) => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }}
          onInteractOutside={(e) => { if ((e.target as Element | null)?.closest('[data-sonner-toaster]')) e.preventDefault() }}>
          <Primitive.Title className="sr-only">Image {index + 1} of {images.length}</Primitive.Title>
          <div className="relative min-h-0 flex-1 p-4 max-[899px]:p-1" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
            <img key={image.id} src={image.src} alt={image.meta.prompt?.slice(0, 120) || image.file} className="pointer-events-none size-full object-contain" />
            <Button size="icon" variant="secondary" aria-label="Previous image" disabled={index === 0} onClick={() => go(-1)} className="absolute top-1/2 left-4 -translate-y-1/2 max-[899px]:left-2"><ChevronLeft /></Button>
            <Button size="icon" variant="secondary" aria-label="Next image" disabled={index === images.length - 1} onClick={() => go(1)} className="absolute top-1/2 right-4 -translate-y-1/2 max-[899px]:right-2"><ChevronRight /></Button>
            <Button size="icon" variant="secondary" aria-label="Close" onClick={onClose} className="absolute top-4 right-4"><X /></Button>
          </div>
          <div className="flex shrink-0 items-center justify-center gap-2 pb-4">
            <Button variant="secondary" onClick={() => { onClose(); void reuseImage(image) }}><RotateCcw />Reuse</Button>
            {!image.perso && <Button variant="secondary" onClick={() => void attempt(() => api.studio.download(image.id), (p) => `Saved: ${p}`)}><Download />Download</Button>}
            <ImageMore image={image} onGone={onClose} />
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
