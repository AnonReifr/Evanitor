import { useEffect, useState, type ReactNode, type UIEvent } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Check, ExternalLink, Search, Star } from 'lucide-react'
import type { StudioFile, StudioSite } from '@shared/types'
import { clash, FAMILIES, initials, matches, SITES } from '@rules/create'
import { api } from '@/platform/api'
import { attempt, refresh } from '@/lib/state'
import { cn } from '@/lib/utils'
import { thumb } from '@/platform'
import { AppSelect } from '@/components/AppSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { meet, star, useCreate } from './store'

/** L'image posée à côté du fichier, sinon ses initiales. */
export function Thumb({ file, title, className }: { file: StudioFile | undefined; title: string; className?: string }): ReactNode {
  return file?.thumb
    ? <img src={thumb(file.thumb, 256)} alt="" loading="lazy" className={cn('shrink-0 rounded-[12px] object-cover', className)} />
    : <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-[12px] bg-gradient-to-br from-tint/14 to-tint/4 text-lg font-extrabold text-heading/80', className)}>{initials(title)}</span>
}
/** Inconnue, une famille se choisit ici ; connue, elle se lit. */
export function Family({ file, className }: { file: StudioFile; className?: string }): ReactNode {
  // En ligne, un modèle est un numéro : sa famille est celle que dit le site.
  if (file.family !== 'Unknown' || /^\d+$/.test(file.name)) return <span className={cn('truncate', className)}>{file.family}</span>
  return (
    <span onClick={(e) => e.stopPropagation()} className={cn('min-w-0', className)}>
      <AppSelect<string> label={`Family of ${file.title}`} value="" options={FAMILIES.map((f) => [f, f] as const)} onChange={(f) => void attempt(() => api.studio.family(file.name, f)).then(() => refresh('studioCatalog'))} face={<span className="underline decoration-dotted underline-offset-2">Unknown</span>} />
    </span>
  )
}

