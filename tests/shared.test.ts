/**
 * Le moteur en Rust embarque deux fichiers tirés de l'interface :
 * - shared.json : textes, thèmes et motifs, écrits une seule fois, ici, en TypeScript ;
 * - parity.json : des entrées et les résultats attendus, que `cargo test` compare aux siens.
 * Après un changement dans src/rules : UPDATE_SHARED=1 npx vitest run -c tests/vitest.config.ts tests/shared.test.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { API_SHAPE } from '@shared/ipc'
import { SECTION_KEYS, SLOTS, type Bot, type BioDoc, type BotImage, type DiscoveryRecord, type FirstMessage, type LorebookDoc, type ScriptDoc, type ScriptRule } from '@shared/types'
import { PRESET_TAGS } from '@rules/analysis'
import { countTokens } from './tokens'
import { buildBio, finalBio, makeBioContext, scenarioTeaser } from '@rules/bio'
import { THEMES } from '@rules/bioThemes'
import { customOf } from '@rules/creatorPage'
import * as chat from '@rules/chat'
import { ALIASES, analyticsValues, autoMappings, cleanTag, extract, fillBody, fillUrl, janitorImage, KNOWN_FIELDS, OP_SPECS, readPath, STEP_OPS, suggestEndpoints, URL_HINTS } from '@rules/endpoints'
import { DEFAULT_NEGATIVE, prepareWorkflow, SLOT_SPECS, workflowInfo } from '@rules/images'
import { AGE_PATTERNS, lintAges, MINOR_WORDS, UNITS } from '@rules/lint'
import { lorebookProblem } from '@rules/lorebook'
import { merge3, mergeText } from '@rules/merge'
import { generateScript, ruleProblem } from '@rules/script'
import { composePersonality, defaultBio, emptyScript, emptySections, pasteSheet, SECTION_SPECS } from '@rules/sheet'

const dir = join(import.meta.dirname, '../src-tauri/src/rules')
function sync(name: string, value: unknown): void {
  const path = join(dir, name)
  const text = JSON.stringify(value, null, 1) + '\n'
  if (process.env.UPDATE_SHARED) writeFileSync(path, text)
  expect(existsSync(path) && readFileSync(path, 'utf8') === text, `${name} n’est plus à jour : UPDATE_SHARED=1 npx vitest run -c tests/vitest.config.ts tests/shared.test.ts`).toBe(true)
}

// ───────────── Données ─────────────
/** Couleur témoin : elle sort « %23abcdef » dans un SVG et « #abcdef » ailleurs, le moteur remplace les six lettres. */
const MARK = 'abcdef'
const hole = (name: string): string => `{{${name}}}`
const theme = (t: (typeof THEMES)[number]): object => {
  const p = t.build(`#${MARK}`)
  const card = (image: string): string => p.card({ image, title: hole('title'), html: hole('html') })
  const button = (image: string): string => p.button({ href: hole('href'), image, label: hole('label') })
  return {
    id: t.id, accent: t.accent, wrap: p.wrap(hole('html')), heading: p.heading(hole('title')), divider: p.divider(), opener: p.opener(), body: p.body(hole('html')), quote: p.quote(hole('html')),
    card: [card(''), card(hole('image'))], picture: [p.picture(hole('image'), false), p.picture(hole('image'), true)], button: [button(''), button(hole('image'))]
  }
}
const rule = (over: Partial<ScriptRule>): ScriptRule => ({ id: 'r', kind: 'lore', enabled: true, label: '', keywords: ['storm'], from: null, to: null, hourFrom: null, hourTo: null, chance: 100, target: 'scenario', text: 'x', ...over })
/** Le script sans ses règles, pour chacune des trois horloges. */
const scriptShell = (doc: ScriptDoc): string => {
  const code = generateScript(doc)
  const start = code.indexOf('var rules = [\n') + 14
  return code.slice(0, start) + hole('rules') + code.slice(code.indexOf('\n];', start))
}
const timed = rule({ kind: 'time', hourFrom: 1, hourTo: 2 })
const source = (r: RegExp): string => (r.flags.includes('i') ? `(?i)${r.source}` : r.source)

