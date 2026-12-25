import type { JanitorNotice } from '@shared/types'

/** Un commentaire de Janitor : son GIF, un seul, est toujours à la fin. */
const GIF = /\[\[gif:klipy:(?:(sticker):)?([A-Za-z0-9_-]{1,128})\]\]\s*$/
export const EMOJI = /:([a-z0-9_-]{1,64}):/gi
export const emojiUrl = (name: string): string => `https://ella.janitorai.com/emojis/${name}.gif`
export interface GifRef { kind: 'gif' | 'sticker'; slug: string }
export function splitComment(text: string): { text: string; gif: GifRef | null } {
  const found = GIF.exec(text)
  return found ? { text: text.slice(0, found.index).trimEnd(), gif: { kind: found[1] ? 'sticker' : 'gif', slug: found[2]! } } : { text, gif: null }
}

/** La notification en une phrase, le nom du bot à part pour le mettre en gras. */
export interface NoticeLine { before: string; name: string; after: string }
const COUNTED = /\b(favorites?|favourites?|comments?|reviews?|likes?|chats?|messages?|repl(?:y|ies)|followers?)$/i
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
export function noticeLine(n: Pick<JanitorNotice, 'title' | 'body' | 'name'>): NoticeLine {
  const title = n.title.trim(), name = n.name.trim(), body = n.body.trim()
  const at = name ? title.indexOf(name) : -1
  if (at >= 0) return { before: title.slice(0, at), name, after: title.slice(at + name.length) }
  const start = title.replace(/[.:!\s]+$/, '')
  const join = (what: string): NoticeLine => ({ before: `${start}${COUNTED.test(start) ? ' on ' : ': '}`, name: what, after: '' })
  if (name) return join(name)
  // Sans nom connu, le second texte ne reste que s'il apprend quelque chose.
  const known = new Set(words(title)), told = words(body)
  return body && told.filter((w) => known.has(w)).length < told.length / 2 ? join(body) : { before: title || body, name: '', after: '' }
}
export interface NoticeGroup extends JanitorNotice { ids: string[]; line: NoticeLine }
/** Les notifications identiques n'en font qu'une : la plus récente, non lue si l'une d'elles l'est. */
export function groupNotices(list: JanitorNotice[]): NoticeGroup[] {
  const groups = new Map<string, NoticeGroup>()
  for (const n of list) {
    const line = noticeLine(n), key = `${line.before}${line.name}${line.after}\n${n.url}`, known = groups.get(key)
    if (!known) groups.set(key, { ...n, ids: [n.id], line })
    else {
      known.ids.push(n.id)
      known.read &&= n.read
      if (n.at > known.at) known.at = n.at
    }
  }
  return [...groups.values()]
}
