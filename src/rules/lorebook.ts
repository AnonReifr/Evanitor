/**
 * Les entrées d'un lorebook. Elles restent exactement comme Janitor les écrit : ce fichier les lit, et ne
 * change que le champ voulu. Noms relevés dans les réponses de Janitor et dans le code public de son site.
 */
import type { LorebookDoc, LoreEntry } from '@shared/types'

const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback)
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

// ───────────── Mots-clés ─────────────
/** Coupe aux virgules, sauf dans une expression /…/ : elle reste entière. */
export function splitKeys(raw: string): string[] {
  const out: string[] = []
  for (let at = 0; at < raw.length;) {
    const rest = raw.slice(at)
    const regex = /^\s*(\/(?:\\.|[^\\/\n])+\/[a-z]*)\s*(?:,|$)/.exec(rest)
    const piece = regex ? regex[0] : /^[^,\n]*[,\n]?/.exec(rest)![0]
    const key = (regex ? regex[1]! : piece.replace(/[,\n]$/, '')).trim()
    if (key) out.push(key)
    at += Math.max(1, piece.length)
  }
  return out
}
/** Une expression commencée par « / » et pas encore refermée : la virgule en fait partie. */
export const openRegex = (typing: string): boolean => /^\s*\/(?:\\.|[^\\/])*$/.test(typing)
const REGEX = /^\/((?:\\.|[^\\/\n])+)\/([a-z]*)$/
export const isRegex = (key: string): boolean => REGEX.test(key)
const LETTER = /[\p{L}\p{N}_]/u
const plain = (s: string, sensitive: boolean): string => (sensitive ? s : s.toLowerCase()).replace(/\s+/g, ' ')
/** Un mot-clé simple se cherche sans expression : 200 entrées restent instantanées à chaque lettre tapée. */
function finder(key: string, whole: boolean, sensitive: boolean): { test(text: string): boolean } {
  const wanted = plain(key.trim(), sensitive)
  return {
    test: (text) => {
      const heard = plain(text, sensitive)
      for (let at = heard.indexOf(wanted); wanted && at >= 0; at = heard.indexOf(wanted, at + 1)) {
        if (!whole || !(LETTER.test(heard[at - 1] ?? ' ') || LETTER.test(heard[at + wanted.length] ?? ' '))) return true
      }
      return false
    }
  }
}
const compiled = new Map<string, { test(text: string): boolean } | null>()
/** Ce qui reconnaît un mot-clé dans un texte ; null si l'expression est invalide. */
export function matcher(key: string, whole: boolean, sensitive: boolean): { test(text: string): boolean } | null {
  const id = `${whole}|${sensitive}|${key}`
  let found = compiled.get(id)
  if (found === undefined) {
    const [, pattern, flags] = REGEX.exec(key) ?? []
    try {
      found = pattern === undefined ? finder(key, whole, sensitive) : new RegExp(pattern, [...new Set(flags!.replace(/[^imsu]/g, '') + (sensitive ? '' : 'i'))].join(''))
    } catch {
      found = null
    }
    if (compiled.size > 5000) compiled.clear()
    compiled.set(id, found)
  }
  return found
}
/** Sans les mots-clés répétés. La casse ne compte que si l'entrée la regarde. */
export function withoutRepeats(keys: string[], sensitive: boolean): string[] {
  const seen = new Set<string>()
  return keys.filter((k) => {
    const id = sensitive || isRegex(k) ? k.trim() : k.trim().toLowerCase()
    return !seen.has(id) && Boolean(seen.add(id))
  })
}

