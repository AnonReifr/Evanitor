import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MEDIA_ROOT } from '@shared/types'
import { api } from '@/platform/api'
import { go, useBots, useMedia, useUi } from '@/lib/state'
import { botOf, pathIn, STALE_MS } from '@/features/gallery/folders'
import { Choice } from '@/components/common'
import { Button } from '@/components/ui/button'

const ALL = '*'
const STEP = 80
/** Un dossier « perso » et tout ce qu'il contient ne vont jamais dans une bio. */
const PERSO = /(^|[^a-z])perso([^a-z]|$)/i

/** Les images de ma Galerie, dossier par dossier : celui du personnage d'abord, s'il en a un. */
export function GalleryPick({ botId, onPick }: { botId: string; onPick(url: string): void }): ReactNode {
  const media = useMedia()
  const bots = useBots().data
  const connected = useUi((s) => s.auth.status === 'connected')
  const [chosen, setChosen] = useState<string | null>(null)
  const [count, setCount] = useState(STEP)
  const folders = useMemo(() => {
    const byId = new Map((media.data ?? []).map((f) => [f.janitorId, f]))
    return [...byId.values()].map((folder) => ({ folder, path: pathIn(byId, folder.janitorId) })).filter(({ path }) => !path.some((f) => PERSO.test(f.name)))
      .map(({ folder, path }) => ({ ...folder, label: path.map((f) => f.name).join(' / ') }))
  }, [media.data])
  const own = useMemo(() => folders.find((f) => f.janitorId !== MEDIA_ROOT && f.files.length > 0 && botOf(f, bots ?? [])?.id === botId)?.janitorId, [folders, bots, botId])
  const at = chosen ?? own ?? ALL
  const current = folders.find((f) => f.janitorId === at)
  const files = useMemo(() => (current ? [current] : folders).flatMap((f) => f.files).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')), [current, folders])
  const fetchedAt = (current ?? folders.find((f) => f.janitorId === MEDIA_ROOT))?.fetchedAt
  useEffect(() => {
    if (!connected || !media.isSuccess || (fetchedAt && Date.now() - Date.parse(fetchedAt) < STALE_MS)) return
    void api.sync.folder(at === ALL ? MEDIA_ROOT : at).catch(() => undefined)
  }, [at, connected, media.isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps

  const named = folders.filter((f) => f.janitorId !== MEDIA_ROOT).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true, sensitivity: 'base' }))
  return (
    <div className="grid gap-3">
      {named.length > 0 && <Choice list label="Folder" className="w-full" value={at} onChange={(id) => { setChosen(id); setCount(STEP) }} options={[[ALL, 'All my images'] as const, ...named.map((f) => [f.janitorId, f.label] as const)]} />}
      {files.length > 0 ? (
        <div role="group" aria-label="Images of my Gallery" className="grid max-h-72 grid-cols-4 gap-1.5 overflow-y-auto small:max-h-none small:grid-cols-3">
          {files.slice(0, count).map((f) => <button key={f.id ?? f.url} type="button" data-bare title={f.name} aria-label={`Insert ${f.name || 'this image'}`} className="aspect-square overflow-hidden rounded-[10px] bg-well hover:ring-2 hover:ring-primary hover:ring-inset" onClick={() => onPick(f.url)}><img src={f.url} alt="" loading="lazy" className="size-full object-cover" /></button>)}
          {files.length > count && <Button variant="secondary" size="sm" className="col-span-full" onClick={() => setCount(count + STEP)}>Show more</Button>}
        </div>
      ) : <p className="py-3 text-center text-sm text-muted-foreground">{media.isPending ? 'Reading your Gallery…' : current ? 'No image in this folder.' : 'Your Gallery is empty.'}</p>}
      <Button variant="ghost" size="sm" className="w-full" onClick={() => go({ name: 'studio', tab: 'gallery' })}>Add images in the Gallery</Button>
    </div>
  )
}
