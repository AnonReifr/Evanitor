import type { Bot, FirstMessage } from './bot'
import type { StudioRead } from './studio'
import type { LorebookDoc } from './janitor'

/** Ce qu'un bot partagé échange ; le reste (statut, statistiques, envoi) reste chez son propriétaire. Même liste dans src-tauri/src/team/doc.rs. */
export const SHARED_FIELDS = [
  'title', 'chatName', 'sections', 'personalityRaw', 'scenario', 'exampleDialogs', 'tags', 'customTags', 'nsfw', 'showDefinition', 'allowProxy', 'bio', 'attitude', 'avatarStyle', 'music'
] as const
type SharedMessage = Pick<FirstMessage, 'id' | 'cardTitle' | 'content' | 'isCustom'>
export type SharedDoc = Pick<Bot, (typeof SHARED_FIELDS)[number]> & { messages: SharedMessage[] }
/** Un lorebook partagé : un ami n'en change que les entrées. Même liste dans src-tauri/src/team/lore.rs. */
export type SharedLore = Pick<LorebookDoc, 'title' | 'description' | 'depth' | 'theme' | 'imageUrl' | 'entries'>
/** Un prompt passé à des amis, avec ses réglages. own : par moi. */
export interface SharedPrompt extends StudioRead { id: string; by: string; at: string; prompt: string; own: boolean }
export interface PromptBoard { id: string; prompts: SharedPrompt[] }

export type TeamKind = 'bot' | 'lorebook' | 'prompts'
/** rev : numéro de cette version. ack : ma dernière modification qu'elle contient. */
export interface TeamDoc<D = SharedDoc | SharedLore> { id: string; rev: number; ack: number | null; doc: D }
/** avatar : la petite image elle-même. field : le champ de la fiche où cette personne écrit. */
export interface TeamPerson { id: number; name: string; avatar: string | null; field: string | null; owner: boolean; me: boolean }
export interface Team {
  id: string
  kind: TeamKind
  role: 'owner' | 'friend'
  /** Nom du propriétaire, chez un ami. */
  owner: string
  /** away : le propriétaire n'est pas là ; ce que j'écris l'attend, chiffré. */
  status: 'connecting' | 'online' | 'away' | 'offline' | 'ended'
  /** Le lien d'invitation. Seulement chez le propriétaire. */
  link: string | null
  people: TeamPerson[]
}

export interface BotCard extends Bot {
  /** Image d'avatar locale, si elle existe. */
  avatarImage: string | null
}

export interface BotVersion {
  id: string
  botId: string
  origin: 'local' | 'remote'
  note: string
  createdAt: string
}
