/** L'interface vue d'un téléphone : petit écran, doigts, bouton retour. Le vrai Android (vue web, clavier, encoche) n'est pas essayé ici. */
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Team } from '../../src/shared/types'
import { flaws } from './doigt'
import { fakeComfy } from './fakeComfy.mjs'
import { choose, call, fake, page, signIn, start, stop, until, wait, work } from './harness'

vi.hoisted(() => { process.env.JCS_PHONE = '1' })
const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `tel-${name}.png`) }) }
const menu = (name: string): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name }).click()
/** Tout ce qui sert à créer est sous « Create », un onglet chacun. */
const create = async (name: string): Promise<void> => { await menu('Create'); await page.getByRole('tab', { name, exact: true }).click() }
const settings = async (row: string): Promise<void> => { await menu('Settings'); await page.getByRole('button', { name: new RegExp(`^${row}`) }).click() }
const back = (): Promise<boolean> => page.evaluate(() => window.__jcsBack!())
/** Retour jusqu'à quitter l'app : aucun panneau ne doit le retenir. */
const home = async (): Promise<void> => {
  let n = 0
  while (await back()) if (++n > 40) { await shot('coince'); throw new Error(`Retour ne ferme rien : ${await page.evaluate(() => [...document.querySelectorAll('[data-state="open"]')].map((el) => `${el.getAttribute('role')} ${el.className}`).join(' | '))}`) }
}

beforeAll(async () => {
  await start()
  await signIn()
}, 180_000)
afterAll(stop)

it('la fiche à deux et les réglages remplis tiennent aussi (les pages : ecrans.e2e.ts)', async () => {
  const problems: Record<string, string[]> = {}
  const look = async (name: string): Promise<void> => {
    await wait(700)
    await shot(name)
    const found = await flaws()
    if (found.length) problems[name] = found
  }
  await settings('Instructions')
  await page.getByLabel('Prefill', { exact: true }).click()
  await page.getByLabel('Forbidden words').fill('ministrations')
  await page.getByLabel('Forbidden words').press('Enter')
  await look('instructions-remplies')
  expect(await back()).toBe(true)
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
  await create('Characters')
  await page.locator('main h3').first().click()
  await page.getByRole('button', { name: 'Invite a friend' }).click()
  await page.getByRole('dialog').getByText('Work on this together').waitFor()
  await look('inviter')
  expect(await back()).toBe(true)
  await look('fiche-partagee')
  await create('Characters')
  await page.getByRole('button', { name: 'New character' }).click()
  await page.getByRole('button', { name: 'Join a friend' }).click()
  await look('rejoindre')
  expect(await back()).toBe(true)
  expect(problems).toEqual({})
}, 60_000)

it('Creators : tirer la page vers le bas la relit, un petit geste ne fait rien', async () => {
  await menu('Discover')
  await page.getByRole('tab', { name: 'Creators' }).click()
  await page.getByRole('button', { name: '@Stranger_dev' }).waitFor()
  await wait(500)
  expect(await flaws()).toEqual([])
  const touch = await page.context().newCDPSession(page)
  const pull = async (far: number): Promise<void> => {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 300 }] })
    for (let d = 20; d <= far; d += 20) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: 300 + d }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const asked = (): number => fake.hits.filter((h) => h.path.startsWith('/hampter/profiles/search')).length
  fake.hits = []
  await pull(60)
  await wait(1300)
  expect(asked()).toBe(0)
  fake.creators.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', user_name: 'just_arrived', avatar: null, followers_count: 3 })
  await pull(220)
  await page.getByRole('button', { name: '@just_arrived' }).waitFor()
  expect(asked()).toBe(1)
  await shot('creators')
}, 40_000)

