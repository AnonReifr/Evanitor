/** Conseils sur les first messages, et contrôle d'âge commun à toute la fiche. */

export interface LintIssue {
  level: 'error' | 'warning'
  code: string
  message: string
  excerpt: string
}

const VERBS = [
  'say', 'ask', 'reply', 'answer', 'whisper', 'mutter', 'murmur', 'shout', 'yell', 'scream', 'laugh',
  'sigh', 'nod', 'smile', 'smirk', 'grin', 'blush', 'walk', 'run', 'step', 'sit', 'stand', 'lie', 'grab',
  'take', 'pull', 'push', 'reach', 'touch', 'kiss', 'hug', 'hold', 'open', 'close', 'enter', 'leave',
  'turn', 'move', 'shrug', 'stare', 'glance', 'watch', 'gaze', 'groan', 'moan', 'gasp', 'gulp', 'swallow',
  'freeze', 'flinch', 'stumble', 'speak', 'tell', 'stammer', 'stutter', 'agree', 'refuse', 'decide',
  'think', 'feel', 'realize', 'wonder', 'follow', 'chuckle', 'frown', 'raise', 'lean', 'drop', 'throw',
  'put', 'place', 'give', 'hand', 'knock', 'wake', 'try', 'begin', 'start', 'continue', 'hesitate',
  'apologize', 'beg', 'cry', 'jump', 'kneel', 'crawl', 'slide', 'wrap', 'stroke', 'pick', 'look'
]
const IRREGULAR: Record<string, string> = {
  say: 'said', run: 'ran', sit: 'sat', stand: 'stood', lie: 'lay', take: 'took', hold: 'held', leave: 'left',
  freeze: 'froze', speak: 'spoke', tell: 'told', think: 'thought', feel: 'felt', throw: 'threw', put: 'put',
  give: 'gave', wake: 'woke', begin: 'began', kneel: 'knelt', slide: 'slid'
}

function forms(verb: string): { third: string; past: string; ing: string } {
  const y = /[^aeiou]y$/.test(verb)
  const third = y ? verb.slice(0, -1) + 'ies' : /(s|sh|ch|x|z)$/.test(verb) ? verb + 'es' : verb + 's'
  const double = /^(step|sit|run|grab|hug|nod|shrug|drop|put|begin|beg|grin)$/.test(verb)
  const stem = double ? verb + verb.at(-1) : verb
  const past = IRREGULAR[verb] ?? (y ? verb.slice(0, -1) + 'ied' : verb.endsWith('e') ? verb + 'd' : stem + 'ed')
  const ing = verb === 'lie' ? 'lying' : verb.endsWith('e') ? verb.slice(0, -1) + 'ing' : stem + 'ing'
  return { third, past, ing }
}
const FORMS = VERBS.map(forms)
const FINITE = FORMS.flatMap((f) => [f.third, f.past]).join('|')
const ING = FORMS.map((f) => f.ing).join('|')

const SAID = FORMS.slice(0, VERBS.indexOf('scream') + 1).flatMap((f) => [f.third, f.past]).join('|')

const USER = String.raw`\{\{user\}\}`
const ADVERB = String.raw`(?:(?:\w+ly|just|then|also|finally|only|even|still|never)\s+){0,2}`
export const USER_ACTS = [
  new RegExp(String.raw`${USER}\s+${ADVERB}(?:${FINITE})\b`, 'gi'),
  new RegExp(String.raw`${USER}\s+(?:is|was|starts?|started|begins?|began|keeps?|kept)\s+${ADVERB}(?:${ING})\b`, 'gi'),
  new RegExp(String.raw`${USER}['’]s\s+(?:voice|lips|hands?|eyes)\s+(?:${FINITE}|trembles?|widens?|moves?|shakes?)\b`, 'gi')
]
export const USER_SPEAKS = [
  new RegExp(String.raw`(?:^|\n)\s*\**${USER}\**\s*:`, 'gi'),
  new RegExp(String.raw`["”][^\S\n]*\**[^\S\n]*${USER}\s+${ADVERB}(?:${SAID})\b`, 'gi')
]

const MACRO = /\{\{\s*([^{}]*?)\s*\}\}/g

function excerpt(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 25)
  return (start > 0 ? '…' : '') + text.slice(start, index + length + 35).replace(/\s+/g, ' ').trim() + '…'
}

export const UNITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen']
const NUM = String.raw`(\d{1,3}|${UNITS.join('|')})`
export const AGE_PATTERNS = [
  new RegExp(String.raw`\b${NUM}[\s-]*(?:years?|yrs?)[\s-]*old\b`, 'gi'),
  new RegExp(String.raw`\b${NUM}\s*(?:y\/?o)\b`, 'gi'),
  new RegExp(String.raw`\bage[ds]?\s*[:=(]?\s*(?:of\s+)?${NUM}\b(?!\s*(?:ago|months?|weeks?|days?))`, 'gi'),
  new RegExp(String.raw`\b(?:turned|turning|turns)\s+${NUM}\b`, 'gi')
]
export const MINOR_WORDS = /\b(?:underage|under-age|minor\s+(?:girl|boy)|loli(?:con|ta)?|shota(?:con)?|preteens?|pre-teens?|jailbait|child-?like\s+body|middle[\s-]school(?:er|girl|boy)?|elementary[\s-]school(?:er|girl|boy)?)\b/gi
export const SCHOOL = /\b(?:high[\s-]?school(?:er|girl|boy)?|schoolgirls?|schoolboys?|teen(?:ager|age|aged)?s?)\b/gi

