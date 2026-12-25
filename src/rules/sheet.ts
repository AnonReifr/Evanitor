import {
  SECTION_KEYS, type BioDoc, type Bot, type FirstMessage, type PersonalitySections, type ScriptDoc, type SectionKey
} from '@shared/types'
import { lintAges, type LintIssue } from './lint'

const ADULT_LINE = 'All characters are 18+'

export interface SectionSpec {
  label: string
  group: 'name' | 'STORY' | 'SEX AND INTIMACY' | 'NPCs' | 'Systemnotes'
  /** Intitulé anglais inséré dans la définition. */
  heading: string
  placeholder: string
}
export const SECTION_SPECS: Record<SectionKey, SectionSpec> = {
  identity: { label: 'Identity', group: 'name', heading: '', placeholder: 'Full name: …\nAge: 21\nSpecies: human\nHeight: 168 cm' },
  appearance: { label: 'Body and clothes', group: 'name', heading: 'Appearance', placeholder: 'Body: …\nClothes: …' },
  personality: { label: 'Personality', group: 'name', heading: 'Personality', placeholder: '- Proud: never admits she cares' },
  quirks: { label: 'Quirks', group: 'name', heading: 'Quirks', placeholder: '- Taps her ring when she lies' },
  likes: { label: 'Likes / dislikes', group: 'name', heading: 'Likes and dislikes', placeholder: 'Likes: …\nDislikes: …' },
  secrets: { label: 'Secrets', group: 'name', heading: 'Secrets', placeholder: '- …' },
  speech: { label: 'Speech', group: 'name', heading: 'Speech', placeholder: 'Style: …\nExamples:\n"…"' },
  occupation: { label: 'Occupation', group: 'name', heading: 'Occupation', placeholder: 'Night-shift barista' },
  backstory: { label: 'Backstory', group: 'name', heading: 'Backstory', placeholder: '…' },
  story: { label: 'STORY', group: 'STORY', heading: '', placeholder: 'Current situation between her and {{user}}.' },
  intimacy: { label: 'SEX AND INTIMACY', group: 'SEX AND INTIMACY', heading: '', placeholder: 'How she behaves when things get intimate.' },
  npcs: { label: 'NPCs', group: 'NPCs', heading: '', placeholder: '- Name (age 25): …' },
  systemnotes: { label: 'Systemnotes', group: 'Systemnotes', heading: '', placeholder: '' },
  rpg: { label: 'RPG system / status bar (optional)', group: 'Systemnotes', heading: 'Status bar', placeholder: 'Off by default. Leave empty to add nothing.' }
}

const DEFAULT_SYSTEMNOTES = `- Never speak, think or act for {{user}}.
- Write narration between *asterisks* and dialogue in "quotation marks".
- Reply in 3 to 5 paragraphs, in third person.
- Let the relationship move slowly and stay in character.`

export function emptySections(): PersonalitySections {
  const sections = Object.fromEntries(SECTION_KEYS.map((k) => [k, ''])) as PersonalitySections
  sections.systemnotes = DEFAULT_SYSTEMNOTES
  return sections
}
export const emptyScript = (): ScriptDoc => ({ timezone: 'paris', offsetHours: 0, rules: [] })
export const defaultBio = (): BioDoc => ({
  theme: 'grimoire',
  accent: null,
  manualHtml: null,
  blocks: [
    { id: 'top', type: 'top' },
    { id: 'about', type: 'about', title: 'About her', body: '' },
    { id: 'quote', type: 'quote', body: '' },
    { id: 'scenarios', type: 'scenarios', title: 'Where it starts' },
    { id: 'gallery', type: 'gallery', title: 'Gallery', columns: 2 },
    { id: 'div', type: 'divider' },
    { id: 'info', type: 'info', title: 'Good to know' },
    { id: 'discord', type: 'discord', title: 'Join us', body: '' }
  ]
})

const withAdultLine = (text: string): string => {
  const body = text.trimEnd()
  const last = body.split('\n').at(-1)?.trim().replace(/\.$/, '') ?? ''
  return last === ADULT_LINE ? body : `${body}\n\n${ADULT_LINE}`
}

