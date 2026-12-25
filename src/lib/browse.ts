import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { create } from 'zustand'
import { toast } from 'sonner'
import type { BrowseBot, Creator, TrendingNote } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, go, offerUndo, queryClient, useUi } from './state'

const FRESH = 10 * 60_000
export const useConnected = (): boolean => useUi((s) => s.auth.status === 'connected')

/** Une note Trending gardée ici, sous la forme commune à toutes les listes. */
export function fromNote(n: TrendingNote): BrowseBot {
  const id = /[0-9a-f-]{36}/i.exec(n.url)?.[0]
  return {
    id: id ?? n.id, online: id !== undefined, title: n.title, avatarUrl: n.avatarUrl, tokens: n.tokens, chats: n.chats, messageCount: n.messageCount, description: n.description, tags: n.tags,
    creator: n.creator, creatorId: '', bioImages: n.bioImages
  }
}

// ───────────── Liked : mes favoris Janitor, avec une copie ici ─────────────
interface SavedBot extends BrowseBot { onJanitor?: boolean }
const SAVED_KEY = 'jcs.discover.saved'
function stored(): SavedBot[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]')
    // Une version plus ancienne gardait des notes Trending entières.
    return Array.isArray(list) ? list.map((x: SavedBot | TrendingNote) => ('url' in x ? fromNote(x) : x)) : []
  } catch {
    return []
  }
}
export const useSaved = create<{ saved: SavedBot[] }>(() => ({ saved: stored() }))
function setSaved(saved: SavedBot[]): void {
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved))
  useSaved.setState({ saved })
}
const connected = (): boolean => useUi.getState().auth.status === 'connected'
const sendFavorite = (bot: BrowseBot, on: boolean): Promise<unknown> => (bot.online && connected() ? attempt(() => api.browse.favorite(bot.id, on)) : Promise.resolve())
/** Dernier clic sur chaque cœur : une lecture commencée avant ne doit pas le défaire. */
const touched = new Map<string, number>()
function patch(id: string, change: (list: SavedBot[]) => SavedBot[]): void {
  touched.set(id, Date.now())
  setSaved(change(useSaved.getState().saved.filter((b) => b.id !== id)))
}
export function toggleSaved(bot: BrowseBot): void {
  const { saved } = useSaved.getState()
  const at = saved.findIndex((b) => b.id === bot.id)
  if (at < 0) {
    patch(bot.id, (rest) => [{ ...bot, onJanitor: bot.online && connected() }, ...rest])
    void sendFavorite(bot, true)
    return
  }
  const old = saved[at]!
  patch(bot.id, (rest) => rest)
  void sendFavorite(bot, false)
  offerUndo(`“${bot.title}” removed from Liked.`, () => {
    patch(bot.id, (rest) => [...rest.slice(0, at), old, ...rest.slice(at)])
    void sendFavorite(bot, true)
  })
}
/** Reprend les favoris faits sur le site, et oublie ceux qui y ont été retirés. */
export async function readFavorites(): Promise<number> {
  const start = Date.now()
  // Un favori vient peut-être de partir vers Janitor : on lui laisse le temps d'y arriver.
  const mine = (id: string): boolean => (touched.get(id) ?? 0) > start - 15_000
  const found: BrowseBot[] = []
  let complete = false
  for (let page = 1; page <= 10 && !complete; page++) {
    const res = await api.browse.bots({ page, sort: 'latest', favorites: true })
    found.push(...res.items)
    complete = !res.more
  }
  const { saved } = useSaved.getState()
  const news = found.filter((b) => !mine(b.id))
  const ids = new Set(news.map((b) => b.id))
  const kept = saved.filter((b) => ids.has(b.id) || mine(b.id) || !b.onJanitor || !complete).map((b) => (ids.has(b.id) ? { ...b, ...news.find((f) => f.id === b.id), onJanitor: true } : b))
  const known = new Set(kept.map((b) => b.id))
  setSaved([...kept, ...news.filter((b) => !known.has(b.id)).map((b) => ({ ...b, onJanitor: true }))])
  return found.length
}

