import { useEffect, useRef } from 'react'
import { QueryClient, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type {
  AuthState, Bot, BotCard, BrowseBot, BotImage, BotPatch, FirstMessage, LoreFolder, Lorebook, MediaFolder, QueueItem, Settings, SetupState, StatSnapshot, TagStat, TeamDoc, TrendingNote, UpdateState, WriteRequest
} from '@shared/types'
import { api, ApiError } from '@/platform/api'
import { useAsleep } from './asleep'
import { hearSheet, isLive, isSharedField, leaveLine, openLine, sendEdit, teamOf, type Sheet } from './team'

// ───────────── Navigation ─────────────
export const BOT_TOOLS = ['images', 'stats', 'tags', 'comments', 'export', 'planning'] as const
export type BotTool = (typeof BOT_TOOLS)[number]
export type LorePanel = 'settings' | 'characters' | 'import' | 'text' | 'json'
export type View =
  | { name: 'discover'; tab: 'explore' | 'creators' | 'saved' }
  /** Page d'un bot de Janitor ; from : ce que la carte sait déjà, affiché en attendant la fiche. */
  | { name: 'discoverBot'; id: string; from?: BrowseBot }
  | { name: 'creator'; id: string; title?: string }
  /** characterId : mon dernier chat avec ce bot. url : page janitorai.com à ouvrir à la place. model : celui de cette conversation. */
  | { name: 'chats'; tab: 'chats' | 'personas'; characterId?: string; chatId?: string; url?: string; model?: string }
  | { name: 'bots' }
  | { name: 'bot'; id: string; tool?: BotTool }
  /** entry : l'entrée ouverte en plein écran sur téléphone. panel : le panneau à ouvrir en arrivant. */
  | { name: 'lorebook'; id: string; entry?: string; panel?: LorePanel }
  /** design : la création de PhotoCraft à ouvrir. folder : le dossier de lorebooks ouvert. */
  | { name: 'studio'; tab: 'lorebooks' | 'create' | 'gallery' | 'photocraft'; design?: string; folder?: string }
  | { name: 'notifications' }
  | { name: 'following' }
  | { name: 'settings'; section?: string }
  | { name: 'workers' }

/** Les quatre entrées de la barre. L'avatar regroupe le reste. */
export type Entry = 'discover' | 'chats' | 'characters' | 'studio'
const ENTRY_OF: Partial<Record<View['name'], Entry>> = {
  discover: 'discover', discoverBot: 'discover', creator: 'discover', chats: 'chats', bots: 'characters', bot: 'characters', lorebook: 'studio', studio: 'studio'
}
export const entryOf = (view: View): Entry | null => ENTRY_OF[view.name] ?? null
const ENTRY_HOME: Record<Entry, View> = {
  discover: { name: 'discover', tab: 'explore' }, chats: { name: 'chats', tab: 'chats' }, characters: { name: 'bots' },
  studio: { name: 'studio', tab: 'create' }
}

/** Une conversation est à l'écran : elle prend toute la place, sans le menu du bas ni le cadre. */
export const chatOpen = (view: View): boolean => view.name === 'chats' && view.tab === 'chats' && !view.url && Boolean(view.characterId || view.chatId)
/** Une création ouverte : sur téléphone, l'image prend la place du menu du bas. */
export const craftOpen = (view: View): boolean => view.name === 'studio' && view.tab === 'photocraft' && Boolean(view.design)

export interface Notice { id: number; level: 'success' | 'error' | 'warning' | 'info'; message: string; at: number }

interface UiState {
  view: View
  /** Écrans quittés, du plus ancien au plus récent : pour le bouton retour. */
  past: View[]
  go(view: View): void
  /** Revient à l'écran d'avant. Rend faux s'il n'y en a pas. */
  back(): boolean
  palette: boolean
  setPalette(open: boolean): void
  /** Compte les navigations : recliquer sur Chats recharge la liste. */
  visits: number
  auth: AuthState
  queue: QueueItem[]
  setup: SetupState
  notices: Notice[]
  unread: number
}
export const useUi = create<UiState>((set, get) => ({
  view: { name: 'bots' },
  past: [],
  go: (view) => {
    void useEditor.getState().flush()
    set((s) => ({ view, past: [...s.past, s.view].slice(-30), palette: false, visits: s.visits + 1 }))
  },
  back: () => {
    const view = get().past.at(-1)
    if (!view) return false
    void useEditor.getState().flush()
    set((s) => ({ view, past: s.past.slice(0, -1), palette: false }))
    return true
  },
  palette: false,
  setPalette: (palette) => set({ palette }),
  visits: 0,
  auth: { status: 'unknown', username: '', avatarUrl: null, blocked: null },
  queue: [],
  setup: { running: false, step: '', lastRun: null, found: [], missing: [], message: '' },
  notices: [],
  unread: 0
}))
let noticeId = 0
export function pushNotice(level: Notice['level'], message: string): void {
  useUi.setState((s) => ({ notices: [{ id: ++noticeId, level, message, at: Date.now() }, ...s.notices].slice(0, 30), unread: s.unread + 1 }))
}
export const go = (view: View): void => useUi.getState().go(view)
/** La flèche « ← » d'une page ouverte depuis l'avatar. */
export const goBack = (): void => { if (!useUi.getState().back()) go({ name: 'settings' }) }
const TAB = 'jcs.studio.tab'
/** Une entrée du menu. Studio rouvre son dernier onglet : ce que j'y fais reste à trois clics. */
export function enter(id: Entry): void {
  const tab = (['lorebooks', 'create', 'gallery', 'photocraft'] as const).find((t) => t === localStorage.getItem(TAB))
  go(id === 'studio' && tab ? { name: 'studio', tab } : ENTRY_HOME[id])
}
/** Sur téléphone, Characters est un onglet de Create comme les autres. */
const CREATE = 'jcs.create.tab'
export function enterCreate(): void {
  if (localStorage.getItem(CREATE) === 'bots') go({ name: 'bots' })
  else enter(localStorage.getItem(TAB) ? 'studio' : 'characters')
}
useUi.subscribe(({ view }) => {
  if (view.name === 'studio') localStorage.setItem(TAB, view.tab)
  if (view.name === 'studio' || view.name === 'bots') localStorage.setItem(CREATE, view.name === 'bots' ? 'bots' : view.tab)
})
/** Quitte la conversation pour la liste des chats. Le retour suivant ramène à ce qui précédait Chats, pas à une conversation déjà fermée. */
export function closeChat(): void {
  go(ENTRY_HOME.chats)
  useUi.setState(({ past }) => ({ past: past.slice(0, past.findLastIndex((v) => v.name !== 'chats' || v.tab !== 'chats') + 1) }))
}

// ───────────── Erreurs ─────────────
export function showError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  const code = error instanceof ApiError ? error.code : ''
  if (code === 'CANCELLED') return
  pushNotice('error', message)
  toast.error(message, { duration: 9000 })
}
/** Lance une action, affiche l'erreur éventuelle et renvoie undefined en cas d'échec. */
export async function attempt<T>(task: () => Promise<T>, success?: string | ((value: T) => string)): Promise<T | undefined> {
  try {
    const value = await task()
    if (success) toast.success(typeof success === 'function' ? success(value) : success)
    return value
  } catch (error) {
    showError(error)
    return undefined
  }
}
export async function copyText(text: string, label = 'Copied.'): Promise<boolean> {
  return await attempt(() => api.app.copy(text).then(() => true), label) ?? false
}