it('données partagées avec le moteur', () => {
  sync('shared.json', {
    themes: THEMES.map(theme),
    sectionKeys: SECTION_KEYS, sections: SECTION_SPECS, emptySections: emptySections(), emptyScript: emptyScript(), defaultBio: defaultBio(),
    slots: SLOTS, slotSpecs: SLOT_SPECS, defaultNegative: DEFAULT_NEGATIVE, presetTags: PRESET_TAGS,
    opSpecs: OP_SPECS, knownFields: KNOWN_FIELDS, aliases: ALIASES, stepOps: STEP_OPS, urlHints: Object.fromEntries(Object.entries(URL_HINTS).map(([k, r]) => [k, source(r)])),
    lint: { ages: AGE_PATTERNS.map(source), units: UNITS, minor: source(MINOR_WORDS) },
    script: {
      plain: scriptShell({ timezone: 'paris', offsetHours: 0, rules: [rule({})] }), paris: scriptShell({ timezone: 'paris', offsetHours: 0, rules: [timed] }),
      fixed: scriptShell({ timezone: 'fixed', offsetHours: 77, rules: [timed] }).replace('getUTCHours() + 77 ', `getUTCHours() + ${hole('offset')} `)
    }
  })
})

// ───────────── Résultats attendus ─────────────
type Case = { fn: string; args: unknown[]; out: unknown }
const cases: Case[] = []
function add<A extends unknown[]>(fn: string, run: (...args: A) => unknown, ...args: A): void {
  let out: unknown
  // Copie : certaines fonctions modifient ce qu'on leur donne.
  const kept = JSON.parse(JSON.stringify(args)) as unknown[]
  try {
    out = run(...args) ?? null
  } catch (error) {
    out = { error: (error as Error).message }
  }
  cases.push({ fn, args: kept, out: JSON.parse(JSON.stringify(out)) })
}

const bot = {
  id: 'b1', title: 'The Lighthouse Keeper <Lies>', chatName: 'Mira', sections: { ...emptySections(), identity: 'Full name: Mira Vale\nAge: 24', personality: '- Proud: "never" admits it', story: 'She owes {{user}}.' }, personalityRaw: null,
  scenario: 'A storm.', exampleDialogs: '', tags: ['Female', 'Angst'], customTags: ['lighthouse'], nsfw: true, showDefinition: false, allowProxy: true, visibility: 'private',
  attitude: 'tsundere', avatarStyle: 'dark', status: 'publie', chats: 1200, bioImageCount: 14, remoteTokens: 1500,
  concept: { title: 'T', characterName: 'Mira Vale', age: 24, relationship: 'rival', attitude: 'tsundere', action: 'hides the key', gimmick: 'a lamp', tone: 'angst', look: 'red coat', tags: [], pitch: 'She lies.' }
} as unknown as Bot
const messages = [
  { id: 'm1', botId: 'b1', position: 0, cardTitle: 'The door', content: '*She opens the door, soaked.* "You again?" *Her hand stays on the latch while the wind pulls at {{user}}\'s coat and the lamp goes out above them both, twice.* "Fine. Come in. Do not touch anything." *She steps aside without looking up, counting the seconds between two flashes of light, one after the other, until the storm covers her voice.*', isCustom: false, isSelected: true },
  { id: 'm2', botId: 'b1', position: 1, cardTitle: '', content: '*Second.* "Oh."\n\nNew **line** & <b>.', isCustom: false, isSelected: false },
  { id: 'm3', botId: 'b1', position: 2, cardTitle: 'Yours', content: 'Free scene.', isCustom: true, isSelected: false }
] as FirstMessage[]
const image = (slot: string, position: number, over: object = {}): BotImage => ({ id: `${slot}${position}`, slot, position, isPrivate: slot === 'perso', qcStatus: 'ok', chosen: false, mediaUrl: `https://ella.janitorai.com/media-approved/${slot}${position}.webp`, src: `jcs://bots/x/public/${slot}${position}.webp`, ...over }) as unknown as BotImage
const images = [image('top', 0), image('about', 0), image('scenario', 0), image('scenario', 1, { mediaUrl: '' }), image('gallery', 1), image('gallery', 0), image('gallery', 2, { qcStatus: 'rejected' }), image('perso', 0, { mediaUrl: '' }), image('custom', 0)]
const links = [{ id: 'l', label: 'Join "us"', url: 'https://discord.gg/x', image: 'https://x.test/a.webp?a=1&b=2', mine: true }, { id: 'k', label: 'Bad', url: 'javascript:alert(1)', image: '', mine: false }]
const blocks = (themeId: string, accent: string | null): BioDoc => ({
  theme: themeId, accent, manualHtml: null,
  blocks: [...defaultBio().blocks.map((b) => ('body' in b ? { ...b, body: 'She keeps the **light**.\nAlways.\n\nEven *now* `$' + '{x}`' } : b)), { id: 'h', type: 'html', html: '<p>raw</p>' }, { id: 't', type: 'text', title: '', body: 'Only text' }, { id: 'g1', type: 'gallery', title: 'One', columns: 1 }]
}) as BioDoc