/** Le catalogue d'un site, page après page. Une pause dans la frappe lance la recherche. */
function useOnline(site: StudioSite | undefined, what: 'model' | 'lora', words: string, base: string): { files: StudioFile[]; busy: boolean; error: string; next(): void } {
  const [asked, setAsked] = useState('')
  useEffect(() => { const timer = window.setTimeout(() => setAsked(words.trim()), 350); return () => window.clearTimeout(timer) }, [words])
  const q = useInfiniteQuery({
    queryKey: ['siteSearch', site, what, asked, base], enabled: site !== undefined, retry: false, staleTime: 300_000, initialPageParam: 0,
    queryFn: ({ pageParam }) => api.studio.searchOnline(site!, what, asked, base, pageParam), getNextPageParam: (last, _all, at) => (last.more ? at + 30 : undefined)
  })
  return { files: q.data?.pages.flatMap((p) => p.files) ?? [], busy: q.isFetching, error: q.error?.message ?? '', next: () => { if (q.hasNextPage && !q.isFetching) void q.fetchNextPage() } }
}
/** Un clic choisit un modèle et ferme. Pour les LoRA, chaque clic en ajoute une et la fenêtre reste ouverte ; un second clic l'enlève. site : cherche aussi là-bas ; Tensor.Art n'a pas de recherche, j'y colle le lien d'un modèle. */
export function FilePicker({ title, files: mine, family, model = '', many = false, taken = [], site, what, onPick, onClose }: { title: string; files: StudioFile[]; family?: string; model?: string; many?: boolean; taken?: string[]; site?: StudioSite; what: 'model' | 'lora'; onPick(file: StudioFile): void; onClose(): void }): ReactNode {
  const { favorites, recents } = useCreate()
  const [words, setWords] = useState('')
  const [only, setOnly] = useState<'all' | 'favorites' | 'recent'>('all')
  // Edit et Video n'ont que leurs propres modèles : aucun lien n'y mène.
  const fixed = useCreate((s) => what === 'model' && /^tensor-(edit|video)$/.test(s.settings.flow))
  const online = site !== undefined && !fixed, links = site === 'tensor' && !fixed
  const found = useOnline(fixed ? undefined : site, what, words, what === 'model' ? '' : links ? model : family ?? '')
  // Ce que je connais déjà d'abord ; une LoRA d'une autre famille ne servirait à rien ici.
  const near = mine.filter((f) => only !== 'all' || !online || what !== 'lora' || !clash(f.family, family))
  const files = online && only === 'all' ? [...near, ...found.files.filter((f) => near.every((m) => m.name !== f.name))] : near
  // Un site trouve aussi par d'autres mots que le titre.
  const hit = (f: StudioFile): boolean => matches(`${f.title} ${f.family}`, words) || (online && only === 'all' && found.files.some((x) => x.name === f.name))
  const shown = files.filter((f) => hit(f) && (only === 'all' || (only === 'favorites' ? favorites : recents).includes(f.name)))
    .sort((a, b) => (only === 'recent' ? recents.indexOf(a.name) - recents.indexOf(b.name) : Number(favorites.includes(b.name)) - Number(favorites.includes(a.name)) || (online ? 0 : a.title.localeCompare(b.title))))
  const scroll = (e: UIEvent<HTMLElement>): void => { const t = e.currentTarget; if (only === 'all' && t.scrollHeight - t.scrollTop - t.clientHeight < 600) found.next() }
  const pick = (file: StudioFile): void => {
    onPick(file)
    if (!many) onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-xl">{title}</DialogTitle>
          <DialogDescription>{fixed ? 'Click one. The price is for its basic settings.' : links ? (many ? 'Open a LoRA on tensor.art, copy its link, and paste it below. The ones you use stay in this list.' : what === 'model' && files.length ? 'Click one, or paste the link of any other model from tensor.art. The ones you use stay in this list.' : 'Open a model on tensor.art, copy its link, and paste it below. The ones you use stay in this list.') : online ? (many ? `Click the ones you want. Made for your model, on ${SITES[site].name}.` : `From ${SITES[site!].name}, their recommended ones first.`) : `${many ? 'Click the ones you want.' : 'Read from ComfyUI.'} For a picture, put an image with the same name next to the file.`}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1"><Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" /><Input autoFocus aria-label="Search" placeholder={links ? 'Paste a tensor.art link' : 'Search'} value={words} onChange={(e) => setWords(e.target.value)} className="pl-10" /></div>
          <div role="group" aria-label="Show" className="glass-2 inline-flex rounded-full p-1">
            {([['all', 'All'], ['favorites', 'Favorites'], ['recent', 'Recent']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={only === id} onClick={() => setOnly(id)} className={cn('h-8 rounded-full px-4 text-sm font-semibold', only === id ? 'bg-selected text-on-selected' : 'text-muted-foreground hover:text-heading')}>{label}</button>)}
          </div>
          {links && <Button variant="secondary" size="sm" onClick={() => void attempt(() => api.app.openExternal('https://tensor.art/models'))}><ExternalLink />Browse models</Button>}
        </div>
        <ul aria-label="Files" onScroll={online ? scroll : undefined} className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 overflow-y-auto p-0.5 pr-1">
          {shown.map((f) => {
            const on = taken.includes(f.name), off = many && clash(f.family, family)
            return (
              <li key={f.name} className={cn('glass-2 relative overflow-hidden rounded-[16px]', on && 'ring-2 ring-primary')}>
                <button type="button" aria-label={f.title} aria-pressed={many ? on : undefined} onClick={() => pick(f)} className="block w-full text-left">
                  <Thumb file={f} title={f.title} className="aspect-square w-full rounded-none" />
                  <span className="block truncate px-2.5 pt-2 text-sm font-semibold text-heading" title={f.name}>{f.title}</span>
                </button>
                <div className="flex h-8 items-center px-2.5 pb-1 text-xs text-muted-foreground"><Family file={f} />{off && <span className="ml-1.5 truncate text-link" title={`Made for ${f.family}, not ${family}`}>not {family}</span>}</div>
                {on && <span className="absolute top-2 left-2 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-4" /></span>}
                <Button size="icon-xs" variant="ghost" aria-label={`${favorites.includes(f.name) ? 'Remove from' : 'Add to'} favorites: ${f.title}`} aria-pressed={favorites.includes(f.name)} onClick={() => { if (site) meet(site, what, [f]); star(f.name) }} className="absolute top-1.5 right-1.5 bg-shade/45"><Star className={cn(favorites.includes(f.name) && 'fill-current text-link')} /></Button>
              </li>
            )
          })}
        </ul>
        {online && found.error && only === 'all' ? <p role="alert" className="text-sm text-link">{found.error}</p> : shown.length === 0 && <p className="text-muted-foreground">{online && found.busy ? 'Searching…' : links ? 'Paste a link to add one.' : files.length || online ? 'Nothing here.' : 'ComfyUI lists no file of this kind.'}</p>}
        {many && <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Done</Button></div>}
      </DialogContent>
    </Dialog>
  )
}