/** Envoie une écriture sur Janitor. Le bouton cliqué vaut accord : aucune autre question. */
export async function sendWrite(req: WriteRequest, onRefused?: (message: string) => void): Promise<boolean> {
  await useEditor.getState().flush()
  if (useEditor.getState().saving === 'error') return false
  try {
    const pending = await api.write.prepare(req)
    const result = await api.write.commit(pending.token)
    toast.success(result.message, { duration: 9000, description: pending.notes.join(' ') || undefined })
    return true
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NOTHING') {
      toast.info('Janitor already has everything. Nothing to send.')
      return true
    }
    if (error instanceof ApiError && error.code === 'LINT') onRefused?.(error.message)
    showError(error)
    return false
  }
}

// ───────────── Annuler ─────────────
const UNDO_MS = 10_000
/** Éléments supprimés à l'écran dont la suppression réelle attend la fin du délai. */
const useHiddenIds = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }))
export const useHidden = (): ReadonlySet<string> => useHiddenIds((s) => s.ids)
const setHidden = (ids: string[], on: boolean): void => useHiddenIds.setState((s) => {
  const next = new Set(s.ids)
  for (const id of ids) if (on) next.add(id); else next.delete(id)
  return { ids: next }
})
/**
 * Suppression sans question : l'élément disparaît tout de suite, « Undo » le ramène pendant 10 secondes,
 * puis run() supprime vraiment. Fermer l'app avant la fin ne supprime rien.
 */
