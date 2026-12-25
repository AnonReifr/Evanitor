import type { QcKey, SlotId, WorkflowInfo } from '@shared/types'

export interface SlotSpec {
  label: string
  goal: number
  width: number
  height: number
  hint: string
  /** Modèle ComfyUI. {look} est remplacé par l'apparence, {hint} par la scène. */
  prompt: string
}
const FACE = 'expressive feminine face, blush, slight pout'
const SOLO = 'solo, 1girl, adult woman, fully clothed'
export const SLOT_SPECS: Record<SlotId, SlotSpec> = {
  design: { label: 'Design variants', goal: 10, width: 832, height: 1216, hint: 'White background, simple design. Pick or mix.', prompt: `${SOLO}, {look}, ${FACE}, full body, character design, simple white background, flat lighting, {hint}` },
  avatar: { label: 'Avatar', goal: 1, width: 896, height: 1152, hint: 'Dark and saturated, close-up, she stares at the viewer. SFW.', prompt: `${SOLO}, {look}, ${FACE}, close-up portrait, looking at viewer, dark saturated colors, dramatic rim light, {hint}` },
  avatar_white: { label: 'Avatar on white', goal: 1, width: 896, height: 1152, hint: 'Flat light, for your Canva edits.', prompt: `${SOLO}, {look}, ${FACE}, close-up portrait, looking at viewer, simple white background, flat lighting, {hint}` },
  top: { label: 'Top image', goal: 1, width: 1216, height: 832, hint: 'Preview in the feed. Different from the avatar.', prompt: `${SOLO}, {look}, ${FACE}, dynamic angle, detailed background, cinematic light, {hint}` },
  about: { label: 'About image 16:9', goal: 1, width: 1344, height: 768, hint: 'Wide format, 16:9.', prompt: `${SOLO}, {look}, ${FACE}, wide shot, detailed environment, {hint}` },
  scenario: { label: 'Scenario cards', goal: 3, width: 1216, height: 832, hint: 'One image per first message, in order.', prompt: `${SOLO}, {look}, ${FACE}, story scene, detailed background, {hint}` },
  custom: { label: 'Custom card', goal: 1, width: 1216, height: 832, hint: 'For the free scenario.', prompt: `${SOLO}, {look}, ${FACE}, inviting gesture, detailed background, {hint}` },
  gallery: { label: 'Gallery', goal: 8, width: 832, height: 1216, hint: 'Eight moments of the story.', prompt: `${SOLO}, {look}, ${FACE}, story moment, detailed background, {hint}` },
  perso: { label: 'Perso folder', goal: 0, width: 832, height: 1216, hint: 'Private: never in the bio, never in a public export. Local import only.', prompt: '' }
}
export const DEFAULT_NEGATIVE = 'text, watermark, speech bubble, male, masculine face, abs, multiple girls, fused bodies, child, underage, nude, lowres, bad hands'

export const QC_LABELS: Record<QcKey, string> = {
  noText: 'No garbled text',
  noBubbles: 'No speech bubbles',
  noMasculine: 'No masculine face, no abs',
  solo: 'One girl only, no merging',
  background: 'Background neither too black nor empty',
  expressive: 'Expressive feminine face'
}

export interface Workflow {
  [node: string]: { class_type: string; inputs: Record<string, unknown> }
}
export interface WorkflowInput {
  prompt: string
  negative: string
  width: number
  height: number
  seed: number
  /** Réglages du Studio ; absents, le workflow garde les siens. */
  steps?: number
  sampler?: string
  scheduler?: string
}

/**
 * Prépare un workflow ComfyUI (format API). Les marqueurs %PROMPT%, %NEGATIVE%, %SEED%,
 * %WIDTH% et %HEIGHT% sont prioritaires ; sinon on suit les liens du premier sampler.
 */
