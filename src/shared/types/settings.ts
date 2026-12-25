import type { Track } from './janitor'

export interface DiscordLink {
  id: string
  label: string
  url: string
  image: string
  mine: boolean
}
export interface Settings {
  storageDir: string
  comfyUrl: string
  comfyWorkflow: string
  /** ComfyUI répond aussi à mon réseau local, pour le téléphone. */
  comfyLan: boolean
  comfyNegative: string
  slotPrompts: Record<string, string>
  discordLinks: DiscordLink[]
  timezone: string
  autoSync: boolean
  /** Discord montre ce que je fais. */
  discordActivity: boolean
  manualUsername: string
  presetTags: string[]
  tracks: Track[]
  pages: Record<'home' | 'login' | 'myCharacters' | 'create' | 'edit' | 'media' | 'bot' | 'search' | 'lorebooks' | 'script' | 'chats' | 'following', string>
}
export type SecretName = 'pixaiKey' | 'tensorAccessKey'
export type SecretStatus = Record<SecretName, 'absent' | 'chiffré' | 'session'>

export interface MediaImage {
  /** Absent quand l'image vient de la page affichée et non de l'API. */
  id?: string
  url: string
  name: string
  createdAt?: string
}
export interface AppInfo {
  version: string
  /** Version du moteur d’affichage. */
  engine: string
  userData: string
  platform: string
  /** Affichage de secours, au prochain démarrage. */
  compatibility: boolean
}
export type JanitorPage = keyof Settings['pages']