const texts = [
  '', '   ', 'She is 17 years old.', 'aged seventeen, now 24', 'A 24 year old who met a 16yo boy', 'turned twelve 3 years ago', 'age: 5 months', 'the loli in high school, a teenager', 'She is a twenty-one years old woman.',
  '*{{user}} walks in.* "Hi."', '"{{user}} walks in," *she thinks about it.* "ok"', '{{user}}: hello', '*She waves.* "Hey," {{user}} says.', '{{char}} looks. {user}', '*I look at you.* no quotes', "*She grabs {{user}}'s hand; {{user}}'s hands trembles.* “Come.”", '*open asterisk "x"', '*{{user}} slowly and quietly sits down* “a”', '{{user}} just nods. *ok then* "a"'
]
for (const t of texts) add('lintAges', lintAges, t)
for (const t of [...texts, 'hello world', '<|endoftext|>', 'Ça coûte 12,50 € — “d’accord” 🎉 日本語']) add('countTokens', countTokens, t)
const bio = (doc: BioDoc, b: Bot, m: FirstMessage[], i: BotImage[], l: typeof links): string => buildBio(doc, makeBioContext(b, m, i, l, false, countTokens))
for (const t of THEMES) add('buildBio', bio, blocks(t.id, t.id === 'neon' ? '#12AB34' : null), bot, messages, images, links)
add('buildBio', bio, blocks('nope', 'red'), bot, [], [], [])
add('buildBio', bio, { ...blocks('nope', 'red'), manualHtml: '<p>mine</p>' }, bot, messages, [], [])
const pictures = [image('gallery', 0, { id: '00000000-0000-4000-8000-000000000001', mediaUrl: '' }), image('gallery', 1, { id: '00000000-0000-4000-8000-000000000002', mediaUrl: 'https://x.test/a.webp?a=1&b=2' }), image('perso', 0, { id: '00000000-0000-4000-8000-000000000003', mediaUrl: 'https://x.test/p.webp' })]
for (const n of [1, 2, 3, 4]) add('finalBio', finalBio, `<p>a<img alt="x" src="jcs:00000000-0000-4000-8000-00000000000${n}">b</p><div style="background:url(jcs:00000000-0000-4000-8000-00000000000${n})">jcs:// jcs:x</div>`, pictures)
for (const m of messages) add('scenarioTeaser', scenarioTeaser, m.content, 260)
add('composePersonality', composePersonality, bot)
add('composePersonality', composePersonality, { ...bot, personalityRaw: 'Raw text\nAll characters are 18+.' })
add('composePersonality', composePersonality, { ...bot, personalityRaw: '  ' })
add('pasteSheet', pasteSheet, bot, messages, '<p>bio</p>')
const uuid = '11111111-1111-4111-8111-111111111111'

const rules = [rule({ keywords: [' Storm ', ''] }), rule({ kind: 'phase', from: 2, to: 9, target: 'personality' }), rule({ kind: 'once', from: 3 }), rule({ kind: 'once' }), rule({ kind: 'time', hourFrom: 22, hourTo: 4 }), rule({ kind: 'time' }), rule({ kind: 'random', chance: 130, from: 1 }), rule({ kind: 'combo', from: 1, hourFrom: 1, hourTo: 3 }), rule({ kind: 'combo', keywords: [] }), rule({ text: ' ' }), rule({ enabled: false }), rule({ kind: 'phase', from: 5, to: 2 }), rule({ text: 'a\u2028b "q" é' })]
for (const r of rules) add('ruleProblem', ruleProblem, r)
add('generateScript', generateScript, { timezone: 'paris', offsetHours: 0, rules })
add('generateScript', generateScript, { timezone: 'fixed', offsetHours: -5, rules })
add('generateScript', generateScript, { timezone: 'paris', offsetHours: 0, rules: rules.slice(0, 3) })
add('generateScript', generateScript, { timezone: 'paris', offsetHours: 0, rules: [] })

