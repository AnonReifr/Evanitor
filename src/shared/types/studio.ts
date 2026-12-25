/** Un site d'images, par son API officielle et avec la clé de mon compte. */
export type StudioSite = 'pixai' | 'tensor'
export type StudioEngine = 'comfy' | StudioSite
export type StudioMode = 'text' | 'image' | 'edit' | 'video'
export interface StudioFlow { id: string; name: string; mode: StudioMode; mine: boolean; engine: StudioEngine }
export interface StudioLora { name: string; strength: number; on: boolean }
/** Tout ce que l'interface règle. Aucun nœud : le fichier de correspondance du workflow s'en charge. */
export interface StudioSettings {
  flow: string
  model: string
  loras: StudioLora[]
  /** Une valeur de ComfyUI, comme « 3:4 (Portrait Standard) », ou « custom » avec width et height. */
  format: string
  width: number
  height: number
  /** null : une seed au hasard par image. */
  seed: number | null
  steps: number
  cfg: number
  sampler: string
  scheduler: string
  prompt: string
  /** Mes tags de qualité, ajoutés devant le prompt ; vide s'ils sont coupés. */
  tags: string
  negative: string
  /** Image de départ et force du changement, pour Img2Img. */
  image?: string
  denoise?: number
  more: Record<string, string>
  /** En ligne, un modèle n'a qu'un numéro : ses noms et images suivent les réglages. */
  files?: StudioFile[]
  /** Tensor.Art : le prix par image que j'ai vu avant de cliquer, au plus ; ask : celui qu'on me demande d'accepter. */
  price?: number | null
  ask?: number | null
}
/** Lus dans une image ou un texte : seulement ce qui y est écrit. seconds : durée ; credits : ce que le site a pris ; unknown : ce qui n'a pas été reconnu. */
export type StudioRead = Partial<Omit<StudioSettings, 'seed'>> & { seed?: number; seconds?: number | null; credits?: number | null; unknown?: string[] }
/** best : les réglages que son auteur recommande. */
export interface StudioFile { name: string; title: string; family: string; thumb: string | null; best?: Partial<StudioSettings> }
export interface StudioFormat { value: string; label: string; ratio: string | null; width: number | null; height: number | null }
/** Le plus bas et le plus haut. */
interface StudioLimits { steps: [number, number]; cfg: [number, number] }
/** Un réglage propre à un moteur. */
interface StudioMore { key: string; label: string; value: string; options: string[] }
/** prompt : faux pour un outil qui ne lit que l'image. */
interface StudioAccepts { loras: boolean; negative: boolean; steps: boolean; cfg: boolean; seed: boolean; size: boolean; image: boolean; denoise: boolean; prompt?: boolean }
/** Ce que ComfyUI propose pour un workflow, ou un site. missing : nœuds absents ; absent : fichiers du preset introuvables. */
export interface StudioCatalog {
  flow: string
  name: string
  mode: StudioMode
  missing: string[]
  absent: string[]
  models: StudioFile[]
  loras: StudioFile[]
  samplers: string[]
  schedulers: string[]
  formats: StudioFormat[]
  otherFormats: StudioFormat[]
  more: StudioMore[]
  embeddings: string[]
  accepts: StudioAccepts
  preset: Partial<StudioSettings>
  qualityTags: string
  /** Réglage → valeur → pourquoi l'éviter. */
  warnings: Record<string, Record<string, string>>
  /** PixAI : les qualités de chaque modèle, et ceux qui n'ont pas de prompt négatif. */
  engine?: StudioEngine
  modes?: Record<string, string[]>
  noNegative?: string[]
  /** Ce qui change pour un modèle précis. ratios : les seuls formats qu'il prend ; vide : tous. */
  only?: Record<string, { accepts: StudioAccepts; samplers: string[]; schedulers: string[]; more: StudioMore[]; ratios: string[]; limits?: StudioLimits; family?: string | null }>
  limits?: StudioLimits
  /** La famille des LoRA d'un outil tout prêt, dont le modèle ne la dit pas. */
  family?: string | null
}
/** Une image de la galerie. meta : ses réglages, complets si l'app l'a faite. */
export interface StudioImage {
  id: string
  src: string
  file: string
  folder: string
  groupId: string
  kind: 'image' | 'video'
  width: number | null
  height: number | null
  bytes: number
  at: number
  meta: StudioRead
  /** failed : sortie toute noire. */
  status: 'done' | 'failed'
  perso: boolean
  own: boolean
}
export interface StudioQuery { kind?: 'image' | 'video'; folder?: string; words?: string; perso?: boolean; before?: number }
export interface StudioPage {
  groups: { id: string; at: number; items: StudioImage[] }[]
  next: number | null
  total: number
  folders: { name: string; count: number }[]
  /** Le dossier output de ComfyUI ; null s'il n'est pas sur cet appareil. */
  root: string | null
}
/** Une génération dans la file, ou ses échecs à relancer. position : images devant elle. */
export interface StudioGroup {
  id: string
  engine: StudioEngine
  /** En ligne : pas encore envoyées, donc pas payées. Le reste ne s'annule plus. */
  unsent: number
  settings: StudioSettings
  /** Le personnage qui reçoit aussi ces images. */
  botId: string | null
  count: number
  waiting: number
  failed: number
  running: boolean
  position: number
  secondsLeft?: number | null
  error: string
  detail: string
  createdAt: number
}
export interface StudioState {
  status: 'ready' | 'generating' | 'offline'
  /** Ce que l'app fait avant la première image : réveiller ComfyUI. */
  note: string
  groups: StudioGroup[]
  step: number
  steps: number
  /** Aperçu de l'image en cours, en data:. */
  preview: string | null
  /** status, note, step et preview parlent de ComfyUI ; ceci, des sites. refused : la clé ne marche plus. */
  /** account : PixAI se souvient de mon compte, dans le coffre du système. */
  online: Record<StudioSite, { key: 'none' | 'ok' | 'refused'; note: string; account: boolean }>
  /** La page d'un site, à montrer par-dessus l'app ; null quand elle est fermée. checking : ma clé est vérifiée. asked, filled : une image à y faire, et tout y est écrit sauf « missing ». guest : pas encore connecté là-bas. */
  signIn: { site: StudioSite; checking: boolean; asked: boolean; filled: boolean; guest: boolean; missing: string[] } | null
}
export interface StudioSharing { on: boolean; own: boolean; port: number; url: string | null; network: string | null }
