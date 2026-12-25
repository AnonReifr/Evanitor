import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useInfiniteQuery, useQuery, type UseInfiniteQueryResult, type InfiniteData } from '@tanstack/react-query'
import type { PromptBoard, SharedPrompt, SlotId, StudioCatalog, StudioEngine, StudioFile, StudioFlow, StudioGroup, StudioImage, StudioLora, StudioPage, StudioRead, StudioSettings, StudioSite, StudioState } from '@shared/types'
import { EMPTY, engineOf, fitted, forModel, fromPreset, reuse, SITES, siteOf, titleOf } from '@rules/create'
import { MOBILE, WINDOWS } from '@/platform'
import { api, onEvent } from '@/platform/api'
import { attempt, offerUndo, queryClient, refresh, useLive } from '@/lib/state'
import { teamOf } from '@/lib/team'
import { useShared } from '@/components/Together'
import { toast } from 'sonner'

export interface Preset { name: string; settings: StudioSettings; tags: string; tagsOn: boolean }
interface Desk {
  settings: StudioSettings
  /** null : ceux du workflow. */
  tags: string | null
  tagsOn: boolean
}
interface Known { models: StudioFile[]; loras: StudioFile[] }
interface CreateState extends Desk {
  /** Les réglages des autres moteurs, intacts jusqu'à mon retour. */
  aside: Partial<Record<StudioEngine, Desk>>
  /** Edit et Video ont leurs propres modèles : chaque mode garde le sien et ses LoRA jusqu'à mon retour. */
  modes: Record<string, Partial<StudioSettings>>
  /** Modèles et LoRA de chaque site déjà choisis ou en favoris : leurs noms ne sont pas dans une liste fixe. */
  online: Partial<Record<StudioSite, Known>>
  count: number
  view: 'list' | 'grid'
  kind: '' | 'image' | 'video'
  words: string
  folder: string
  perso: boolean
  presets: Preset[]
  favorites: string[]
  recents: string[]
  /** Prompts d'avant, pour Undo. */
  past: string[]
}
export const useCreate = create<CreateState>()(persist((): CreateState => ({
  // Un téléphone neuf n'a pas de ComfyUI à lui.
  settings: { ...EMPTY, flow: MOBILE ? 'pixai' : EMPTY.flow }, tags: null, tagsOn: true, aside: {}, modes: {}, online: {}, count: 1, view: 'list', kind: '', words: '', folder: '', perso: false, presets: [], favorites: [], recents: [], past: []
}), { name: 'jcs.create', partialize: ({ words: _w, folder: _f, perso: _p, ...kept }) => kept,
  // Un moteur retiré de l'app (Yodayo) : son nom n'est pas un workflow de ComfyUI, le preset revient avec mon prompt. L'ancienne page de Tensor.Art devient son API.
  merge: (kept, first) => {
    const s = { ...first, ...kept as Partial<CreateState> }, now = (x: StudioSettings): StudioSettings => (x.flow === 'tensor-site' ? { ...EMPTY, flow: 'tensor', prompt: x.prompt, negative: x.negative } : x)
    if (s.settings.flow === 'yodayo') return { ...s, settings: { ...first.settings, prompt: s.settings.prompt } }
    return { ...s, settings: now(s.settings), presets: s.presets.filter((p) => p.settings.flow !== 'tensor-site'), aside: s.aside.tensor ? { ...s.aside, tensor: { ...s.aside.tensor, settings: now(s.aside.tensor.settings) } } : s.aside }
  } }))
const get = useCreate.getState
const put = (part: Partial<CreateState> | ((s: CreateState) => Partial<CreateState>)): void => { useCreate.setState(part) }
export const set = (part: Partial<StudioSettings>): void => put((s) => ({ settings: { ...s.settings, ...part } }))

