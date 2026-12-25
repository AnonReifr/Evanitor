/** Règles de Studio → Create : noms, poids, tags, familles et mise en page des images. Rien ici ne touche à l'écran. */
import type { SecretName, StudioCatalog, StudioEngine, StudioFile, StudioFormat, StudioImage, StudioRead, StudioSettings, StudioSite } from '@shared/types'

export const FAMILIES = ['Anima', 'Illustrious', 'NoobAI', 'Pony', 'SDXL', 'SD 1.5', 'Flux', 'Qwen-Image', 'Z-Image', 'Wan'] as const
export const MAX_COUNT = 10
export const EMPTY: StudioSettings = { flow: 'bleh', model: '', loras: [], format: '', width: 0, height: 0, seed: null, steps: 14, cfg: 1, sampler: '', scheduler: '', prompt: '', tags: '', negative: '', more: {} }

/** Les sites où l'app demande mes images avec ma clé. keys : où la créer ; weight : poids le plus faible, le plus fort et celui de départ d'une LoRA ; seeds : la plus grande. */
export const SITES: Record<StudioSite, { name: string; secret: SecretName; keys: string; weight: readonly [number, number, number]; seeds: number; how: string; refused: string; cost: string }> = {
  pixai: {
    name: 'PixAI', secret: 'pixaiKey', keys: 'https://pixai.art/profile/edit/api', weight: [0, 1, 1], seeds: Number.MAX_SAFE_INTEGER, cost: 'Each image uses your PixAI credits.',
    how: 'Create an API key on PixAI, copy it, then paste it here. PixAI gives keys to paying members only, and each image uses your PixAI credits.',
    refused: 'It was deleted, or your membership ended. Create a new one on PixAI, copy it, then paste it here.'
  },
  tensor: {
    name: 'Tensor.Art', secret: 'tensorAccessKey', keys: 'https://tensor.art/settings/access-key', weight: [-2, 2, 0.8], seeds: 2 ** 32 - 1, cost: 'Each image uses the credits of your Tensor.Art account.',
    how: 'Sign in with your Tensor.Art account and create an access key on the page that opens. Images use your account’s credits, and you see the price before each one.',
    refused: 'It was deleted, or it expired. Create a new one on Tensor.Art.'
  }
}
/** Un site se choisit comme un workflow ; « tensor-image » est un autre mode du même. */
export const engineOf = (flow: string | undefined): StudioEngine => (flow?.startsWith('pixai') ? 'pixai' : flow?.startsWith('tensor') ? 'tensor' : 'comfy')
export const siteOf = (engine: StudioEngine | undefined): StudioSite | undefined => (engine === 'pixai' || engine === 'tensor' ? engine : undefined)
export const ENGINES: readonly (readonly [StudioEngine, string])[] = [['comfy', 'ComfyUI'], ['pixai', 'PixAI'], ['tensor', 'Tensor.Art']]
export const engineName = (engine: StudioEngine): string => ENGINES.find(([id]) => id === engine)![1]

