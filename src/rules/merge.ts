/**
 * Deux personnes écrivent en même temps : fusion à trois, à partir du dernier état commun.
 * `mine` arrive sur `theirs`. Un texte se fusionne mot par mot, une liste par identifiant ; rien d'écrit n'est perdu.
 * Même code dans src-tauri/src/team/merge.rs : tests/shared.test.ts compare les deux.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Keyed = { id: string; [key: string]: Json }

export function same(a: Json, b: Json): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]!))
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k]!, b[k]!))
}

// ───────────── Textes ─────────────
interface Hunk { start: number; end: number; text: string[] }
/** Au-delà, un seul grand changement : la comparaison fine coûterait trop. */
const LIMIT = 1_000_000
const words = (text: string): string[] => text.match(/[\p{Alphabetic}\p{N}_]+|\p{White_Space}+|[^\p{Alphabetic}\p{N}_\p{White_Space}]/gu) ?? []

/** Ce qui a changé entre deux suites de morceaux, sans leur début ni leur fin communs. */
function span(a: string[], b: string[]): Hunk {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let tail = 0
  while (tail < a.length - start && tail < b.length - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return { start, end: a.length - tail, text: b.slice(start, b.length - tail) }
}
function hunks(a: string[], b: string[]): Hunk[] {
  const whole = span(a, b)
  const old = a.slice(whole.start, whole.end)
  const next = whole.text
  if (old.length === 0 && next.length === 0) return []
  if (old.length === 0 || next.length === 0 || old.length * next.length > LIMIT) return [whole]
  const width = next.length + 1
  const common = new Uint32Array((old.length + 1) * width)
  for (let i = old.length - 1; i >= 0; i--) for (let j = next.length - 1; j >= 0; j--) {
    common[i * width + j] = old[i] === next[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!)
  }
  const out: Hunk[] = []
  let open: Hunk | null = null
  let i = 0
  let j = 0
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      open = null
      i++
      j++
      continue
    }
    if (!open) out.push(open = { start: whole.start + i, end: whole.start + i, text: [] })
    if (j >= next.length || (i < old.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) {
      i++
      open.end++
    } else open.text.push(next[j++]!)
  }
  return out
}
/** Le même passage touché des deux côtés : lettre par lettre, puis l'un après l'autre. */
function both(base: string, mine: string, theirs: string): string {
  if (mine === theirs || mine === base) return theirs
  if (theirs === base) return mine
  const letters = [...base]
  const a = span(letters, [...theirs])
  const b = span(letters, [...mine])
  const cut = (from: number, to?: number): string => letters.slice(from, to).join('')
  if (a.end <= b.start) return cut(0, a.start) + a.text.join('') + cut(a.end, b.start) + b.text.join('') + cut(b.end)
  if (b.end <= a.start) return cut(0, b.start) + b.text.join('') + cut(b.end, a.start) + a.text.join('') + cut(a.end)
  return cut(0, Math.min(a.start, b.start)) + a.text.join('') + b.text.join('') + cut(Math.max(a.end, b.end))
}
export function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === theirs || mine === base) return theirs
  if (theirs === base) return mine
  const old = words(base)
  const a = hunks(old, words(theirs))
  const b = hunks(old, words(mine))
  /** Le passage de `start` à `end`, vu d'un côté. */
  const seen = (start: number, end: number, list: Hunk[]): string => {
    let out = ''
    let at = start
    for (const h of list) {
      out += old.slice(at, h.start).join('') + h.text.join('')
      at = h.end
    }
    return out + old.slice(at, end).join('')
  }
  let out = ''
  let at = 0
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const x = a[i]
    const y = b[j]
    const first = !y || (x && (x.start < y.start || (x.start === y.start && x.end <= y.end))) ? x! : y
    const start = first.start
    let end = first.end
    const [i0, j0] = [i, j]
    const near = (h: Hunk | undefined): boolean => h !== undefined && (h === first || h.start < end || (h.start === start && start === end))
    for (;;) {
      if (near(a[i])) end = Math.max(end, a[i++]!.end)
      else if (near(b[j])) end = Math.max(end, b[j++]!.end)
      else break
    }
    out += old.slice(at, start).join('') + both(old.slice(start, end).join(''), seen(start, end, b.slice(j0, j)), seen(start, end, a.slice(i0, i)))
    at = end
  }
  return out + old.slice(at).join('')
}

// ───────────── Listes et fiches ─────────────
const isKeyed = (v: Json): v is Keyed[] => Array.isArray(v) && v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x) && typeof x.id === 'string')
const isTexts = (v: Json): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')

function mergeKeyed(base: Keyed[], mine: Keyed[], theirs: Keyed[]): Json {
  const find = (list: Keyed[], id: string): Keyed | undefined => list.find((x) => x.id === id)
  const kept = (list: Keyed[], other: Keyed[]): string => list.filter((x) => find(other, x.id)).map((x) => x.id).join(' ')
  // J'ai changé l'ordre : le mien. Sinon, celui de l'autre.
  const mineLeads = kept(mine, base) !== kept(base, mine)
  const [lead, other] = mineLeads ? [mine, theirs] : [theirs, mine]
  /** Retiré d'un côté : il ne revient que si l'autre côté l'a changé entre-temps. */
  const stays = (item: Keyed, elsewhere: Keyed[]): boolean => {
    const before = find(base, item.id)
    return find(elsewhere, item.id) !== undefined || !before || !same(before, item)
  }
  const ids = lead.filter((x) => stays(x, other)).map((x) => x.id)
  other.forEach((item, at) => {
    if (find(lead, item.id) || !stays(item, lead)) return
    let place = 0
    for (let k = at - 1; k >= 0; k--) {
      const near = ids.indexOf(other[k]!.id)
      if (near >= 0) {
        place = near + 1
        break
      }
    }
    ids.splice(place, 0, item.id)
  })
  return ids.map((id) => {
    const [m, t] = [find(mine, id), find(theirs, id)]
    return m && t ? merge3(find(base, id) ?? {}, m, t) : (m ?? t)!
  })
}

export function merge3(base: Json, mine: Json, theirs: Json): Json {
  if (same(mine, base) || same(mine, theirs)) return theirs
  if (same(theirs, base)) return mine
  if (typeof mine === 'string' && typeof theirs === 'string') return mergeText(typeof base === 'string' ? base : '', mine, theirs)
  if (Array.isArray(mine) || Array.isArray(theirs)) {
    const old = Array.isArray(base) ? base : []
    if (isTexts(mine) && isTexts(theirs) && isTexts(old)) return [...theirs.filter((t) => mine.includes(t) || !old.includes(t)), ...mine.filter((t) => !theirs.includes(t) && !old.includes(t))]
    return isKeyed(mine) && isKeyed(theirs) && isKeyed(old) ? mergeKeyed(old, mine, theirs) : mine
  }
  if (typeof mine === 'object' && typeof theirs === 'object' && mine && theirs) {
    const old = typeof base === 'object' && base && !Array.isArray(base) ? base : {}
    const keys = new Set([...Object.keys(theirs), ...Object.keys(mine)])
    return Object.fromEntries([...keys].map((k) => [k, merge3(old[k] ?? null, mine[k] ?? null, theirs[k] ?? null)]))
  }
  return mine
}

/** Où se retrouve le curseur quand le texte change sous lui. */
export function moveCaret(before: string, after: string, at: number): number {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let tail = 0
  while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  if (at <= start) return at
  return at >= before.length - tail ? at + after.length - before.length : after.length - tail
}