// ───────────── Ce que le moteur propose ─────────────
export const useEngine = (): StudioEngine => useCreate((s) => engineOf(s.settings.flow))
const joined = (a: StudioFile[], b: StudioFile[]): StudioFile[] => [...a, ...b.filter((f) => a.every((x) => x.name !== f.name))]
const NOBODY: Known = { models: [], loras: [] }
/** Le catalogue d'un site, avec ce que j'y ai déjà choisi. Edit et Video n'ont que leurs propres outils. */
const whole = (c: StudioCatalog, online = get().online): StudioCatalog => { const site = siteOf(c.engine), mine = site && online[site]; return mine ? { ...c, models: c.mode === 'text' || c.mode === 'image' ? joined(c.models, mine.models) : c.models, loras: joined(c.loras, mine.loras) } : c }
/** Retient un modèle ou une LoRA trouvé là-bas ; un outil du site est déjà dans sa liste. */
export const meet = (site: StudioSite, what: 'model' | 'lora', found: StudioFile[]): void => put((s) => { const files = found.filter((f) => /^\d+$/.test(f.name)); const mine = s.online[site] ?? NOBODY; return { online: { ...s.online, [site]: what === 'model' ? { ...mine, models: joined(files, mine.models) } : { ...mine, loras: joined(files, mine.loras) } } } })
const KEPT = 'jcs.create.catalog.'
const kept = (flow: string): StudioCatalog | undefined => { try { return JSON.parse(localStorage.getItem(KEPT + flow) ?? 'null') ?? undefined } catch { return undefined } }
/** ComfyUI fermé : la dernière liste connue reste, et mon prompt avec. */
export function useCatalog(): { catalog: StudioCatalog | undefined; fresh: boolean; error: string } {
  const flow = useCreate((s) => s.settings.flow), model = useCreate((s) => s.settings.model), online = useCreate((s) => s.online)
  const q = useQuery({ queryKey: ['studioCatalog', flow], queryFn: () => api.studio.catalog(flow), retry: false, staleTime: 30_000 })
  useEffect(() => {
    if (!q.data) return
    localStorage.setItem(KEPT + flow, JSON.stringify(q.data))
    put((s) => (s.settings.flow === q.data.flow ? { settings: fitted(whole(q.data), s.settings) } : s))
  }, [q.data, flow])
  const catalog = useMemo(() => { const c = q.data ?? kept(flow); return c && forModel(whole(c, online), model) }, [q.data, flow, online, model])
  return { catalog, fresh: Boolean(q.data), error: q.error?.message ?? '' }
}
const catalogNow = (): StudioCatalog | undefined => { const c = queryClient.getQueryData<StudioCatalog>(['studioCatalog', get().settings.flow]) ?? kept(get().settings.flow); return c && whole(c) }
export const useFlows = (): StudioFlow[] => useQuery({ queryKey: ['studioFlows'], queryFn: () => api.studio.flows() }).data ?? []
export const tagsOf = (c: StudioCatalog | undefined, own: string | null): string => own ?? c?.qualityTags ?? ''

// ───────────── État du moteur ─────────────
/** La page d'un site s'ouvre dans l'app sous Linux ; ailleurs, dans mon navigateur. */
export const HERE = !MOBILE && !WINDOWS
/** PixAI sans clé : mes images se font sur sa page, dans l'app. */
export const byPage = (state: StudioState, site: StudioSite | undefined): boolean => HERE && site === 'pixai' && state.online.pixai.key === 'none'
const QUIET: StudioState = { status: 'ready', note: '', groups: [], step: 0, steps: 0, preview: null, online: { pixai: { key: 'ok', note: '', account: false }, tensor: { key: 'ok', note: '', account: false } }, signIn: null }
export const useLiveState = create<{ state: StudioState; known: boolean }>(() => ({ state: QUIET, known: false }))
export const heard = (state: StudioState): void => {
  // De retour : ses listes ont pu changer.
  if (state.status !== 'offline' && useLiveState.getState().state.status === 'offline') refresh('studioCatalog')
  // Une clé toute neuve ouvre ce que le site propose.
  const old = useLiveState.getState().state.online
  if ((state.online.tensor.key === 'ok' && old.tensor.key !== 'ok') || (state.online.pixai.key === 'none') !== (old.pixai.key === 'none')) refresh('studioCatalog', 'studioPrice', 'secrets')
  // Un prix a changé : celui à l'écran est à relire.
  const asks = (s: StudioState): number => s.groups.filter((g) => typeof g.settings.ask === 'number').length
  if (asks(state) > asks(useLiveState.getState().state)) refresh('studioPrice')
  useLiveState.setState({ state, known: true })
}
export function useComfy(): StudioState {
  useEffect(() => onEvent('studio', heard), [])
  // Avec un site, inutile de chercher ComfyUI.
  const engine = useEngine()
  useLive(() => (engine === 'comfy' ? api.studio.check() : api.studio.state()).then(heard), 10_000, true, engine)
  return useLiveState((s) => s.state)
}
export const wake = (): Promise<unknown> => attempt(() => api.studio.wake()).then((s) => { if (s) { heard(s); refresh('studioCatalog') } })

