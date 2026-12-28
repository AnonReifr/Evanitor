import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BookPlus, ChevronRight, Folder, FolderPlus, Pencil, Plus, Trash2 } from 'lucide-react'
import type { LoreFolder, Lorebook } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, go, refresh, removeLater, useEveryMinute, useHidden, useLoreFolders, useLorebooks, useUi, type LorePanel } from '@/lib/state'
import { compact } from '@rules/analysis'
import { dayOf, formatNumber } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { teamOf, useTeams } from '@/lib/team'
import { ActionButton, Choice, Empty, More, Page, type MoreItem } from '@/components/common'
import { cn } from '@/lib/utils'
import { PlusButton } from '@/components/PhoneHead'
import { SheetField } from '@/components/Sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { folderItems, lastItems, loreMenu, newFolder, placeBook, themeColour } from './menu'
import { Cover, PanelOver, readFile } from './Panels'
import { dropped } from './useDraft'

/** Sous le nom : l'essentiel, en court sur téléphone. */
function facts(b: Lorebook, small: boolean): string {
  const n = b.characters.length, host = teamOf(b.id)
  if (host?.role === 'friend') return [`Shared by @${host.owner}`, b.entries !== null && `${b.entries} ${b.entries === 1 ? 'entry' : 'entries'}`].filter(Boolean).join(' · ')
  if (small) return [b.messages !== null && `${compact(b.messages)} ${b.messages === 1 ? 'msg' : 'msgs'}`, `${n} ${n === 1 ? 'char' : 'chars'}`, b.kind !== 'lorebook' ? 'code' : !b.janitorId ? 'not published' : b.draft && 'draft'].filter(Boolean).join(' · ')
  return [
    b.kind !== 'lorebook' && 'Code script', !b.janitorId && 'Not published yet', b.messages !== null && `${formatNumber(b.messages)} ${b.messages === 1 ? 'message' : 'messages'}`,
    `${n} ${n === 1 ? 'character' : 'characters'}`, b.updatedAt && dayOf(b.updatedAt), b.janitorId && b.draft && 'draft to publish'
  ].filter(Boolean).join(' · ')
}
const DRAG = 'application/x-jcs-lorebook'
function Row({ book, folders, onPanel }: { book: Lorebook; folders: MoreItem[]; onPanel(panel: LorePanel): void }): ReactNode {
  const name = book.name || 'Untitled'
  const code = book.kind !== 'lorebook'
  const small = useSmall()
  return (
    <li className="glass-2 flex h-18 items-center gap-2 rounded-[18px] pr-2" draggable onDragStart={(e) => e.dataTransfer.setData(DRAG, book.id)}>
      <button type="button" aria-label={code ? `Open ${name} on Janitor` : `Open ${name}`} className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-[18px] pl-2 text-left hover:bg-hover"
        onClick={() => (code ? void attempt(() => api.janitor.openPage('script', book.janitorId)) : go({ name: 'lorebook', id: book.id }))}>
        <Cover src={book.imageUrl} className="size-14" />
        <span className="min-w-0">
          <span className="flex items-center gap-2"><span className="truncate font-semibold text-heading">{name}</span><i aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: themeColour(book.theme) }} /></span>
          <span className="block truncate text-sm text-faint">{facts(book, small)}</span>
        </span>
      </button>
      <More plain label={`Actions for ${name}`} items={code ? [...folders, ...lastItems(book)] : loreMenu(book, onPanel, undefined, folders)} />
    </li>
  )
}

