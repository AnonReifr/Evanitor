/** Les chiffres et Trending suivent le site d'eux-mêmes, et le chat garde sa forme sur ordinateur. */
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { choose, byTitle, fake, idle, page, signIn, start, stop, until, wait } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }
const menu = (name: string): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name, exact: true }).click()
const card = (title: string): Promise<string> => page.locator('.bot-card').filter({ hasText: title }).first().locator('.bot-chats').innerText().then((t) => t.split('\n')[0]!)

beforeAll(async () => {
  await start()
  await signIn()
  await idle()
  // Les secondes passent plus vite que dans la vraie vie.
  await page.clock.install()
  // L'écran de départ est déjà ouvert, avec l'ancienne horloge : on le quitte.
  await menu('Studio')
  await page.locator('#studio-prompt').waitFor()
}, 150_000)
afterAll(stop)

it('My Characters montre le compteur des cartes du site, et il bouge tout seul', async () => {
  await menu('Characters')
  await idle()
  await until(async () => (await card('Your Bully Needs A Favour')).trim() === '20k', 'compteur du site').catch(async (e: Error) => { throw new Error(`${e.message} : ${await card('Your Bully Needs A Favour')} ${JSON.stringify(fake.characters.map((c) => [c.name, c.stats]))}`) })
  expect(await byTitle('Your Bully Needs A Favour'), 'jamais le champ au nom ressemblant').toMatchObject({ chats: 1000, messageCount: 20_000 })
  fake.characters[0]!.stats = { chat: 1200, message: 23_456 }
  await page.clock.fastForward(61_000)
  await until(async () => (await card('Your Bully Needs A Favour')).trim() === '23k', 'nouveau compteur sans aucun clic')
  await choose(page.getByLabel('View', { exact: true }), 'stats')
  await until(async () => /23,456/.test(await page.locator('tr').filter({ hasText: 'Your Bully' }).innerText()), 'le même chiffre dans Statistics')
  await shot('stats')
})
it('Trending change tout seul', async () => {
  await menu('Discover')
  await page.locator('.bot-card').filter({ hasText: 'The Trending Girl' }).first().waitFor()
  fake.rising = 'Risen Overnight'
  await page.clock.fastForward(61_000)
  await page.locator('.bot-card').first().filter({ hasText: 'Risen Overnight' }).waitFor()
  await page.getByText(/updated at \d/).waitFor()
  await shot('trending')
  // À chaque retour sur l'écran aussi.
  await menu('Characters')
  await page.clock.fastForward(61_000)
  fake.rising = 'Even Newer'
  await menu('Discover')
  await page.locator('.bot-card').first().filter({ hasText: 'Even Newer' }).waitFor()
})
it('les lorebooks et les dossiers d’images aussi, et aucun bouton ne sert à relire', async () => {
  const buttons = async (): Promise<string[]> => (await page.getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent ?? ''))).filter((n) => /refresh|sync/i.test(n))
  for (const [name, path] of [['Lorebooks', '/hampter/script/mine'], ['Studio', '/hampter/media']] as const) {
    await menu('Studio')
    await page.getByRole('tab', { name: name === 'Studio' ? 'Gallery' : 'Lorebooks', exact: true }).click()
    await idle()
    expect(await buttons(), name).toEqual([])
    fake.hits = []
    await page.clock.fastForward(61_000)
    await until(() => fake.hits.some((h) => h.path.startsWith(path)), `${name} relu : ${JSON.stringify(fake.hits.map((h) => h.path))}`)
  }
  for (const name of ['Discover', 'Characters']) {
    await menu(name)
    expect(await buttons(), name).toEqual([])
    expect(await page.getByRole('button', { name: /^(Discover|My Characters) actions$/ }).count()).toBe(0)
  }
})
it('le chat sur ordinateur : texte centré sur 760 px, menu gardé, actions au survol', async () => {
  await menu('Chats')
  await page.getByRole('button', { name: /^The Trending Girl/ }).click()
  await page.getByLabel('Your message').waitFor()
  expect(await page.getByRole('navigation', { name: 'Main menu' }).isVisible()).toBe(true)
  const li = page.locator('ol[aria-label="Messages"] > li').last()
  await li.waitFor()
  expect((await li.boundingBox())!.width).toBe(760)
  const more = li.getByRole('button', { name: 'Message actions' })
  await page.mouse.move(5, 5)
  expect(await more.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
  await li.hover()
  expect(await more.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await more.click()
  expect(await page.getByRole('menuitem').allInnerTexts()).toEqual(['Copy', 'Edit', 'Delete'])
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const edit = page.getByLabel('Edit the message')
  await edit.waitFor()
  await page.clock.fastForward(1000)
  await wait(300)
  expect(await edit.evaluate((el) => el === document.activeElement)).toBe(true)
  await edit.press('Escape')
  await shot('apres-pc')
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await wait(300)
  await shot('apres-pc-panneau')
})