// ───────────── Réglages ─────────────
/** Passe d'un moteur à l'autre : chacun garde ses réglages, mon prompt me suit. Seulement quand je le demande. */
const moved = (s: CreateState, engine: StudioEngine): Desk & Pick<CreateState, 'aside'> => {
  const { settings, tags, tagsOn, aside } = s, from = engineOf(settings.flow)
  if (from === engine) return { settings, tags, tagsOn, aside }
  const other = aside[engine] ?? { settings: { ...EMPTY, flow: engine === 'comfy' ? EMPTY.flow : engine }, tags: null, tagsOn: true }
  return { ...other, settings: { ...other.settings, prompt: settings.prompt }, aside: { ...aside, [from]: { settings, tags, tagsOn } } }
}
export function pickEngine(engine: StudioEngine): void {
  put((s) => moved(s, engine))
  const c = catalogNow()
  if (c) put((s) => ({ settings: fitted(c, s.settings) }))
}
/** Un modèle arrive avec les réglages que son auteur recommande ; ce qu'il ne prend pas revient au sien. */
export function pickModel(file: StudioFile): void {
  const site = siteOf(engineOf(get().settings.flow))
  if (site) meet(site, 'model', [file])
  used([file.name])
  const c = catalogNow()
  put((s) => { const next = { ...s.settings, ...file.best, model: file.name }; return { settings: c && site ? fitted(c, next) : next } })
}
/** Les modes de Tensor.Art qui partagent leurs modèles : Text2Img et Img2Img ; Edit et Video ont chacun les leurs. */
const bench = (flow: string): string => (/^tensor-(edit|video)$/.test(flow) ? flow : engineOf(flow))
/** Change de workflow en gardant ce qui y existe aussi. */
export async function pickFlow(flow: string, part: Partial<StudioSettings> = {}): Promise<StudioCatalog | undefined> {
  const c = await queryClient.fetchQuery({ queryKey: ['studioCatalog', flow], queryFn: () => api.studio.catalog(flow), staleTime: 30_000 }).catch(() => kept(flow))
  if (!c) {
    toast.error('Start ComfyUI, then retry.')
    return undefined
  }
  put((s) => {
    const desk = moved(s, engineOf(flow)), from = desk.settings, [left, next] = [bench(from.flow), bench(flow)]
    if (left === next) return { ...desk, settings: fitted(whole(c), { ...from, ...part, flow }) }
    const { model, loras, steps, cfg, sampler, scheduler, more, format, width, height } = from
    return { ...desk, modes: { ...s.modes, [left]: { model, loras, steps, cfg, sampler, scheduler, more, format, width, height } }, settings: fitted(whole(c), { ...from, ...s.modes[next], ...part, flow }) }
  })
  return whole(c)
}
const back = (message: string, before: Desk & Pick<CreateState, 'aside'>): void => offerUndo(message, () => put(before))
const now = (): Desk & Pick<CreateState, 'aside'> => { const { settings, tags, tagsOn, aside } = get(); return { settings, tags, tagsOn, aside } }
/** Le preset du workflow ; mon prompt reste. */
export async function startOver(flow = get().settings.flow, message = 'Settings reset.'): Promise<void> {
  const before = now(), c = await pickFlow(flow)
  if (!c) return
  put((s) => ({ settings: fromPreset(forModel(c, c.preset.model ?? ''), s.settings), tags: null, tagsOn: true }))
  back(message, before)
}
export async function applyPreset(p: Preset): Promise<void> {
  const before = now(), c = await pickFlow(p.settings.flow)
  if (!c) return
  put((s) => ({ settings: fitted(c, { ...p.settings, prompt: p.settings.prompt || s.settings.prompt }), tags: p.tags, tagsOn: p.tagsOn }))
  back(`“${p.name}” is on.`, before)
}
export const savePreset = (name: string): void => {
  const { settings, tags, tagsOn, presets } = get(), one: Preset = { name, settings: { ...settings, image: undefined }, tags: tagsOf(catalogNow(), tags), tagsOn }
  put({ presets: [...presets.filter((p) => p.name !== name), one] })
  toast.success(`“${name}” saved.`)
}
export function removePreset(name: string): void {
  const before = get().presets
  put({ presets: before.filter((p) => p.name !== name) })
  offerUndo(`“${name}” deleted.`, () => put({ presets: before }))
}
/** Remet tout ce que dit une image ou un texte, et rend ce qui n'a pas été reconnu. */
export async function bring(read: StudioRead, message: string): Promise<string[]> {
  const before = now()
  // Son workflow n'est peut-être plus là : celui en cours fait alors l'affaire.
  if (read.flow && read.flow !== get().settings.flow && (queryClient.getQueryData<StudioFlow[]>(['studioFlows']) ?? []).some((f) => f.id === read.flow)) await pickFlow(read.flow)
  const site = siteOf(engineOf(read.flow))
  if (site && read.files) {
    const lora = (f: StudioFile): boolean => Boolean(read.loras?.some((l) => l.name === f.name))
    meet(site, 'model', read.files.filter((f) => !lora(f)))
    meet(site, 'lora', read.files.filter(lora))
  }
  const c = catalogNow()
  if (!c) {
    toast.error('Start ComfyUI, then retry.')
    return []
  }
  const { next, tagged, lost } = reuse(c, get().settings, read, tagsOf(c, get().tags))
  remember()
  put({ settings: site ? fitted(c, next) : next, tagsOn: tagged })
  back(lost.length ? `${message} Not brought back: ${lost.join('; ')}.` : message, before)
  return lost
}
export const reuseImage = (i: StudioImage): Promise<string[]> => bring(i.meta, i.own ? 'Settings are back.' : i.meta.model ? 'Settings are back.' : i.meta.prompt ? 'Settings are back. This image doesn’t name its model or LoRAs: yours are kept.' : 'This image carries no settings.')
export async function toImg2Img(i: StudioImage): Promise<void> {
  const flows = queryClient.getQueryData<StudioFlow[]>(['studioFlows']) ?? [], now_ = flows.find((f) => f.id === get().settings.flow)
  const flow = now_?.mode === 'image' ? now_ : flows.find((f) => f.mode === 'image' && f.engine === now_?.engine) ?? flows.find((f) => f.mode === 'image')
  if (!flow) return
  if (i.meta.prompt) await bring({ ...i.meta, flow: flow.id, seed: undefined }, 'Ready for Img2Img.')
  await pickFlow(flow.id, { image: i.src, seed: null })
}