export function removeLater(ids: string[], message: string, run: () => Promise<unknown>): void {
  setHidden(ids, true)
  const finish = async (): Promise<void> => {
    window.clearTimeout(timer)
    waiting.delete(entry)
    toast.dismiss(id)
    await attempt(run).finally(() => setHidden(ids, false))
  }
  const entry = { ids, finish }
  const timer = window.setTimeout(() => void finish(), UNDO_MS)
  waiting.add(entry)
  const id = toast(message, { duration: Infinity, action: { label: 'Undo', onClick: () => { window.clearTimeout(timer); waiting.delete(entry); setHidden(ids, false) } } })
}
const waiting = new Set<{ ids: string[]; finish(): Promise<void> }>()
/** Fait tout de suite les suppressions en attente de cette famille : la suite en dépend. */
export async function settleRemovals(prefix: string): Promise<void> {
  for (const entry of [...waiting]) if (entry.ids.some((id) => id.startsWith(prefix))) await entry.finish()
}
/** Pour ce qui est déjà fait ici et peut revenir en arrière. */
export function offerUndo(message: string, undo: () => unknown): void {
  toast(message, { duration: UNDO_MS, action: { label: 'Undo', onClick: () => void undo() } })
}

// ───────────── Mises à jour ─────────────
export const useUpdate = create<{ state: UpdateState | null }>(() => ({ state: null }))
/** Seulement sur mon clic. L'app garde d'abord ce qui est en cours : elle va se rouvrir. */
export async function installUpdate(): Promise<void> {
  await useEditor.getState().flush()
  await attempt(() => api.update.install())
}
/** Une nouvelle version se signale une fois, et mène à ses nouveautés. */
let told = ''
export function onUpdate(state: UpdateState): void {
  useUpdate.setState({ state })
  if (!state.found || state.found.version === told) return
  told = state.found.version
  const view = useUi.getState().view
  if (view.name === 'settings' && view.section === 'about') return
  toast(`Version ${told} is available.`, { duration: 12_000, closeButton: true, action: { label: 'What’s new', onClick: () => go({ name: 'settings', section: 'about' }) } })
}


// ───────────── Requêtes ─────────────
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false, networkMode: 'always' } }
})
export const refresh = (...keys: string[]): void => {
  for (const key of keys) void queryClient.invalidateQueries({ queryKey: [key] })
}
export const useBots = (): UseQueryResult<BotCard[]> => useQuery({ queryKey: ['bots'], queryFn: () => api.bots.list() })
export const useSettings = (): UseQueryResult<Settings> => useQuery({ queryKey: ['settings'], queryFn: () => api.settings.get() })
export const useImages = (botId: string): UseQueryResult<BotImage[]> => useQuery({ queryKey: ['images', botId], queryFn: () => api.images.list(botId) })
export const useStats = (): UseQueryResult<StatSnapshot[]> => useQuery({ queryKey: ['stats'], queryFn: () => api.stats.list() })
export const useTrending = (): UseQueryResult<TrendingNote[]> => useQuery({ queryKey: ['trending'], queryFn: () => api.trending.list() })
export const useOfficialTags = (): UseQueryResult<string[]> => useQuery({ queryKey: ['officialTags'], queryFn: () => api.tags.official() })
export const useTags = (): UseQueryResult<TagStat[]> => useQuery({ queryKey: ['tags'], queryFn: () => api.tags.list() })
export const useLorebooks = (): UseQueryResult<Lorebook[]> => useQuery({ queryKey: ['lorebooks'], queryFn: () => api.lorebooks.list() })
export const useLoreFolders = (): UseQueryResult<LoreFolder[]> => useQuery({ queryKey: ['loreFolders'], queryFn: () => api.lorebooks.folders() })
export const useMedia = (): UseQueryResult<MediaFolder[]> => useQuery({ queryKey: ['media'], queryFn: () => api.media.list() })

