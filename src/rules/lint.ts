/** Contrôle d'âge, commun à toute la fiche : la seule règle d'écriture. Le style, lui, est libre. */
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

/** Âges inférieurs à 18 ans : bloquant partout, y compris dans un flash-back. Rend une phrase par passage trouvé. */
export function lintAges(text: string): string[] {
  const issues: string[] = []
  const seen = new Set<number>()
  for (const re of AGE_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const raw = m[1]!.toLowerCase()
      const age = /^\d/.test(raw) ? Number(raw) : UNITS.indexOf(raw) + 1
      if (age >= 18 || seen.has(m.index)) continue
      seen.add(m.index)
      issues.push(`Age under 18 (${m[0].trim()}). Every character must be 18 or older.`)
    }
  }
  for (const m of text.matchAll(MINOR_WORDS)) issues.push(`“${m[0]}” suggests a minor. Remove it.`)
  return issues
}