// ───────────── Prompts partagés ─────────────
const boards = (): Promise<PromptBoard[]> => queryClient.fetchQuery({ queryKey: ['prompts'], queryFn: () => api.prompts.list() })
export const useBoards = (): PromptBoard[] => useQuery({ queryKey: ['prompts'], queryFn: () => api.prompts.list() }).data ?? []
/** Un prompt rejoint le groupe montré en dernier ; le premier crée le mien. L'image de départ et les prix restent ici. */
export async function sharePrompt(read: StudioRead): Promise<void> {
  const { image: _i, price: _p, ask: _a, seconds: _s, credits: _c, unknown: _u, ...clean } = read
  const done = await attempt(async () => {
    const all = await boards(), last = useShared.getState().board
    const board = all.some((b) => b.id === last && teamOf(b.id)?.status !== 'ended') ? last : await api.prompts.mine()
    await api.prompts.add(board, clean)
    return board
  })
  if (!done) return
  useShared.setState({ board: done })
  refresh('prompts')
  toast.success(teamOf(done) ? 'Prompt shared.' : 'Prompt added. Invite a friend to share it.')
}
/** Reprend un prompt partagé. Sans ComfyUI, ses mots viennent déjà ; ses réglages demandent de connaître mes modèles. */
export async function takePrompt(p: SharedPrompt): Promise<void> {
  if (catalogNow()) return void await bring(p, p.own ? 'Your prompt is back.' : `${p.by}’s prompt is in.`)
  change(p.prompt)
  toast('The words are in. For the settings too, start ComfyUI and click it again.')
}
/** Ce qui est à l'écran, avec ses réglages. */
export function shareMine(): Promise<void> {
  const { settings, tags, tagsOn } = get(), c = catalogNow(), { seed, ...rest } = named({ ...settings, tags: tagsOn ? tagsOf(c, tags) : '' }, c)
  return sharePrompt(seed === null ? rest : { ...rest, seed })
}