export function composePersonality(bot: Pick<Bot, 'sections' | 'personalityRaw' | 'chatName' | 'title'>): string {
  if (bot.personalityRaw !== null) return bot.personalityRaw.trim() ? withAdultLine(bot.personalityRaw) : ''
  const name = (bot.chatName || 'Name').replace(/[<>]/g, '').trim()
  const groups: string[] = []
  for (const group of ['name', 'STORY', 'SEX AND INTIMACY', 'NPCs', 'Systemnotes'] as const) {
    const parts = SECTION_KEYS.filter((k) => SECTION_SPECS[k].group === group && bot.sections[k].trim()).map((k) => {
      const heading = SECTION_SPECS[k].heading
      return (heading ? `${heading}:\n` : '') + bot.sections[k].trim()
    })
    if (parts.length === 0) continue
    const tag = group === 'name' ? name : group
    groups.push(`<${tag}>\n${parts.join('\n\n')}\n</${tag}>`)
  }
  return withAdultLine(groups.join('\n\n'))
}

/** Répartit une personality importée dans les sections. Le bloc du personnage va dans « identity ». */
export function splitPersonality(raw: string): PersonalitySections {
  const sections = emptySections()
  sections.systemnotes = ''
  let rest = raw.replace(/\n*All characters are 18\+\.?\s*$/i, '')
  const take = (tag: string, key: SectionKey): void => {
    const re = new RegExp(`<${tag}>\\s*([\\s\\S]*?)(?:</${tag}>|(?=\\n<[^/\\n>]+>)|$)`, 'i')
    const m = rest.match(re)
    if (!m) return
    sections[key] = m[1]!.trim()
    rest = rest.replace(m[0], '')
  }
  take('STORY', 'story')
  take('SEX AND INTIMACY', 'intimacy')
  take('NPCs', 'npcs')
  take('Systemnotes', 'systemnotes')
  sections.identity = rest.replace(/^\s*<[^>\n]+>\s*\n/, '').replace(/\n\s*<\/[^>\n]+>\s*$/, '').trim()
  return sections
}

export const MAX_TAGS = 10

export interface SheetIssue extends LintIssue {
  field: string
}
export function lintSheet(bot: Bot, messages: FirstMessage[], hasAvatar: boolean): SheetIssue[] {
  const issues: SheetIssue[] = []
  const error = (field: string, code: string, message: string): void => {
    issues.push({ level: 'error', field, code, message, excerpt: '' })
  }
  const personality = composePersonality(bot)
  const empty = bot.personalityRaw === null
    ? SECTION_KEYS.every((k) => k === 'systemnotes' || !bot.sections[k].trim())
    : !bot.personalityRaw.trim()
  if (!hasAvatar) error('Bot Image', 'required', 'The avatar is required.')
  if (!bot.title.trim()) error('Character Name', 'required', 'The title is required.')
  if (empty) error('Personality', 'required', 'The personality is required.')
  if (!messages.some((m) => m.isSelected && m.content.trim())) error('Initial Message', 'required', 'Write the first message.')
  if (bot.tags.length + bot.customTags.length > MAX_TAGS) error('Tags', 'too-many', `Maximum ${MAX_TAGS} tags.`)
  if (bot.showDefinition && !bot.allowProxy) error('Proxy', 'proxy', 'Show definition requires Proxy to be allowed.')
  const texts: [string, string][] = [['Personality', personality], ['Scenario', bot.scenario], ['Example Dialogs', bot.exampleDialogs], ['Character Name', bot.title]]
  for (const [field, text] of texts) for (const issue of lintAges(text)) issues.push({ ...issue, field })
  return issues
}

/** Fiche à coller, dans l'ordre du formulaire Janitor. */
export function pasteSheet(bot: Bot, messages: FirstMessage[], bioHtml: string): string {
  const block = (name: string, value: string): string => `=== ${name} ===\n${value.trim() || '(empty)'}\n`
  const selected = messages.find((m) => m.isSelected)
  const others = messages.filter((m) => !m.isSelected)
  return [
    block('CHARACTER NAME', bot.title),
    block('CHARACTER CHAT NAME', bot.chatName),
    block('CHARACTER BIO', bioHtml),
    block('CONTENT RATING', bot.nsfw ? 'Limitless (NSFW)' : 'Limited (SFW)'),
    block('TAGS', bot.tags.join(', ')),
    block('CUSTOM TAGS', bot.customTags.join(', ')),
    block('PERSONALITY', composePersonality(bot)),
    block('SCENARIO', bot.scenario),
    block('INITIAL MESSAGE', selected?.content ?? ''),
    block('EXAMPLE DIALOGS', bot.exampleDialogs),
    block('SETTINGS', `Show definition: ${bot.showDefinition ? 'on' : 'off'}\nProxy: ${bot.allowProxy ? 'on' : 'off'}\nVisibility: ${bot.visibility}`),
    ...others.map((m) => block(`INITIAL MESSAGE, NEXT: ${m.cardTitle || 'untitled'}`, m.content))
  ].join('\n')
}
