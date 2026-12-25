/**
 * Travailler à deux sans être là en même temps : chacun ferme son app, l'autre écrit, et tout se retrouve par la boîte aux
 * lettres. Un relais de cette machine remplace ceux d'Internet. JCS_POST=public : les vrais, avec ce faux bot, chiffré.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, FirstMessage, Lorebook, LorebookDoc, LoreEntry, PromptBoard, Team } from '../../src/shared/types'
import { FakeMailbox } from './fakeMailbox'
import { call, data, launch, leaks, quit, second, settings, signIn, start, stop, until, wait, WINDOWS_PAL, type Second } from './harness'

const PUBLIC = process.env.JCS_POST === 'public'
/** Les vrais relais sont plus loin. */
const LONG = PUBLIC ? 60_000 : 20_000
const box = new FakeMailbox()
/** Trois relais : un rapide, et deux qui traînent. Les lettres arrivent donc en double, parfois dans le désordre. */
const boxes = [box, new FakeMailbox(500), new FakeMailbox(2500)]
const urls = (): string => (PUBLIC ? 'public' : boxes.map((b) => b.url).join())
let pal: Second
let id = '', copy = '', link = ''
let open = true
type App = { call: typeof call }
const me: App = { call }
const team = async (of: App, of_: string): Promise<Team | undefined> => (await of.call<Team[]>('team', 'list')).find((t) => t.id === of_)
const mine = (): Promise<Bot> => call<Bot>('bots', 'get', id)
const theirs = (): Promise<Bot> => pal.call<Bot>('bots', 'get', copy)
/** La boîte ne bouge plus : la lettre est partie. */
const settled = async (): Promise<void> => {
  if (PUBLIC) return wait(9000)
  const seen = (): number => boxes.reduce((n, b) => n + b.received, 0)
  for (let last = -1; last !== seen(); await wait(3500)) last = seen()
}
const close = async (): Promise<void> => { await quit(); open = false }
const reopen = async (): Promise<void> => { await launch(data, true); open = true }

beforeAll(async () => {
  for (const b of boxes) await b.start()
  // JCS_RELAY reste muet : rien ne passe jamais en direct ici.
  settings.JCS_POST = urls()
  await start(true)
  await signIn()
  pal = await second('ami')
  await pal.call('settings', 'set', { manualUsername: 'Robin' })
}, 180_000)
afterAll(async () => {
  await pal?.quit()
  if (open) await stop()
  else { await launch(data, true); await stop() }
  for (const b of boxes) b.stop()
})

it('je partage puis je ferme : l’ami entre quand même', async () => {
  const bot = await call<Bot>('bots', 'create', 'Mika')
  id = bot.id
  await call('bots', 'update', id, { title: 'Mika of the pier', personalityRaw: 'She runs the bar.', scenario: 'Rain.' })
  link = (await call<Team>('team', 'share', 'bot', id)).link!
  await settled()
  await close()
  copy = (await pal.call<{ id: string; kind: string }>('team', 'join', link)).id
  expect(await theirs()).toMatchObject({ title: 'Mika of the pier', personalityRaw: 'She runs the bar.', scenario: 'Rain.' })
  await until(async () => (await team(pal, copy))?.status === 'away', 'l’ami sait que je ne suis pas là', LONG)
  expect(await team(pal, copy)).toMatchObject({ role: 'friend', owner: 'Anon_test', kind: 'bot' })
}, 90_000)

it('l’ami écrit pendant que je suis fermé, puis ferme ; je retrouve tout en ouvrant', async () => {
  await pal.page.getByRole('button', { name: 'Work offline' }).click()
  await pal.page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await pal.page.getByRole('button', { name: 'Mika of the pier' }).first().click()
  await pal.page.getByText('Anon_test is away').waitFor()
  await pal.page.locator('#personality').focus()
  await pal.page.keyboard.press('Control+End')
  await pal.page.keyboard.type(' She hums old songs.', { delay: 15 })
  await until(async () => (await theirs()).personalityRaw === 'She runs the bar. She hums old songs.', 'écrit chez l’ami')
  // Il ferme aussitôt : ses derniers mots partent quand même.
  await pal.quit()
  await reopen()
  await until(async () => (await mine()).personalityRaw === 'She runs the bar. She hums old songs.', 'arrivé chez moi', LONG)
  expect((await call<{ note: string }[]>('bots', 'versions', id)).map((v) => v.note)).toContain('Before Robin’s changes')
}, 120_000)

it('je réponds et je ferme ; l’ami le retrouve, sans aucun doublon', async () => {
  await call('bots', 'update', id, { personalityRaw: 'Tonight, she runs the bar. She hums old songs.', tags: ['Female'] })
  await settled()
  await close()
  await pal.again()
  await until(async () => (await theirs()).personalityRaw === 'Tonight, she runs the bar. She hums old songs.', 'ma réponse chez l’ami', LONG)
  expect((await theirs()).tags).toEqual(['Female'])
}, 90_000)

