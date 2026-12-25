import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { newId } from '@rules/id'
import { combine, type Late, learn, sameEntries } from '@rules/lorebook'
import { merge3, type Json } from '@rules/merge'
import type { LorebookDoc, LorebookSettings, LoreEntry, SharedLore, TextFile } from '@shared/types'
import { api, ApiError, onEvent } from '@/platform/api'
import { hear, Line, useTeam } from '@/lib/team'
import { attempt, offerUndo, refresh, showError } from '@/lib/state'

const NARROW = matchMedia('(max-width: 899px)')
/** Écran de téléphone, ou fenêtre aussi étroite : une chose à la fois. */
export const useNarrow = (): boolean => useSyncExternalStore((go) => { NARROW.addEventListener('change', go); return () => NARROW.removeEventListener('change', go) }, () => NARROW.matches)

/** Fichier déposé sur la liste, en attendant que son lorebook s'ouvre. */
export const dropped: { file: TextFile | null } = { file: null }

const LATE = 'jcs.lore.fields'
/** Noms relevés dans les entrées de Janitor pour ses réglages facultatifs. */
export const useLate = create<{ late: Late }>(() => ({ late: JSON.parse(localStorage.getItem(LATE) ?? '{}') as Late }))
function learnFrom(doc: LorebookDoc): void {
  if (!doc.janitorId) return
  const known = useLate.getState().late
  const late = learn(doc.entries, known)
  if (late === known) return
  localStorage.setItem(LATE, JSON.stringify(late))
  useLate.setState({ late })
}
function published(base: string): LoreEntry[] {
  if (!base) return []
  try {
    const value = JSON.parse(base) as unknown
    return (Array.isArray(value) ? value : Object.values(value as object)) as LoreEntry[]
  } catch {
    return []
  }
}

const toLore = ({ title, description, depth, theme, imageUrl, entries }: LorebookDoc): SharedLore => ({ title, description, depth, theme, imageUrl, entries })

/** Le lorebook à l'écran. Un « Undo » cliqué après l'avoir quitté puis rouvert agit sur lui, pas sur une copie périmée. */
const onScreen = new Map<string, Pick<Draft, 'edit' | 'settings' | 'flush'> & { adopt(doc: LorebookDoc, behind?: boolean): void }>()
/** Dernier enregistrement de chaque page quittée : la rouvrir aussitôt attend qu'il soit fini. */
const leaving = new Map<string, Promise<unknown>>()
/** Le même changement sur un lorebook que plus aucun écran ne montre. */
async function editStored(id: string, change: (entries: LoreEntry[]) => LoreEntry[]): Promise<void> {
  await attempt(async () => {
    const doc = await api.lorebooks.open(id)
    const entries = change(doc.entries)
    await api.lorebooks.save(id, entries, doc.janitorId === null || !sameEntries(entries, published(doc.base)))
  })
}

const SAID: Record<keyof LorebookSettings, string> = { title: 'Name', description: 'Description', depth: 'Message depth', theme: 'Theme', imageUrl: 'Image' }
export interface Draft {
  id: string
  doc: LorebookDoc | null
  failed: boolean
  saving: 'Saved' | 'Saving…' | 'Not saved'
  /** Mes entrées diffèrent de ce qui est publié. */
  dirty: boolean
  /** Janitor a une version plus récente que celle d'où je suis parti. */
  moved: boolean
  edit(change: (entries: LoreEntry[]) => LoreEntry[]): void
  /** Défait un grand changement : ce que les autres ont écrit depuis reste. */
  undo(before: LoreEntry[], after: LoreEntry[]): void
  /** Commence ou arrête de partager : rien de tapé ne se perd. */
  switching(run: () => Promise<unknown>): Promise<void>
  /** Vrai quand tout est enregistré. */
  flush(): Promise<boolean>
  /** Le lorebook tel qu'il est à l'instant, avec ce que je viens de taper. */
  now(): LorebookDoc | null
  /** Envoie mes entrées. « conflict » : Janitor a changé entre-temps, rien n'est parti. */
  publish(): Promise<'done' | 'conflict' | 'failed'>
  /** Prend la version de Janitor. both : avec mes changements par-dessus. */
  take(both: boolean): Promise<boolean>
  settings(patch: Partial<LorebookSettings>): Promise<boolean>
  setCharacters(uuids: string[]): void
}

