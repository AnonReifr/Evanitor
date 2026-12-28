import { useState, type ReactNode } from 'react'
import { FileImage } from 'lucide-react'
import { toBase64 } from '@/lib/base64'
import type { StudioRead } from '@shared/types'
import { api } from '@/platform/api'
import { attempt } from '@/lib/state'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { bring } from './store'


/** Un texte de génération, ou une image de ComfyUI collée, déposée ou choisie. */
export function PasteData({ onClose }: { onClose(): void }): ReactNode {
  const [text, setText] = useState('')
  const [lost, setLost] = useState<string[] | null>(null)
  const apply = async (load: () => Promise<{ settings: StudioRead; unknown: string[] } | null>): Promise<void> => {
    const read = await attempt(load)
    if (!read) return
    const missed = await bring({ ...read.settings, unknown: read.unknown }, 'Settings filled in.')
    if (missed.length) setLost(missed)
    else onClose()
  }
  const file = (f: File | undefined): void => { if (f) void apply(async () => api.studio.readImage(await toBase64(f))) }
  const image = (list: FileList | undefined): File | undefined => [...(list ?? [])].find((f) => f.type.startsWith('image/'))
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); file(image(e.dataTransfer.files)) }}>
        <DialogHeader>
          <DialogTitle className="text-xl">Paste data</DialogTitle>
          <DialogDescription>Paste generation text, or a PNG made with ComfyUI. Every setting it carries is filled in.</DialogDescription>
        </DialogHeader>
        {lost ? (
          <div role="status">
            <p className="font-semibold text-heading">Filled in, except:</p>
            <ul className="mt-2 list-disc pl-5 text-sm text-muted-foreground">{lost.map((l) => <li key={l}>{l}</li>)}</ul>
            <Button className="mt-4" onClick={onClose}>Done</Button>
          </div>
        ) : (
          <>
            <Textarea autoFocus aria-label="Generation text" rows={9} placeholder={'1girl, solo, …\nNegative prompt: …\nSteps: 14, Sampler: Euler a, CFG scale: 1, Seed: 123, Size: 968x1296'} value={text} onChange={(e) => setText(e.target.value)}
              onPaste={(e) => { const f = image(e.clipboardData.files); if (f) { e.preventDefault(); file(f) } }} />
            <div className="flex justify-between gap-2">
              <Button variant="secondary" onClick={() => void apply(() => api.studio.pickImage())}><FileImage />Choose a PNG</Button>
              <Button disabled={!text.trim()} onClick={() => void apply(() => api.studio.readText(text))}>Fill in</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
