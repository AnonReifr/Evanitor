/**
 * Un bot fait à plusieurs, côté interface. L'écran suit la version du moteur (src-tauri/src/team) : ce que j'écris part avec
 * ce que je voyais avant, ce que les autres écrivent se pose sous ma frappe sans déplacer mon curseur.
 */
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { SHARED_FIELDS, type Bot, type FirstMessage, type SharedDoc, type Team, type TeamDoc, type TeamPerson } from '@shared/types'
import { merge3, moveCaret, same, type Json } from '@rules/merge'
import { api } from '@/platform/api'

export const useTeams = create<{ teams: Team[] }>(() => ({ teams: [] }))
export const teamOf = (botId: string | undefined): Team | undefined => useTeams.getState().teams.find((t) => t.botId === botId)
export const useTeam = (botId: string | undefined): Team | undefined => useTeams((s) => s.teams.find((t) => t.botId === botId))
const NOBODY: TeamPerson[] = []
/** Les autres personnes reliées. */
export const others = (team: Team | undefined): TeamPerson[] => team?.people.filter((p) => !p.me) ?? NOBODY

// ───────────── La fiche ─────────────
export interface Sheet { bot: Bot; messages: FirstMessage[] }
type Part = Partial<SharedDoc>
const toDoc = ({ bot, messages }: Sheet): SharedDoc => ({
  ...Object.fromEntries(SHARED_FIELDS.map((k) => [k, bot[k]])) as Omit<SharedDoc, 'messages'>,
  messages: messages.map(({ id, cardTitle, content, isCustom }) => ({ id, cardTitle, content, isCustom }))
})
function fromDoc({ messages: list, ...fields }: SharedDoc, { bot, messages }: Sheet): Sheet {
  const selected = list.find((m) => messages.find((x) => x.id === m.id)?.isSelected)?.id ?? list[0]?.id
  return { bot: { ...bot, ...fields }, messages: list.map((m, position) => ({ ...m, botId: bot.id, position, isSelected: m.id === selected })) }
}
const merged = (base: SharedDoc, mine: SharedDoc, theirs: SharedDoc): SharedDoc => merge3(base as never as Json, mine as never as Json, theirs as never as Json) as never as SharedDoc
const alike = (a: unknown, b: unknown): boolean => same(a as Json, b as Json)

interface Line { botId: string; rev: number; known: SharedDoc; sent: { seq: number; doc: SharedDoc } | null }
let line: Line | null = null
let seq = Date.now()

/** Ce bot est partagé et ouvert à l'écran : ses changements passent par ici. */
export const isLive = (botId: string): boolean => line?.botId === botId
export const isSharedField = (key: string): boolean => (SHARED_FIELDS as readonly string[]).includes(key)
export const leaveLine = (): void => { line = null }
/** Ouvre la fiche sur la version du moteur. */
export async function openLine(sheet: Sheet): Promise<Sheet> {
  line = null
  if (!teamOf(sheet.bot.id)) return sheet
  const now = await api.team.read(sheet.bot.id)
  line = { botId: now.botId, rev: now.rev, known: now.doc, sent: null }
  return fromDoc(now.doc, sheet)
}

/** Un mot en cours de composition (clavier du téléphone, accents) ne change pas sous les doigts. */
let composing = false
document.addEventListener('compositionstart', () => { composing = true })
document.addEventListener('compositionend', () => { composing = false })
async function calm(): Promise<void> {
  for (let i = 0; composing && i < 20; i++) await new Promise((done) => setTimeout(done, 100))
}

/** Une version du moteur arrive : rend la fiche à montrer, ou null si rien ne change. */
function take(next: TeamDoc, sheet: Sheet): Sheet | null {
  if (!line || line.botId !== next.botId || next.rev < line.rev) return null
  const { sent, known } = line
  const mine = sent !== null && next.ack === sent.seq
  if (next.rev === line.rev && !mine) return null
  const local = toDoc(sheet)
  // Pas encore reçue par le moteur : je refais ici ce qu'il fera de ma modification.
  const soon = sent && !mine ? merged(known, sent.doc, next.doc) : next.doc
  const doc = merged(sent?.doc ?? known, local, soon)
  line = { ...line, rev: next.rev, known: next.doc, sent: sent && !mine ? { ...sent, doc: soon } : null }
  return alike(doc, local) ? null : fromDoc(doc, sheet)
}
/** Montre la nouvelle version ; le curseur reste sur le mot où il était. */
export async function hear(next: TeamDoc, read: () => Sheet | null, show: (sheet: Sheet) => void): Promise<void> {
  await calm()
  const sheet = read()
  const after = sheet?.bot.id === next.botId ? take(next, sheet) : null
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
/** Envoie ce que j'ai changé. Rend la version du moteur qui le contient, ou null s'il n'y avait rien. */
export async function sendEdit(sheet: Sheet): Promise<TeamDoc | null> {
  if (!line || line.sent) return null
  const { known, botId } = line
  const doc = toDoc(sheet)
  const keys = (Object.keys(doc) as (keyof SharedDoc)[]).filter((k) => !alike(doc[k], known[k]))
  if (keys.length === 0) return null
  const part = (of: SharedDoc): Part => Object.fromEntries(keys.map((k) => [k, of[k]]))
  const mine = ++seq
  line = { ...line, sent: { seq: mine, doc } }
  try {
    return await api.team.edit(botId, mine, part(known), part(doc))
  } catch (error) {
    if (line?.sent?.seq === mine) line = { ...line, sent: null }
    throw error
  }
}

/** Dit aux autres dans quel champ j'écris. */
let place: string | null = null
export function tellPlace(botId: string, field: string | null): void {
  if (field === place || !teamOf(botId)) return
  place = field
  void api.team.at(botId, field).catch(() => undefined)
}