/** Tient un écran à jour : run() à l'ouverture, puis à intervalle régulier, et au retour dans l'app. Rien ne part tant qu'elle est cachée. about : ce qui est montré, relu dès qu'il change. */
export function useLive(run: () => unknown, every: number, on = true, about = ''): void {
  const latest = useRef(run)
  useEffect(() => { latest.current = run })
  useEffect(() => {
    if (!on) return
    const tick = (): void => { if (!document.hidden) void latest.current() }
    tick()
    const timer = window.setInterval(tick, every)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [every, on, about])
}
/** Heure de la dernière lecture de chaque écran : passer de l'un à l'autre ne relit pas tout à chaque fois. */
const readAt = new Map<string, number>()
let warned = false
/** Relit ce que montre l'écran à l'ouverture, puis chaque minute. Une panne se dit une fois, pas toutes les minutes. */
export function useEveryMinute(about: string, read: () => Promise<unknown>, on: boolean): void {
  const free = useUi((s) => s.auth.status === 'connected' && s.auth.blocked === null && !s.setup.running) && !useAsleep()
  useLive(() => {
    if (Date.now() - (readAt.get(about) ?? 0) < 20_000) return
    readAt.set(about, Date.now())
    void read().then(() => { warned = false }, (error: unknown) => {
      if (!warned) showError(error)
      warned = true
    })
  }, 60_000, on && free, about)
}
export async function patchSettings(patch: Partial<Settings>): Promise<void> {
  const next = await attempt(() => api.settings.set(patch))
  if (next) queryClient.setQueryData(['settings'], next)
}

// ───────────── Éditeur de bot : sauvegarde automatique ─────────────
interface EditorState {
  bot: Bot | null
  messages: FirstMessage[]
  saving: 'idle' | 'dirty' | 'saving' | 'error'
  load(id: string): Promise<void>
  close(): void
  patch(patch: BotPatch): void
  setMessages(messages: FirstMessage[]): void
  flush(): Promise<void>
}
let pendingPatch: BotPatch = {}
let messagesDirty = false
let timer: number | undefined
let inFlight: Promise<void> = Promise.resolve()

export const useEditor = create<EditorState>((set, get) => {
  const schedule = (): void => {
    set({ saving: 'dirty' })
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void get().flush(), 500)
  }
  const save = async (): Promise<void> => {
    const { bot, messages } = get()
    if (!bot || (Object.keys(pendingPatch).length === 0 && !messagesDirty)) return
    const patch = pendingPatch
    const sendMessages = messagesDirty
    pendingPatch = {}
    messagesDirty = false
    set({ saving: 'saving' })
    try {
      if (isLive(bot.id)) {
        // À plusieurs : les textes se fusionnent avec ceux des autres ; le reste n'appartient qu'à moi.
        const own = Object.fromEntries(Object.entries(patch).filter(([k]) => !isSharedField(k)))
        if (Object.keys(own).length > 0) await api.bots.update(bot.id, own)
        const next = await sendEdit({ bot, messages })
        if (next) await hearDoc(next)
      } else {
        if (Object.keys(patch).length > 0) await api.bots.update(bot.id, patch)
        if (sendMessages) await api.messages.save(messages)
      }
      set({ saving: Object.keys(pendingPatch).length > 0 || messagesDirty ? 'dirty' : 'idle' })
      refresh('bots')
    } catch (error) {
      // On garde ce qui n'est pas parti, sans écraser une frappe plus récente.
      pendingPatch = { ...patch, ...pendingPatch }
      messagesDirty ||= sendMessages
      set({ saving: 'error' })
      showError(error)
    }
  }
  return {
    bot: null,
    messages: [],
    saving: 'idle',
    load: async (id) => {
      for (;;) {
        const before = get()
        const [bot, messages] = await Promise.all([api.bots.get(id), api.messages.list(id)])
        const sheet = await openLine({ bot, messages })
        const now = get()
        if (before.bot?.id === id) {
          // Fermé, ou une autre fiche ouverte entre-temps.
          if (now.bot?.id !== id) return
          // J'ai écrit pendant la lecture : cela part d'abord, puis je relis. Sinon la relecture l'effacerait.
          if (now.bot !== before.bot || now.messages !== before.messages) {
            await now.flush()
            if (get().saving === 'error') return
            continue
          }
        }
        set({ ...sheet, saving: 'idle' })
        return
      }
    },
    close: () => {
      leaveLine()
      set({ bot: null, messages: [] })
    },
    patch: (patch) => {
      const bot = get().bot
      if (!bot) return
      const next = { ...patch }
      if (next.showDefinition) next.allowProxy = true
      else if (next.allowProxy === false && bot.showDefinition) next.showDefinition = false
      pendingPatch = { ...pendingPatch, ...next }
      set({ bot: { ...bot, ...next } })
      schedule()
    },
    setMessages: (messages) => {
      messagesDirty = true
      set({ messages })
      schedule()
    },
    flush: () => {
      window.clearTimeout(timer)
      inFlight = inFlight.then(save)
      return inFlight
    }
  }
})
/** Une version partagée arrive du moteur : elle se pose sous ma frappe. */
export function hearDoc(next: TeamDoc): Promise<void> {
  const read = (): Sheet | null => { const { bot, messages } = useEditor.getState(); return bot && { bot, messages } }
  return hearSheet(next, read, (sheet) => useEditor.setState(sheet))
}
/** Commence ou arrête de partager le bot ouvert : l'éditeur change de voie sans perdre une lettre. */
export async function switchTeam(run: () => Promise<unknown>): Promise<void> {
  const { bot, flush, load } = useEditor.getState()
  await flush()
  await run()
  if (bot && useEditor.getState().bot?.id === bot.id) {
    await flush()
    await load(bot.id)
  }
}

