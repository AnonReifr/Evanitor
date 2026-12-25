import { Braces, ExternalLink, FileInput, FileText, FolderInput, FolderMinus, FolderPlus, LogOut, Settings2, Trash2, Users } from 'lucide-react'
import { api } from '@/platform/api'
import type { LoreFolder } from '@shared/types'
import { attempt, offerUndo, refresh, removeLater, type LorePanel } from '@/lib/state'
import { teamOf } from '@/lib/team'
import type { MoreItem } from '@/components/common'

/** Les couleurs que Janitor propose pour un lorebook. Il n'en donne que le nom : les teintes d'ici sont proches. */
export const THEMES: Record<string, string> = {
  purple: '#a78bfa', midnight: '#5b6bb5', sky: '#5cc3f5', teal: '#2dd4bf', forest: '#3f9d63', mint: '#8ff0c4', green: '#5fd35f', orange: '#fb923c', sunset: '#ff7a59', red: '#ef4d56', candy: '#ff8fc7'
}
export const themeColour = (theme: string): string => THEMES[theme] ?? '#8d8a9c'

/** Les actions d'un lorebook : la même liste dans My Lorebooks et sur sa page. */
export function loreMenu(book: { id: string; janitorId: string | null; name: string }, open: (panel: LorePanel) => void, left?: () => void, folders: MoreItem[] = []): MoreItem[] {
  // Le lorebook d'un ami : ses réglages et ses personnages sont à lui.
  const guest = teamOf(book.id)?.role === 'friend'
  return [
    ...(guest ? [] : [{ label: 'Settings', icon: Settings2, run: () => open('settings') }, { label: 'Characters', icon: Users, run: () => open('characters') }]),
    { label: 'Import JSON', icon: FileInput, run: () => open('import') },
    { label: 'Upload text', icon: FileText, run: () => open('text') },
    { label: 'JSON view', icon: Braces, run: () => open('json') },
    ...folders,
    ...lastItems(book, left)
  ]
}
/** Un script écrit en code ne se modifie que sur Janitor. */
export const lastItems = (book: { id: string; janitorId: string | null; name: string }, left?: () => void): MoreItem[] => {
  const guest = teamOf(book.id)?.role === 'friend', name = book.name || 'Untitled'
  return [...(guest ? [] : [{ label: 'Script page', icon: ExternalLink, disabled: !book.janitorId, run: () => attempt(() => api.janitor.openPage('script', book.janitorId!)) }]), {
    label: guest ? 'Leave' : 'Delete', icon: guest ? LogOut : Trash2, danger: true, run: () => {
      removeLater([book.id], guest ? `You left “${name}”. The owner keeps it.` : `“${name}” deleted${book.janitorId ? ', here and on Janitor' : ''}.`, async () => { await api.lorebooks.remove(book.id); refresh('lorebooks') })
      left?.()
    }
  }]
}

type Placed = { id: string; name: string; folderId: string | null }
/** Change un lorebook de dossier. Rien ne part sur Janitor. */
export async function placeBook(book: Placed, folder: LoreFolder | null): Promise<void> {
  const to = folder?.id ?? null
  if (to === book.folderId) return
  const move = (id: string | null): Promise<unknown> => attempt(() => api.lorebooks.place(book.id, id)).then(() => refresh('lorebooks'))
  await move(to)
  offerUndo(folder ? `“${book.name || 'Untitled'}” is in “${folder.name}”.` : `“${book.name || 'Untitled'}” is out of its folder.`, () => move(book.folderId))
}
export async function newFolder(): Promise<LoreFolder | undefined> {
  const made = await attempt(() => api.lorebooks.saveFolder(null, 'New folder'))
  refresh('loreFolders')
  return made
}
/** Les dossiers, dans le menu d'un lorebook. */
export const folderItems = (book: Placed, folders: LoreFolder[], named: (id: string) => void): MoreItem[] => [
  ...folders.filter((f) => f.id !== book.folderId).map((f) => ({ label: `Move to ${f.name}`, icon: FolderInput, run: () => placeBook(book, f) })),
  { label: 'Move to a new folder', icon: FolderPlus, run: async () => { const made = await newFolder(); if (made) { await placeBook(book, made); named(made.id) } } },
  ...(book.folderId ? [{ label: 'Take out of the folder', icon: FolderMinus, run: () => placeBook(book, null) }] : [])
]