const lore = { title: 'L', entries: [] } as unknown as LorebookDoc
for (const d of [lore, { ...lore, title: ' ' }]) add('lorebookProblem', lorebookProblem, d)

const flow = JSON.stringify({ 3: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, sampler_name: 'euler', scheduler: ['9', 0], positive: ['6', 0], negative: ['7', 0] } }, 5: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512 } }, 6: { class_type: 'CLIPTextEncode', inputs: { text: 'old', clip: ['4', 1] } }, 7: { class_type: 'Cond', inputs: { conditioning: ['8', 0] } }, 8: { class_type: 'CLIPTextEncode', inputs: { text: 'neg' } }, 4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'a.safetensors' } }, 2: { class_type: 'LoraLoader', inputs: { lora_name: 'l', strength_model: 0.8 } } })
const marked = JSON.stringify({ 1: { class_type: 'X', inputs: { a: '%PROMPT%', b: 'x %NEGATIVE% y', seed: '%SEED%', w: '%WIDTH%' } } })
const input = { prompt: 'a $& girl', negative: 'bad', width: 832, height: 1216, seed: 42, steps: 30, sampler: 'dpm', scheduler: 'karras' }
for (const w of [flow, marked, '{', '{"nodes":[]}', '{}', '{"1":{"class_type":"X","inputs":{}}}']) {
  add('prepareWorkflow', prepareWorkflow, w, input)
  add('workflowInfo', workflowInfo, w)
}

const answer = { data: [{ id: uuid, name: 'A', stats: { chat: 12, message: 3 }, tags: [{ id: 1, name: '👩 Female' }], custom_tags: ['x'], creator_id: 'c', creator_name: 'n', total_tokens: 10, avatar: 'a.webp', description: '<p>', is_public: true, first_published_at: 'd' }], total: 42 }
const record = (id: string, url: string, sample: unknown, context: string): DiscoveryRecord => ({ id, at: '', method: 'GET', url: `https://janitorai.com/hampter${url}`, status: 200, requestBody: '', sample: JSON.stringify(sample), context })
const records = [
  record('p', '/profiles/mine', { id: 'me', user_name: 'Anon', avatar: 'me.webp' }, 'home'),
  record('t1', '/characters?page=1&sort=trending24&mode=all', answer, 'trending'), record('t2', '/characters?page=1&sort=trending&mode=all', answer, 'trending'),
  record('m', '/characters/v2/mine?page=1&language=en&user_id%5B%5D=u', answer, 'myCharacters'),
  record('b', `/characters/${uuid}`, { ...answer.data[0], first_message: 'x', first_messages: ['x'], personality: 'p', scenario: '', is_nsfw: true, showdefinition: false, allow_proxy: true }, 'bot'),
  record('a', `/characters/${uuid}/analytics?timeRange=30d`, { previousTotals: { views: 1, chats: 1 }, totals: { views: 1200, chats: 300, uniqueChatters: 250, messages: 5000, impressions: 20000, quickSkips: 2000, chatSessions: 400, chatMs: 240000000, favorites: 4 } }, 'analytics'),
  record('s', '/characters?page=1&mode=all&sort=popular&custom_tags%5B%5D=slow%20burn', answer, 'search'),
  record('l', '/script/mine', { scripts: [{ id: 'l1', name: 'Harbour', entries: [1, 2], characters: [{ id: uuid, name: 'A' }], updated_at: 'z' }] }, 'lorebooks'),
  record('n', '/events', [], 'home')
]
add('autoMappings', autoMappings, records)
add('suggestEndpoints', suggestEndpoints, records)
for (const s of autoMappings(records)) add('extract', extract, s.config, JSON.parse(records.find((r) => r.id === s.recordId)!.sample))
for (const p of [undefined, '$', '$.total', 'a.b', 'data[].name', 'data[].tags[].name', 'https://x/{total}', '{nope}', '[].x']) add('readPath', readPath, answer, p as string)
add('fillUrl', fillUrl, 'https://x/{id}?t={tag}', { id: 'a b', tag: "é&'(!)*" })
add('fillUrl', fillUrl, 'https://x/{id}', {})
add('fillBody', fillBody, '{"a":"{id}","b":"{no}"}', { id: 'q"\n' })
for (const [v, k] of [['a.webp', 'bot'], ['a.webp', 'profile'], ['https://ella.janitorai.com/x', 'bot'], ['https://evil.test/janitorai.com', 'bot'], ['../a.webp', 'bot'], [null, 'bot'], ['', 'bot']] as const) add('janitorImage', janitorImage, v, k)
for (const t of ['👨‍🦰 Male', ' Sci-Fi ', '💔', 'Élodie ❤']) add('cleanTag', cleanTag, t)
add('analyticsValues', analyticsValues, { newChats: 300, pageViews: '1,200', messages: 5000, uniqueChatters: 250, chatMs: 240000000, chatSessions: 400, impressions: 20000, quickSkips: 2000 })
add('analyticsValues', analyticsValues, { quickSkips: 5, chatRate: 12.5 })
for (const p of [{}, { about_me: 'plain' }, { about_me: '<p>x</p>', style: { custom_style: ' .a{} ', background_image: '/background-image/x.webp', background_opacity: '20', effect: 'stars' }, created_at: 'd' }, { style: { background_image: 'x.webp', background_color: '#123456' } }]) add('customOf', customOf, p)

