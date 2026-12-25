import type { Bot, StatSnapshot, TagStat, TrendingNote } from '@shared/types'

export const PRESET_TAGS = [
  'Female', 'Male', 'Non-binary', 'AnyPOV', 'MalePOV', 'FemPOV', 'WLW', 'MLM', 'OC',
  'Fictional', 'Anime', 'Game', 'Books', 'Movies & TV', 'Historical', 'Royalty', 'Detective', 'Hero', 'Villain',
  'Magical', 'Non-human', 'Monster', 'Monster Girl', 'Demi-Human', 'Alien', 'Robot', 'Vampire', 'Giant', 'Elf',
  'Multiple', 'VTuber', 'Dominant', 'Submissive', 'Scenario', 'RPG', 'Assistant', 'Non-English', 'Philosophy',
  'Religion', 'Politics', 'Angst', 'Fluff', 'Smut', 'Romance', 'Enemies to Lovers', 'Slice of Life', 'Horror',
  'Sci-Fi', 'Fantasy', 'Action', 'Comedy'
]

/** Score 0–100 : gros n°1 et peu de concurrents. Échelles logarithmiques. */
export function opportunity(stat: Pick<TagStat, 'total' | 'topChats'>): number | null {
  if (stat.total === null || stat.topChats === null) return null
  const demand = Math.min(1, Math.log10(1 + stat.topChats) / 6)
  const crowd = Math.min(1, Math.log10(1 + stat.total) / 5)
  return Math.round(100 * demand * (1 - 0.75 * crowd))
}