/** Recharge après une modification venue du process principal, sauf si une frappe est en attente. */
export async function reloadEditor(): Promise<void> {
  const { bot, flush, load } = useEditor.getState()
  if (!bot) return
  if (isLive(bot.id)) {
    // Les textes arrivent déjà par la voie partagée : seuls les champs à moi sont relus.
    const fresh = await attempt(() => api.bots.get(bot.id))
    const now = useEditor.getState().bot
    if (fresh && now?.id === bot.id) useEditor.setState({ bot: { ...now, ...Object.fromEntries(Object.entries(fresh).filter(([k]) => !isSharedField(k) && !(k in pendingPatch))) } })
    return
  }
  await flush()
  if (useEditor.getState().bot?.id === bot.id && useEditor.getState().saving === 'idle') await attempt(() => load(bot.id))
}
export function useBot(): Bot {
  const bot = useEditor((s) => s.bot)
  if (!bot) throw new Error('No bot is open')
  return bot
}

/** Une partie du bot ouvert : le composant ne se redessine que si elle change. */
export function useBotPart<T extends object>(pick: (bot: Bot) => T): T {
  return useEditor(useShallow((s) => {
    if (!s.bot) throw new Error('No bot is open')
    return pick(s.bot)
  }))
}

/** Ctrl+S : enregistre tout de suite et garde une version datée du bot ouvert. */
export async function saveNow(): Promise<void> {
  const { bot, flush } = useEditor.getState()
  if (!bot || useUi.getState().view.name !== 'bot') {
    toast.success('Everything is already saved.')
    return
  }
  await flush()
  if (useEditor.getState().saving === 'error') return
  await attempt(() => api.bots.snapshot(bot.id, 'Saved with Ctrl+S'), 'Saved. A version was kept.')
  refresh('versions')
}

/** Une version de la fiche remplace celle de l'écran ; l'état d'avant est gardé et « Undo » le ramène. */
export async function restoreVersion(versionId: string): Promise<void> {
  const { bot, flush } = useEditor.getState()
  if (!bot) return
  await flush()
  const done = await attempt(async () => {
    await api.bots.restoreLocal(versionId)
    return true
  })
  if (!done) return
  refresh('versions')
  const before = (await attempt(() => api.bots.versions(bot.id)))?.find((v) => v.origin === 'local')
  offerUndo('Version loaded. Janitor changes only when you click Save.', () => before && attempt(() => api.bots.restoreLocal(before.id)).then(() => refresh('versions')))
}

/** Ouvre une fiche neuve. Une fiche restée vide est reprise plutôt que d'en empiler. */
export async function createBot(): Promise<void> {
  await useEditor.getState().flush()
  const known = await attempt(() => api.bots.list())
  const blank = known?.find((b) => !teamOf(b.id) && !b.janitorId && !b.title.trim() && !b.chatName.trim() && !b.concept && !b.personalityRaw?.trim() && !b.scenario.trim() && !b.bio.manualHtml?.trim())
  const bot = blank ?? await attempt(async () => {
    const made = await api.bots.create('')
    return api.bots.update(made.id, { visibility: 'public' })
  })
  if (bot) useUi.getState().go({ name: 'bot', id: bot.id })
}