/** Âges inférieurs à 18 ans : bloquant partout, y compris dans un flash-back. */
export function lintAges(text: string): LintIssue[] {
  const issues: LintIssue[] = []
  const seen = new Set<number>()
  for (const re of AGE_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const raw = m[1]!.toLowerCase()
      const age = /^\d/.test(raw) ? Number(raw) : UNITS.indexOf(raw) + 1
      if (age >= 18 || seen.has(m.index)) continue
      seen.add(m.index)
      issues.push({
        level: 'error',
        code: 'age',
        message: `Age under 18 (${m[0].trim()}). Every character must be 18 or older.`,
        excerpt: excerpt(text, m.index, m[0].length)
      })
    }
  }
  for (const m of text.matchAll(MINOR_WORDS)) {
    issues.push({
      level: 'error',
      code: 'age',
      message: `“${m[0]}” suggests a minor. Remove it.`,
      excerpt: excerpt(text, m.index, m[0].length)
    })
  }
  for (const m of text.matchAll(SCHOOL)) {
    issues.push({
      level: 'warning',
      code: 'age-context',
      message: `“${m[0]}” may suggest a minor. Prefer “college” or “university”.`,
      excerpt: excerpt(text, m.index, m[0].length)
    })
  }
  return issues
}

export function lintFirstMessage(text: string): LintIssue[] {
  const issues: LintIssue[] = []
  if (!text.trim()) {
    return [{ level: 'error', code: 'empty', message: 'The message is empty.', excerpt: '' }]
  }
  const push = (level: LintIssue['level'], code: string, message: string, m: RegExpMatchArray): void => {
    issues.push({ level, code, message, excerpt: excerpt(text, m.index ?? 0, m[0].length) })
  }

  for (const m of text.matchAll(MACRO)) {
    if (m[0] !== '{{user}}') {
      push('error', 'macro', `Macro ${m[0]} is unusual here: only {{user}} is expected.`, m)
    }
  }
  for (const m of text.matchAll(/(?<!\{)\{(?:user|char|sub|obj|poss)\}(?!\})/gi)) {
    push('error', 'macro', `Macro ${m[0]} is misspelled: use {{user}}.`, m)
  }

  const flagged = new Set<number>()
  for (const re of USER_SPEAKS) {
    for (const m of text.matchAll(re)) {
      const at = m.index + m[0].toLowerCase().indexOf('{{user}}')
      flagged.add(at)
      push('error', 'user-speaks', '{{user}} speaks. The character must never speak for them.', m)
    }
  }
  // Une action attribuée à {{user}} par le personnage dans un dialogue reste permise.
  const narration = text.replace(/"[^"\n]*"|“[^”\n]*”/g, (d) => ' '.repeat(d.length))
  for (const re of USER_ACTS) {
    for (const m of narration.matchAll(re)) {
      if (flagged.has(m.index)) continue
      flagged.add(m.index)
      push('error', 'user-acts', `{{user}} acts (“${m[0].replace(/\s+/g, ' ')}”). Describe only the character.`, m)
    }
  }

  const narrated = [...text.replace(/\*\*/g, '').matchAll(/\*([^*\n][^*]*)\*/g)].filter((m) => m[1]!.trim().length > 3)
  if (narrated.length === 0) {
    issues.push({
      level: 'error', code: 'no-narration',
      message: 'No narration between *asterisks*.', excerpt: ''
    })
  }
  if ((text.replace(/\*\*/g, '').match(/\*/g)?.length ?? 0) % 2 === 1) {
    issues.push({
      level: 'warning', code: 'asterisks',
      message: 'Odd number of asterisks: a narration isn’t closed.', excerpt: ''
    })
  }
  if (!/"[^"\n]+"|“[^”\n]+”/.test(text)) {
    issues.push({ level: 'warning', code: 'no-dialogue', message: 'No dialogue in "quotes".', excerpt: '' })
  }
  const first = narration.match(/\b(?:I|I'm|I’m|my|myself)\b/)
  if (first) push('warning', 'person', 'First-person narration. The expected style is third person.', first)
  const second = narration.match(/\b(?:you|your|yourself)\b/i)
  if (second) push('warning', 'person', 'Second-person narration (“you”). Use {{user}}.', second)

  issues.push(...lintAges(text))
  return issues
}

/**
 * Je poste quand je veux : les règles de style conseillent, elles n'arrêtent rien.
 * Seuls un âge sous 18 ans et une image du dossier perso empêchent un envoi.
 */
export const stopsPosting = (issue: { code: string; level: string }): boolean => issue.level === 'error' && (issue.code === 'age' || issue.code === 'private-image')

export const hasErrors = (issues: LintIssue[]): boolean => issues.some((i) => i.level === 'error')