it('chacun écrit de son côté sans l’autre, plusieurs fois : tout se réunit, une seule fois', async () => {
  // Trois changements de l'ami, avec le temps qu'une lettre parte entre chaque.
  for (const [n, text] of [' One.', ' Two.', ' Three.'].entries()) {
    await pal.call('bots', 'update', copy, { personalityRaw: `Tonight, she runs the bar. She hums old songs.${[' One.', ' Two.', ' Three.'].slice(0, n).join('')}${text}` })
    await wait(PUBLIC ? 3000 : 1800)
  }
  const first = (await pal.call<FirstMessage[]>('messages', 'list', copy))[0]!
  await pal.call('messages', 'save', [first, { ...first, id: randomUUID(), position: 1, cardTitle: 'Door', content: 'A second door.', isSelected: false }])
  await settled()
  await pal.quit()
  // Moi, sans rien savoir de tout ça encore : hors ligne, puis de retour.
  settings.JCS_POST = 'ws://127.0.0.1:9'
  await reopen()
  await call('bots', 'update', id, { personalityRaw: 'Every night, she runs the bar. She hums old songs.', scenario: 'Rain on the windows.' })
  await wait(1500)
  await close()
  settings.JCS_POST = urls()
  await reopen()
  const all = 'Every night, she runs the bar. She hums old songs. One. Two. Three.'
  await until(async () => (await mine()).personalityRaw === all, 'réuni chez moi', LONG).catch(async (e: unknown) => { throw new Error(`${String(e)} : ${(await mine()).personalityRaw}`) })
  expect((await call<FirstMessage[]>('messages', 'list', id)).map((m) => m.content)).toContain('A second door.')
  await settled()
  await close()
  await pal.again()
  await until(async () => (await theirs()).personalityRaw === all && (await theirs()).scenario === 'Rain on the windows.', 'réuni chez l’ami', LONG).catch(async (e: unknown) => { throw new Error(`${String(e)} : ${(await theirs()).personalityRaw}`) })
  // Encore un aller-retour : rien ne se répète.
  await pal.call('bots', 'update', copy, { title: 'Mika of the old pier' })
  await settled()
  await reopen()
  await until(async () => (await mine()).title === 'Mika of the old pier', 'dernier mot', LONG)
  expect((await mine()).personalityRaw).toBe(all)
  expect((await call<FirstMessage[]>('messages', 'list', id)).filter((m) => m.content === 'A second door.')).toHaveLength(1)
}, 240_000)

it.skipIf(PUBLIC)('le relais ne voit ni texte, ni nom, ni code', () => {
  const [a, b] = [box.all, link.split('#')[1]!]
  for (const word of ['Mika', 'bar', 'Robin', 'Anon_test', 'personality', 'owner', b, b.replaceAll('-', '')]) expect(a.includes(word), word).toBe(false)
  for (const x of boxes) expect(x.refused).toEqual([])
  expect(box.full.length).toBeGreaterThan(1)
  if (!WINDOWS_PAL) expect(leaks(pal.dir, b)).toEqual([])
})

it('un lorebook et des prompts attendent aussi', async () => {
  const doc = await call<LorebookDoc>('lorebooks', 'create')
  await call('lorebooks', 'settings', doc.id, { title: 'Harbour' })
  const entry = (n: string, content: string): LoreEntry => ({ id: n, name: n, key: [n], keysRaw: n, content, enabled: true, constant: false, insertion_order: 100, priority: 1 }) as unknown as LoreEntry
  await call('lorebooks', 'save', doc.id, [entry('dock', 'Wood and salt.')], true)
  const lore = (await call<Team>('team', 'share', 'lorebook', doc.id)).link!
  const board = await call<string>('prompts', 'mine')
  await call('prompts', 'add', board, { prompt: 'a keeper on the stairs', steps: 14, cfg: 1 })
  const prompts = (await call<Team>('team', 'share', 'prompts', board)).link!
  await settled()
  await close()
  const book = await pal.call<{ id: string; kind: string }>('team', 'join', lore)
  expect(book.kind).toBe('lorebook')
  const theirLore = (): Promise<LorebookDoc> => pal.call<LorebookDoc>('lorebooks', 'open', book.id)
  expect((await theirLore()).entries.map((e) => e.content)).toEqual(['Wood and salt.'])
  expect((await pal.call<Lorebook[]>('lorebooks', 'list')).some((l) => l.name === 'Harbour')).toBe(true)
  await pal.call('lorebooks', 'save', book.id, [...(await theirLore()).entries, entry('bar', 'Open all night.')], true)
  const group = await pal.call<{ id: string; kind: string }>('team', 'join', prompts)
  expect(group.kind).toBe('prompts')
  await pal.call('prompts', 'add', group.id, { prompt: 'neon rain' })
  await settled()
  await pal.quit()
  await reopen()
  await until(async () => (await call<LorebookDoc>('lorebooks', 'open', doc.id)).entries.length === 2, 'son entrée chez moi', LONG)
  await until(async () => (await call<PromptBoard[]>('prompts', 'list'))[0]!.prompts.length === 2, 'son prompt chez moi', LONG)
  expect((await call<PromptBoard[]>('prompts', 'list'))[0]!.prompts.map((p) => [p.prompt, p.by, p.own])).toEqual([['neon rain', 'Robin', false], ['a keeper on the stairs', 'Anon_test', true]])
}, 180_000)

it('j’arrête pendant qu’il est fermé : il l’apprend en ouvrant, et la boîte est vide', async () => {
  for (const t of await call<Team[]>('team', 'list')) await call('team', 'stop', t.id)
  await settled()
  expect(await team(me, id)).toBeUndefined()
  await close()
  await pal.again()
  await until(async () => (await pal.call<Team[]>('team', 'list')).every((t) => t.status === 'ended'), 'fin vue par l’ami', LONG)
  expect((await theirs()).title).toBe('Mika of the old pier')
  await expect(pal.call('team', 'join', link)).rejects.toThrow()
}, 120_000)
