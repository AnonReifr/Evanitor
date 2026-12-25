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
export interface BioResult {
  html: string
  /** Emplacements demandés par les blocs mais sans URL. */
  missing: string[]
}

/** `local` = aperçu avec les fichiers du disque ; sinon seules les URLs Media Library comptent. */
export function makeBioContext(bot: Bot, messages: FirstMessage[], images: BotImage[], links: DiscordLink[], local: boolean, count: (text: string) => number): BioContext {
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
        return image ? (local ? image.src : image.mediaUrl) || null : null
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

function renderBlock(block: BioBlock, t: ThemeParts, ctx: BioContext, missing: string[]): string {
  const image = (slot: SlotId, position: number, label: string): string => {
    const url = ctx.images.get(slot, position)
    if (!url) missing.push(label)
    return url ? safeUrl(url) : ''
  }
  const heading = (title: string): string => (title.trim() ? t.heading(inline(title)) : '')

  switch (block.type) {
    case 'top':
      return ''
    case 'about': {
      const src = image('about', 0, 'About image')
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
        const src = m.isCustom
          ? image('custom', 0, 'Custom card')
          : image('scenario', position, `Scenario card ${position + 1}`)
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
      if (total === 0) missing.push('Gallery (no image)')
      const urls = Array.from({ length: total }, (_, i) => image('gallery', i, `Galerie ${i + 1}`)).filter(Boolean)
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

export function buildBio(doc: BioDoc, ctx: BioContext): BioResult {
  const missing: string[] = []
  const top = ctx.images.get('top', 0)
  if (!top) missing.unshift('Top image')
  if (doc.manualHtml !== null) return { html: doc.manualHtml, missing: [] }
  const theme = themeById(doc.theme)
  const accent = doc.accent && /^#[0-9a-f]{6}$/i.test(doc.accent) ? doc.accent : theme.accent
  const parts = theme.build(accent)
  const body = doc.blocks.map((b) => renderBlock(b, parts, ctx, missing)).filter(Boolean).join('\n')
  const first = `<p><img src="${top ? safeUrl(top) : ''}"></p>`
  return { html: `${first}\n${parts.wrap(parts.opener() + body)}`, missing }
}

// ───────────── Validation ─────────────
export interface BioIssue {
  level: 'error' | 'warning' | 'info'
  code: string
  message: string
}

export const countImages = (html: string): number => html.match(/<img\b/gi)?.length ?? 0
export const IMAGE_GOAL = { min: 13, max: 37 }

function luminance(color: string): number | null {
  if (/^white$/i.test(color)) return 1
  let hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1]
  let rgb: number[]
  if (hex) {
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join('')
    rgb = [0, 2, 4].map((i) => parseInt(hex!.slice(i, i + 2), 16))
  } else {
    const m = color.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i)
    if (!m) return null
    rgb = m.slice(1, 4).map(Number)
  }
  return (0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!) / 255
}

export function validateBio(html: string): BioIssue[] {
  const issues: BioIssue[] = []
  const add = (level: BioIssue['level'], code: string, message: string): void => {
    issues.push({ level, code, message })
  }
  let decoded = html
  try {
    decoded += '\n' + decodeURIComponent(html.replace(/%(?![0-9a-f]{2})/gi, '%25'))
  } catch {
    // HTML avec des séquences % invalides : on valide le texte brut.
  }

  if (html.includes('`')) add('error', 'backtick', 'A backtick (`) would break the console script. Remove it.')
  if (html.includes('${')) add('error', 'template', 'The sequence “${” would break the console script. Remove it.')

  const first = html.match(/^\s*<p>\s*<img\s+src="([^"]*)"\s*\/?>\s*<\/p>/i)
  if (!first) {
    add('error', 'first-element', 'Tip: a bio usually starts with a plain top image, <p><img src="…"></p>.')
  } else {
    if (!first[1]) add('error', 'top-missing', 'The top image has no URL.')
    const rest = html.slice(first[0].length)
    const text = rest.replace(/<[^>]*>/g, (tag) => ' '.repeat(tag.length)).search(/\S/)
    const visual = rest.search(/<img\b|height:\s*\d+px[^>]*background-image/i)
    if (text !== -1 && (visual === -1 || text < visual)) {
      add('error', 'text-under-top', 'Tip: put an image or an ornament right under the top image, before the text.')
    }
  }
  if (/@keyframes|\banimation(?:-name|-duration)?\s*:/i.test(decoded)) {
    add('error', 'css-animation', 'CSS animation found. Use SVG SMIL (<animate>, animateTransform, animateMotion).')
  }
  if (/<script\b|\son\w+\s*=|javascript:/i.test(html)) add('error', 'script', 'JavaScript isn’t allowed in a bio.')
  if (/<style\b/i.test(html)) add('warning', 'style-tag', '<style> tag: prefer inline styles.')
  if (/jcs:|file:\/\/|localhost|127\.0\.0\.1|blob:/i.test(html)) {
    add('error', 'local-image', 'An image points to your computer. Link its Media Library URL.')
  }
  if (/src="[^"]*\/perso\//i.test(html)) add('error', 'private-image', 'An image from the perso folder is used.')
  if (/<img\b[^>]*\bsrc=""/i.test(first ? html.slice(first[0].length) : html)) {
    add('error', 'empty-image', 'An image has no URL.')
  }

  // Anti-look IA
  for (const m of html.matchAll(/<(h[1-6]|div|p|span)\b[^>]*style="([^"]*)"[^>]*>([^<]*)/gi)) {
    const style = m[2]!
    const text = m[3]!.trim()
    const caps = /text-transform:\s*uppercase/i.test(style) || (text.length > 4 && text === text.toUpperCase() && /[A-Z]/.test(text))
    if (caps && /letter-spacing:\s*(?!0|-)[\d.]/i.test(style) && /text-shadow/i.test(style)) {
      add('warning', 'glow-caps', 'Glowing letter-spaced capitals: the “made by AI” cliché.')
      break
    }
  }
  const emojis = html.replace(/[©®™]/g, '').match(/\p{Extended_Pictographic}/gu)?.length ?? 0
  if (emojis > 6) add('warning', 'emoji', `${emojis} emojis: keep a few at most.`)
  const gadgets = (html.match(/<details\b|<marquee\b|<progress\b|<meter\b/gi)?.length ?? 0)
  if (gadgets > 2) add('warning', 'gadgets', `${gadgets} gadgets (dropdowns, gauges…). Keep what matters.`)
  const page = html.match(/<div\b[^>]*style="[^"]*background(?:-color)?:\s*(#[0-9a-f]{3,6}|white|rgba?\([^)]*\))/i)
  const lum = page ? luminance(page[1]!) : null
  if (lum !== null && lum > 0.8) add('warning', 'white-theme', 'White or near-white background: pick a coloured or dark theme.')

  const images = countImages(html)
  if (images < IMAGE_GOAL.min) add('info', 'images', `${images} images in the bio. Goal: ${IMAGE_GOAL.min} to ${IMAGE_GOAL.max}.`)
  if (images > IMAGE_GOAL.max) add('warning', 'images', `${images} images: past ${IMAGE_GOAL.max}, the page gets heavy.`)
  return issues
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
