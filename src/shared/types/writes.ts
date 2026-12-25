import type { Visibility } from './bot'

type WritableField =
  | 'title' | 'chatName' | 'bio' | 'tags' | 'customTags' | 'personality' | 'scenario'
  | 'greetings' | 'exampleDialogs' | 'nsfw' | 'visibility' | 'showDefinition' | 'allowProxy' | 'music' | 'lorebooks'
export type RemoteValues = Partial<{
  title: string; chatName: string; bio: string; tags: string[]; customTags: string[]; personality: string
  scenario: string; greetings: string[]; exampleDialogs: string; nsfw: boolean; visibility: Visibility
  showDefinition: boolean; allowProxy: boolean; music: string; lorebooks: string[]
}>
export type WriteRequest =
  | { kind: 'fields'; botId: string; fields: WritableField[] }
  /** Tout ce qui diffère de Janitor, sauf la visibilité. Crée le bot (privé) s'il n'existe pas encore. */
  | { kind: 'push'; botId: string }
  /** Toute la fiche, avec la visibilité choisie : le bouton Publish ou Save. */
  | { kind: 'save'; botId: string }
  /** Comme push, puis passage en Public. */
  | { kind: 'publish'; botId: string }
  | { kind: 'restore'; versionId: string }
  /** Sans botId : dossier libre, créé depuis la Media Library. */
  | { kind: 'folder'; botId?: string; name: string; parentId?: string | null }
  /** folderId vide : images à la racine de la Media Library. */
  | { kind: 'mediaRename'; target: 'file' | 'folder'; id: string; name: string }
  | { kind: 'mediaMove'; fileIds: string[]; folderId: string }
  | { kind: 'mediaDelete'; fileIds: string[]; folderIds: string[] }
  /** Images choisies sur le disque via media.pick, envoyées dans un dossier Janitor. */
  | { kind: 'files'; folderId: string; pickId: string }
  | { kind: 'upload'; botId: string; imageIds: string[] }
interface WriteDiff {
  field: string
  label: string
  before: string | null
  after: string
}
export interface PendingWrite {
  token: string
  title: string
  target: string
  diffs: WriteDiff[]
  notes: string[]
}
export interface WriteResult {
  message: string
  openUrl: string | null
}
export interface LogEntry {
  id: string
  at: string
  botId: string | null
  botTitle: string
  action: string
  field: string
  before: string | null
  after: string
  ok: boolean
  detail: string
}
