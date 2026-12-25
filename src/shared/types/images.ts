export const SLOTS = [
  'design', 'avatar', 'avatar_white', 'top', 'about', 'scenario', 'custom', 'gallery', 'perso'
] as const
export type SlotId = (typeof SLOTS)[number]
/** Toutes sauf « perso », qui ne sort jamais de l'app. */
export type PublicSlot = Exclude<SlotId, 'perso'>
export const PUBLIC_SLOTS = SLOTS.filter((s): s is PublicSlot => s !== 'perso')
export const QC_KEYS = [
  'noText', 'noBubbles', 'noMasculine', 'solo', 'background', 'expressive'
] as const
export type QcKey = (typeof QC_KEYS)[number]
type QcStatus = 'todo' | 'ok' | 'rejected'
export interface BotImage {
  id: string
  botId: string
  slot: SlotId
  position: number
  file: string
  /** URL jcs:// utilisable par l'interface. */
  src: string
  isPrivate: boolean
  qc: Partial<Record<QcKey, boolean>>
  qcStatus: QcStatus
  mediaUrl: string
  chosen: boolean
  prompt: string
  createdAt: string
  /** Réglages de génération, pour les images du Studio. */
  meta: GenerationMeta
}
interface GenerationMeta {
  checkpoint?: string
  loras?: { name: string; strength: number }[]
  width?: number
  height?: number
  steps?: number
  sampler?: string
  scheduler?: string
  seed?: number
  negative?: string
}