// ───────────── Lire une entrée ─────────────
export const LOGIC = [[0, 'at least one is present'], [3, 'all are present'], [2, 'none is present'], [1, 'not all are present']] as const
/** Valeurs de départ d'une entrée sur Janitor. Un champ absent vaut ceci. */
const DEFAULTS: Record<string, unknown> = {
  name: '', key: [], keysRaw: '', content: '', enabled: true, constant: false, matchWholeWords: true, case_sensitive: false, keysecondary: [], keysecondaryRaw: '', selectiveLogic: 0,
  probability: 100, minMessages: 0, activationMode: 'standard', activationScript: '', inclusionGroupRaw: '', groupWeight: 100, prioritizeInclusion: false, keyMatchPriority: false,
  tags: [], comment: '', category: 'general', extensions: {}
}
const words = (v: unknown, raw: unknown): string[] => (Array.isArray(v) ? v.map(text).filter((k) => k.trim() !== '') : splitKeys(text(raw) || text(v)))
export interface EntryView {
  /** Ce que la liste montre quand l'entrée n'a pas de nom. */
  label: string
  name: string; keys: string[]; content: string; on: boolean; always: boolean
  whole: boolean; sensitive: boolean; secondary: string[]; logic: number; chance: number; from: number
  advanced: boolean; code: string
  groups: string[]; weight: number; byOrder: boolean; byMatches: boolean
  tags: string[]; comment: string
}
const views = new WeakMap<LoreEntry, EntryView>()
export function view(e: LoreEntry): EntryView {
  let v = views.get(e)
  if (!v) {
    const keys = words(e.key ?? e.keys, e.keysRaw)
    const name = text(e.name)
    v = {
      name, keys, label: name.trim() || text(e.comment).trim().slice(0, 80) || keys.slice(0, 2).join(', ') || 'New entry', content: text(e.content), on: e.enabled !== false, always: e.constant === true,
      whole: e.matchWholeWords !== false, sensitive: e.case_sensitive === true, secondary: words(e.keysecondary, e.keysecondaryRaw), logic: num(e.selectiveLogic, 0),
      chance: Math.min(100, Math.max(0, num(e.probability, 100))), from: Math.max(0, num(e.minMessages, 0)), advanced: text(e.activationMode) === 'advanced', code: text(e.activationScript),
      groups: text(e.inclusionGroupRaw).split(',').map((g) => g.trim()).filter(Boolean), weight: Math.max(0, num(e.groupWeight, 100)), byOrder: e.prioritizeInclusion === true, byMatches: e.keyMatchPriority === true,
      tags: Array.isArray(e.tags) ? e.tags.map(text).filter(Boolean) : [], comment: text(e.comment)
    }
    views.set(e, v)
  }
  return v
}
export const keysPatch = (e: LoreEntry, keys: string[]): Partial<LoreEntry> => ({ key: keys, keysRaw: keys.join(', '), ...('keywordsRaw' in e ? { keywordsRaw: keys.join(', ') } : {}) })
export const secondaryPatch = (keys: string[]): Partial<LoreEntry> => ({ keysecondary: keys, keysecondaryRaw: keys.join(', ') })
/** Une entrée vide, comme celle que le site crée. */
export const newEntry = (id: string): LoreEntry => ({ category: 'general', content: '', enabled: true, id, key: [], keysRaw: '', minMessages: 0, priority: 5, probability: 100 })
const isBlank = (e: LoreEntry): boolean => { const v = view(e); return !v.name.trim() && !v.content.trim() && v.keys.length === 0 && !v.code.trim() }

// ───────────── Réglages dont Janitor n'écrit le nom qu'une fois utilisés ─────────────
/** Relevé dans les entrées venues de Janitor : l'app ne devine aucun nom ni aucune valeur. */
export interface LateField { field: string; values: (string | number)[] }
export type Late = Partial<Record<'depth' | 'placement' | 'position', LateField>>
const LATE: [keyof Late, RegExp][] = [['depth', /depth/i], ['placement', /placement/i], ['position', /position/i]]
export function learn(entries: LoreEntry[], known: Late = {}): Late {
  let next = known
  for (const e of entries) {
    for (const [field, value] of Object.entries(e)) {
      if (field in DEFAULTS || (typeof value !== 'string' && typeof value !== 'number') || value === '') continue
      const what = LATE.find(([, name]) => name.test(field))?.[0]
      if (!what || (next[what] && next[what].field !== field) || next[what]?.values.includes(value)) continue
      next = { ...next, [what]: { field, values: [...(next[what]?.values ?? []), value] } }
    }
  }
  return next
}
/** « Personality », « Scenario »… pour une valeur de Janitor ; la valeur elle-même si elle ne se lit pas. */
export const placeName = (value: string | number): string => {
  const known = ([[/person/i, 'Personality'], [/scen/i, 'Scenario'], [/exam|dialog/i, 'Example Dialogs'], [/before|above/i, 'Before'], [/after|below/i, 'After'], [/default/i, 'Default']] as const).find(([r]) => r.test(String(value)))
  return known?.[1] ?? `Option ${value}`
}
export const lateValue = (e: LoreEntry, late: LateField | undefined): string => (late ? text(e[late.field]) : '')

