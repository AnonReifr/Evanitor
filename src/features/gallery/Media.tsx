import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Brush, Code, Copy, Download, ExternalLink, Folder, FolderInput, FolderPlus, Pencil, Search, Trash2, Upload, X } from 'lucide-react'
import { MEDIA_ROOT, type BotCard, type MediaFolder, type MediaImage } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, go, removeLater, sendWrite, useBots, useEveryMinute, useHidden, useMedia, useUi } from '@/lib/state'
import { formatDate, shortDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useSmall } from '@/lib/screen'
import { AppSelect } from '@/components/AppSelect'
import { ActionButton, AddChoice, Choice, Empty, More, Page } from '@/components/common'
import { PlusButton } from '@/components/PhoneHead'
import { Sheet, SheetField } from '@/components/Sheet'
import { Checkbox } from '@/components/ui/checkbox'
import { editImage } from '@/features/photocraft/store'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type Sort = 'newest' | 'name'
type Format = 'url' | 'html'
interface Located extends MediaImage { folderId: string }
const DRAG = 'application/x-jcs-media'
const STALE_MS = 5 * 60_000
const parentOf = (f: MediaFolder): string => f.parentId ?? MEDIA_ROOT
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** Le bot d'un dossier : celui qui y est relié, sinon celui qui porte son nom. */
function botOf(folder: MediaFolder, bots: BotCard[]): BotCard | undefined {
  return bots.find((b) => b.mediaFolderId === folder.janitorId) ??
    bots.find((b) => same(b.mediaFolder, folder.name) || (b.chatName !== '' && same(b.chatName, folder.name)))
}

const asText = (url: string, format: Format): string => (format === 'html' ? `<img src="${url}">` : url)

/** Nom modifiable sur place : il part sur Janitor quand on quitte le champ. */
function Name({ target, id, name }: { target: 'file' | 'folder'; id: string; name: string }): ReactNode {
  const [value, setValue] = useState(name)
  useEffect(() => { setValue(name) }, [name])
  return (
    <input value={value} title="Click to rename" aria-label={`Name of ${name || 'this image'}`} onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setValue(name) }}
      onBlur={() => {
        const next = value.trim()
        if (!next) setValue(name)
        else if (next !== name) void sendWrite({ kind: 'mediaRename', target, id, name: next }).then((ok) => { if (!ok) setValue(name) })
      }}
      className={cn('min-w-0 flex-1 truncate rounded-[8px] bg-transparent px-1.5 py-0.5 outline-none hover:bg-hover focus:bg-well focus:text-white', target === 'folder' ? 'font-semibold text-white' : 'text-xs text-muted-foreground')} />
  )
}

/** Un nom à écrire, dans un panneau du bas : renommer, ou un nouveau dossier (sans id). */
interface Naming { target: 'file' | 'folder'; id: string | null; name: string }
function NameSheet({ naming, folder, onClose }: { naming: Naming; folder: string; onClose(): void }): ReactNode {
  const [value, setValue] = useState(naming.name)
  const save = async (): Promise<void> => {
    const name = value.trim()
    if (!name) return
    if (name === naming.name || await sendWrite(naming.id === null ? { kind: 'folder', name, parentId: folder || null } : { kind: 'mediaRename', target: naming.target, id: naming.id, name })) onClose()
  }
  return (
    <Sheet open heading onClose={onClose} title={naming.id === null ? 'New folder' : 'Rename'}>
      <form className="flex gap-2 px-3 pb-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Input autoFocus aria-label={naming.id === null ? 'New folder name' : 'New name'} placeholder="Name" value={value} onChange={(e) => setValue(e.target.value)} />
        <ActionButton className="h-11" disabled={!value.trim()} action={save}>{naming.id === null ? 'Create' : 'Save'}</ActionButton>
      </form>
    </Sheet>
  )
}
const OVER = 'absolute top-3 right-3 border border-edge-strong bg-ink/75 text-white'