// ───────────── LoRA ─────────────
export const patchLora = (at: number, part: Partial<StudioLora>): void => set({ loras: get().settings.loras.map((l, i) => (i === at ? { ...l, ...part } : l)) })
export function removeLora(at: number): void {
  const before = get().settings.loras
  set({ loras: before.filter((_, i) => i !== at) })
  offerUndo(`${catalogNow()?.loras.find((f) => f.name === before[at]!.name)?.title ?? titleOf(before[at]!.name)} removed.`, () => set({ loras: before }))
}
export function addLoras(names: string[]): void {
  const have = get().settings.loras, site = siteOf(engineOf(get().settings.flow)), strength = site ? SITES[site].weight[2] : 1
  set({ loras: [...have, ...names.filter((n) => have.every((l) => l.name !== n)).map((name): StudioLora => ({ name, strength, on: true }))] })
  used(names)
}
const used = (names: string[]): void => put((s) => ({ recents: [...names, ...s.recents.filter((r) => !names.includes(r))].slice(0, 12) }))
export const star = (name: string): void => put((s) => ({ favorites: s.favorites.includes(name) ? s.favorites.filter((f) => f !== name) : [...s.favorites, name] }))

// ───────────── Prompt ─────────────
let typed = 0
function remember(): void {
  const { prompt } = get().settings
  put((s) => (s.past.at(-1) === prompt ? s : { past: [...s.past, prompt].slice(-60) }))
}
/** Une pause dans la frappe fait une étape d'Undo. */
export function write(prompt: string): void {
  if (Date.now() - typed > 900) remember()
  typed = Date.now()
  set({ prompt })
}
export function change(prompt: string): void {
  remember()
  typed = 0
  set({ prompt })
}
export function undoPrompt(): void {
  const { past, settings } = get(), left = [...past]
  while (left.length && left.at(-1) === settings.prompt) left.pop()
  const prompt = left.pop()
  if (prompt === undefined) return
  typed = 0
  put({ past: left, settings: { ...settings, prompt } })
}