/** Combien de réglages de « More options » ne sont plus à leur valeur de départ. */
export function changedOptions(e: LoreEntry, late: Late): number {
  const v = view(e)
  return [
    !v.whole, v.sensitive, v.secondary.length > 0, v.chance !== 100, v.from > 0, v.advanced, v.groups.length > 0, v.weight !== 100, v.byOrder, v.byMatches, v.tags.length > 0, v.comment.trim() !== '',
    ...[late.depth, late.placement, late.position].map((f) => { const x = lateValue(e, f); return x !== '' && !/^default$/i.test(x) })
  ].filter(Boolean).length
}

// ───────────── Comparer et ranger ─────────────
/** Des copies d'un autre champ, ou le rang : le site ne les compare pas non plus. */
const MIRRORS = new Set(['insertion_order', 'priority', 'keysRaw', 'keysecondaryRaw', 'keywordsRaw'])
const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical) : isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v)
const prints = new WeakMap<LoreEntry, string>()
function print(e: LoreEntry): string {
  let p = prints.get(e)
  if (p === undefined) {
    p = JSON.stringify(canonical(Object.fromEntries(Object.entries(e).filter(([k, x]) => !MIRRORS.has(k) && x !== undefined && !(k in DEFAULTS && JSON.stringify(x) === JSON.stringify(DEFAULTS[k]))))))
    prints.set(e, p)
  }
  return p
}
export const sameEntries = (a: LoreEntry[], b: LoreEntry[]): boolean => a === b || (a.length === b.length && a.every((e, i) => e === b[i] || print(e) === print(b[i]!)))

/** Rang de chaque entrée, écrit comme Janitor : 1, 2, 3… et 100, 200, 300… La première a le plus d'influence. */
const ranked = (e: LoreEntry, at: number): LoreEntry => (e.priority === at + 1 && (!('insertion_order' in e) || e.insertion_order === (at + 1) * 100) ? e : { ...e, insertion_order: (at + 1) * 100, priority: at + 1 })
const rank = (entries: LoreEntry[]): LoreEntry[] => entries.map(ranked)
export function move(entries: LoreEntry[], from: number, to: number): LoreEntry[] {
  const goal = Math.min(entries.length - 1, Math.max(0, to))
  if (from === goal || !entries[from]) return entries
  const next = entries.toSpliced(from, 1)
  return rank(next.toSpliced(goal, 0, entries[from]))
}
/** Ajoute des entrées sous les autres. Les anciennes ne bougent pas ; seule une entrée encore vide laisse sa place. */
export function append(entries: LoreEntry[], added: LoreEntry[], makeId: () => string): LoreEntry[] {
  const kept = entries.filter((e) => !isBlank(e))
  const seen = new Set(kept.map((e) => e.id))
  const fresh = added.map((e) => {
    const id = e.id && !seen.has(e.id) ? e.id : makeId()
    seen.add(id)
    return id === e.id ? e : { ...e, id }
  })
  return [...kept, ...(kept.length ? fresh.map((e, i) => ranked(e, kept.length + i)) : fresh)]
}

/**
 * Réunit deux versions parties de la même : la leur, plus mes changements. Une entrée changée des deux côtés garde
 * la leur, et la mienne la suit, éteinte : rien n'est perdu ni compté deux fois.
 */