// Chat : le corps envoyé à Janitor et la lecture de sa réponse.
const raw = (id: number, is_bot: boolean, message: string, over: object = {}): chat.RawMessage => ({ id, is_bot, is_main: true, message, created_at: `2026-12-20T10:00:${String(id).padStart(2, '0')}Z`, ...over }) as chat.RawMessage
const history = [raw(1, true, '*{{user}} waves.* I am {{char}}.'), raw(2, false, 'Hello', { metadata: { persona_id: 'p1' } }), raw(3, true, 'A', { is_main: false }), raw(4, true, 'B'), raw(5, false, 'one'), raw(6, false, 'two'), raw(7, true, 'last')]
const config = { api: 'openai', open_ai_mode: 'proxy', selectedProxyConfigId: 'px', generation_settings: { temperature: 0.9, context_length: 9000 }, llm_prompt: 'Be.', text_streaming: true, proxyConfigurations: [{ id: 'px', name: 'Mimo', apiUrl: 'https://p.test/v1/chat/completions', apiKey: 'k', model: 'm', jailbreakPrompt: 'j' }] } as chat.Json
for (const mode of ['NEW', 'ALTERNATIVE', 'CONTINUE'] as const) for (const c of [config, { api: 'janitor' } as chat.Json]) {
  add('generateBody', chat.generateBody, { mode, chat: { id: 1, character_id: uuid, summary: 'S', persona_id: 'p1', user_id: 'me' }, messages: history, profile: { id: 'me', user_name: 'Anon', name: 'Anon', profile: 'Short hair.' }, personas: [{ id: 'p1', name: 'Robin', appearance: 'Tall' }], personaId: 'p1', config: c } as never)
}
// Un résumé : la mémoire entière, puis seulement ce qui est arrivé depuis.
for (const [mode, chatRow] of [['SUMMARY_FULL', { id: 1, summary: '' }], ['SUMMARY_LAST', { id: 1, summary: 'S', summary_chat_id: 4 }], ['SUMMARY_LAST', { id: 1, summary: 'S' }], ['SUMMARY_LAST', { id: 1, summary: 'S', summary_chat_id: 7 }]] as const) {
  add('generateBody', chat.generateBody, { mode, chat: { character_id: uuid, user_id: 'me', ...chatRow }, messages: history, profile: { id: 'me', name: 'Anon' }, personas: [], personaId: null, config } as never)
}
for (const limit of [1, 29, 36, 9999]) add('trimSummary', chat.trimSummary, history, limit)
add('mergeSides', chat.mergeSides, history)
add('trimHistory', chat.trimHistory, history, 3)
for (const c of [config, { api: 'janitor' }, {}] as chat.Json[]) {
  add('activeModel', chat.activeModel, c)
  add('historyLimit', chat.historyLimit, c, false)
  add('historyLimit', chat.historyLimit, c, true)
  for (const m of [null, 'janitor', 'current', 'px', 'gone']) add('withModel', chat.withModel, c, m)
}
const sse = (...parts: unknown[]): string[] => parts.map((p) => `data: ${typeof p === 'string' ? p : JSON.stringify(p)}\n\n`)
const delta = (d: object, finish_reason: string | null = null): object => ({ choices: [{ delta: d, finish_reason }] })
const streams: string[][] = [
  sse(delta({ content: 'Hel' }), delta({ content: 'lo' }), delta({}, 'stop'), '[DONE]'), sse(delta({ reasoning_content: 'hm' }), delta({ content: '<think>why</think>\n\nOk' })), ['data: {"choices":[{"del', 'ta":{"content":"a"}}]}\n', '\ndata: {"error":{"message":"no"}}\n\n'],
  ['{"choices":[{"message":{"content":"whole","reasoning":"r"},"finish_reason":"length"}]}'], [': ping\n\n', ...sse(delta({ content: '<thi' }), delta({ content: 'nk>a' }), delta({ content: 'b</think>c' }))], ['<html>']
]
for (const parts of streams) {
  add('ReplyReader', (chunks: string[]) => {
    const reader = new chat.ReplyReader()
    const seen = chunks.map((c) => { reader.push(c); return reader.state() })
    reader.end()
    return { seen, state: reader.state() }
  }, parts)
}

