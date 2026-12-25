/** Le chat sur ordinateur : son panneau (Settings, Memory, Customize), le résumé, l'image du bot, son nom, et l'essai de mon propre bot. */
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, ChatDetail } from '../../src/shared/types'
import { ids } from './fakeJanitor'
import { byTitle, call, clickSave, fake, formReady, hideJanitor, janitorVisible, page, pick, ROOT, signIn, start, stop, until, wait, work } from './harness'

const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `panneau-${name}.png`) }) }
const button = (name: string | RegExp): Locator => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first()
const panel = (): Locator => page.getByRole('dialog', { name: 'Chat panel' })
const tab = (name: string): Promise<void> => panel().getByRole('tab', { name }).click()
const memory = (): Locator => page.locator('#chat-memory')
const chat = (): (typeof fake.chats)[number] => fake.chats[0]!
const asked = (): Record<string, never>[] => fake.hits.filter((h) => h.path === '/generateAlpha').map((h) => JSON.parse(Buffer.from(h.body, 'latin1').toString('utf8')) as Record<string, never>)
const openPanel = async (item: string): Promise<void> => {
  await button('Chat actions').click()
  await page.getByRole('dialog').getByRole('button', { name: item, exact: true }).click()
  await panel().waitFor()
}
const undo = (about: string): Promise<void> => page.locator('[data-sonner-toast]').filter({ hasText: about }).getByRole('button', { name: 'Undo' }).first().click()

beforeAll(async () => {
  await start(true)
  await signIn()
  await page.getByRole('button', { name: 'Chats', exact: true }).first().click()
  await button(/^The Trending Girl/).click()
  await page.getByLabel('Your message').waitFor()
}, 180_000)
afterAll(stop)

