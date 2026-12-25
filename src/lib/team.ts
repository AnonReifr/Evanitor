/**
 * Un partage, côté interface. L'écran suit la version du moteur (src-tauri/src/team) : ce que j'écris part avec ce que je
 * voyais avant, ce que les autres écrivent se pose sous ma frappe sans déplacer mon curseur.
 */
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { SHARED_FIELDS, type Bot, type FirstMessage, type SharedDoc, type SharedLore, type Team, type TeamDoc, type TeamPerson } from '@shared/types'
import { merge3, moveCaret, same, type Json } from '@rules/merge'
import { api } from '@/platform/api'

export const useTeams = create<{ teams: Team[] }>(() => ({ teams: [] }))
export const teamOf = (id: string | undefined): Team | undefined => useTeams.getState().teams.find((t) => t.id === id)
export const useTeam = (id: string | undefined): Team | undefined => useTeams((s) => s.teams.find((t) => t.id === id))
const NOBODY: TeamPerson[] = []
/** Les autres personnes reliées. */
export const others = (team: Team | undefined): TeamPerson[] => team?.people.filter((p) => !p.me) ?? NOBODY

// ───────────── La voie partagée ─────────────
type Doc = SharedDoc | SharedLore
const merged = <D extends Doc>(base: D, mine: D, theirs: D): D => merge3(base as never as Json, mine as never as Json, theirs as never as Json) as never as D
const alike = (a: unknown, b: unknown): boolean => same(a as Json, b as Json)
let seq = Date.now()

/** Un document partagé ouvert à l'écran. */
export class Line<D extends Doc> {
  private sent: { seq: number; doc: D } | null = null
  private constructor(readonly id: string, private rev: number, public known: D) {}
  /** Part de la version du moteur ; null si rien n'est partagé sous ce nom. */
  static async open<D extends Doc>(id: string): Promise<Line<D> | null> {
    if (!teamOf(id)) return null
    const now = await api.team.read(id)
    return new Line(now.id, now.rev, now.doc as D)
  }
  /** Une version du moteur arrive : rend ce qu'il faut montrer, ou null si rien ne change. */
  take(next: TeamDoc, local: D): D | null {
    if (next.id !== this.id || next.rev < this.rev) return null
    const { sent, known } = this, theirs = next.doc as D
    const mine = sent !== null && next.ack === sent.seq
    if (next.rev === this.rev && !mine) return null
    // Pas encore reçue par le moteur : je refais ici ce qu'il fera de ma modification.
    const soon = sent && !mine ? merged(known, sent.doc, theirs) : theirs
    const doc = merged(sent?.doc ?? known, local, soon)
    this.rev = next.rev
    this.known = theirs
    this.sent = sent && !mine ? { ...sent, doc: soon } : null
    return alike(doc, local) ? null : doc
  }
  /** Envoie ce que j'ai changé. Rend la version du moteur qui le contient, ou null s'il n'y avait rien. */
  async send(doc: D): Promise<TeamDoc | null> {
    if (this.sent) return null
    const { known } = this
    const keys = (Object.keys(doc) as (keyof D)[]).filter((k) => !alike(doc[k], known[k]))
    if (keys.length === 0) return null
    const part = (of: D): Partial<D> => Object.fromEntries(keys.map((k) => [k, of[k]])) as Partial<D>
    const mine = ++seq
    this.sent = { seq: mine, doc }
    try {
      return await api.team.edit(this.id, mine, part(known), part(doc))
    } catch (error) {
      if (this.sent?.seq === mine) this.sent = null
      throw error
    }
  }
}

/** Un mot en cours de composition (clavier du téléphone, accents) ne change pas sous les doigts. */
let composing = false
document.addEventListener('compositionstart', () => { composing = true })
document.addEventListener('compositionend', () => { composing = false })
async function calm(): Promise<void> {
  for (let i = 0; composing && i < 20; i++) await new Promise((done) => setTimeout(done, 100))
}
/** Montre la nouvelle version ; le curseur reste sur le mot où il était. */
export async function hear<D extends Doc>(line: Line<D>, next: TeamDoc, read: () => D | null, show: (doc: D) => void): Promise<void> {
  await calm()
  const local = read()
  const after = local && line.take(next, local)
  if (!after) return
  const at = document.activeElement
  const text = at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === 'text') ? at : null
  const before = text && { value: text.value, start: text.selectionStart ?? 0, end: text.selectionEnd ?? 0, top: text.scrollTop }
  flushSync(() => show(after))
  if (text && before && text.value !== before.value) {
    text.setSelectionRange(moveCaret(before.value, text.value, before.start), moveCaret(before.value, text.value, before.end))
    text.scrollTop = before.top
  }
}

// ───────────── La fiche d'un bot ─────────────
export interface Sheet { bot: Bot; messages: FirstMessage[] }
const toDoc = ({ bot, messages }: Sheet): SharedDoc => ({
  ...Object.fromEntries(SHARED_FIELDS.map((k) => [k, bot[k]])) as Omit<SharedDoc, 'messages'>,
  messages: messages.map(({ id, cardTitle, content, isCustom }) => ({ id, cardTitle, content, isCustom }))
})
function fromDoc({ messages: list, ...fields }: SharedDoc, { bot, messages }: Sheet): Sheet {
  const selected = list.find((m) => messages.find((x) => x.id === m.id)?.isSelected)?.id ?? list[0]?.id
  return { bot: { ...bot, ...fields }, messages: list.map((m, position) => ({ ...m, botId: bot.id, position, isSelected: m.id === selected })) }
}
let sheetLine: Line<SharedDoc> | null = null
/** Ce bot est partagé et ouvert à l'écran : ses changements passent par ici. */
export const isLive = (botId: string): boolean => sheetLine?.id === botId
export const isSharedField = (key: string): boolean => (SHARED_FIELDS as readonly string[]).includes(key)
export const leaveLine = (): void => { sheetLine = null }
/** Ouvre la fiche sur la version du moteur. */
export async function openLine(sheet: Sheet): Promise<Sheet> {
  sheetLine = null
  sheetLine = await Line.open<SharedDoc>(sheet.bot.id)
  return sheetLine ? fromDoc(sheetLine.known, sheet) : sheet
}
export async function hearSheet(next: TeamDoc, read: () => Sheet | null, show: (sheet: Sheet) => void): Promise<void> {
  if (sheetLine?.id !== next.id) return
  await hear(sheetLine, next, () => { const sheet = read(); return sheet?.bot.id === next.id ? toDoc(sheet) : null }, (doc) => { const sheet = read(); if (sheet) show(fromDoc(doc, sheet)) })
}
export const sendEdit = (sheet: Sheet): Promise<TeamDoc | null> => sheetLine?.send(toDoc(sheet)) ?? Promise.resolve(null)

/** Dit aux autres dans quel champ j'écris. */
let place: string | null = null
export function tellPlace(id: string, field: string | null): void {
  const now = `${id} ${field}`
  if (now === place || !teamOf(id)) return
  place = now
  void api.team.at(id, field).catch(() => undefined)
}