// ───────────── Noms de fichiers ─────────────
const plain = (name: string): string => name.split(/[/\\]/).at(-1)!.replace(/\.(safetensors|ckpt|pt|gguf)$/i, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Le même fichier sous un autre nom ; un seul candidat proche, sinon mieux vaut le dire absent. */
export function findFile(name: string, files: readonly StudioFile[]): StudioFile | undefined {
  const wanted = plain(name)
  if (!wanted) return undefined
  const same = files.find((f) => f.name === name) ?? files.find((f) => plain(f.name) === wanted)
  if (same) return same
  const near = files.filter((f) => { const p = plain(f.name); return wanted.length >= 5 && (p.startsWith(wanted) || (p.length >= 5 && wanted.startsWith(p))) })
  return near.length === 1 ? near[0] : undefined
}
export const titleOf = (name: string): string => name.split(/[/\\]/).at(-1)!.replace(/\.(safetensors|ckpt|pt|gguf)$/i, '').replaceAll('_', ' ')
/** Le nom d'un modèle ou d'une LoRA, même en ligne où il n'a qu'un numéro. */
export const nameOf = (s: { files?: StudioFile[] }, name: string): string => s.files?.find((f) => f.name === name)?.title ?? titleOf(name)
export const initials = (title: string): string => (title.match(/[\p{L}\p{N}]+/gu) ?? ['?']).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')
/** Illustrious et NoobAI partagent leurs LoRA ; le reste, non. */
const KIN: Record<string, string> = { NoobAI: 'Illustrious' }
/** Vrai si une LoRA semble faite pour une autre famille. Une famille inconnue n'accuse personne. */
export const clash = (lora: string | undefined, model: string | undefined): boolean => Boolean(lora && model && lora !== 'Unknown' && model !== 'Unknown' && (KIN[lora] ?? lora) !== (KIN[model] ?? model))

// ───────────── Prompt ─────────────
const spaced = (text: string): string => text.toLowerCase().replace(/[\s,]+/g, ' ').trim()
/** Sépare mes tags de qualité du reste. Un autre début reste dans le prompt : l'image doit sortir pareille. */
export function splitTags(prompt: string, tags: string): { prompt: string; tagged: boolean } {
  const mine = spaced(tags)
  if (!mine || !spaced(prompt).startsWith(mine)) return { prompt, tagged: false }
  // Avance dans le texte d'origine jusqu'à la fin de mes tags, mot à mot.
  let left = mine.split(' ').length, at = 0
  for (const word of prompt.matchAll(/[^\s,]+/g)) {
    at = word.index + word[0].length
    if (--left === 0) break
  }
  return { prompt: prompt.slice(at).replace(/^[\s,]+/, ''), tagged: true }
}
/** Le mot, ou le groupe entre parenthèses, sous le curseur. */
function around(text: string, start: number, end: number): [number, number] {
  if (start !== end) {
    while (start < end && /\s/.test(text[start]!)) start++
    while (end > start && /[\s,]/.test(text[end - 1]!)) end--
    return [start, end]
  }
  const open = text.lastIndexOf('(', start - 1), close = text.indexOf(')', start)
  if (open >= 0 && close >= 0 && !text.slice(open + 1, start).includes(')') && !text.slice(start, close).includes('(')) return [open, close + 1]
  let a = start, b = start
  while (a > 0 && !/[\n,()]/.test(text[a - 1]!)) a--
  while (b < text.length && !/[\n,()]/.test(text[b]!)) b++
  while (a < b && /\s/.test(text[a]!)) a++
  while (b > a && /\s/.test(text[b - 1]!)) b--
  return [a, b]
}
/** Ctrl+↑ et Ctrl+↓ : « mot » → « (mot:1.1) ». Jamais sous 0.1 : un poids négatif casse mes images. */
export function reweigh(text: string, start: number, end: number, by: number): { text: string; start: number; end: number } {
  let [a, b] = around(text, start, end)
  // La sélection est déjà dans des parenthèses avec un poids : c'est lui qui change.
  const after = /^:(\d*\.?\d+)\)/.exec(text.slice(b))
  if (text[a - 1] === '(' && after) { a--; b += after[0].length }
  const chosen = text.slice(a, b)
  if (!chosen.trim()) return { text, start, end }
  const known = /^\(([\s\S]*):(\d*\.?\d+)\)$/.exec(chosen), bare = /^\(([^()]*)\)$/.exec(chosen)
  const words = known?.[1] ?? bare?.[1] ?? chosen, from = known ? Number(known[2]) : bare ? 1.1 : 1
  const weight = Math.round(Math.min(2, Math.max(0.1, from + by)) * 100) / 100
  const next = weight === 1 ? words : `(${words}:${weight})`
  return { text: text.slice(0, a) + next + text.slice(b), start: a, end: a + next.length }
}
/** Ce que je tape après « < », pour proposer mes LoRA. */
export function loraQuery(text: string, caret: number): { from: number; words: string } | null {
  const from = text.lastIndexOf('<', caret - 1)
  if (from < 0) return null
  const words = text.slice(from + 1, caret)
  return /[>\n,]/.test(words) || words.length > 60 ? null : { from, words: words.replace(/^lora:/i, '') }
}
export const matches = (title: string, words: string): boolean => words.toLowerCase().split(/\s+/).every((w) => title.toLowerCase().includes(w))