/** Tuile de dossier : couverture faite de ses quatre premières images. On peut y déposer des images. */
function FolderTile({ folder, count, onOpen, onDelete, onRename }: { folder: MediaFolder; count: number; onOpen(): void; onDelete(): void; onRename(): void }): ReactNode {
  const small = useSmall()
  const [over, setOver] = useState(false)
  const cover = folder.files.slice(0, 4)
  return (
    <li className={cn('glass-2 relative rounded-[18px] p-2', over && 'ring-2 ring-primary')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const fileIds = JSON.parse(e.dataTransfer.getData(DRAG) || '[]') as string[]
        if (fileIds.length) void sendWrite({ kind: 'mediaMove', fileIds, folderId: folder.janitorId })
      }}>
      {/* Un double-clic ne compte que pour un : le second tomberait sur ce qui vient de s'afficher dessous. */}
      <button type="button" onClick={(e) => { if (e.detail < 2) onOpen() }} aria-label={`Open the folder ${folder.name}`} className="grid aspect-[4/3] w-full grid-cols-2 grid-rows-2 gap-1 overflow-hidden rounded-[12px] bg-well transition-opacity hover:opacity-85">
        {cover.length === 0
          ? <span className="col-span-2 row-span-2 grid place-items-center"><Folder className="size-12 stroke-[1.25] text-faint" /></span>
          : cover.map((f) => <img key={f.url} src={f.url} alt="" loading="lazy" draggable={false} className={cn('size-full min-h-0 object-cover', cover.length === 1 && 'col-span-2 row-span-2', cover.length === 2 && 'row-span-2', cover.length === 3 && 'first:row-span-2')} />)}
      </button>
      {small ? <>
        <More plain className={OVER} label={`Actions for the folder ${folder.name}`} items={[{ label: 'Rename', icon: Pencil, run: onRename }, { label: 'Delete', icon: Trash2, danger: true, run: onDelete }]} />
        <p className="truncate px-1 pt-2 text-sm font-semibold text-white">{folder.name}</p>
        <p className="px-1 pb-0.5 text-xs text-faint tabular-nums">{plural(count, 'item')}</p>
      </> : <div className="flex items-center gap-1 pt-2 pl-1">
        <Folder className="size-4 shrink-0 fill-primary/25 text-link" />
        <Name target="folder" id={folder.janitorId} name={folder.name} />
        <span className="text-xs text-faint tabular-nums">{count}</span>
        <Button variant="ghost" size="icon-xs" className="hover:text-destructive" aria-label={`Delete the folder ${folder.name}`} onClick={onDelete}><Trash2 /></Button>
      </div>}
    </li>
  )
}

function FileTile({ file, place, selected, dragIds, format, onOpen, onToggle, onDelete, onRename }: { file: Located; place: string | null; selected: boolean; dragIds: string[]; format: Format; onOpen(): void; onToggle(): void; onDelete(): void; onRename(): void }): ReactNode {
  const small = useSmall()
  const name = file.name || 'this image'
  const change = (): unknown => editImage({ src: file.url, name: file.name || 'Image', botId: null, title: '' })
  const download = (): unknown => attempt(() => api.media.download(file.url, file.name), (path) => `Saved: ${path}`)
  return (
    <li className="relative min-w-0">
      <button type="button" draggable={Boolean(file.id)} onClick={onOpen} aria-label={`Enlarge ${name}`} title={file.name}
        onDragStart={(e) => { e.dataTransfer.setData(DRAG, JSON.stringify(dragIds)); e.dataTransfer.effectAllowed = 'move' }} className="block w-full">
        <img src={file.url} alt={file.name} loading="lazy" draggable={false} className={cn('aspect-square w-full rounded-[14px] bg-well object-cover transition-opacity hover:opacity-85', selected && 'ring-2 ring-primary ring-offset-2 ring-offset-ink')} />
      </button>
      {file.id && <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={`Select ${name}`} className="absolute top-2 left-2 size-5 border-white/70 bg-ink/60" />}
      {small ? <>
        <More plain className={cn(OVER, 'top-1 right-1')} label={`Actions for ${name}`} items={[
          { label: 'Copy the URL', icon: Copy, run: () => copyText(file.url, 'URL copied.') },
          { label: 'Copy as HTML', icon: Code, run: () => copyText(asText(file.url, 'html'), 'HTML copied.') },
          { label: 'Edit in PhotoCraft', icon: Brush, run: change },
          { label: 'Download', icon: Download, run: download },
          Boolean(file.id) && { label: 'Rename', icon: Pencil, run: onRename },
          Boolean(file.id) && { label: 'Delete', icon: Trash2, danger: true, run: onDelete }
        ]} />
        <p className="mt-1.5 truncate px-0.5 text-xs text-muted-foreground">{file.name}</p>
        {place !== null && <p className="truncate px-0.5 text-xs text-faint">{place}</p>}
      </> : <>
      <div className="mt-1 flex">{file.id ? <Name target="file" id={file.id} name={file.name} /> : <span className="truncate text-xs text-muted-foreground">{file.name}</span>}</div>
      {place !== null && <p className="truncate px-1.5 text-xs text-faint">{place}</p>}
      <div className="flex">
        <Button variant="ghost" size="icon-xs" aria-label={`Copy ${name}`} title={format === 'html' ? 'Copy as HTML' : 'Copy the URL'} onClick={() => void copyText(asText(file.url, format), format === 'html' ? 'HTML copied.' : 'URL copied.')}><Copy /></Button>
        <Button variant="ghost" size="icon-xs" aria-label={`Edit ${name}`} title="Edit in PhotoCraft" onClick={() => void change()}><Brush /></Button>
        <Button variant="ghost" size="icon-xs" aria-label={`Download ${name}`} title="Download" onClick={() => void download()}><Download /></Button>
        {file.id && <Button variant="ghost" size="icon-xs" className="ml-auto hover:text-destructive" aria-label={`Delete ${name}`} title="Delete" onClick={onDelete}><Trash2 /></Button>}
      </div></>}
    </li>
  )
}