/** Ce qui part dès que je le change. */
const QUICK = ['title', 'description', 'depth', 'theme', 'imageUrl', 'characters'] as const

/** Les entrées s'enregistrent ici toutes seules, une demi-seconde après la frappe. Les réglages partent dès qu'ils changent. */
export function useDraft(id: string): Draft {
  const [doc, setDoc] = useState<LorebookDoc | null>(null)
  const [failed, setFailed] = useState(false)
  const [moved, setMoved] = useState(false)
  const [saving, setSaving] = useState<Draft['saving']>('Saved')
  const live = useRef<LorebookDoc | null>(null)
  const typed = useRef(false)
  const timer = useRef(0)
  const chain = useRef<Promise<boolean>>(Promise.resolve(true))
  const base = useMemo(() => published(doc?.base ?? ''), [doc?.base])
  const differs = useRef<(d: LorebookDoc) => boolean>(() => false)
  useEffect(() => { differs.current = (d) => (d.janitorId ? !sameEntries(d.entries, base) : true) })

  const adopt = useCallback((next: LorebookDoc, behind = false): void => {
    typed.current = false
    live.current = next
    setMoved(behind)
    setDoc(next)
    learnFrom(next)
  }, [])
  useEffect(() => {
    let on = true
    void (async () => {
      let opened: LorebookDoc
      try {
        await leaving.get(id)
        const mine = opened = await api.lorebooks.open(id)
        if (!on) return
        adopt(mine)
        if (!mine.janitorId) return
      } catch (error) {
        if (on) { showError(error); setFailed(true) }
        return
      }
      // La copie d'ici est déjà à l'écran ; hors connexion, elle suffit. Publish relit Janitor de toute façon.
      const news = await api.lorebooks.fresh(id).catch(() => null)
      if (!on || !news) return
      if (news.doc && !typed.current) {
        // Un réglage ou un personnage changé pendant la lecture reste tel que je l'ai mis.
        const mineNow = Object.fromEntries(QUICK.filter((k) => live.current && live.current[k] !== opened[k]).map((k) => [k, live.current![k]]))
        adopt({ ...news.doc, ...mineNow })
      }
      else if (news.changed) setMoved(true)
    })()
    return () => { on = false }
  }, [id, adopt])

  const line = useRef<Line<SharedLore> | null>(null)
  const local = useCallback((): SharedLore | null => live.current && toLore(live.current), [])
  const show = useCallback((next: SharedLore): void => {
    if (!live.current) return
    live.current = { ...live.current, ...next }
    setDoc(live.current)
  }, [])
  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current)
    chain.current = chain.current.then(async () => {
      if (!typed.current || !live.current) return true
      typed.current = false
      setSaving('Saving…')
      try {
        if (line.current) {
          // À plusieurs : mes entrées se fusionnent avec celles des autres.
          const next = await line.current.send(toLore(live.current))
          if (next && line.current) await hear(line.current, next, local, show)
        } else await api.lorebooks.save(live.current.id, live.current.entries, differs.current(live.current))
        setSaving('Saved')
        return true
      } catch (error) {
        typed.current = true
        setSaving('Not saved')
        showError(error)
        return false
      }
    })
    return chain.current
  }, [])
  const own = doc?.id, shared = useTeam(own) !== undefined
  useEffect(() => {
    if (!own || !shared) return
    let on = true
    void (async () => {
      await flush()
      const opened = await Line.open<SharedLore>(own).catch(() => null)
      if (!on || !opened) return
      line.current = opened
      // Tapé pendant l'ouverture : cela part avec le prochain enregistrement.
      if (!typed.current) show(opened.known)
    })()
    const off = onEvent('teamDoc', (next) => { if (line.current) void hear(line.current, next, local, show) })
    return () => { on = false; off(); line.current = null }
  }, [own, shared, flush, local, show])
  useEffect(() => {
    const quit = (): void => void flush()
    window.addEventListener('beforeunload', quit)
    window.addEventListener('blur', quit)
    return () => {
      window.removeEventListener('beforeunload', quit)
      window.removeEventListener('blur', quit)
      leaving.set(id, flush().then(() => refresh('lorebooks')))
    }
  }, [id, flush])
  const here = useRef(true)
  const edit = useCallback((change: (entries: LoreEntry[]) => LoreEntry[]): void => {
    if (!here.current) {
      const shown = onScreen.get(id)
      if (shown) shown.edit(change)
      else void editStored(id, change)
      return
    }
    const now = live.current
    if (!now) return
    const entries = change(now.entries)
    if (entries === now.entries) return
    live.current = { ...now, entries }
    typed.current = true
    setDoc(live.current)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), 500)
  }, [flush, id])
  const settings = useCallback((patch: Partial<LorebookSettings>): Promise<boolean> => {
    if (!here.current && onScreen.has(id)) return onScreen.get(id)!.settings(patch)
    const job = chain.current.then(async () => {
      const before = live.current
      if (!before) return false
      const keys = (Object.keys(patch) as (keyof LorebookSettings)[]).filter((k) => patch[k] !== before[k])
      if (!keys.length) return true
      const next = await attempt(() => api.lorebooks.settings(before.id, patch))
      if (!next) return false
      const now = Object.fromEntries(keys.map((k) => [k, next[k]]))
      live.current = { ...live.current!, ...now }
      setDoc(live.current)
      refresh('lorebooks')
      const old = Object.fromEntries(keys.map((k) => [k, before[k]]))
      // Une première saisie sur un lorebook neuf n'a rien à défaire.
      if (before.janitorId || old[keys[0]!]) offerUndo(`${SAID[keys[0]!]} changed${before.janitorId ? ' on Janitor' : ''}.`, () => back.current(old))
      return true
    })
    chain.current = job.then(() => true)
    return job
  }, [id])
  const undo = useCallback((before: LoreEntry[], after: LoreEntry[]): void => edit((now) => (sameEntries(now, after) ? before : merge3(after as never as Json, before as never as Json, now as never as Json) as never as LoreEntry[])), [edit])
  const switching = useCallback(async (run: () => Promise<unknown>): Promise<void> => { if (await flush()) await run() }, [flush])
  const back = useRef(settings)
  useEffect(() => { back.current = settings })
  const setCharacters = useCallback((characters: string[]): void => {
    if (!live.current) return
    live.current = { ...live.current, characters }
    setDoc(live.current)
  }, [])
  const now = useCallback(() => live.current, [])
  const publish = useCallback(async (): Promise<'done' | 'conflict' | 'failed'> => {
    if (!(await flush())) return 'failed'
    try {
      const sent = await api.lorebooks.publish(live.current!.id)
      // Ce que j'ai tapé pendant l'envoi reste à l'écran, en brouillon.
      const mine = live.current!
      const typing = typed.current
      adopt(typing ? { ...sent, entries: mine.entries } : sent)
      typed.current = typing
      refresh('lorebooks', 'lorebookVersions')
      return 'done'
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CONFLICT') { setMoved(true); return 'conflict' }
      showError(error)
      return 'failed'
    }
  }, [adopt, flush])
  const take = useCallback(async (both: boolean): Promise<boolean> => {
    if (!(await flush())) return false
    const mine = live.current!
    const theirs = await attempt(() => api.lorebooks.reload(mine.id))
    if (!theirs) return false
    adopt(theirs)
    let twice = 0
    if (both) edit(() => {
      const joined = combine(published(mine.base), mine.entries, theirs.entries, newId)
      twice = joined.both
      return joined.entries
    })
    refresh('lorebookVersions')
    offerUndo(!both ? 'Janitor’s version loaded.' : twice ? `Both versions are together. ${twice === 1 ? 'One entry' : `${twice} entries`} changed on both sides: yours is just below, switched off.` : 'Both versions are together.', async () => {
      const shown = onScreen.get(mine.id)
      await (shown ?? { flush }).flush()
      const old = await attempt(() => api.lorebooks.reload(mine.id, true))
      if (old) shown?.adopt(old, true)
    })
    return true
  }, [adopt, edit, flush])
  useEffect(() => {
    const me = { edit, settings, flush, adopt }
    here.current = true
    onScreen.set(id, me)
    return () => { here.current = false; if (onScreen.get(id) === me) onScreen.delete(id) }
  }, [id, edit, settings, flush, adopt])
  const dirty = useMemo(() => doc !== null && (doc.janitorId ? !sameEntries(doc.entries, base) : true), [doc, base])
  return { id, doc, failed, saving, dirty, moved, edit, undo, switching, flush, now, publish, take, settings, setCharacters }
}