// À deux sur un bot : la même fusion des deux côtés.
const line = 'She runs the last bar on the pier. It’s 3 a.m. and the rain won’t stop.'
for (const [m, o] of [
  [`${line} She hums.`, line.replace('last', 'only')], [line.replace('pier', 'old pier'), line.replace('rain', 'storm')], [`${line} One.`, `${line} Two.`], ['', line], ['', line.replace('bar', 'club')],
  [line.replace('bar', 'bars'), line.replace('bar', 'Bar')], [line.replace('runs the last', 'owns a'), line.replace('last bar', 'first café')], [`🌧️ ${line}`, `${line} 👨‍👩‍👧`], [line, line], [line.replaceAll(' ', '\n'), `É${line}`], ['new', 'other']
] as const) {
  add('mergeText', mergeText, line, m, o)
  add('mergeText', mergeText, '', m, o)
}
const card = (id: string, content: string, over: object = {}): object => ({ id, content, cardTitle: '', ...over })
const three = [card('a', 'One.'), card('b', 'Two.'), card('c', 'Three.')]
for (const [m, o] of [
  [[three[2], three[0], three[1]], [three[0], card('b', 'Two!'), three[2]]], [[three[0], three[2]], [three[0], card('b', 'Two!'), three[2]]], [[three[0], three[2]], three], [[...three, card('d', 'Mine.')], [...three, card('e', 'Theirs.')]],
  [[card('n', 'First.'), ...three], [three[1], three[2]]], [[], [card('a', 'One and a half.')]], [[card('a', 'One.', { cardTitle: 'x' })], [card('a', 'One?')]]
]) add('merge3', merge3, three as never, m as never, o as never)
add('merge3', merge3, { tags: ['a', 'b'], nsfw: true, raw: null, bio: { accent: null, blocks: [] } }, { tags: ['b', 'c'], nsfw: false, raw: 'text', bio: { accent: '#fff', blocks: [] } }, { tags: ['a', 'b', 'd'], nsfw: true, raw: 'other', bio: { accent: null, blocks: [{ id: 'q', type: 'quote' }] } })
add('merge3', merge3, { a: 1, b: [1, 2] }, { a: 2, b: [1] }, { a: 3, b: [2] })
it('mêmes résultats dans le moteur', () => sync('parity.json', cases))

it('chaque fonction de l’interface existe dans le moteur', () => {
  const routes = new Set([...readFileSync(join(import.meta.dirname, '../src-tauri/src/routes.rs'), 'utf8').matchAll(/\("(\w+)", "(\w+)"/g)].map((m) => `${m[1]}.${m[2]}`))
  const wanted = Object.entries(API_SHAPE).flatMap(([ns, methods]) => methods.map((m) => `${ns}.${m}`))
  expect(wanted.filter((m) => !routes.has(m))).toEqual([])
})