it('Settings : les consignes se déplient, un réglage part sur Janitor et le chat reste à côté', async () => {
  await openPanel('Chat settings')
  await wait(300)
  await shot('settings')
  const [side, list, composer] = await Promise.all([panel(), page.locator('.chat-list'), page.locator('.composer')].map(async (l) => (await l.boundingBox())!))
  expect(list!.x + list!.width).toBeLessThanOrEqual(side!.x)
  expect(composer!.x + composer!.width).toBeLessThanOrEqual(side!.x)
  expect(await panel().getByRole('button', { name: /^Global prompt/ }).innerText()).toMatch(/None/)
  await panel().getByRole('button', { name: /^Forbidden words/ }).click()
  await panel().locator('#chat-forbidden').fill('orbs')
  await page.keyboard.press('Enter')
  await panel().getByRole('button', { name: /^Forbidden words/ }).getByText('1/10').waitFor()
  await panel().getByRole('button', { name: /^Prefill/ }).click()
  await panel().getByLabel('Temperature, exact value').fill('0.7')
  await page.keyboard.press('Enter')
  await until(() => fake.config.generation_settings.temperature === 0.7, 'température')
  expect(await panel().evaluate((el) => [...el.querySelectorAll<HTMLElement>('*')].filter((c) => c.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5).length)).toBe(0)
  await shot('settings-ouvert')
})
it('Customize : la taille du texte change dans la conversation avant même d’être enregistrée, et revient si Janitor refuse', async () => {
  await tab('Customize')
  await wait(300)
  await shot('customize')
  const size = (): Promise<string> => page.locator('.msg-text').first().evaluate((el) => getComputedStyle(el).fontSize)
  expect(await size()).toBe('16px')
  fake.force = { status: 500 }
  await panel().getByLabel('Font size, exact value').fill('21')
  await page.keyboard.press('Enter')
  await until(async () => await size() === '21px', 'tout de suite', 600)
  await until(async () => await size() === '16px', 'refusé')
  fake.force = null
  await panel().getByLabel('Font size, exact value').fill('19')
  await page.keyboard.press('Enter')
  await until(async () => await size() === '19px', 'dans le chat')
  await wait(1500)
  expect(await size()).toBe('19px')
})
it('le panneau se plie, se déplie et se ferme avec Échap', async () => {
  const before = (await page.locator('.chat-list').boundingBox())!.width
  await button('Fold the panel').click()
  await until(async () => (await page.locator('.chat-list').boundingBox())!.width > before + 300, 'le chat reprend sa place')
  await shot('plie')
  await button('Unfold the panel').click()
  await page.setViewportSize({ width: 728, height: 732 })
  await wait(300)
  await shot('728')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(728)
  await page.setViewportSize({ width: 1520, height: 840 })
  await page.keyboard.press('Escape')
  await until(async () => await panel().count() === 0, 'fermé')
})
it('Memory : ce que j’écris s’enregistre seul ; vidée, elle repart du début', async () => {
  await openPanel('Memory')
  await panel().getByText(/^You have ~3 messages \(\d+ tokens\) to be summarized\.$/).waitFor()
  await shot('memory')
  await memory().fill('She hates rain.')
  await page.getByLabel('Your message').click()
  await until(() => chat().summary === 'She hates rain.', 'enregistré')
  chat().summary_chat_id = 100
  await memory().fill('')
  await page.getByLabel('Your message').click()
  await until(() => chat().summary === '' && chat().summary_chat_id === null, 'vidée')
})
it('Auto summary : le modèle du chat écrit la mémoire, puis seulement la suite', async () => {
  fake.hits = []
  fake.replies = ['They met. <think>secret</think>She smiled.']
  await panel().getByRole('button', { name: /^Auto summary/ }).click()
  await until(() => chat().summary === 'They met. She smiled.', 'résumé')
  expect(chat().summary_chat_id).toBe(chat().messages.at(-1)!.id)
  expect(asked()[0]).toMatchObject({ generateMode: 'SUMMARY_FULL', reportSummaryCoverage: true, userConfig: { api: 'openai', openAiModel: 'mimo-test' } })
  await panel().getByText('Every message is in the summary.').waitFor()
  expect(await panel().getByRole('button', { name: /^Auto summary/ }).isDisabled()).toBe(true)
  // Le résumé n'est jamais devenu un message.
  expect(chat().messages).toHaveLength(3)
  fake.replies = ['"Later, then."']
  await page.getByLabel('Your message').fill('See you tomorrow.')
  await button('Send').click()
  await page.getByText('Later, then.').waitFor()
  await panel().getByText(/^You have ~2 messages/).waitFor()
  fake.hits = []
  fake.replies = ['They met, then parted.']
  await panel().getByRole('button', { name: /^Auto summary/ }).click()
  await until(() => chat().summary === 'They met, then parted.', 'suite')
  const [last] = asked() as unknown as { generateMode: string; chatMessages: unknown[]; chat: { summary: string } }[]
  expect([last!.generateMode, last!.chatMessages.length, last!.chat.summary]).toEqual(['SUMMARY_LAST', 2, 'They met. She smiled.'])
  await undo('Memory updated')
  await until(() => chat().summary === 'They met. She smiled.', 'ancien texte')
  await panel().getByText(/^You have ~2 messages/).waitFor()
})
it('arrêté ou refusé, il laisse la mémoire comme elle était, et rien d’autre ne part en attendant', async () => {
  fake.pace = 120
  fake.replies = ['One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.']
  await panel().getByRole('button', { name: /^Auto summary/ }).click()
  await until(async () => (await memory().inputValue()).startsWith('One two'), 'il s’écrit sous mes yeux')
  await page.getByLabel('Your message').fill('Wait for me')
  await page.keyboard.press('Enter')
  await wait(300)
  await shot('memory-ecrit')
  expect(await page.getByLabel('Your message').inputValue()).toBe('Wait for me')
  expect(await page.locator('ol[aria-label="Messages"]').innerText()).not.toContain('One two')
  await panel().getByRole('button', { name: 'Stop', exact: true }).click()
  await until(async () => await memory().inputValue() === 'They met. She smiled.', 'texte d’avant')
  await wait(1500)
  expect(chat().summary).toBe('They met. She smiled.')
  fake.pace = 5
  fake.refuse = { status: 500, body: { message: 'Model overloaded' } }
  await panel().getByRole('button', { name: /^Auto summary/ }).click()
  await page.getByText('Model overloaded').first().waitFor()
  fake.refuse = null
  expect([chat().summary, await memory().inputValue()]).toEqual(['They met. She smiled.', 'They met. She smiled.'])
  // Janitor ne dit pas jusqu'où il est allé : le texte est gardé, l'ancien repère aussi.
  const mark = chat().summary_chat_id
  fake.covered = null
  fake.replies = ['No marker.']
  await panel().getByRole('button', { name: /^Auto summary/ }).click()
  await until(() => chat().summary === 'No marker.', 'gardé')
  expect(chat().summary_chat_id).toBe(mark)
  fake.covered = undefined
  await page.getByLabel('Your message').fill('')
  await page.keyboard.press('Escape')
})
it('l’image du bot : elle se déplace, grandit, rétrécit, reste à l’écran et se ferme', async () => {
  await button('Show the picture of Mira').click()
  const picture = page.getByRole('dialog', { name: 'Picture of Mira' })
  const at = async (): Promise<{ x: number; y: number; width: number; height: number }> => (await picture.boundingBox())!
  await until(async () => { const b = await at(); return Math.abs(b.width / b.height - 2 / 3) < 0.02 }, 'proportions de l’image')
  expect(await picture.locator('img').getAttribute('src')).toContain('width=1200')
  await wait(200)
  await shot('photo')
  const first = await at()
  const drag = async (x: number, y: number, dx: number, dy: number): Promise<void> => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up() }
  await drag(first.x + 60, first.y + 200, -300, 40)
  let now = await at()
  expect([Math.round(now.x - first.x), Math.round(now.y - first.y), now.width]).toEqual([-300, 40, first.width])
  await drag(now.x + now.width - 10, now.y + now.height - 10, 80, 120)
  expect((await at()).width).toBeGreaterThan(now.width + 60)
  now = await at()
  await picture.getByRole('button', { name: 'Smaller' }).click()
  expect((await at()).width).toBeLessThan(now.width)
  await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2)
  for (let n = 0; n < 25; n++) await page.mouse.wheel(0, -100)
  await wait(200)
  now = await at()
  expect(now.x >= 0 && now.y >= 0 && now.x + now.width <= 1520 && now.y + now.height <= 840).toBe(true)
  // La conversation reste utilisable derrière.
  await picture.getByRole('button', { name: 'Smaller' }).click()
  await page.getByLabel('Your message').fill('Still here')
  await page.getByLabel('Your message').fill('')
  await picture.getByRole('button', { name: 'Close the picture' }).click()
  await until(async () => await picture.count() === 0, 'fermée')
  await page.locator('ol[aria-label="Messages"]').getByRole('button', { name: 'Show the picture of Mira' }).first().click()
  await picture.waitFor()
  // Échap ferme ce qui est ouvert en dernier, une chose à la fois.
  await openPanel('Memory')
  await button('Show the picture of Mira').click()
  await picture.waitFor()
  await page.keyboard.press('Escape')
  await until(async () => await panel().count() === 0 || await picture.count() === 0, 'un seul fermé')
  expect(await panel().count() + await picture.count()).toBe(1)
  await page.keyboard.press('Escape')
  await until(async () => await panel().count() + await picture.count() === 0, 'tout fermé avec Échap')
})
it('le nom du bot montre un aperçu de sa description', async () => {
  await button('About Mira').click()
  await page.frameLocator('iframe[title="Character bio"]').getByText('A slow burn.').waitFor()
  await wait(300)
  await shot('nom')
  await button('Open the full page').click()
  await button('Start RP Chat').waitFor()
})
it('Test : un bot en ligne s’essaie tout de suite', async () => {
  const mine = await byTitle('Your Bully Needs A Favour')
  await page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await button(mine.title).click()
  fake.hits = []
  await button('Test').waitFor()
  await shot('test')
  await button('Test').click()
  await page.getByLabel('Your message').waitFor()
  await until(() => fake.hits.some((h) => h.method === 'POST' && h.path === '/hampter/chats' && h.body.includes(ids[0])), 'nouveau chat')
  // Rien n'a changé sur sa fiche.
  expect(fake.hits.some((h) => h.method !== 'GET' && h.path.startsWith('/hampter/characters'))).toBe(false)
})
it('Test : un bot pas encore en ligne est créé en privé, par mon clic, puis le chat s’ouvre', async () => {
  const bot = await call<Bot>('bots', 'create', 'Trial run')
  copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), join(work, 'trial.png'))
  await pick([join(work, 'trial.png')])
  await call('images', 'import', bot.id, 'avatar')
  await call('bots', 'update', bot.id, { title: 'Trial run', personalityRaw: 'A 30 year old sailor.', tags: ['Female'], visibility: 'public' })
  const messages = await call<{ id: string }[]>('messages', 'list', bot.id)
  await call('messages', 'save', messages.map((m) => ({ ...m, content: '*She waves.* "Hi."', isSelected: true })))
  await page.evaluate(() => (window as never as { __emit(n: string, p: unknown): void }).__emit('changed', ['bots']))
  await page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await button('Trial run').click()
  // Abandonné : rien n'est créé, et la fiche redevient publique comme je l'avais laissée.
  await button('Test').click()
  await formReady('Trial run')
  await hideJanitor()
  await until(async () => (await call<Bot>('bots', 'get', bot.id)).visibility === 'public', 'réglage rendu')
  await button('Test').click()
  await formReady('Trial run')
  expect(fake.characters.some((c) => c.name === 'Trial run')).toBe(false)
  fake.hits = []
  await clickSave()
  await until(() => fake.hits.some((h) => h.method === 'POST' && h.path === '/hampter/chats'), 'chat ouvert', 40_000)
  expect(fake.characters.find((c) => c.name === 'Trial run')!.is_public).toBe(false)
  expect(await janitorVisible()).toBe(false)
  expect((await call<Bot>('bots', 'get', bot.id)).visibility).toBe('private')
  await page.getByLabel('Your message').waitFor()
  expect((await call<ChatDetail>('chats', 'open', fake.chats.at(-1)!.id)).id).toBe(fake.chats.at(-1)!.id)
})