/** Un dossier de l'app : on y dépose des lorebooks. editing : son nom s'écrit sur place. */
function FolderRow({ folder, count, editing, onEdit, onOpen, onDrop }: { folder: LoreFolder; count: number; editing: boolean; onEdit(on: boolean): void; onOpen(): void; onDrop(id: string): void }): ReactNode {
  const [over, setOver] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // Après le menu, qui rend le curseur à son bouton en se fermant.
  useEffect(() => { if (editing) { const t = window.setTimeout(() => field.current?.select(), 60); return () => window.clearTimeout(t) } return undefined }, [editing])
  const rename = (name: string): void => {
    onEdit(false)
    if (name.trim() && name.trim() !== folder.name) void attempt(() => api.lorebooks.saveFolder(folder.id, name)).then(() => refresh('loreFolders'))
  }
  const icon = <span className="grid size-14 shrink-0 place-items-center rounded-[14px] bg-well"><Folder className="size-6 fill-primary/25 text-link" /></span>
  return (
    <li className={cn('glass-2 flex h-18 items-center gap-2 rounded-[18px] pr-2', over && 'ring-2 ring-primary')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); const id = e.dataTransfer.getData(DRAG); if (id) { e.preventDefault(); onDrop(id) } }}>
      {editing
        ? <div className="flex min-w-0 flex-1 items-center gap-3 pl-2">{icon}<Input ref={field} aria-label="Folder name" defaultValue={folder.name} maxLength={80} onBlur={(e) => rename(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') { e.currentTarget.value = folder.name; e.currentTarget.blur() } }} /></div>
        : <button type="button" aria-label={`Open the folder ${folder.name}`} onClick={onOpen} className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-[18px] pl-2 text-left hover:bg-hover">
            {icon}<span className="min-w-0"><span className="block truncate font-semibold text-heading">{folder.name}</span><span className="block text-sm text-faint">{count === 1 ? '1 lorebook' : `${count} lorebooks`}</span></span>
          </button>}
      <More plain label={`Actions for the folder ${folder.name}`} items={[
        { label: 'Rename', icon: Pencil, run: () => onEdit(true) },
        { label: 'Delete the folder', icon: Trash2, danger: true, run: () => removeLater([folder.id], `“${folder.name}” deleted. Its lorebooks are kept.`, async () => { await api.lorebooks.removeFolder(folder.id); refresh('loreFolders', 'lorebooks') }) }
      ]} />
    </li>
  )
}