it('PhotoCraft au doigt : la toile en haut, les outils en bas, rien qui demande le PC', async () => {
  const problems: Record<string, string[]> = {}
  const look = async (name: string): Promise<void> => {
    await wait(600)
    await shot(`craft-${name}`)
    const found = await flaws()
    if (found.length) problems[name] = found
  }
  await create('PhotoCraft')
  expect(await page.getByRole('button', { name: /^Name poster/ }).count()).toBe(0)
  await page.getByRole('button', { name: /^Blank: portrait/ }).click()
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await look('texte')
  // Deux doigts qui s'écartent rapprochent la vue ; le texte, lui, ne change pas de taille.
  const canvas = page.locator('.craft-room canvas'), touch = await page.context().newCDPSession(page), box = (await canvas.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  const zoom = (): Promise<number> => canvas.evaluate((el) => el.getBoundingClientRect().width)
  const size = async (): Promise<number> => Number(await page.getByRole('slider', { name: 'Size', exact: true }).inputValue())
  const before = await size(), wide = await zoom()
  const fingers = (gap: number): { x: number; y: number }[] => [{ x: x - gap, y }, { x: x + gap, y }]
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [fingers(30)[0]!] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) })
  for (const gap of [40, 50, 60]) { await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(gap) }); await wait(30) }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await wait(200)
  await shot('craft-zoom')
  expect(await zoom()).toBeGreaterThan(wide * 1.3)
  expect(await size()).toBe(before)
  await page.getByRole('button', { name: 'Back to PhotoCraft' }).click()
  await page.getByRole('list', { name: 'Your designs' }).locator('li').first().waitFor()
  await look('creations')
  await page.getByRole('button', { name: /^Edit an image/ }).click()
  await look('choix')
  expect(await back()).toBe(true)
  expect(problems).toEqual({})
}, 60_000)

it('les dossiers du PC sont cachés, l’adresse de ComfyUI se règle', async () => {
  await menu('Create')
  await expect.poll(() => page.getByRole('tab').allInnerTexts()).toEqual(['Characters', 'Lorebooks', 'Images', 'Gallery', 'PhotoCraft'])
  await settings('ComfyUI')
  await page.getByText(/Your computer’s address on your Wi-Fi/).waitFor()
  expect(await page.getByRole('switch', { name: 'Let my home network reach ComfyUI' }).count()).toBe(0)
  await settings('Backup')
  await page.getByText('Back up everything').waitFor()
  expect(await page.getByText('Change the image folder').count()).toBe(0)
})

it('retour ferme d’abord le panneau ouvert, puis revient à l’écran d’avant ; Create rouvre le dernier onglet', async () => {
  await create('Gallery')
  await menu('Discover')
  await page.getByRole('button', { name: 'Filter and sort' }).click()
  await page.getByRole('dialog').waitFor()
  expect(await back()).toBe(true)
  await until(async () => await page.getByRole('dialog').count() === 0, 'panneau fermé')
  expect(await page.getByRole('tab', { name: 'Explore' }).count()).toBe(1)
  await menu('Create')
  expect(await page.getByRole('tab', { selected: true }).innerText()).toBe('Gallery')
  expect(await back()).toBe(true)
  await page.getByRole('tab', { name: 'Explore' }).waitFor()
  await home()
})

it('un lorebook au doigt : liste, entrée en plein écran, test par le bas, appui long pour déplacer', async () => {
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  const problems: Record<string, string[]> = {}
  const look = async (name: string): Promise<void> => {
    await wait(600)
    await shot(`lore-${name}`)
    const found = await flaws()
    if (found.length) problems[name] = found
  }
  const button = (name: string | RegExp): Locator => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first()
  const names = (): Promise<string[]> => page.locator('.lore-row').evaluateAll((all) => all.map((li) => ({ y: li.getBoundingClientRect().y, name: li.querySelector('button span')!.textContent! })).sort((a, b) => a.y - b.y).map((r) => r.name))
  await create('Lorebooks')
  await look('liste')
  await button('Open Harbour lore').click()
  await page.locator('.lore-row').first().waitFor()
  await look('entrees')
  await button('Invite a friend').click()
  await page.getByRole('dialog').getByText('Work on this together').waitFor()
  await look('inviter')
  expect(await back()).toBe(true)
  await look('a-deux')
  await call('team', 'stop', (await call<Team[]>('team', 'list')).find((t) => t.kind === 'lorebook')!.id)
  expect(await page.getByLabel('Content', { exact: true }).count(), 'la liste d’abord').toBe(0)

  // Appui long, puis glisser : la troisième passe en tête.
  const touch = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number): Promise<unknown> => touch.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] })
  const at = (await page.locator('.lore-row').nth(2).boundingBox())!
  await send('touchStart', at.x + 90, at.y + 30)
  await wait(500)
  for (let i = 1; i <= 10; i++) { await send('touchMove', at.x + 90, at.y + 30 - i * 15); await wait(20) }
  await shot('lore-glisser')
  await send('touchEnd')
  await until(async () => (await names()).join() === 'keeper,harbour,storm', `déplacée : ${await names()}`)
  expect(await page.getByLabel('Content', { exact: true }).count(), 'déposer n’ouvre pas').toBe(0)

  await wait(200)
  await button('Open the entry storm').tap()
  await page.getByLabel('Content', { exact: true }).waitFor()
  await look('entree')
  await button('More options').click()
  await look('options')
  expect(await back()).toBe(true)
  await page.locator('.lore-row').first().waitFor()

  await button('Test').click()
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A storm over the harbour')
  await page.getByText(/matched “storm”/).waitFor()
  await look('test')
  expect(await back()).toBe(true)
  await until(async () => !await page.getByRole('textbox', { name: 'Message', exact: true }).isVisible(), 'test fermé')
  expect(await page.locator('.lore-row').count(), 'toujours sur le lorebook').toBe(3)

  for (const item of ['Settings', 'Characters', 'JSON view'] as const) {
    await button('Lorebook actions').click()
    await page.getByRole('menuitem', { name: item }).click()
    await look(item)
    expect(await back()).toBe(true)
    await until(async () => await page.locator('.side').count() === 0, `${item} fermé`)
  }
  await button(/^Draft/).click()
  await look('versions')
  expect(await back()).toBe(true)
  expect(problems).toEqual({})
  await page.setViewportSize(size)
  await home()
})

