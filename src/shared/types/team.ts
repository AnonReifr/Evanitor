import type { Bot, FirstMessage } from './bot'

/** Ce qu'un bot partagé échange ; le reste (statut, statistiques, envoi) reste chez son propriétaire. Même liste dans src-tauri/src/team/doc.rs. */
export const SHARED_FIELDS = [
  'title', 'chatName', 'sections', 'personalityRaw', 'scenario', 'exampleDialogs', 'tags', 'customTags', 'nsfw', 'showDefinition', 'allowProxy', 'bio', 'attitude', 'avatarStyle', 'music'
] as const
type SharedMessage = Pick<FirstMessage, 'id' | 'cardTitle' | 'content' | 'isCustom'>
export type SharedDoc = Pick<Bot, (typeof SHARED_FIELDS)[number]> & { messages: SharedMessage[] }
/** rev : numéro de cette version. ack : ma dernière modification qu'elle contient. */
export interface TeamDoc { botId: string; rev: number; ack: number | null; doc: SharedDoc }
/** avatar : la petite image elle-même. field : le champ de la fiche où cette personne écrit. */
export interface TeamPerson { id: number; name: string; avatar: string | null; field: string | null; owner: boolean; me: boolean }
export interface Team {
  botId: string
  role: 'owner' | 'friend'
  /** Nom du propriétaire, chez un ami. */
  owner: string
  status: 'connecting' | 'online' | 'offline' | 'ended'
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