const SORTS = { latest: 'Latest', name: 'Name', used: 'Most used' }
type Sort = keyof typeof SORTS
const ORDER: Record<Sort, (a: Lorebook, b: Lorebook) => number> = {
  // Un brouillon jamais publié n'a pas encore de date chez Janitor : il est forcément récent.
  latest: (a, b) => (b.updatedAt ?? '9').localeCompare(a.updatedAt ?? '9'),
  name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }),
  used: (a, b) => (b.messages ?? -1) - (a.messages ?? -1)
}
export function Lorebooks({ tabs, folder: inside }: { tabs: ReactNode; folder?: string }): ReactNode {
  const lorebooks = useLorebooks()
  useTeams((s) => s.teams)
  const stored = useLoreFolders().data ?? []
  const known = useQuery({ queryKey: ['endpoints'], queryFn: () => api.endpoints.list() }).data?.some((e) => e.op === 'myLorebooks' && e.validated) ?? false
  const setup = useUi((s) => s.setup)
  const connected = useUi((s) => s.auth.status === 'connected')
  const hidden = useHidden()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('latest')
  const [over, setOver] = useState<{ id: string; panel: 'settings' | 'characters' } | null>(null)
  const close = useCallback(() => setOver(null), [])
  useEveryMinute('lorebooks', () => api.sync.lorebooks(), known)
  const all = (lorebooks.data ?? []).filter((l) => !hidden.has(l.id))
  const q = search.trim().toLowerCase()
  // Un dossier qui part rend déjà ses lorebooks à la liste.
  const folders = stored.filter((f) => !hidden.has(f.id))
  const open = folders.find((f) => f.id === inside)
  const homeOf = (l: Lorebook): string | null => (folders.some((f) => f.id === l.folderId) ? l.folderId : null)
  // Une recherche regarde dans tous les dossiers.
  const list = all.filter((l) => (q ? l.name.toLowerCase().includes(q) : homeOf(l) === (open?.id ?? null))).sort(ORDER[sort])
  const [naming, setNaming] = useState<string | null>(null)
  const showFolders = !q && !open && folders.length > 0
  const place = (id: string, folder: LoreFolder): void => { const book = all.find((l) => l.id === id); if (book) void placeBook(book, folder) }

  const create = async (): Promise<void> => {
    const doc = await attempt(() => api.lorebooks.create())
    if (!doc) return
    if (open) await attempt(() => api.lorebooks.place(doc.id, open.id))
    refresh('lorebooks')
    go({ name: 'lorebook', id: doc.id, ...(dropped.file ? { panel: /\.(txt|md|markdown)$/i.test(dropped.file.name) ? 'text' : 'import' } : {}) })
  }
  /** Un fichier déposé ici commence un nouveau lorebook. */
  const drop = (e: React.DragEvent): void => {
    const file = e.dataTransfer.files[0]
    if (!file) return
    e.preventDefault()
    void attempt(() => readFile(file)).then((text) => {
      if (!text) return
      dropped.file = text
      return create()
    })
  }
  const panel = (book: Lorebook, which: LorePanel): void => {
    if (which === 'settings' || which === 'characters') setOver({ id: book.id, panel: which })
    else go({ name: 'lorebook', id: book.id, panel: which })
  }
  const bySort = <Choice label="Sort" className="small:w-full" value={sort} onChange={setSort} options={Object.entries(SORTS) as [Sort, string][]} />
  const addFolder = (): unknown => newFolder().then((made) => { if (made) { setSearch(''); setNaming(made.id) } })
  const home = (): void => go({ name: 'studio', tab: 'lorebooks' })
  return (
    <div className="h-full" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={drop}>
      <Page jp="伝承" title={open?.name ?? 'My Lorebooks'} tabs={tabs} back={open && home} tools={{
        search: all.length > 0 ? { value: search, onChange: setSearch, label: 'Search lorebooks' } : undefined,
        filter: all.length > 0 ? { on: sort !== 'latest', body: <SheetField label="Sort">{bySort}</SheetField>, label: 'Sort' } : undefined,
        main: <PlusButton label="Add a lorebook" items={[{ label: 'Create Lorebook', icon: BookPlus, run: create }, ...(open ? [] : [{ label: 'New folder', icon: FolderPlus, run: addFolder }])]} />
      }} intro={open && <nav aria-label="Folders" className="flex items-center gap-1.5"><button type="button" className="text-link hover:underline" onClick={home}>My Lorebooks</button><ChevronRight className="size-4 text-faint" />{open.name}</nav>} actions={
        <>
          {all.length > 0 && <Input type="search" aria-label="Search lorebooks" placeholder="Search" className="w-52" value={search} onChange={(e) => setSearch(e.target.value)} />}
          {all.length > 0 && bySort}
          {all.length > 0 && !open && <Button variant="secondary" onClick={() => void addFolder()}><FolderPlus />New folder</Button>}
          <ActionButton action={create}><Plus />Create Lorebook</ActionButton>
        </>
      }>
        {showFolders && <ul aria-label="Folders" className="mb-6 grid gap-3 min-[900px]:grid-cols-2">{folders.map((f) => <FolderRow key={f.id} folder={f} count={all.filter((l) => l.folderId === f.id).length} editing={naming === f.id} onEdit={(on) => setNaming(on ? f.id : null)} onOpen={() => go({ name: 'studio', tab: 'lorebooks', folder: f.id })} onDrop={(id) => place(id, f)} />)}</ul>}
        {list.length > 0 && <ul aria-label="My Lorebooks" className="grid gap-3 min-[900px]:grid-cols-2">{list.map((l) => <Row key={l.id} book={l} folders={folderItems({ ...l, folderId: homeOf(l) }, folders, (id) => { setNaming(id); if (open) go({ name: 'studio', tab: 'lorebooks' }) })} onPanel={(p) => panel(l, p)} />)}</ul>}
        {all.length > 0 && list.length === 0 && (q || open) && <p className="text-sm text-muted-foreground">{q ? 'No lorebook matches.' : 'This folder is empty. Put lorebooks in it from their “⋯” menu, or drag them onto the folder.'}</p>}
        {all.length === 0 && lorebooks.isSuccess && (
          <Empty title={setup.running ? 'Reading your account' : known ? 'No lorebook on your account yet' : connected ? 'Your lorebooks haven’t been found yet' : 'Sign in to see your lorebooks'} action={
            setup.running || known ? null : connected
              ? <ActionButton variant="secondary" action={() => attempt(() => api.setup.run(), (s) => s.message)}>Analyse my account</ActionButton>
              : <ActionButton variant="secondary" action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>
          }>{setup.running ? `Step: ${setup.step}.` : 'A lorebook gives the character facts when a keyword shows up in the chat.'}</Empty>
        )}
      </Page>
      {over && <PanelOver key={`${over.id} ${over.panel}`} id={over.id} panel={over.panel} onClose={close} />}
    </div>
  )
}
