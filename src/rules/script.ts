import type { ScriptDoc, ScriptRule } from '@shared/types'

export const SCRIPT_LIMIT = 10_000

const n = (value: number | null, fallback: number): number =>
  value === null || !Number.isFinite(value) ? fallback : Math.trunc(value)

/** Entrée compacte : [mots-clés, min, max, heure début, heure fin, chance, cible, texte]. */
function encode(rule: ScriptRule): unknown[] {
  const useKeys = rule.kind === 'lore' || rule.kind === 'mood' || rule.kind === 'combo'
  const useCount = rule.kind === 'phase' || rule.kind === 'combo' || rule.kind === 'random'
  const useHours = rule.kind === 'time' || rule.kind === 'combo'
  const min = rule.kind === 'once' ? n(rule.from, 1) : useCount ? n(rule.from, 0) : 0
  const max = rule.kind === 'once' ? min : useCount ? n(rule.to, -1) : -1
  return [
    useKeys ? rule.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean) : [],
    min,
    max,
    useHours ? n(rule.hourFrom, -1) : -1,
    useHours ? n(rule.hourTo, -1) : -1,
    rule.kind === 'random' ? Math.min(100, Math.max(0, rule.chance)) : 100,
    rule.target === 'personality' ? 1 : 0,
    rule.text.trim()
  ]
}

export function ruleProblem(rule: ScriptRule): string | null {
  if (!rule.text.trim()) return 'The injected text is empty.'
  const keys = rule.keywords.some((k) => k.trim())
  if ((rule.kind === 'lore' || rule.kind === 'mood') && !keys) return 'Add at least one keyword.'
  if (rule.kind === 'once' && rule.from === null) return 'Give the message number.'
  if (rule.kind === 'time' && (rule.hourFrom === null || rule.hourTo === null)) return 'Give a time range.'
  if ((rule.kind === 'phase' || rule.kind === 'combo') && rule.from !== null && rule.to !== null && rule.to < rule.from)
    return 'The end message is before the start message.'
  if (rule.kind === 'combo') {
    const conditions = [keys, rule.hourFrom !== null && rule.hourTo !== null, rule.from !== null || rule.to !== null]
    if (conditions.filter(Boolean).length < 2) return 'Combine at least two conditions.'
  }
  return null
}

/** JSON sûr dans un littéral JavaScript ancien (U+2028/2029). */
const literal = (value: unknown): string =>
  JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export function generateScript(doc: ScriptDoc): string {
  const rules = doc.rules.filter((r) => r.enabled && !ruleProblem(r))
  if (rules.length === 0) return ''
  const encoded = rules.map((r) => '  ' + literal(encode(r))).join(',\n')
  const usesHours = rules.some((r) => (r.kind === 'time' || r.kind === 'combo') && r.hourFrom !== null && r.hourTo !== null)

  const clock = !usesHours
    ? 'var hour = 0;'
    : doc.timezone === 'paris'
      ? `// Server clock is UTC. Europe/Paris: +1, or +2 from the last Sunday of March to the last Sunday of October.
var now = new Date();
function lastSunday(month) {
  var d = new Date(Date.UTC(now.getUTCFullYear(), month + 1, 0, 1));
  return d.getTime() - d.getUTCDay() * 86400000;
}
var summer = now.getTime() >= lastSunday(2) && now.getTime() < lastSunday(9);
var hour = (now.getUTCHours() + (summer ? 2 : 1)) % 24;`
      : `// Server clock is UTC, shifted by a fixed offset.
var hour = (new Date().getUTCHours() + ${n(doc.offsetHours, 0)} + 24) % 24;`

  return `// Runs on every message, keeps no memory, reads only the user's last message.
var chat = context.chat;
var character = context.character;
var last = ' ' + String(chat.last_message || '').toLowerCase().replace(/[^a-z0-9\\u00c0-\\u024f']+/g, ' ') + ' ';
var count = Number(chat.message_count) || 0;
${clock}

// [keywords, min message, max message, hour from, hour to, chance %, target, text]
var rules = [
${encoded}
];

function heard(words) {
  if (!words.length) return true;
  for (var i = 0; i < words.length; i++) {
    var word = words[i].replace(/[^a-z0-9\\u00c0-\\u024f']+/g, ' ');
    if (last.indexOf(' ' + word + ' ') !== -1) return true;
  }
  return false;
}
function inHours(from, to) {
  if (from < 0 || to < 0) return true;
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

for (var i = 0; i < rules.length; i++) {
  var r = rules[i];
  if (!heard(r[0]) || count < r[1] || (r[2] >= 0 && count > r[2]) || !inHours(r[3], r[4])) continue;
  if (r[5] < 100 && Math.random() * 100 >= r[5]) continue;
  if (r[6]) character.personality = (character.personality || '') + '\\n' + r[7];
  else character.scenario = (character.scenario || '') + '\\n' + r[7];
}
`
}