it('Create au doigt : prompt en haut, images dessous, Generate en bas, réglages par le bas', async () => {
  const comfy = fakeComfy(join(work, 'comfy-out'))
  comfy.state.pace = 40
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${await comfy.listen()}` })
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await create('Images')
    const go = page.getByRole('button', { name: 'Generate', exact: true })
    // Un téléphone neuf propose un site ; mon ComfyUI se choisit dans la même liste.
    await page.getByRole('button', { name: 'Add PixAI key' }).waitFor()
    expect(await page.getByText('No key').count()).toBe(0)
    await wait(400)
    await shot('create-neuf')
    expect(await flaws()).toEqual([])
    await page.getByRole('main').getByRole('button', { name: 'Settings', exact: true }).click()
    await choose(page.getByRole('dialog').getByLabel('Engine'), 'comfy')
    expect(await back()).toBe(true)
    await until(async () => await page.getByRole('dialog').count() === 0, 'moteur choisi')
    await page.getByRole('status', { name: 'ComfyUI: Ready' }).waitFor()
    await page.locator('#studio-prompt').fill('1girl, red coat, lighthouse')
    await go.click()
    await page.getByText(/\d+ \/ 14 steps/).waitFor()
    await shot('create-running')
    await until(async () => (await call<{ groups: unknown[] }>('studio', 'state')).groups.length === 0, 'image finie')
    await wait(600)
    await shot('create')
    expect(await flaws()).toEqual([])
    await page.getByRole('button', { name: 'Shared prompts', exact: true }).click()
    await page.getByRole('button', { name: 'Share my prompt' }).click()
    await page.getByRole('dialog').getByText('1girl, red coat, lighthouse').waitFor()
    await wait(600)
    await shot('create-partage')
    expect(await flaws()).toEqual([])
    expect(await back()).toBe(true)
    await until(async () => await page.getByRole('dialog').count() === 0, 'panneau fermé')
    const [top, bottom] = [(await page.locator('#studio-prompt').boundingBox())!, (await go.boundingBox())!]
    expect(top.y).toBeLessThan(250)
    expect(bottom.y).toBeGreaterThan(600)
    await page.getByRole('main').getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog').getByRole('list', { name: 'LoRAs' }).waitFor()
    await wait(400)
    await shot('create-settings')
    const sheet = await page.getByRole('dialog').boundingBox()
    expect(Math.round(sheet!.width)).toBe(390)
    expect(Math.round(sheet!.y + sheet!.height)).toBe(844)
    expect(await back()).toBe(true)
    await until(async () => await page.getByRole('dialog').count() === 0, 'panneau fermé')
    expect(await page.locator('#studio-prompt').inputValue()).toBe('1girl, red coat, lighthouse')
  } finally {
    await page.setViewportSize({ width: 412, height: 820 })
    await comfy.die()
  }
}, 60_000)