export function prepareWorkflow(json: string, input: WorkflowInput): Workflow {
  return tune(fillWorkflow(json, input), input)
}
function fillWorkflow(json: string, input: WorkflowInput): Workflow {
  let graph: Workflow
  try {
    graph = JSON.parse(json) as Workflow
  } catch {
    throw new Error('The ComfyUI workflow isn’t valid JSON.')
  }
  const nodes = Object.values(graph ?? {})
  if (Array.isArray((graph as { nodes?: unknown }).nodes)) {
    throw new Error('This workflow is in UI format. Export it with “Export (API)” in ComfyUI.')
  }
  if (nodes.length === 0 || nodes.some((n) => !n || typeof n !== 'object' || !n.class_type || !n.inputs)) {
    throw new Error('ComfyUI workflow not recognised: use “Export (API)”.')
  }
  const markers: Record<string, string | number> = {
    '%PROMPT%': input.prompt, '%NEGATIVE%': input.negative, '%SEED%': input.seed, '%WIDTH%': input.width, '%HEIGHT%': input.height
  }
  let found = false
  for (const node of nodes) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string') continue
      if (value in markers) {
        node.inputs[key] = markers[value]
        found = true
      } else if (/%(PROMPT|NEGATIVE)%/.test(value)) {
        node.inputs[key] = value.replace('%PROMPT%', () => input.prompt).replace('%NEGATIVE%', () => input.negative)
        found = true
      }
    }
  }
  if (found) return graph

  const sampler = nodes.find((n) => 'positive' in n.inputs && 'negative' in n.inputs && ('seed' in n.inputs || 'noise_seed' in n.inputs))
  if (!sampler) throw new Error('No sampler found. Add the %PROMPT%, %NEGATIVE% and %SEED% markers to the workflow.')
  const setText = (link: unknown, text: string, depth = 0): boolean => {
    if (!Array.isArray(link) || depth > 6) return false
    const node = graph[String(link[0])]
    if (!node) return false
    if (typeof node.inputs['text'] === 'string') {
      node.inputs['text'] = text
      return true
    }
    // Impact Pack : le texte tapé, et sa version aux jokers remplacés.
    if (typeof node.inputs['wildcard_text'] === 'string') {
      node.inputs['wildcard_text'] = node.inputs['populated_text'] = text
      return true
    }
    return Object.values(node.inputs).some((next) => setText(next, text, depth + 1))
  }
  if (!setText(sampler.inputs['positive'], input.prompt)) throw new Error('Prompt positif introuvable. Ajoute le marqueur %PROMPT%.')
  setText(sampler.inputs['negative'], input.negative)
  sampler.inputs['seed' in sampler.inputs ? 'seed' : 'noise_seed'] = input.seed
  const latent = nodes.find((n) => /Empty.*Latent/i.test(n.class_type) && 'width' in n.inputs)
  // Même reliée à un sélecteur de format, la taille demandée ici l'emporte.
  if (latent) {
    latent.inputs['width'] = input.width
    latent.inputs['height'] = input.height
  }
  return graph
}

/** Steps, sampler et scheduler sur le sampler, seulement là où ce sont des valeurs et non des liens. */
function tune(graph: Workflow, input: WorkflowInput): Workflow {
  const sampler = Object.values(graph).find((n) => 'sampler_name' in n.inputs || 'scheduler' in n.inputs)
  if (!sampler) return graph
  const set = (key: string, value: string | number | undefined): void => {
    if (value === undefined || value === '' || !(key in sampler.inputs) || Array.isArray(sampler.inputs[key])) return
    sampler.inputs[key] = value
  }
  set('steps', input.steps)
  set('sampler_name', input.sampler)
  set('scheduler', input.scheduler)
  return graph
}

/** Ce que le workflow utilise : modèle, VAE, LoRA, sampler. Lecture seule. */
export function workflowInfo(json: string): WorkflowInfo {
  const info: WorkflowInfo = { checkpoint: null, vae: null, loras: [], sampler: null, scheduler: null, steps: null, width: null, height: null }
  let graph: Workflow
  try {
    graph = JSON.parse(json) as Workflow
  } catch {
    return info
  }
  if (!graph || typeof graph !== 'object' || Array.isArray((graph as { nodes?: unknown }).nodes)) return info
  const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  for (const node of Object.values(graph)) {
    if (!node || typeof node !== 'object' || !node.inputs) continue
    const i = node.inputs
    info.checkpoint ??= text(i['ckpt_name']) ?? text(i['unet_name'])
    info.vae ??= text(i['vae_name'])
    if (text(i['lora_name'])) info.loras.push({ name: text(i['lora_name'])!, strength: num(i['strength_model']) ?? num(i['strength']) ?? 1 })
    info.sampler ??= text(i['sampler_name'])
    info.scheduler ??= text(i['scheduler'])
    info.steps ??= 'sampler_name' in i ? num(i['steps']) : null
    if (/Empty.*Latent/i.test(node.class_type ?? '')) {
      info.width ??= num(i['width'])
      info.height ??= num(i['height'])
    }
  }
  return info
}
