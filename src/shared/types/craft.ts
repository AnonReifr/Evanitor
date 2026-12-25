import type { BotImage } from './images'

export interface CraftImage { src: string; width: number; height: number }
export interface CraftFont { name: string; src: string }
export interface DesignCard { id: string; name: string; width: number; height: number; updatedAt: string; thumb: string }
export type DetailPart = 'face' | 'eyes' | 'hands'
/** mask : la zone peinte ; elle remplace la détection. strength : 0 ne change rien, 1 redessine tout. */
export interface DetailOptions { parts: DetailPart[]; mask?: string; strength: number; prompt: string }
export type Blend = 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light'
/** x, y : le centre. Tout est en pixels de la création, rotation en degrés, le reste de 0 à 1. */
interface LayerBase {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity: number
  blend: Blend
  hidden: boolean
  locked: boolean
  outline: { color: string; size: number } | null
  /** glow : une lueur tout autour, sans décalage. */
  /** neon : un tube allumé, au cœur presque blanc. Absent des créations d'avant : leur lueur ne change pas. */
  shadow: { color: string; size: number; x: number; y: number; strength: number; neon?: boolean } | null
}
/** De -1 à 1, sauf blur et pixels (en pixels), grain et vignette (de 0 à 1). warmth : la température. */
export interface Adjust { brightness: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number; saturation: number; warmth: number; tint: number; blur: number; pixels: number; grain: number; vignette: number }
export interface ImageLayer extends LayerBase {
  type: 'image'
  image: CraftImage
  /** Ce qui reste visible : opacité du fichier. */
  mask: CraftImage | null
  /** L'image d'avant le détourage, pour y revenir. */
  original: CraftImage | null
  /** Part de l'image montrée. */
  crop: { x: number; y: number; width: number; height: number }
  flip: boolean
  adjust: Adjust
}
export interface TextLayer extends LayerBase {
  type: 'text'
  text: string
  font: string
  size: number
  color: string
  color2: string | null
  bold: boolean
  italic: boolean
  align: 'left' | 'center' | 'right'
  spacing: number
  lineHeight: number
  /** Étire les lettres en hauteur. */
  stretch: number
}
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'frame' | 'fade' | 'dots'
export interface ShapeLayer extends LayerBase {
  type: 'shape'
  shape: ShapeKind
  color: string
  color2: string | null
  /** Épaisseur du trait, arrondi des coins ou pas de la trame, en pixels. */
  thickness: number
  radius: number
}
export type Layer = ImageLayer | TextLayer | ShapeLayer
/** layers : du fond vers le dessus. */
/** sharp : pixels du fichier final pour un point de la création ; absent = 1. Monte quand l'image qui la remplit est agrandie. */
export interface Design { id: string; name: string; width: number; height: number; sharp?: number; background: string | null; botId: string | null; layers: Layer[]; updatedAt: string }

/** Ce que le workflow utilise, lu sans rien envoyer. */
export interface WorkflowInfo {
  /** Mon fichier importé, le dernier lancé dans ComfyUI, ou celui de l'app. */
  source?: 'file' | 'comfyui' | 'built-in'
  checkpoint: string | null
  vae: string | null
  loras: { name: string; strength: number }[]
  sampler: string | null
  scheduler: string | null
  steps: number | null
  width: number | null
  height: number | null
}
export type ImagePatch = Partial<
  Pick<BotImage, 'position' | 'qc' | 'qcStatus' | 'mediaUrl' | 'chosen' | 'slot'>
>
