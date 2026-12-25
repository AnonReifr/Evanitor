import type { BioBlock, BioDoc, Bot, BotImage, DiscordLink, FirstMessage, SlotId } from '@shared/types'
import { composePersonality } from './sheet'
import { themeById, type ThemeParts } from './bioThemes'

interface BioImages {
  /** URL de l'image, ou null si elle n'est pas encore disponible. */
  get(slot: SlotId, position: number): string | null
  count(slot: SlotId): number
}
export interface BioContext {
  title: string
  chatName: string
  messages: FirstMessage[]
  images: BioImages
  /** Compte les tokens d’un texte. */
  count(text: string): number
  permanentTokens(): number
  discordLinks: DiscordLink[]
}

/** Une image du bot pas encore en ligne : la bio la cite par son numéro, et son adresse arrive à l'envoi. */
const REF = /jcs:([0-9a-f-]{36})/g
export const imageRef = (image: BotImage): string => image.mediaUrl || `jcs:${image.id}`
/** La bio telle qu'elle part : chaque numéro devient l'adresse en ligne, et une image sans adresse n'y est pas. */
export function finalBio(html: string, images: BotImage[]): string {
  const urls = new Map(images.filter((i) => i.mediaUrl && !i.isPrivate && i.slot !== 'perso').map((i) => [i.id, escapeHtml(i.mediaUrl)]))
  return html.replace(/<img\b[^>]*\bjcs:([0-9a-f-]{36})[^>]*>/gi, (tag, id: string) => (urls.has(id) ? tag : '')).replace(REF, (_, id: string) => urls.get(id) ?? '')
}
/** La même, pour l'écran : chaque numéro devient le fichier du disque. */
export const shownBio = (html: string, images: BotImage[]): string => html.replace(REF, (ref, id: string) => images.find((i) => i.id === id)?.src ?? ref)
/** L'inverse : ce que l'éditeur montre redevient ce qui se garde. */
export const keptBio = (html: string, images: BotImage[]): string => images.reduce((out, i) => (out.includes(i.src) ? out.replaceAll(i.src, `jcs:${i.id}`) : out), html)

/** draft : une image pas encore en ligne est citée par son numéro ; sinon elle est laissée de côté. */
export function makeBioContext(bot: Bot, messages: FirstMessage[], images: BotImage[], links: DiscordLink[], draft: boolean, count: (text: string) => number): BioContext {
  const usable = images.filter((i) => !i.isPrivate && i.slot !== 'perso' && i.qcStatus !== 'rejected')
  const inSlot = (slot: SlotId): BotImage[] =>
    usable.filter((i) => i.slot === slot).sort((a, b) => Number(b.chosen) - Number(a.chosen) || a.position - b.position)
  return {
    title: bot.title, chatName: bot.chatName, messages, discordLinks: links,
    count, permanentTokens: () => count(composePersonality(bot)) + count(bot.scenario),
    images: {
      count: (slot) => inSlot(slot).length,
      get: (slot, position) => {
        const image = inSlot(slot)[position]
        return image ? (draft ? imageRef(image) : image.mediaUrl) || null : null
      }
    }
  }
}