export function combine(base: LoreEntry[], mine: LoreEntry[], theirs: LoreEntry[], makeId: () => string): { entries: LoreEntry[]; both: number } {
  const before = new Map(base.map((e) => [e.id, print(e)]))
  const own = new Map(mine.map((e) => [e.id, e]))
  const online = new Set(theirs.map((e) => e.id))
  let both = 0
  const entries = theirs.flatMap((e) => {
    const m = own.get(e.id)
    const old = before.get(e.id)
    if (!m) return old === print(e) ? [] : [e]
    if (print(m) === old || print(m) === print(e)) return [e]
    if (print(e) === old) return [m]
    both++
    return [e, { ...m, id: makeId(), name: `${view(m).label} (my version)`, enabled: false }]
  })
  // Mes nouvelles entrées, et celles que j'avais changées alors que le site les supprimait.
  for (const m of mine) if (!online.has(m.id) && !isBlank(m) && before.get(m.id) !== print(m)) entries.push(m)
  return { entries: rank(entries), both }
}
/** Entrées tapées dans la vue JSON. Rien n'y change, sauf un identifiant manquant ou répété. Null : ce n'est pas une liste d'entrées. */
export function parseEntries(source: string, makeId: () => string): LoreEntry[] | null {
  try {
    const list = JSON.parse(source) as unknown
    if (!Array.isArray(list) || !list.every(isObject)) return null
    const seen = new Set<string>()
    return list.map((raw) => {
      const id = text(raw.id)
      const free = id !== '' && !seen.has(id)
      const own = free ? id : makeId()
      seen.add(own)
      return (free ? raw : { ...raw, id: own }) as LoreEntry
    })
  } catch {
    return null
  }
}

/** Ce qui empêche l'envoi. Le reste (texte ou mots-clés vides) se signale, sans bloquer. */
export const lorebookProblem = (doc: Pick<LorebookDoc, 'title'>): { field: string; message: string } | null => (doc.title.trim() ? null : { field: 'lb-title', message: 'Give the lorebook a name.' })
export function entryNote(e: LoreEntry): string | null {
  const v = view(e)
  if (!v.on || v.advanced) return null
  if (!v.content.trim()) return 'No content yet'
  return v.keys.length || v.always ? null : 'No keys yet'
}

// ───────────── Essayer une phrase ─────────────
export interface Verdict { id: string; state: 'on' | 'maybe' | 'off'; why: string; matched: number }
interface Candidate { e: LoreEntry; v: EntryView; hit: string; matched: number; luck: string[]; lost: string }
const quoted = (k: string): string => (isRegex(k) ? k : `“${k}”`)
const LOGIC_FAILS: Record<number, string> = { 0: 'no secondary key is present', 1: 'all the secondary keys are present', 2: 'a secondary key is present', 3: 'a secondary key is missing' }

/** Entrées touchées par ces messages, avant le hasard ; ou la raison pour laquelle elles ne le sont pas. */
function reach(e: LoreEntry, depth: number, messages: string[]): Candidate | string {
  const v = view(e)
  if (!v.on) return 'Switched off'
  if (v.advanced) return { e, v, hit: 'runs its own script on Janitor', matched: 0, luck: ['script'], lost: '' }
  if (!v.content.trim()) return 'No content yet'
  let hit = 'always on'
  let matched = 0
  if (!v.always) {
    if (!v.keys.length) return 'No keys yet'
    const heard = messages.slice(-depth).join('\n')
    const has = (k: string): boolean => matcher(k, v.whole, v.sensitive)?.test(heard) ?? false
    const found = v.keys.filter(has)
    matched = found.length
    if (!found.length) return messages.length > depth ? `None of its keys is in the last ${depth} message${depth === 1 ? '' : 's'}` : 'None of its keys is present'
    hit = `matched ${found.slice(0, 3).map(quoted).join(', ')}`
    if (v.secondary.length) {
      const count = v.secondary.filter(has).length
      const all = count === v.secondary.length
      if (!(v.logic === 0 ? count > 0 : v.logic === 1 ? !all : v.logic === 2 ? count === 0 : all)) return `Key found, but ${LOGIC_FAILS[v.logic] ?? LOGIC_FAILS[0]}`
    }
  }
  if (messages.length < v.from) return `Key found, but it waits for message ${v.from} (this is message ${messages.length})`
  if (v.chance === 0) return 'Key found, but its probability is 0%'
  return { e, v, hit, matched, luck: v.chance < 100 ? [`${v.chance}% chance`] : [], lost: '' }
}
const depthOf = (e: LoreEntry, doc: { depth: number }, late: Late): number => Math.max(1, num(late.depth ? e[late.depth.field] : undefined, doc.depth))

