import type { MediaImage } from './settings'

export interface AuthState {
  status: 'unknown' | 'connected' | 'disconnected' | 'expired'
  username: string
  avatarUrl: string | null
  /** Rempli quand Janitor demande une vérification humaine. */
  blocked: string | null
}
export interface QueueItem {
  id: string
  label: string
  method: string
  state: 'waiting' | 'running'
}
export interface CredentialStatus {
  saved: boolean
  email: string
  canSave: boolean
  backend: string
  help: string
}

const OPS = [
  'profile', 'myCharacters', 'getCharacter', 'analytics', 'trending', 'searchTag', 'myLorebooks'
] as const
export type OpId = (typeof OPS)[number]
export interface EndpointConfig {
  op: OpId
  method: string
  /** URL avec paramètres entre accolades : {id}, {page}, {tag}, {range}, {folderId}, {name}. */
  url: string
  /** Corps JSON modèle, avec les mêmes paramètres entre accolades. */
  body: string
  /** Chemin vers la liste ou l'objet utile dans la réponse, ex. « data ». */
  root: string
  /** Champ de l'app → chemin JSON relatif à root (ou « $.x » depuis la racine). */
  fields: Record<string, string>
  /** Traduction des valeurs de {range}, ex. { "24h": "trending24" }. */
  values: Record<string, string>
  validated: boolean
  /** Validé par l'analyse automatique du compte, et non à la main. */
  auto?: boolean
}
export interface DiscoveryRecord {
  id: string
  at: string
  method: string
  url: string
  status: number | null
  requestBody: string
  sample: string
  /** Étape de l'analyse automatique, ou chemin de la page affichée. */
  context: string
}

/** Lorebook lu sur mon compte Janitor. */
/** Un dossier de ma Media Library, avec ses images. Copie locale, relue à chaque synchronisation. */
/** Vue Janitor intégrée (écran Chats). */
export interface PlayBounds {
  x: number
  y: number
  width: number
  height: number
}
export interface PlayState {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
}
export interface PickedFiles {
  pickId: string
  names: string[]
}
/** Dossier fictif qui contient les images à la racine de la Media Library. */
export const MEDIA_ROOT = ''
export interface MediaFolder {
  janitorId: string
  name: string
  parentId: string | null
  files: MediaImage[]
  fetchedAt: string
}
/** Dossier de lorebooks : gardé par l'app, Janitor n'en a pas. */
export interface LoreFolder {
  id: string
  name: string
}
export interface Lorebook {
  folderId: string | null
  /** UUID Janitor, ou identifiant local d'un brouillon jamais publié. */
  id: string
  /** Vide tant que le lorebook n'est pas sur Janitor. */
  janitorId: string
  /** Des changements attendent Publish. */
  draft: boolean
  name: string
  entries: number | null
  /** Bots liés, tels que Janitor les renvoie (UUID ou noms). */
  characters: string[]
  theme: string
  imageUrl: string
  /** Messages où il a servi, comptés par Janitor. */
  messages: number | null
  /** « lorebook », ou un autre type : un script écrit en code. */
  kind: string
  updatedAt: string | null
  fetchedAt: string
}

/** Entrée de lorebook, exactement comme Janitor l'écrit. Les champs que l'app ne connaît pas sont gardés tels quels ; lib/lorebook.ts les lit. */
export interface LoreEntry {
  id: string
  [field: string]: unknown
}
export interface LorebookDoc {
  id: string
  janitorId: string | null
  title: string
  description: string
  /** Nombre de messages relus à la recherche des mots-clés. */
  depth: number
  theme: string
  imageUrl: string
  isPublic: boolean
  isCodePublic: boolean
  isCommentAllowed: boolean
  /** UUID Janitor des bots reliés. */
  characters: string[]
  entries: LoreEntry[]
  /** Contenu publié, tel que Janitor l'a rendu ; vide avant la première publication. */
  base: string
  /** Empreinte du brouillon côté Janitor : il refuse d'écraser un changement fait ailleurs. */
  draftHash: string
  /** Des changements d'ici attendent Publish. */
  dirty: boolean
}
/** Réglages d'un lorebook : sur Janitor, ils changent tout de suite, sans brouillon. */
export type LorebookSettings = Pick<LorebookDoc, 'title' | 'description' | 'depth' | 'theme' | 'imageUrl'>
/** Nouvelle lecture de Janitor : changed, il a changé ; doc, la version d'ici mise à jour (null si mes changements l'en empêchent). */
export interface LorebookNews { changed: boolean; doc: LorebookDoc | null }
export interface LorebookVersion {
  number: string
  at: string | null
  note: string
  /** Null : Janitor ne le dit pas. */
  published: boolean | null
}
export interface ScriptRef { id: string; name: string }
export interface TextFile { name: string; text: string }
export interface JsonFault { line: number; column: number; message: string }
export interface Persona {
  id: string
  name: string
  appearance: string
  pronouns: string
  avatar: string
  avatarUrl: string | null
}
export type PersonaInput = Pick<Persona, 'name' | 'appearance' | 'avatar'>
/** Piste SoundCloud proposée dans la liste « Music ». */
export interface Track {
  id: string
  name: string
}

/** Analyse automatique du compte. */
export interface SetupState {
  running: boolean
  step: string
  lastRun: string | null
  found: OpId[]
  missing: OpId[]
  message: string
}
export interface EndpointSuggestion {
  op: OpId
  recordId: string
  config: EndpointConfig
  score: number
}