const EVENTS: [RegExp, number, number][] = [
  // [nom, premier mois, dernier mois] — mois de 0 à 11
  [/hallowe'?en|spooky/i, 9, 9], [/christmas|xmas|noel|santa/i, 11, 11], [/valentine/i, 1, 1],
  [/easter/i, 2, 3], [/new ?year/i, 11, 0], [/pride/i, 5, 5], [/summer/i, 5, 8], [/thanksgiving/i, 10, 10]
]
export function tagWarning(tag: string, now = new Date()): string | null {
  if (/^(oc|comedy)$/i.test(tag.trim())) return 'Not recommended: too vague for anyone to search.'
  for (const [re, from, to] of EVENTS) {
    if (!re.test(tag)) continue
    const m = now.getMonth()
    const live = from <= to ? m >= from && m <= to : m >= from || m <= to
    if (!live) return 'Event tag out of season.'
  }
  const year = tag.match(/\b(20\d\d)\b/)
  if (year && Number(year[1]) < now.getFullYear()) return `Expired event tag (${year[1]}).`
  return null
}

const RELEASE_GAP_DAYS = 2
/** Bot publié ou planifié à moins de deux jours de la date prévue. */
export function releaseConflict(bot: Bot, all: Bot[]): Bot | null {
  if (!bot.plannedAt) return null
  const at = Date.parse(bot.plannedAt)
  return all.find((b) => {
    const other = b.publishedAt ?? b.plannedAt
    return b.id !== bot.id && other !== null && Math.abs(Date.parse(other) - at) < RELEASE_GAP_DAYS * 86_400_000
  }) ?? null
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function latest(stats: StatSnapshot[], botId: string, range: StatSnapshot['range']): StatSnapshot | null {
  return stats.filter((s) => s.botId === botId && s.range === range)
    .reduce<StatSnapshot | null>((best, s) => (!best || s.takenAt > best.takenAt ? s : best), null)
}

export type Dimension = 'tags' | 'attitude' | 'avatarStyle' | 'images' | 'tokens'
export const DIMENSION_LABEL: Record<Dimension, string> = {
  tags: 'Tags', attitude: 'Attitude', avatarStyle: 'Avatar style', images: 'Images in the bio', tokens: 'Tokens'
}
function bucket(value: number | null, edges: number[]): string[] {
  if (value === null) return []
  const i = edges.findIndex((e) => value < e)
  if (i === 0) return [`moins de ${edges[0]}`]
  if (i === -1) return [`${edges.at(-1)} et plus`]
  return [`${edges[i - 1]} to ${edges[i]! - 1}`]
}
function valuesOf(bot: Bot, dimension: Dimension): string[] {
  switch (dimension) {
    case 'tags': return [...bot.tags, ...bot.customTags].filter((t) => !/^limit(ed|less)$/i.test(t))
    case 'attitude': return bot.attitude ? [bot.attitude] : []
    case 'avatarStyle': return bot.avatarStyle ? [bot.avatarStyle] : []
    case 'images': return bucket(bot.bioImageCount, [1, 13, 25, 38])
    case 'tokens': return bucket(bot.remoteTokens, [1000, 2000, 2500, 3500])
  }
}
export interface WorkRow {
  value: string
  bots: number
  medianChats: number
}
/** Seuls les bots publiés dont on connaît les chats se comparent. */
const analysable = (bots: Bot[]): Bot[] => bots.filter((b) => b.chats !== null && b.status === 'publie')
export function whatWorks(bots: Bot[], dimension: Dimension): WorkRow[] {
  const groups = new Map<string, number[]>()
  for (const bot of analysable(bots)) {
    for (const value of new Set(valuesOf(bot, dimension))) {
      groups.set(value, [...(groups.get(value) ?? []), bot.chats!])
    }
  }
  return [...groups].map(([value, chats]) => ({ value, bots: chats.length, medianChats: Math.round(median(chats)!) }))
    .sort((a, b) => b.medianChats - a.medianChats)
}

export interface Finding {
  severity: 'problem' | 'check' | 'good'
  title: string
  detail: string
}
/** Diagnostic par règles : clic (portée) contre conversion, puis avatar, tags, images, calendrier. */
export function diagnose(bot: Bot, bots: Bot[], stats: StatSnapshot[], trending: TrendingNote[]): Finding[] {
  const findings: Finding[] = []
  const pool = analysable(bots).filter((b) => b.id !== bot.id)
  const best = [...pool].sort((a, b) => b.chats! - a.chats!).slice(0, 5)
  const mine = latest(stats, bot.id, 'all') ?? latest(stats, bot.id, '7d')
  if (best.length === 0) {
    return [{ severity: 'check', title: 'Nothing to compare with yet', detail: 'Sync at least one other published bot.' }]
  }
  const ref = (key: 'pageViews' | 'chatRate' | 'messagesPerChatter' | 'sessionSeconds' | 'quickSkips'): number | null =>
    median(best.map((b) => latest(stats, b.id, mine?.range ?? 'all')?.[key]).filter((v): v is number => typeof v === 'number'))
  const ratio = (value: number | null | undefined, reference: number | null): number | null =>
    typeof value === 'number' && reference ? value / reference : null

  const chats = ratio(bot.chats, median(best.map((b) => b.chats!)))
  if (chats !== null) {
    findings.push({
      severity: chats < 0.5 ? 'problem' : chats >= 0.9 ? 'good' : 'check',
      title: `${Math.round(chats * 100)}% of your best bots’ chats`,
      detail: `${bot.chats} chats, against a median of ${median(best.map((b) => b.chats!))} for your top ${best.length}.`
    })
  }
  const views = ratio(mine?.pageViews, ref('pageViews'))
  const rate = ratio(mine?.chatRate, ref('chatRate'))
  const depth = ratio(mine?.messagesPerChatter, ref('messagesPerChatter'))
  const skips = ratio(mine?.quickSkips, ref('quickSkips'))
  if (views !== null && rate !== null) {
    if (views < 0.6 && rate >= 0.8) findings.push({ severity: 'problem', title: 'The problem is the click, not the bot', detail: 'People who open the page chat normally, but few open it. Change the avatar first, then the title and tags.' })
    else if (views >= 0.8 && rate < 0.7) findings.push({ severity: 'problem', title: 'The page doesn’t invite a chat', detail: 'The visits are there, but few turn into chats. Rework the bio and the first message.' })
  }
  if (depth !== null && depth < 0.7) findings.push({ severity: 'problem', title: 'Conversations stop early', detail: 'Fewer messages per chatter than your best bots. Rework the personality and the first message.' })
  if (skips !== null && skips > 1.4) findings.push({ severity: 'problem', title: 'Lots of quick skips', detail: 'The avatar or the title’s promise doesn’t hold once the page is open.' })
  if (!mine) findings.push({ severity: 'check', title: 'Analytics missing', detail: 'Sync or enter Analytics to tell a click problem from a conversion problem.' })

  if (/clair|light|pastel|white|blanc/i.test(bot.avatarStyle)) findings.push({ severity: 'problem', title: 'Light avatar', detail: 'It disappears next to the dark, saturated avatars of the feed.' })
  if (bot.tags.some((t) => /^multiple$/i.test(t))) findings.push({ severity: 'check', title: 'Group bot', detail: 'Concepts that work boil down to “one specific girl does something to you”.' })
  for (const tag of [...bot.tags, ...bot.customTags]) {
    const warning = tagWarning(tag)
    if (warning) findings.push({ severity: 'check', title: `Tag “${tag}”`, detail: warning })
  }
  const images = bot.bioImageCount
  if (images !== null && images < 13) findings.push({ severity: 'check', title: `${images} images in the bio`, detail: 'Top bots have between 13 and 37.' })
  if (bot.publishedAt) {
    const at = Date.parse(bot.publishedAt)
    const near = pool.find((b) => b.publishedAt && Math.abs(Date.parse(b.publishedAt) - at) < RELEASE_GAP_DAYS * 86_400_000)
    if (near) findings.push({ severity: 'check', title: 'Releases too close', detail: `“${near.title}” came out less than ${RELEASE_GAP_DAYS} days apart: the two share your audience.` })
  }
  const real = trending
  if (real.length > 0) {
    const hot = new Map<string, number>()
    for (const note of real) for (const tag of new Set(note.tags)) hot.set(tag.toLowerCase(), (hot.get(tag.toLowerCase()) ?? 0) + 1)
    const popular = [...hot].filter(([tag, n]) => n >= 2 && !/^(female|limit(ed|less)|anypov|malepov|fempov)$/.test(tag)).sort((a, b) => b[1] - a[1]).map(([tag]) => tag)
    const own = new Set([...bot.tags, ...bot.customTags].map((t) => t.toLowerCase()))
    if (popular.length > 0 && !popular.some((t) => own.has(t))) {
      findings.push({ severity: 'check', title: 'Theme far from Trending', detail: `No tag in common with the top of the chart: ${popular.slice(0, 5).join(', ')}.` })
    }
  }
  return findings
}

/** Un compteur écrit comme sur les cartes de Janitor : 2199 → 2.1k, sans arrondir au-dessus. */
const SITE = new Intl.NumberFormat('en', { notation: 'compact', compactDisplay: 'short', roundingMode: 'trunc' } as Intl.NumberFormatOptions)
export const siteCount = (value: number | null | undefined): string => (value === null || value === undefined ? '–' : SITE.format(value).toLowerCase())
export const compact = (value: number | null): string =>
  value === null ? '–' : value >= 10_000 ? `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1)}k` : value.toLocaleString('en-US')