/** Ce que chaque entrée ferait après ces messages. « maybe » : le résultat dépend du hasard, ou d'un script. */
export function tryMessages(doc: Pick<LorebookDoc, 'entries' | 'depth'>, messages: string[], late: Late = {}): Verdict[] {
  const found = doc.entries.map((e) => reach(e, depthOf(e, doc, late), messages))
  const live = found.filter((c): c is Candidate => typeof c !== 'string')
  // Un groupe ne laisse passer qu'une entrée.
  for (const group of new Set(live.flatMap((c) => c.v.groups))) {
    let rivals = live.filter((c) => !c.lost && c.v.groups.includes(group))
    if (rivals.length < 2) continue
    if (rivals.some((c) => c.v.byMatches)) {
      const best = Math.max(...rivals.map((c) => c.matched))
      for (const c of rivals) if (c.matched < best) c.lost = `Group “${group}”: another entry matches more keys`
      rivals = rivals.filter((c) => !c.lost)
      if (rivals.length < 2) continue
    }
    if (rivals.some((c) => c.v.byOrder)) {
      const sure = rivals.findIndex((c) => c.luck.length === 0)
      rivals.forEach((c, i) => {
        if (sure >= 0 && i > sure) c.lost = `Group “${group}”: “${rivals[sure]!.v.label}” goes first`
        else if (i > 0) c.luck.push(`after others in “${group}”`)
      })
    } else for (const c of rivals) c.luck.push(`one of ${rivals.length} in “${group}”`)
  }
  return doc.entries.map((e, i) => {
    const c = found[i]!
    if (typeof c === 'string') return { id: e.id, state: 'off', why: c, matched: 0 }
    if (c.lost) return { id: e.id, state: 'off', why: c.lost, matched: c.matched }
    return { id: e.id, state: c.luck.length ? 'maybe' : 'on', why: [c.hit, ...c.luck.filter((l) => l !== 'script')].join(' · '), matched: c.matched }
  })
}
/** Un tirage : les entrées que ce message réveille vraiment dans le chat de test. */
export function activate(doc: Pick<LorebookDoc, 'entries' | 'depth'>, messages: string[], random: () => number = Math.random, late: Late = {}): LoreEntry[] {
  const verdicts = new Map(tryMessages(doc, messages, late).map((v) => [v.id, v]))
  let up = doc.entries.filter((e) => { const v = view(e); return verdicts.get(e.id)!.state !== 'off' && !v.advanced && (v.chance >= 100 || random() * 100 < v.chance) })
  for (const group of new Set(up.flatMap((e) => view(e).groups))) {
    const rivals = up.filter((e) => view(e).groups.includes(group))
    if (rivals.length < 2) continue
    let winner = rivals[0]!
    if (!rivals.some((e) => view(e).byOrder)) {
      let ball = random() * rivals.reduce((sum, e) => sum + view(e).weight, 0)
      winner = rivals.find((e) => (ball -= view(e).weight) < 0) ?? winner
    }
    up = up.filter((e) => e === winner || !rivals.includes(e))
  }
  return up
}

