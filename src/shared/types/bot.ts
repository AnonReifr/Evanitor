import type { RemoteValues } from './writes'

const STATUSES = ['idee', 'fiche', 'images', 'bio', 'pret', 'publie'] as const
export type BotStatus = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<BotStatus, string> = {
  idee: 'Idea',
  fiche: 'Sheet',
  images: 'Images',
  bio: 'Bio',
  pret: 'Ready',
  publie: 'Published'
}

export type Visibility = 'private' | 'public'
type BotSource = 'local' | 'import'
// ───────────── Concepts ─────────────
type ConceptTone = 'humour' | 'angst' | 'slow burn'
interface Concept {
  title: string
  characterName: string
  age: number
  relationship: string
  attitude: string
  action: string
  gimmick: string
  tone: ConceptTone
  look: string
  tags: string[]
  pitch: string
}
// ───────────── Fiche ─────────────
export const SECTION_KEYS = [
  'identity', 'appearance', 'personality', 'quirks', 'likes', 'secrets', 'speech',
  'occupation', 'backstory', 'story', 'intimacy', 'npcs', 'systemnotes', 'rpg'
] as const
export type SectionKey = (typeof SECTION_KEYS)[number]
export type PersonalitySections = Record<SectionKey, string>

export interface FirstMessage {
  id: string
  botId: string
  position: number
  cardTitle: string
  content: string
  isCustom: boolean
  isSelected: boolean
}
// ───────────── Bio ─────────────
export type BioBlock =
  | { id: string; type: 'top' }
  | { id: string; type: 'about'; title: string; body: string }
  | { id: string; type: 'text'; title: string; body: string }
  | { id: string; type: 'quote'; body: string }
  | { id: string; type: 'scenarios'; title: string }
  | { id: string; type: 'gallery'; title: string; columns: 1 | 2 }
  | { id: string; type: 'info'; title: string }
  | { id: string; type: 'discord'; title: string; body: string }
  | { id: string; type: 'divider' }
  | { id: string; type: 'html'; html: string }
export type BioBlockType = BioBlock['type']

export interface BioDoc {
  theme: string
  /** Couleur d'accent propre au bot ; null = celle du thème. */
  accent: string | null
  blocks: BioBlock[]
  /** Si non nul, le HTML a été modifié à la main et remplace les blocs. */
  manualHtml: string | null
}
// ───────────── Scripts ─────────────
type RuleKind = 'lore' | 'phase' | 'once' | 'mood' | 'time' | 'random' | 'combo'
export interface ScriptRule {
  id: string
  kind: RuleKind
  enabled: boolean
  label: string
  keywords: string[]
  from: number | null
  to: number | null
  hourFrom: number | null
  hourTo: number | null
  /** Probabilité en pourcentage (événements aléatoires). */
  chance: number
  target: 'scenario' | 'personality'
  text: string
}
export interface ScriptDoc {
  timezone: 'paris' | 'fixed'
  offsetHours: number
  rules: ScriptRule[]
}
// ───────────── Bot ─────────────
const CHECKLIST_KEYS = [
  'folder', 'uploaded', 'urls', 'created', 'uuid', 'bio', 'script', 'public'
] as const
type ChecklistKey = (typeof CHECKLIST_KEYS)[number]

export interface Bot {
  id: string
  janitorId: string | null
  title: string
  chatName: string
  status: BotStatus
  source: BotSource
  concept: Concept | null
  sections: PersonalitySections
  /** Personality en texte libre (bots importés). Remplace les sections si non nul. */
  personalityRaw: string | null
  scenario: string
  exampleDialogs: string
  tags: string[]
  customTags: string[]
  /** Content rating : true = Limitless, false = Limited. Ce n'est pas un tag. */
  nsfw: boolean
  showDefinition: boolean
  allowProxy: boolean
  visibility: Visibility
  bio: BioDoc
  script: ScriptDoc
  avatarUrl: string | null
  attitude: string
  avatarStyle: string
  /** Identifiant de piste SoundCloud, vide = pas de musique. */
  music: string
  /** Lorebooks à relier (UUID Janitor) ; null = ceux qui le sont déjà sur Janitor. */
  lorebooks: string[] | null
  mediaFolder: string
  mediaFolderId: string | null
  plannedAt: string | null
  publishedAt: string | null
  chats: number | null
  /** Le nombre que montrent les cartes de Janitor. */
  messageCount: number | null
  remoteTokens: number | null
  bioImageCount: number | null
  checklist: Partial<Record<ChecklistKey, boolean>>
  /** Dernières valeurs connues sur Janitor, pour les diffs et la synchronisation. */
  remote: RemoteValues
  folder: string
  createdAt: string
  updatedAt: string
}
export type BotPatch = Partial<Omit<Bot, 'id' | 'source' | 'folder' | 'remote' | 'createdAt' | 'updatedAt'>>