/** Galerie : ma Media Library, avec ses vrais dossiers. */
export default function Media({ tabs }: { tabs: ReactNode }): ReactNode {
  const query = useMedia()
  const bots = useBots().data ?? []
  const setup = useUi((s) => s.setup)
  const connected = useUi((s) => s.auth.status === 'connected')
  const hidden = useHidden()
  const [at, setAt] = useState(MEDIA_ROOT)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('newest')
  const [format, setFormat] = useState<Format>('url')
  const [folderName, setFolderName] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [shown, setShown] = useState<Located | null>(null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const small = useSmall()

  const all = useMemo(() => (query.data ?? []).filter((f) => !hidden.has(f.janitorId)).map((f) => ({ ...f, files: f.files.filter((x) => !x.id || !hidden.has(x.id)) })), [query.data, hidden])
  const byId = useMemo(() => new Map(all.map((f) => [f.janitorId, f])), [all])
  const folders = useMemo(() => all.filter((f) => f.janitorId !== MEDIA_ROOT), [all])
  const current = byId.has(at) ? at : MEDIA_ROOT
  useEveryMinute(`media:${current}`, () => api.sync.folder(current), query.isSuccess)
  const pathOf = (id: string): MediaFolder[] => {
    const path: MediaFolder[] = []
    for (let f = byId.get(id); f && f.janitorId !== MEDIA_ROOT && !path.includes(f); f = byId.get(parentOf(f))) path.unshift(f)
    return path
  }
  const path = pathOf(current)
  /** Un dossier parent au nom long est raccourci : c'est la fin du chemin qui distingue les dossiers. */
  const label = (id: string): string => pathOf(id).map((x, i, all) => (i < all.length - 1 && x.name.length > 16 ? `${x.name.slice(0, 14).trimEnd()}…` : x.name)).join(' / ')
  const q = search.trim().toLowerCase()
  const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })
  const subfolders = folders.filter((f) => (q ? f.name.toLowerCase().includes(q) : parentOf(f) === current)).sort(byName)
  const files: Located[] = (q ? all : all.filter((f) => f.janitorId === current))
    .flatMap((f) => f.files.map((file) => ({ ...file, folderId: f.janitorId }))).filter((f) => !q || f.name.toLowerCase().includes(q))
    .sort(sort === 'name' ? byName : (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
  const countOf = (f: MediaFolder): number => f.files.length + folders.filter((c) => c.parentId === f.janitorId).length
  const selection = files.filter((f) => f.id && picked.has(f.id))
  const ids = selection.map((f) => f.id!)
  const bot = path.length ? botOf(path[path.length - 1]!, bots) : undefined

  const open = (id: string): void => {
    setAt(id)
    setSearch('')
    setPicked(new Set())
  }
  const toggle = (id: string): void => setPicked((old) => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })
  // Un dossier ouvert se relit tout seul si sa copie a plus de cinq minutes.
  const fetchedAt = byId.get(current)?.fetchedAt
  useEffect(() => {
    if (!connected || setup.running || !query.isSuccess) return
    if (fetchedAt && Date.now() - Date.parse(fetchedAt) < STALE_MS) return
    void api.sync.folder(current).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, connected, setup.running, query.isSuccess])

  const upload = async (): Promise<void> => {
    const pick = await attempt(() => api.media.pick())
    if (pick) await sendWrite({ kind: 'files', folderId: current, pickId: pick.pickId })
  }
  const createFolder = async (): Promise<void> => {
    const name = folderName.trim()
    if (!name) return document.getElementById('new-folder')?.focus()
    if (await sendWrite({ kind: 'folder', name, parentId: current || null })) setFolderName('')
  }
  const remove = (fileIds: string[], folderIds: string[], message: string): void => {
    setPicked(new Set())
    removeLater([...fileIds, ...folderIds], message, async () => {
      // La copie locale est relue avant de lever le masque : rien ne réapparaît.
      if (await sendWrite({ kind: 'mediaDelete', fileIds, folderIds })) await api.sync.folder(current)
    })
  }
  const ready = query.isSuccess && (all.length > 0 || connected)
  const sorted = folders.map((f) => [f.janitorId, label(f.janitorId)] as const).sort((a, b) => a[1].localeCompare(b[1], 'en', { numeric: true, sensitivity: 'base' }))

  const byFolder = <Choice list label="Folder" showLabel={!small} className="max-w-80 small:w-full small:max-w-none" value={current} onChange={open} options={[[MEDIA_ROOT, 'All folders'], ...sorted]} />
  const bySort = <Choice label="Sort" showLabel={!small} className="small:w-full" value={sort} onChange={setSort} options={[['newest', 'Newest'], ['name', 'Name']]} />
  const toBot = bot && !q && <Button variant="secondary" size="sm" className="h-9 max-w-60" onClick={() => go({ name: 'bot', id: bot.id, tool: 'images' })}><ExternalLink /><span className="truncate">{bot.chatName || bot.title}</span></Button>
  const moves = [...(current !== MEDIA_ROOT || q ? [['root', 'All folders'] as const] : []), ...sorted.filter(([id]) => q || id !== current)]
  const move = (to: string): unknown => sendWrite({ kind: 'mediaMove', fileIds: ids, folderId: to === 'root' ? MEDIA_ROOT : to }).then((ok) => ok && setPicked(new Set()))
  return (
    <Page jp="画廊" title={small && path.length > 0 ? path.at(-1)!.name : 'Gallery'} tabs={tabs} back={path.length > 0 ? () => open(parentOf(path.at(-1)!)) : undefined} tools={ready ? {
      search: { value: search, onChange: setSearch, label: 'Search the gallery', placeholder: 'Search folders and images' },
      filter: { on: sort !== 'newest', body: <><SheetField label="Folder">{byFolder}</SheetField><SheetField label="Sort">{bySort}</SheetField></> },
      main: <PlusButton label="Add to the gallery" items={[{ label: 'Upload images', icon: Upload, run: upload }, { label: 'New folder', icon: FolderPlus, run: () => setNaming({ target: 'folder', id: null, name: '' }) }]} />
    } : {}} actions={ready && <ActionButton action={upload}><Upload />Upload images</ActionButton>}>
      {!ready && query.isSuccess && (
        <Empty title="Sign in to see your images" action={<ActionButton variant="secondary" action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>}>The folders and images of your Media Library show up here by themselves.</Empty>
      )}
      {ready && (
        <>
          {small ? toBot && <div className="mb-3">{toBot}</div> : <div className="mb-6 flex flex-wrap items-center gap-2">
            {byFolder}
            <label className="relative block min-w-64 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-faint" />
              <Input type="search" className="h-9 pl-10" placeholder="Search folders and images" aria-label="Search the gallery" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {bySort}
            <Choice label="Copy as" showLabel value={format} onChange={setFormat} options={[['url', 'URL'], ['html', 'HTML']]} />
            <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); void createFolder() }}>
              <Input id="new-folder" className="h-9 w-40" placeholder="New folder name" aria-label="New folder name" value={folderName} onChange={(e) => setFolderName(e.target.value)} />
              <Button type="submit" variant="secondary" size="sm" className="h-9"><FolderPlus />Create folder</Button>
            </form>
            {toBot}
          </div>}

          {subfolders.length > 0 && (
            <section aria-label="Folders" className="mb-8">
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4 max-[900px]:grid-cols-2 small:gap-3">
                {subfolders.map((f) => <FolderTile key={f.janitorId} folder={f} count={countOf(f)} onOpen={() => open(f.janitorId)} onRename={() => setNaming({ target: 'folder', id: f.janitorId, name: f.name })} onDelete={() => remove([], [f.janitorId], `Folder “${f.name}” deleted${f.files.length ? `, with its ${plural(f.files.length, 'image')}` : ''}.`)} />)}
              </ul>
            </section>
          )}
          {files.length > 0 && (
            <section aria-label="Images">
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">{subfolders.length > 0 && !q ? `${plural(files.length, 'image')} outside the folders` : plural(files.length, 'image')}</h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4 max-[900px]:grid-cols-2 small:gap-3">
                {files.map((f) => (
                  <FileTile key={f.id ?? f.url} file={f} format={format} place={q ? label(f.folderId) || 'All folders' : null} selected={Boolean(f.id && picked.has(f.id))}
                    dragIds={f.id && picked.has(f.id) ? ids : f.id ? [f.id] : []} onOpen={() => setShown(f)} onRename={() => setNaming({ target: 'file', id: f.id ?? null, name: f.name })} onToggle={() => f.id && toggle(f.id)} onDelete={() => remove([f.id!], [], `“${f.name || 'Image'}” deleted.`)} />
                ))}
              </ul>
            </section>
          )}
          {subfolders.length + files.length === 0 && (
            q ? <Empty title="Nothing has this name">Try another word, or clear the search.</Empty>
              : <Empty title={fetchedAt ? 'This folder is empty' : 'Reading your Media Library'}>{fetchedAt ? 'Upload images here, or create a folder inside it.' : 'Your folders will show up here in a few seconds.'}</Empty>
          )}
        </>
      )}

      {selection.length > 0 && (
        <div role="toolbar" aria-label="Selected images" className="glass-3 sticky bottom-0 z-10 mx-auto mt-6 flex w-fit flex-wrap items-center gap-2 rounded-[24px] px-3 py-2">
          <Button variant="ghost" size="icon-sm" aria-label="Clear the selection" onClick={() => setPicked(new Set())}><X /></Button>
          <span className="pr-2 text-sm font-semibold text-white">{selection.length} selected</span>
          <Button size={small ? 'icon' : 'sm'} aria-label="Copy" variant="secondary" onClick={() => void copyText(selection.map((f) => asText(f.url, format)).join('\n'), 'Copied.')}><Copy />{!small && 'Copy'}</Button>
          {small ? <AppSelect<string> label="Move to" value="" className="grid size-10 place-items-center rounded-full border border-edge-strong" options={moves} onChange={move} face={<FolderInput className="size-[18px] stroke-[1.75]" />} />
            : <AddChoice label="Move to" className="max-w-56" options={moves} onPick={move} />}
          <Button size={small ? 'icon' : 'sm'} aria-label="Delete" variant="secondary" className="text-destructive" onClick={() => remove(ids, [], `${plural(ids.length, 'image')} deleted.`)}><Trash2 />{!small && 'Delete'}</Button>
        </div>
      )}

      {naming && <NameSheet naming={naming} folder={current} onClose={() => setNaming(null)} />}
      <Dialog open={shown !== null} onOpenChange={(o) => !o && setShown(null)}>
        {shown && (
          <DialogContent className="sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle className="truncate pr-8 text-xl">{shown.name || 'Untitled'}</DialogTitle>
              <DialogDescription>{label(shown.folderId) || 'All folders'}{shown.createdAt ? `, uploaded ${small ? shortDate(shown.createdAt) : formatDate(shown.createdAt)}` : ''}</DialogDescription>
            </DialogHeader>
            <img src={shown.url} alt={shown.name} className="max-h-[74vh] w-full rounded-[18px] bg-well object-contain" />
          </DialogContent>
        )}
      </Dialog>
    </Page>
  )
}