export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // Interdits dans le template console : on les remplace par des entités.
    .replace(/`/g, '&#96;').replace(/\$\{/g, '&#36;{')

const safeUrl = (url: string): string => (/^(https?:|jcs:)/i.test(url) ? escapeHtml(url) : '')

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}
function paragraphs(text: string): string {
  return text.trim().split(/\n\s*\n/).filter((p) => p.trim())
    .map((p) => `<p style="margin:10px 0">${inline(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')
}

/** Accroche courte d'un scénario : début du message, coupé sur une phrase. */
export function scenarioTeaser(content: string, max = 260): string {
  // Janitor ne remplace pas les macros dans une bio : le visiteur lirait « {{user}} » tel quel.
  const text = content.replace(/\{\{user\}\}['’]s/gi, 'your').replace(/\{\{user\}\}/gi, 'you').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  let teaser = stop > max / 2 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '') + '…'
  if ((teaser.match(/\*/g)?.length ?? 0) % 2) teaser += '*'
  return teaser
}

function renderBlock(block: BioBlock, t: ThemeParts, ctx: BioContext): string {
  const image = (slot: SlotId, position: number): string => safeUrl(ctx.images.get(slot, position) ?? '')
  const heading = (title: string): string => (title.trim() ? t.heading(inline(title)) : '')

  switch (block.type) {
    case 'top':
      return ''
    case 'about': {
      const src = image('about', 0)
      // Un titre sans rien dessous donnerait une section vide sur la page publique.
      if (!src && !block.body.trim()) return ''
      return heading(block.title) + (src ? t.picture(src, true) : '') + (block.body.trim() ? t.body(paragraphs(block.body)) : '')
    }
    case 'text':
      return block.body.trim() ? heading(block.title) + t.body(paragraphs(block.body)) : ''
    case 'quote':
      return block.body.trim() ? t.quote(inline(block.body).replace(/\n/g, '<br>')) : ''
    case 'divider':
      return t.divider()
    case 'html':
      return block.html
    case 'scenarios': {
      let index = 0
      const cards = [...ctx.messages].sort((x, y) => x.position - y.position).map((m) => {
        const position = m.isCustom ? 0 : index++
        if (!m.content.trim() && !m.cardTitle.trim()) return ''
        const src = m.isCustom ? image('custom', 0) : image('scenario', position)
        return t.card({
          image: src,
          title: inline(m.cardTitle || (m.isCustom ? 'Your own story' : `Scenario ${position + 1}`)),
          html: paragraphs(scenarioTeaser(m.content))
        })
      })
      return cards.some(Boolean) ? heading(block.title) + cards.join('') : ''
    }
    case 'gallery': {
      const total = ctx.images.count('gallery')
      const urls = Array.from({ length: total }, (_, i) => image('gallery', i)).filter(Boolean)
      if (urls.length === 0) return ''
      const items = block.columns === 1
        ? urls.map((u) => t.picture(u, true)).join('')
        : `<div style="display:flex;flex-wrap:wrap">${urls.map((u) => `<div style="flex:1 1 45%;min-width:140px">${t.picture(u, false)}</div>`).join('')}</div>`
      return heading(block.title) + items
    }
    case 'info': {
      const selected = ctx.messages.find((m) => m.isSelected)
      const facts = `${ctx.permanentTokens()} permanent tokens, ${ctx.count(selected?.content ?? '')} in the first message.`
      const preview = selected ? paragraphs(scenarioTeaser(selected.content, 420)) : ''
      return heading(block.title) + t.body(`<p style="margin:10px 0">${facts}</p>${preview}`)
    }
    case 'discord': {
      const links = ctx.discordLinks.filter((l) => safeUrl(l.url)).map((l) =>
        t.button({ href: safeUrl(l.url), image: l.image ? safeUrl(l.image) : '', label: inline(l.label) }))
      return links.length || block.body.trim() ? heading(block.title) + (block.body.trim() ? t.body(paragraphs(block.body)) : '') + links.join('') : ''
    }
  }
}

/** Une bio gardée en blocs, d'avant l'éditeur : elle reste entière tant que je n'y touche pas. */
export function buildBio(doc: BioDoc, ctx: BioContext): string {
  if (doc.manualHtml !== null) return doc.manualHtml
  const theme = themeById(doc.theme)
  const accent = doc.accent && /^#[0-9a-f]{6}$/i.test(doc.accent) ? doc.accent : theme.accent
  const parts = theme.build(accent)
  const body = doc.blocks.map((b) => renderBlock(b, parts, ctx)).filter(Boolean).join('\n')
  return `<p><img src="${safeUrl(ctx.images.get('top', 0) ?? '')}"></p>\n${parts.wrap(parts.opener() + body)}`
}

export const countImages = (html: string): number => html.match(/<img\b/gi)?.length ?? 0
export const IMAGE_GOAL = { min: 13, max: 37 }
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
