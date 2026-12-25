import { MEDIA_ROOT, type BotCard, type MediaFolder } from '@shared/types'

/** Au-delà, la copie d'un dossier se relit toute seule quand je l'ouvre. */
export const STALE_MS = 5 * 60_000
export const parentOf = (f: MediaFolder): string => f.parentId ?? MEDIA_ROOT
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
/** Le bot d'un dossier : celui qui y est relié, sinon celui qui porte son nom. */
export function botOf(folder: MediaFolder, bots: BotCard[]): BotCard | undefined {
  return bots.find((b) => b.mediaFolderId === folder.janitorId) ??
    bots.find((b) => same(b.mediaFolder, folder.name) || (b.chatName !== '' && same(b.chatName, folder.name)))
}
/** Le chemin d'un dossier, du plus haut jusqu'à lui. */
export function pathIn(byId: ReadonlyMap<string, MediaFolder>, id: string): MediaFolder[] {
  const path: MediaFolder[] = []
  for (let f = byId.get(id); f && f.janitorId !== MEDIA_ROOT && !path.includes(f); f = byId.get(parentOf(f))) path.unshift(f)
  return path
}