// ───────────── Réglages ─────────────
const allFormats = (c: StudioCatalog): StudioFormat[] => [...c.formats, ...c.otherFormats]
/** Le format le plus proche d'une taille : en ligne, aucune taille n'est libre. */
export function nearest(c: StudioCatalog, width: number, height: number): StudioFormat | undefined {
  // Un portrait reste vertical, même si le carré est un peu plus proche.
  const far = (f: StudioFormat): number => { const shape = Math.log((f.width ?? 1) / (f.height ?? 1)), wanted = Math.log(width / height); return Math.abs(shape - wanted) + (Math.sign(shape) === Math.sign(wanted) ? 0 : 0.2) }
  return width > 0 && height > 0 ? allFormats(c).sort((a, b) => far(a) - far(b))[0] : undefined
}
/** Le preset d'un workflow, avec le prompt et les tags que j'ai déjà. */
export function fromPreset(c: StudioCatalog, now: Partial<StudioSettings> = {}): StudioSettings {
  const p = c.preset, format = allFormats(c).find((f) => f.value === p.format) ?? c.formats[0]
  return {
    ...EMPTY, sampler: c.samplers[0] ?? '', scheduler: c.schedulers[0] ?? '', model: c.models[0]?.name ?? '', ...p, flow: c.flow,
    loras: (p.loras ?? []).filter((l) => c.loras.some((f) => f.name === l.name)),
    format: p.format === 'custom' ? 'custom' : format?.value ?? 'custom', width: p.width ?? format?.width ?? 1024, height: p.height ?? format?.height ?? 1024,
    seed: null, prompt: now.prompt ?? '', tags: now.tags ?? '', negative: p.negative || now.negative || '', image: now.image, more: {}
  }
}
/** Le même catalogue, vu par un modèle : en ligne, chacun a ses propres réglages. */
export function forModel(c: StudioCatalog, model: string): StudioCatalog {
  const own = c.only?.[model]
  if (!own) return c
  const all = allFormats(c).filter((f) => !own.ratios.length || own.ratios.includes(f.value))
  return { ...c, accepts: own.accepts, samplers: own.samplers, schedulers: own.schedulers, more: own.more, limits: own.limits, family: own.family, formats: all.slice(0, 3), otherFormats: all.slice(3) }
}
/** Comme fit, avec ce que prend le modèle de ces réglages. Un modèle qui en remplace un autre vient avec ses réglages, sans les LoRA de l'ancien. */
export function fitted(c: StudioCatalog, s: StudioSettings): StudioSettings {
  const mine = findFile(s.model, c.models), file = mine ?? c.models.find((f) => f.name === c.preset.model), own = forModel(c, file?.name ?? '')
  if (!c.only) return fit(own, s)
  const over = own.limits && (s.cfg > own.limits.cfg[1] || s.steps > own.limits.steps[1])
  return fit(own, { ...s, ...(mine && !over ? {} : file?.best), ...(mine ? {} : { loras: [] }) })
}
/** MiniMax H3 choisit lui-même ses étapes en 1080p et dans ses modes rapides. */
export const stepsFree = (s: StudioSettings): boolean => s.model !== 'minimax_h3' || ((s.more.mode ?? 'NORMAL') === 'NORMAL' && s.more.resolution !== '1080p')
export const creditsText = (n: number): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} credit${n === 1 ? '' : 's'}`
/** Garde ce que ComfyUI connaît encore ; le reste revient au preset. */
export function fit(c: StudioCatalog, s: StudioSettings): StudioSettings {
  // Jamais réglé encore : le preset entier, avec ses LoRA.
  if (!s.format) return fromPreset(c, s)
  const base = fromPreset(c, s), known = (list: string[], v: string, other: string): string => (list.includes(v) ? v : other)
  const format = allFormats(c).find((f) => f.value === s.format) ?? (siteOf(c.engine) ? nearest(c, s.width, s.height) : undefined)
  return {
    ...base, ...s, flow: c.flow,
    model: findFile(s.model, c.models)?.name ?? base.model,
    sampler: known(c.samplers, s.sampler, base.sampler), scheduler: known(c.schedulers, s.scheduler, base.scheduler),
    ...(format ? { format: format.value, width: format.width ?? s.width, height: format.height ?? s.height } : s.format === 'custom' && s.width && s.height ? {} : { format: base.format, width: base.width, height: base.height }),
    denoise: s.denoise ?? base.denoise
  }
}
/** Remet des réglages lus dans une image ou un texte. Rend aussi, en clair, ce qui n'a pas pu l'être. */
export function reuse(c: StudioCatalog, now: StudioSettings, read: StudioRead, tags: string): { next: StudioSettings; tagged: boolean; lost: string[] } {
  const site = siteOf(c.engine), where = site ? `on ${SITES[site].name}` : 'in ComfyUI', lost = [...(read.unknown ?? [])], next: StudioSettings = { ...now }
  // L'app sépare les tags ; ailleurs ils sont au début du prompt.
  const whole = read.tags ? `${read.tags},\n${read.prompt ?? ''}` : read.prompt ?? ''
  const split = splitTags(whole, tags)
  if (whole.trim()) next.prompt = split.prompt
  if (read.negative !== undefined) next.negative = read.negative
  if (read.model) {
    const found = findFile(read.model, c.models)
    if (found) next.model = found.name
    else lost.push(`Model: ${nameOf(read, read.model)} isn’t ${where}`)
  }
  if (read.loras && (read.loras.length || read.model)) {
    next.loras = read.loras.flatMap((l) => {
      const found = findFile(l.name, c.loras)
      if (!found) lost.push(`LoRA: ${nameOf(read, l.name)} isn’t ${where}`)
      return found ? [{ ...l, name: found.name }] : []
    })
  }
  const named = allFormats(c).find((f) => f.value === read.format) ?? allFormats(c).find((f) => read.width && f.width === read.width && f.height === read.height) ?? (site && read.width && read.height ? nearest(c, read.width, read.height) : undefined)
  if (named) Object.assign(next, { format: named.value, width: named.width ?? next.width, height: named.height ?? next.height })
  else if (read.width && read.height) Object.assign(next, { format: 'custom', width: read.width, height: read.height })
  if (typeof read.seed === 'number') next.seed = read.seed
  if (typeof read.steps === 'number') next.steps = read.steps
  if (typeof read.cfg === 'number') next.cfg = read.cfg
  if (read.denoise !== undefined) next.denoise = read.denoise
  for (const [key, list] of [['sampler', c.samplers], ['scheduler', c.schedulers]] as const) {
    const value = read[key]
    // Un site ne règle pas tout : ce qu'il n'a pas n'est pas perdu.
    if (!value || (site && !list.length)) continue
    if (list.includes(value)) next[key] = value
    else lost.push(`${key === 'sampler' ? 'Sampler' : 'Scheduler'}: ${value} isn’t ${where}`)
  }
  if (read.more) next.more = { ...next.more, ...read.more }
  if (read.image) next.image = read.image
  return { next, tagged: whole.trim() ? split.tagged : true, lost }
}

// ───────────── Temps et mise en page ─────────────
export const lasts = (seconds: number): string => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')} s`)
export interface Row { images: StudioImage[]; height: number }
/** Largeur pour une hauteur de 1. Inconnue : un portrait. */
export const ratio = (i: StudioImage): number => (i.width && i.height ? Math.min(2.6, Math.max(0.4, i.width / i.height)) : i.kind === 'video' ? 16 / 9 : 0.75)
/** Des rangées pleines, chaque image entière : la hauteur s'ajuste, rien n'est coupé. */
export function rowsOf(images: readonly StudioImage[], width: number, target: number, gap: number): Row[] {
  const out: Row[] = []
  let line: StudioImage[] = [], sum = 0
  const close = (full: boolean): void => {
    if (!line.length) return
    const fits = (width - gap * (line.length - 1)) / sum
    out.push({ images: line, height: Math.floor(full ? fits : Math.min(target, fits)) })
    line = []
    sum = 0
  }
  for (const image of images) {
    line.push(image)
    sum += ratio(image)
    if ((width - gap * (line.length - 1)) / sum <= target) close(true)
  }
  close(false)
  return out
}