// ───────────── Créateurs suivis ─────────────
export const useFollowing = (): UseQueryResult<Creator[]> => useQuery({ queryKey: ['following'], queryFn: () => api.browse.following(), staleTime: FRESH, enabled: useConnected() })
/** Dernier clic sur chaque créateur : le refus d'un clic plus ancien ne défait pas le nouveau. */
const followTurn = new Map<string, number>()
/** L'écran change tout de suite ; si Janitor refuse, il revient comme avant. */
export async function setFollow(creator: Pick<Creator, 'id' | 'name'> & Partial<Creator>, on: boolean): Promise<void> {
  const turn = (followTurn.get(creator.id) ?? 0) + 1
  followTurn.set(creator.id, turn)
  // Une lecture partie avant ce clic ne doit pas le recouvrir.
  if (queryClient.getQueryData(['following'])) await queryClient.cancelQueries({ queryKey: ['following'] })
  const before = queryClient.getQueryData<Creator[]>(['following'])?.find((c) => c.id === creator.id)
  const show = (yes: boolean): unknown => queryClient.setQueryData<Creator[]>(['following'], (list) => list && [
    ...(yes ? [{ avatarUrl: null, followers: null, about: '', ...creator, ...before }] : []), ...list.filter((c) => c.id !== creator.id)
  ])
  show(on)
  const done = await attempt(async () => { await api.browse.follow(creator.id, on); return true })
  if (followTurn.get(creator.id) !== turn) return
  if (!done) { show(!on); return }
  if (!queryClient.getQueryData(['following'])) void queryClient.invalidateQueries({ queryKey: ['following'] })
  if (on) toast.success(`You follow @${creator.name || 'this creator'} on Janitor.`)
  else offerUndo(`You no longer follow @${creator.name || 'this creator'}.`, () => setFollow(creator, true))
}
/** Une note Trending ne connaît pas l'identifiant du créateur : la fiche le donne. */
type Made = Pick<BrowseBot, 'id' | 'creatorId' | 'creator'>
export async function creatorOf(bot: Made): Promise<Pick<Creator, 'id' | 'name'> | undefined> {
  if (bot.creatorId) return { id: bot.creatorId, name: bot.creator }
  const full = await attempt(() => queryClient.fetchQuery({ queryKey: ['browseBot', bot.id], queryFn: () => api.browse.bot(bot.id), staleTime: FRESH }))
  return full && { id: full.creatorId, name: full.creator }
}

export async function openCreator(bot: Made): Promise<void> {
  const who = await creatorOf(bot)
  if (who?.id) go({ name: 'creator', id: who.id, title: who.name })
}
/** Lien trouvé dans une bio ou une page perso. Un bot ou un créateur s'ouvre dans l'app. */
export function openLink(url: string): void {
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') return
  const { hostname, pathname } = new URL(url)
  const [, kind, id] = /^\/(characters|profiles)\/([0-9a-f-]{36})/i.exec(pathname) ?? []
  if (/(^|\.)janitorai\.com$/.test(hostname) && id) return go(kind === 'characters' ? { name: 'discoverBot', id } : { name: 'creator', id })
  if (/(^|\.)(janitorai\.com|discord\.gg|discord\.com)$/.test(hostname)) return void attempt(() => api.app.openExternal(url))
  // Les autres sites ne s'ouvrent pas tout seuls : le lien part dans le presse-papiers.
  void copyText(url, `Link to ${hostname} copied.`)
}

// ───────────── Chat ─────────────
const PERSONA_KEY = 'jcs.chat.persona'
export const favouritePersona = (): string | null => localStorage.getItem(PERSONA_KEY) || null
export const setFavouritePersona = (id: string | null): void => localStorage.setItem(PERSONA_KEY, id ?? '')
/** Modèle choisi pour toutes les conversations ; vide : celui du compte Janitor. */
const MODEL_KEY = 'jcs.chat.model'
export const favouriteModel = (): string => localStorage.getItem(MODEL_KEY) ?? ''
export const setFavouriteModel = (id: string): void => localStorage.setItem(MODEL_KEY, id)
/** Ouvre une nouvelle conversation, dans l'app. model : pour celle-ci seulement, à la place de mon modèle habituel. */
export async function startChat(characterId: string, model?: string, visits = useUi.getState().visits): Promise<void> {
  const chatId = await attempt(() => api.chats.create(characterId, favouritePersona()))
  if (!chatId) return
  void queryClient.invalidateQueries({ queryKey: ['chatPartners'] })
  void queryClient.invalidateQueries({ queryKey: ['chatsWith', characterId] })
  // Je suis allé ailleurs entre-temps : la conversation m'attend dans Chats, l'app ne m'y ramène pas de force.
  if (useUi.getState().visits === visits) go({ name: 'chats', tab: 'chats', characterId, chatId, model })
}
export const exportPng = (bot: Pick<BrowseBot, 'id'>): Promise<unknown> => attempt(() => api.exports.card(bot.id), ({ path, definition }) =>
  `Card saved: ${path}${definition ? '' : '. Its creator hides the definition, so the card holds the public part only.'}`)