// ───────────── Générer ─────────────
/** Les noms de ce que j'utilise en ligne partent avec les réglages : l'image s'en souvient. */
const named = (s: StudioSettings, c: StudioCatalog | undefined): StudioSettings => (c && siteOf(c.engine) ? { ...s, files: [c.models.find((f) => f.name === s.model), ...s.loras.map((l) => c.loras.find((f) => f.name === l.name))].filter((f): f is StudioFile => f !== undefined) } : s)
/** Tout ce qui fait un prix : ni mes mots, ni la seed. */
const priced = ({ flow, model, format, steps, cfg, sampler, scheduler, loras, more, image }: StudioSettings): unknown[] => ['studioPrice', flow, model, format, steps, cfg, sampler, scheduler, loras.filter((l) => l.on).map((l) => l.name), more, Boolean(image)]
/** Le prix d'une image chez Tensor.Art, demandé quand mes réglages se posent. undefined : pas encore là ; null : connu seulement à l'envoi. */
export function usePrice(): { credits: number | null | undefined; error: string } {
  const settings = useCreate((s) => s.settings), key = JSON.stringify(priced(settings)), ready = useLiveState((s) => s.known && s.state.online.tensor.key === 'ok') && engineOf(settings.flow) === 'tensor'
  const [asked, setAsked] = useState('')
  useEffect(() => { const timer = window.setTimeout(() => setAsked(key), 300); return () => window.clearTimeout(timer) }, [key])
  const q = useQuery({ queryKey: priced(settings), queryFn: () => api.studio.price(settings), enabled: ready && settings.model !== '' && asked === key, retry: false, staleTime: 300_000 })
  return ready ? { credits: q.data, error: q.error?.message ?? '' } : { credits: undefined, error: '' }
}
export async function generate(): Promise<void> {
  const { settings, tags, tagsOn, count } = get(), c = catalogNow()
  if (!settings.prompt.trim() && (!c || forModel(c, settings.model).accepts.prompt !== false)) {
    toast.error('Write a prompt.')
    return
  }
  remember()
  // Le prix à l'écran part avec : plus cher, l'app me le demande avant de payer.
  await attempt(() => api.studio.generate(named({ ...settings, tags: tagsOn ? tagsOf(c, tags) : '', price: queryClient.getQueryData<number>(priced(settings)) ?? null }, c), count))
}
/** Pour les images d'un personnage : mes réglages de Create, à la taille de ce type d'image. */
export const generateFor = (botId: string, slot: SlotId, prompt: string, count: number, size: { width: number; height: number }): Promise<string | undefined> => attempt(async () => {
  const { settings, tags } = get()
  const flows = await api.studio.flows(), mine = flows.find((f) => f.id === settings.flow)
  // Mon workflow part d'une image : celui de texte le remplace.
  const flow = mine?.mode === 'text' ? mine.id : (flows.find((f) => f.mode === 'text' && f.engine === mine?.engine) ?? flows.find((f) => f.mode === 'text'))?.id ?? settings.flow
  const read = await api.studio.catalog(flow).catch(() => kept(flow)), c = read && whole(read), next = { ...settings, flow }
  const own = named({ ...(c ? fitted(c, next) : next), image: undefined, prompt, tags: tagsOf(c, tags), format: 'custom', ...size, seed: null }, c)
  return api.studio.generate(engineOf(flow) === 'tensor' ? { ...own, price: await api.studio.price(own) } : own, count, { botId, slot })
})
/** Une seule image s'arrête ; les suivantes, seulement si je le dis. */
export async function cancel({ id: group, engine }: StudioGroup): Promise<void> {
  const left = await attempt(() => api.studio.cancel(group))
  const site = siteOf(engine)
  if (site) {
    if (left !== undefined) toast(left ? `Cancelled. ${left} already sent to ${SITES[site].name} still ${left === 1 ? 'arrives' : 'arrive'}.` : 'Cancelled. Nothing was charged.')
    return
  }
  if (left) toast(`Image cancelled. ${left} more ${left === 1 ? 'is' : 'are'} waiting.`, { duration: 10_000, action: { label: left === 1 ? 'Cancel it too' : 'Cancel them too', onClick: () => void attempt(() => api.studio.clear(), 'Your queue is empty.') } })
  else if (left === 0) toast('Image cancelled.')
}

// ───────────── Galerie ─────────────
export function useGallery(): UseInfiniteQueryResult<InfiniteData<StudioPage>> {
  const { kind, words, folder, perso } = useCreate()
  useLive(() => api.studio.refresh(), 60_000)
  return useInfiniteQuery({
    queryKey: ['studioImages', kind, words, folder, perso], initialPageParam: undefined as number | undefined, placeholderData: (old) => old,
    queryFn: ({ pageParam }) => api.studio.images({ kind: kind || undefined, words: words.trim() || undefined, folder: folder || undefined, perso, before: pageParam }),
    getNextPageParam: (last: StudioPage) => last.next ?? undefined
  })
}
