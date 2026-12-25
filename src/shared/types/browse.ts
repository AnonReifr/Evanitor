export interface BrowseBot {
  id: string
  title: string
  avatarUrl: string | null
  tokens: number | null
  chats: number | null
  messageCount?: number | null
  description: string
  tags: string[]
  creator: string
  creatorId: string
  bioImages: number | null
  /** Piste SoundCloud, vide ou absente s'il n'y en a pas ou si Janitor ne la donne pas ici. */
  music?: string
  /** false : une note écrite à la main, sans page sur Janitor. */
  online: boolean
}
export type BrowseSort = 'trending24' | 'trending' | 'popular' | 'latest' | 'relevance'
export interface BrowseQuery { page: number; sort: BrowseSort; search?: string; tag?: string; creatorId?: string; following?: boolean; favorites?: boolean }
export interface BrowsePage<Item> { items: Item[]; total: number | null; more: boolean }
export interface BrowseDetail extends BrowseBot {
  name: string
  bioHtml: string
  greetings: string[]
  messages: number | null
  allowProxy: boolean
  /** Seulement quand le créateur montre sa définition. */
  definition: { personality: string; scenario: string; examples: string } | null
  /** C'est mon bot : je peux y épingler et supprimer les commentaires. */
  mine: boolean
}
export interface Creator { id: string; name: string; avatarUrl: string | null; followers: number | null; about: string; custom?: CreatorCustom | null; verified?: boolean; bots?: number | null; top?: CreatorBot[] }
/** Un des bots les plus joués d'un créateur, tel que Janitor le donne avec lui. */
export interface CreatorBot { id: string; name: string; avatarUrl: string | null; messages: number | null; chats: number | null }
/** Décoration d'un profil, telle que son créateur l'a écrite. */
export interface CreatorCustom { about: string; css: string; image: string; opacity: number; blur: number; color: string; text: string; effect: string; since: string }
export interface Review {
  id: string
  userId: string
  userName: string
  avatarUrl: string | null
  text: string
  at: string
  likes: number
  liked: boolean
  /** Pouce levé ou baissé sur le bot ; null pour une réponse. */
  positive: boolean | null
  replies: number
  pinned: boolean
  mine: boolean
}
export type ReviewSort = 'likes' | 'latest' | 'oldest'
export interface CommentGif { animatedUrl: string; stillUrl: string | null; width: number; height: number; title: string }
/** name : le bot ou le lorebook dont elle parle, si Janitor le dit. */
export interface JanitorNotice { id: string; title: string; body: string; name: string; at: string; read: boolean; avatarUrl: string | null; url: string }