// ───────────── Importer un fichier ─────────────
/** Tous les champs que Janitor écrit, dans son ordre. */
const full = (id: string, patch: Record<string, unknown>): LoreEntry => ({
  activationMode: 'standard', activationScript: '', case_sensitive: false, category: 'general', comment: '', constant: false, content: '', enabled: true, extensions: {}, groupWeight: 100, id, inclusionGroupRaw: '',
  insertion_order: 100, key: [], keyMatchPriority: false, keysecondary: [], keysecondaryRaw: '', keysRaw: '', matchWholeWords: true, minMessages: 0, name: '', prioritizeInclusion: false, priority: 1, probability: 100,
  selectiveLogic: 0, tags: [], ...patch
})
const JANITOR_ONLY = ['keysRaw', 'activationMode', 'keywordsRaw', 'inclusionGroupRaw', 'minMessages', 'category']
/** Une entrée SillyTavern ou Chub, réécrite avec les champs de Janitor. */
function convert(raw: Record<string, unknown>, id: string): LoreEntry {
  const ext = isObject(raw.extensions) ? raw.extensions : {}
  const get = (...names: string[]): unknown => names.map((n) => raw[n] ?? ext[n]).find((v) => v !== undefined && v !== null)
  const key = words(get('key', 'keys', 'keywords'), '')
  const secondary = raw.selective === false ? [] : words(get('keysecondary', 'secondary_keys'), '')
  const group = text(get('group'))
  return full(id, {
    name: text(get('comment', 'name')).trim(), key, keysRaw: key.join(', '), content: text(get('content', 'entry')), enabled: raw.disable !== true && raw.enabled !== false, constant: raw.constant === true,
    keysecondary: secondary, keysecondaryRaw: secondary.join(', '), selectiveLogic: num(get('selectiveLogic'), 0), probability: get('useProbability') === false ? 100 : num(get('probability'), 100),
    minMessages: num(get('minMessages', 'delay'), 0), case_sensitive: get('caseSensitive', 'case_sensitive') === true, matchWholeWords: get('matchWholeWords', 'match_whole_words') !== false,
    inclusionGroupRaw: group, groupWeight: num(get('groupWeight', 'group_weight'), 100), prioritizeInclusion: get('groupOverride', 'group_override') === true, keyMatchPriority: get('useGroupScoring', 'use_group_scoring') === true
  })
}
export interface Import { title: string; description: string; entries: LoreEntry[]; converted: boolean }
const NOTHING = 'No lorebook entry was found in this file.'
/** Entrées d'un JSON de Janitor, SillyTavern ou Chub. Celles de Janitor ne sont pas touchées. */
export function readJson(source: string, makeId: () => string): Import {
  const head = JSON.parse(source) as unknown
  let value = head
  for (const step of ['data', 'character_book', 'entries', 'lorebook', 'script']) if (isObject(value) && step in value) value = value[step]
  if (typeof value === 'string') value = JSON.parse(value)
  const items = Array.isArray(value) ? value : isObject(value) ? Object.values(value) : []
  if (!items.length || !items.every(isObject)) throw new Error(NOTHING)
  const mine = (raw: Record<string, unknown>): boolean => typeof raw.content === 'string' && Array.isArray(raw.key) && !('uid' in raw) && JANITOR_ONLY.some((f) => f in raw)
  const converted = !items.every(mine)
  let rows = items
  // SillyTavern : le plus grand « order » pèse le plus. Chez Janitor, c'est l'entrée du haut.
  const order = (raw: Record<string, unknown>): number => num(raw.order ?? raw.insertion_order, 100)
  if (converted) rows = items.map((raw, i) => ({ raw, i })).sort((a, b) => order(b.raw) - order(a.raw) || a.i - b.i).map(({ raw }) => raw)
  const entries = rows.map((raw) => (mine(raw) ? { ...raw, id: text(raw.id) || makeId() } : convert(raw, makeId())) as LoreEntry)
  if (entries.every(isBlank)) throw new Error(NOTHING)
  const named = isObject(head) ? head : {}
  return { title: text(named.title) || text(named.name), description: text(named.description), entries: converted ? rank(entries) : entries, converted }
}
/** Un texte : chaque titre Markdown fait une entrée, « Keys: … » donne ses mots-clés. Sans titre, le fichier en fait une seule. */
export function readText(source: string, fileName: string, makeId: () => string): Import {
  const name = fileName.replace(/\.[^.]*$/, '')
  const body = source.replace(/\r\n?/g, '\n').trim()
  if (!body) throw new Error('This file is empty.')
  const parts = body.split(/^(?=#{1,6}\s+\S)/m).filter((p) => p.trim())
  const entries = parts.map((part, i) => {
    const [, title = '', rest = part] = /^#{1,6}[ \t]+([^\n]+)\n?([\s\S]*)$/.exec(part) ?? []
    const line = /^[ \t>*_-]*keys?(?:words?)?[*_]*\s*:[*_]*[ \t]*(.+)$/im.exec(rest)
    const label = title.replace(/\s*#*\s*$/, '') || name
    const key = line ? splitKeys(line[1]!) : [label]
    return full(makeId(), { name: label, key, keysRaw: key.join(', '), content: (line ? rest.replace(line[0], '') : rest).trim(), insertion_order: (i + 1) * 100, priority: i + 1 })
  })
  return { title: name, description: '', entries, converted: true }
}
