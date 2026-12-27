/** Le menu de choix de l'app sur ordinateur : sous son bouton, au clavier, jamais coupé. */
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { chosen, fake, page, signIn, start, stop, until, wait } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await wait(300); if (SHOTS) await page.screenshot({ path: join(SHOTS, `pc-${name}.png`) }) }
const menu = (name: string | RegExp): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name }).click()
const list = (): Locator => page.getByRole('listbox')
const LONG = 'A folder with a name so long that no menu in the world could ever show it on a single line'

beforeAll(async () => {
  await start()
  for (let n = 1; n <= 50; n++) fake.folders.push({ id: `99999999-9999-4999-8999-${String(9000 + n).padStart(12, '0')}`, name: n === 7 ? LONG : `Folder ${String(n).padStart(2, '0')}`, parent_id: null })
  await signIn()
}, 180_000)
afterAll(stop)

it('s’ouvre sous son bouton, à la même largeur, et se conduit au clavier', async () => {
  await menu('Discover')
  const button = page.getByRole('combobox', { name: 'Show', exact: true })
  // L'écran entre en glissant : sa place se mesure une fois posé.
  await wait(400)
  const before = await chosen(button), box = (await button.boundingBox())!
  await button.click()
  const names = await list().getByRole('option').allInnerTexts()
  expect(names.length).toBeGreaterThan(3)
  await shot('menu')
  const place = (await page.locator('.app-menu').boundingBox())!
  expect(place.y).toBeGreaterThanOrEqual(box.y + box.height)
  expect(Math.abs(place.width - box.width)).toBeLessThan(2)
  expect((await list().getByRole('option').first().boundingBox())!.height).toBe(36)
  expect(await list().getByRole('option', { selected: true }).count()).toBe(1)
  expect(await list().evaluate((el) => el === document.activeElement)).toBe(true)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  expect(await chosen(button)).toBe(before)
  await until(() => button.evaluate((el) => el === document.activeElement), 'le focus revient')
  // Flèche pour ouvrir, première lettre, Entrée.
  await page.keyboard.press('ArrowDown')
  await list().waitFor()
  await page.keyboard.press('n')
  await page.keyboard.press('Enter')
  await until(async () => (await button.innerText()).includes('Newest'), 'première lettre')
})

it('cinquante choix : une recherche en haut, 320 px au plus, et un nom très long ne déborde pas', async () => {
  await menu('Studio')
  await page.getByRole('tab', { name: 'Gallery', exact: true }).click()
  const button = page.getByRole('combobox', { name: 'Folder', exact: true })
  // Un nom sans fin n'élargit pas le bouton.
  expect((await button.boundingBox())!.width).toBeLessThan(400)
  await button.click()
  expect(await list().getByRole('option').count()).toBeGreaterThan(50)
  const box = (await page.locator('.app-menu').boundingBox())!
  expect(box.height).toBeLessThanOrEqual(320)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await shot('menu-50')
  await page.keyboard.type('no menu in the world')
  await until(async () => await list().getByRole('option').count() === 1, 'recherche')
  await page.keyboard.press('Enter')
  await until(async () => (await button.innerText()).includes('A folder with a name'), 'choisi')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

it('s’ouvre vers le haut quand la place manque en bas', async () => {
  const size = page.viewportSize()!
  await menu('Discover')
  const button = page.getByRole('combobox', { name: 'Show', exact: true })
  await button.waitFor()
  await button.evaluate((el) => { Object.assign(el.style, { position: 'fixed', bottom: '10px', left: '300px' }) })
  await button.click()
  const [box, place] = [(await button.boundingBox())!, (await page.locator('.app-menu').boundingBox())!]
  expect(place.y + place.height).toBeLessThanOrEqual(box.y + 1)
  expect(place.y).toBeGreaterThanOrEqual(0)
  await page.keyboard.press('Escape')
  await page.setViewportSize(size)
})

it('Settings : les sections à gauche, une valeur se tape avec une virgule', async () => {
  await menu(/^Settings/)
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Replies/ }).click()
  const value = page.getByLabel('Temperature, exact value')
  await value.waitFor()
  await shot('settings')
  await value.fill('0,7')
  await value.press('Enter')
  await until(() => fake.config.generation_settings.temperature === 0.7, 'virgule comprise')
  await value.fill('abc')
  await value.press('Enter')
  expect(await value.inputValue()).toBe('0.7')
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Advanced/ }).click()
  await page.getByRole('main').getByRole('button', { name: 'Workers' }).click()
  await page.getByRole('heading', { name: 'Workers' }).waitFor()
})
