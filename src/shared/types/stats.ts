export interface TagStat {
  tag: string
  total: number | null
  topChats: number | null
  topTitle: string
  fetchedAt: string
  source: 'janitor' | 'manuel'
}
export interface TrendingNote {
  id: string
  range: '24h' | 'weekly'
  rank: number
  title: string
  tags: string[]
  bioImages: number | null
  tokens: number | null
  chats: number | null
  messageCount?: number | null
  avatarStyle: string
  avatarUrl: string | null
  bioTone: string
  url: string
  source: 'janitor' | 'manuel'
  fetchedAt: string
  /** Début de la description, sans HTML. */
  description: string
  creator: string
}
export type StatRange = '7d' | 'all'
export interface StatValues {
  chats: number | null
  /** Le nombre que Janitor montre sur ses cartes. */
  messageCount: number | null
  newChats: number | null
  pageViews: number | null
  chatRate: number | null
  messagesPerChatter: number | null
  sessionSeconds: number | null
  favorites: number | null
  quickSkips: number | null
}
export interface StatSnapshot extends StatValues {
  id: string
  botId: string
  range: StatRange
  takenAt: string
  source: 'janitor' | 'manuel'
}
