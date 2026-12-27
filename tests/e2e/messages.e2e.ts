/** Les premiers messages d'un bot : un onglet chacun, sur ordinateur et sur téléphone. */
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, FirstMessage } from '../../src/shared/types'
import { flaws } from './doigt'
import { call, page, pick, ROOT, signIn, start, stop, until, wait } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) { await wait(300); await page.screenshot({ path: join(SHOTS, `messages-${name}.png`) }) } }
const TEXTS = ['*Someone kicks your door at 7 a.m. Not knocks. Kicks.*\n\n"Gold Lotus Finance." {{char}} **pops** her gum.', '*Two weeks of Ha-rin on the couch.*', '*Your coworker walks you home.*', '*Mr. Baek came to your work.*', '(Custom start here)']
let id = ''
const box = (): Locator => page.locator('#messages')
const tabs = (): Locator => box().getByRole('tab')
const press = (name: string | RegExp): Promise<void> => box().getByRole('button', { name }).click()
const saved = async (): Promise<string[]> => (await call<FirstMessage[]>('messages', 'list', id)).map((m) => m.content)
const open = (): Promise<string> => box().locator('textarea:visible').inputValue()
const size = async (where: 'pc' | 'tel'): Promise<void> => { await page.evaluate((tel) => { document.documentElement.classList.toggle('phone', tel) }, where === 'tel'); await page.setViewportSize(where === 'pc' ? { width: 1520, height: 900 } : { width: 412, height: 820 }); await wait(500) }

beforeAll(async () => {
  await start()
  await signIn()
  id = (await call<Bot>('bots', 'create', 'Debt Collector')).id
  await pick([join(ROOT, 'src-tauri/icons/icon.png')])
  await call('images', 'import', id, 'avatar')
  await call('bots', 'update', id, { chatName: 'Ha-rin', personalityRaw: 'She collects debts.', tags: ['Female'] })
  const [first] = await call<FirstMessage[]>('messages', 'list', id)
  await call('messages', 'save', TEXTS.map((content, n) => ({ ...first!, id: `${first!.id}-${n}`, position: n, content, isSelected: n === 0 })))
  await page.reload()
  await page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await page.getByRole('button', { name: /Debt Collector/ }).first().click()
  await tabs().first().waitFor()
}, 180_000)
afterAll(stop)

for (const where of ['pc', 'tel'] as const) {
  it(`${where} : un seul message à la fois, chacun dans son onglet`, async () => {
    await size(where)
    await box().scrollIntoViewIfNeeded()
    expect((await tabs().allInnerTexts()).map((t) => t.trim().slice(0, 14))).toEqual(TEXTS.map((t) => t.split('\n')[0]!.slice(0, 14)))
    expect(await box().locator('textarea:visible').count()).toBe(1)
    await box().getByText(`(${TEXTS.length}/10)`).waitFor()
    await tabs().nth(0).click()
    await wait(300)
    await shot(`${where}-1`)
    await tabs().nth(4).click()
    expect(await open()).toBe('(Custom start here)')
    await wait(300)
    const seen = await tabs().nth(4).evaluate((e) => { const a = e.getBoundingClientRect(), b = e.parentElement!.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 })
    expect(seen, 'l’onglet ouvert est entier à l’écran').toBe(true)
    await shot(`${where}-5`)
    if (where === 'tel') expect((await flaws()).filter((f) => !/Tools|Back/.test(f))).toEqual([])
  })
  it(`${where} : Preview met en forme, Write rend le texte`, async () => {
    await tabs().nth(0).click()
    await box().getByRole('radio', { name: 'Preview' }).click()
    const read = box().getByRole('region', { name: 'Preview of the message' })
    expect(await read.locator('strong').innerText()).toBe('pops')
    expect(await read.innerText()).toContain('Ha-rin pops her gum')
    expect(await read.innerText()).not.toContain('*')
    await shot(`${where}-preview`)
    await tabs().nth(1).click()
    expect(await read.innerText()).toBe('Two weeks of Ha-rin on the couch.')
    await box().getByRole('radio', { name: 'Write' }).click()
    expect(await open()).toBe(TEXTS[1])
  })
  it(`${where} : ajouter, écrire, déplacer, supprimer, Undo`, async () => {
    await press('Add a message')
    await until(async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Message 6'), 'curseur dans le nouveau message')
    await page.keyboard.type('New one')
    expect(await tabs().nth(5).innerText()).toBe('New one')
    await press('Move message 6 earlier')
    expect(await open(), 'il reste ouvert en changeant de place').toBe('New one')
    await until(async () => (await saved())[4] === 'New one', 'nouvel ordre gardé')
    await press('Delete message 5')
    expect(await open(), 'le suivant s’ouvre').toBe('(Custom start here)')
    await page.getByRole('button', { name: 'Undo' }).last().click()
    expect(await open()).toBe('New one')
    await press('Delete message 5')
    await until(async () => (await saved()).join() === TEXTS.join(), 'comme au début')
    // Le premier est celui qui s'ouvre par défaut.
    await tabs().nth(1).click()
    await press('Move message 2 earlier')
    await box().getByText('Opens by default').waitFor()
    await until(async () => (await call<FirstMessage[]>('messages', 'list', id)).find((m) => m.isSelected)?.content === TEXTS[1], 'nouveau message par défaut')
    await press('Move message 1 later')
    await until(async () => (await saved()).join() === TEXTS.join(), 'comme au début')
  })
}
it('dix au plus, tous à l’écran sur ordinateur', async () => {
  await size('pc')
  for (let n = 5; n < 10; n++) await press('Add a message')
  expect(await box().getByRole('button', { name: 'Add a message' }).isDisabled()).toBe(true)
  const line = await box().getByRole('tablist').evaluate((e) => e.scrollWidth - e.clientWidth)
  expect(line).toBeLessThanOrEqual(1)
  await shot('pc-dix')
  await size('tel')
  await shot('tel-dix')
  expect((await flaws()).filter((f) => !/Tools|Back/.test(f))).toEqual([])
  for (let n = 10; n > 5; n--) await press(`Delete message ${n}`)
  expect(await tabs().count()).toBe(5)
})
it('ce qui bloque l’envoi se montre dans son onglet, prêt à être corrigé', async () => {
  await size('pc')
  const writing = (): Promise<string | null> => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)
  await tabs().nth(0).click()
  await box().locator('textarea:visible').fill('')
  expect(await tabs().nth(0).innerText()).toBe('New message')
  await tabs().nth(3).click()
  await box().getByRole('radio', { name: 'Preview' }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await shot('pc-manque')
  await until(async () => await writing() === 'Message 1', 'premier message ouvert, en écriture')
  expect(await tabs().nth(0).getAttribute('aria-selected')).toBe('true')
  // Refusé pendant l'envoi : le quatrième message parle de quelqu'un de moins de 18 ans.
  await page.keyboard.type('*She waves.*')
  await tabs().nth(3).click()
  await box().locator('textarea:visible').fill('*She is 15 years old.* "Hi."')
  await tabs().nth(1).click()
  await wait(900)
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await until(async () => await writing() === 'Message 4', 'le message refusé s’ouvre')
  await shot('pc-refus')
})
