/** Studio → Create avec PixAI, contre un faux PixAI fidèle à sa documentation. Rien n'est jamais payé, et surtout rien n'est jamais demandé deux fois. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { BotImage, StudioPage, StudioState } from '../../src/shared/types'
import { choose, byTitle, call, data, launch, leaks, page, quit, raw, settings, signIn, start, stop, until, wait, work } from './harness'
import { FakePixai, GOOD_KEY, NEXT_KEY } from './fakePixai'
import { fakeComfy, type FakeComfy } from './fakeComfy.mjs'

let pixai: FakePixai, comfy: FakeComfy
const out = join(work, 'out')
const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `pixai-${name}.png`) }) }
const button = (name: string | RegExp, within: Locator | typeof page = page): Locator => within.getByRole('button', { name, exact: typeof name === 'string' })
const side = (): Locator => page.getByRole('complementary', { name: 'Generation settings' })
const state = (): Promise<StudioState> => call('studio', 'state')
const images = async (words?: string): Promise<StudioPage['groups'][number]['items']> => (await call<StudioPage>('studio', 'images', { words })).groups.flatMap((g) => g.items)
const quiet = (): Promise<void> => until(async () => (await state()).groups.every((g) => g.waiting === 0), 'file finie', 30_000)
const failure = async (): Promise<string> => (await state()).groups.find((g) => g.failed)?.error ?? ''
const open = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'Create', exact: true }).click()
}
/** Après un redémarrage, le navigateur d'essai repart de zéro : je choisis de nouveau PixAI. */
const back = async (): Promise<void> => {
  await page.setViewportSize({ width: 1683, height: 978 })
  await open()
  await choose(page.getByLabel('Engine'), 'pixai')
  await button('Model: Tsubaki 3.5').waitFor()
  await write('a lighthouse at dusk')
}
const count = async (n: number): Promise<void> => {
  const now = async (): Promise<number> => Number(await page.getByLabel('Images', { exact: true }).innerText())
  while (await now() < n) await button('One more').click()
  while (await now() > n) await button('One less').click()
}
const write = (text: string): Promise<void> => page.locator('#studio-prompt').fill(text)
/** Clique Generate et attend que tout soit sorti. */
const run = async (n: number): Promise<void> => {
  await count(n)
  const before = pixai.created.length
  await button('Generate').click()
  await until(() => pixai.created.length > before, 'envoyée')
  await quiet()
}

beforeAll(async () => {
  const config = join(work, 'session/config/comfyui-desktop-2')
  for (const d of [config, out]) mkdirSync(d, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ outputDir: out }))
  comfy = fakeComfy(out)
  const port = await comfy.listen()
  pixai = await FakePixai.start()
  settings.JCS_PIXAI = pixai.url
  await start(true)
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${port}` })
  await signIn()
  await page.setViewportSize({ width: 1683, height: 978 })
  await open()
}, 90_000)
afterAll(async () => { await stop(); pixai.stop(); await comfy.die() })
beforeEach(async () => {
  Object.assign(pixai, { hold: false, drop: false, poor: false, broken: false, late: true, elsewhere: 0 })
  for (const g of (await state()).groups) await call('studio', 'forget', g.id)
})

it('sans clé : mon compte suffit, Generate ouvre leur page et rien ne part vers l’API', async () => {
  await write('a lighthouse at dusk')
  await choose(page.getByLabel('Engine'), 'pixai')
  await page.getByRole('status', { name: 'PixAI: Your account' }).waitFor()
  await page.getByRole('region', { name: 'PixAI account' }).getByText('No key needed').waitFor()
  // Mon prompt m'a suivi ; les tags et les LoRA de Bleh, non.
  expect(await page.locator('#studio-prompt').inputValue()).toBe('a lighthouse at dusk')
  await button('Model: Tsubaki 3.5').waitFor()
  expect(await side().getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count()).toBe(0)
  await shot('no-key')
  // La page ne propose ni 1.5k ni les modes de l'API ; les étapes, seulement avec un SDXL.
  expect(await page.getByLabel('Resolution').count() + await page.getByLabel('Quality').count()).toBe(0)
  await button('Generate').click()
  await page.getByRole('region', { name: 'PixAI page' }).waitFor()
  expect((await state()).signIn).toMatchObject({ site: 'pixai', asked: true })
  await button('Close PixAI').click()
  await until(async () => (await state()).signIn === null, 'page fermée')
  expect((await state()).groups).toEqual([])
  expect(pixai.created).toEqual([])
})

it('vérifie la clé collée sans rien générer, et la garde seulement dans le trousseau', async () => {
  await call('app', 'copy', 'not a key')
  await button('Paste key').click()
  await page.getByText('That isn’t a PixAI key').waitFor()
  await call('app', 'copy', 'une-vieille-cle-pixai-refusee-000')
  await button('Paste key').click()
  await page.getByText('PixAI refused this key').waitFor()
  expect((await state()).online.pixai.key).toBe('none')
  await call('app', 'copy', GOOD_KEY)
  await button('Paste key').click()
  await page.getByText('Your PixAI key works.').waitFor()
  await page.getByRole('status', { name: 'PixAI: Ready' }).waitFor()
  expect(pixai.created).toEqual([])
  expect(await call('settings', 'secretStatus')).toMatchObject({ pixaiKey: 'chiffré' })
  expect(leaks(data, GOOD_KEY)).toEqual([])
})

it('envoie mes réglages tels quels, attend, et range l’image', async () => {
  await write('a lighthouse at dusk, storm')
  await choose(page.getByLabel('Resolution'), '1.5k')
  await choose(page.getByLabel('Quality'), 'ultra')
  await button('Negative').click()
  await page.getByLabel('Negative prompt').fill('blurry')
  const before = pixai.gets.length
  await run(1)
  expect(pixai.created).toEqual([{ modelVersionId: '2084181602237314823', prompt: 'a lighthouse at dusk, storm', aspectRatio: '3:4', size: '1.5k', batchSize: 1, promptHelper: 'disable', negativePrompt: 'blurry', mode: 'ultra' }])
  // Le premier 404 n'est pas un échec.
  expect(pixai.gets.slice(before).filter((g) => g.path.startsWith('/v2/task/')).length).toBeGreaterThanOrEqual(3)
  const made = (await images()).find((i) => i.own)!
  expect(made.meta).toMatchObject({ flow: 'pixai', prompt: 'a lighthouse at dusk, storm', seed: 424242, credits: 1200, seconds: 12.3 })
  expect(made.meta.steps).toBeUndefined()
  expect([made.width, made.height]).toEqual([192, 256])
  await page.getByRole('region', { name: 'Results' }).getByText('Tsubaki 3.5', { exact: true }).waitFor()
  await button('Details').first().click()
  await page.getByText('1,200', { exact: true }).waitFor()
  await shot('result')
  expect(pixai.leaked).toBe(0)
})

it('quatre images : une demande ; trois : trois demandes', async () => {
  pixai.created = []
  await run(4)
  expect(pixai.created.map((b) => b.batchSize)).toEqual([4])
  await button('Fixed').click()
  await page.getByLabel('Seed value').fill('100')
  await page.getByLabel('Seed value').blur()
  await run(3)
  expect(pixai.created.slice(1).map((b) => [b.batchSize, b.seed])).toEqual([[1, 100], [1, 101], [1, 102]])
  await button('Random').click()
  expect((await images()).filter((i) => i.own)).toHaveLength(1 + 4 + 3)
})

it('cherche des LoRA faites pour mon modèle, avec leurs images et mes favoris', async () => {
  await button('Add LoRA').click()
  const list = page.getByRole('dialog').getByRole('list', { name: 'Files' })
  await button('Soft Rain', list).waitFor()
  // Celle d'une autre famille n'est pas proposée, et l'image que PixAI cache reste cachée.
  expect(await button('Old Ink', list).count()).toBe(0)
  expect(await button('Paper Craft', list).locator('img').count()).toBe(0)
  await until(() => list.locator('img').first().evaluate((i) => (i as HTMLImageElement).naturalWidth > 0), 'miniature')
  await button('Add to favorites: Neon Night', list).click()
  await page.getByRole('dialog').getByLabel('Search').fill('soft')
  await until(async () => await list.getByRole('listitem').count() === 1, 'trouvée')
  await button('Soft Rain', list).click()
  await page.getByRole('dialog').getByLabel('Search').fill('')
  await button('Favorites', page.getByRole('dialog')).click()
  await until(async () => await list.getByRole('listitem').count() === 1, 'favorite')
  await button('Neon Night', list).waitFor()
  await shot('loras')
  await button('Done').click()
  await side().getByRole('listitem', { name: 'Soft Rain' }).waitFor()
  await side().getByLabel('Soft Rain strength value').fill('5')
  await side().getByLabel('Soft Rain strength value').blur()
  pixai.created = []
  await run(1)
  expect(pixai.created[0]!.loras).toEqual([{ modelId: '7001', weight: 1 }])
  expect((await images())[0]!.meta.files?.map((f) => f.title)).toEqual(['Tsubaki 3.5', 'Soft Rain'])
  expect(pixai.leaked).toBe(0)
})

it('trop de LoRA, plus de crédits : le dit, et ne garde rien en attente', async () => {
  pixai.maxLoras = 0
  await run(3)
  await page.getByText('Too many LoRA for your PixAI plan', { exact: true }).waitFor()
  await shot('too-many')
  // La première est refusée : les autres ne partent pas.
  expect(pixai.created).toHaveLength(2)
  pixai.maxLoras = 3
  await call('studio', 'forget', (await state()).groups[0]!.id)
  pixai.poor = true
  await run(1)
  expect(await failure()).toBe('Not enough PixAI credits for this. Nothing was made.')
  pixai.poor = false
  const paid = pixai.images
  await button('Retry').click()
  await quiet()
  expect(pixai.images).toBe(paid + 1)
  expect((await state()).groups).toEqual([])
})

it('dix images attendent déjà : la mienne attend ici, puis part une seule fois', async () => {
  pixai.elsewhere = 10
  const paid = pixai.images
  await count(1)
  await button('Generate').click()
  await page.getByText('PixAI already has 10 images waiting. This one goes next.').waitFor()
  expect(pixai.images).toBe(paid)
  await wait(900)
  pixai.elsewhere = 0
  await quiet()
  expect(pixai.images).toBe(paid + 1)
})

it('n’annule que ce qui n’est pas encore payé', async () => {
  pixai.elsewhere = 9
  pixai.hold = true
  const paid = pixai.images
  await count(3)
  await button('Generate').click()
  await until(() => pixai.images === paid + 1, 'une partie')
  await button('Cancel the rest').click()
  await page.getByText('Cancelled. 1 already sent to PixAI still arrives.').waitFor()
  await until(async () => await button(/^Cancel/).count() === 0, 'plus rien à annuler')
  pixai.elsewhere = 0
  pixai.hold = false
  await quiet()
  expect(pixai.images).toBe(paid + 1)
  expect((await state()).groups).toEqual([])
})

it('coupée pendant l’envoi, une demande ne repart jamais seule', async () => {
  pixai.drop = true
  const paid = pixai.images, asked = pixai.created.length
  await run_(3)
  await quiet()
  expect(await failure()).toContain('PixAI may have made and charged this one')
  pixai.drop = false
  await wait(1500)
  expect([pixai.images - paid, pixai.created.length - asked]).toEqual([1, 1])
  await quit()
  await launch(data, true)
  await wait(1500)
  expect(pixai.created.length - asked).toBe(1)
  expect(await failure()).toContain('Check your credits on PixAI')
  await back()
})

it('app fermée après l’envoi : l’image payée arrive au retour, sans nouvelle demande', async () => {
  pixai.hold = true
  const paid = pixai.images, had = (await images()).length
  await write('a fox in the snow')
  await count(1)
  await button('Generate').click()
  await until(() => pixai.images === paid + 1, 'envoyée')
  await until(async () => (await state()).groups.some((g) => g.waiting === 1 && g.unsent === 0), 'notée')
  await quit()
  pixai.hold = false
  await launch(data, true)
  await quiet()
  expect(pixai.images).toBe(paid + 1)
  expect((await images()).length).toBe(had + 1)
  await back()
})

it('l’image ne se télécharge pas : elle est redemandée, jamais refaite', async () => {
  pixai.broken = true
  const paid = pixai.images
  await run_(1)
  await page.getByText('PixAI isn’t answering. Your images arrive as soon as it does.').waitFor({ timeout: 10_000 })
  pixai.broken = false
  await quiet()
  expect(pixai.images).toBe(paid + 1)
})
/** Clique sans attendre la fin. */
async function run_(n: number): Promise<void> {
  await count(n)
  const before = pixai.created.length
  await button('Generate').click()
  await until(() => pixai.created.length > before, 'envoyée')
}

it('clé refusée en route : tout attend la nouvelle, rien n’est perdu ni payé deux fois', async () => {
  pixai.hold = true
  const paid = pixai.images
  await run_(1)
  pixai.keys = [NEXT_KEY]
  await page.getByRole('status', { name: 'PixAI: Key refused' }).waitFor({ timeout: 10_000 })
  await page.getByText('PixAI refused your key. Paste a new one to go on.').waitFor()
  await shot('refused')
  pixai.hold = false
  expect((await raw('studio', 'generate', (await state()).groups[0]!.settings, 1))).toMatchObject({ ok: false, error: { code: 'ONLINE_KEY' } })
  await call('app', 'copy', NEXT_KEY)
  await button('Paste key').click()
  await page.getByText('Your PixAI key works.').waitFor()
  await quiet()
  expect(pixai.images).toBe(paid + 1)
})

it('chaque moteur garde ses réglages, et une image ramène le sien', async () => {
  await choose(page.getByLabel('Engine'), 'comfy')
  await button('Model: hosekiLustrousmixAnima animaV10').waitFor()
  expect(await side().getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count()).toBe(5)
  const paid = pixai.created.length
  await write('1girl, solo, adult woman, reading, library')
  await count(1)
  await button('Generate').click()
  await until(() => comfy.state.prompts.length === 1, 'à ComfyUI')
  await quiet()
  // La même demande ne va jamais aux deux.
  expect(pixai.created.length).toBe(paid)
  // Trop bas dans la liste pour exister à l'écran : je la cherche.
  await button('Filter').click()
  await page.getByLabel('Words in the prompt').fill('storm')
  await until(async () => await page.getByRole('region', { name: 'Results' }).getByRole('article').filter({ hasText: 'library' }).count() === 0, 'filtrées')
  await page.keyboard.press('Escape')
  const rain = page.getByRole('region', { name: 'Results' }).getByRole('article').filter({ hasText: 'Soft Rain' }).first()
  await rain.getByRole('button', { name: 'Reuse' }).first().click()
  await button('Model: Tsubaki 3.5').waitFor()
  await side().getByRole('listitem', { name: 'Soft Rain' }).waitFor()
  expect(await page.locator('#studio-prompt').inputValue()).toBe('a lighthouse at dusk, storm')
  expect(comfy.state.prompts.length).toBe(1)
})

it('va aussi dans les images d’un personnage, au format le plus proche', async () => {
  const bot = (await call<{ id: string; title: string }[]>('bots', 'list'))[0]!
  pixai.created = []
  await call('studio', 'generate', { flow: 'pixai', model: '2084181602237314823', loras: [], format: 'custom', width: 1456, height: 816, seed: null, steps: 14, cfg: 1, sampler: '', scheduler: '', prompt: 'a quiet street', tags: '', negative: '', more: {} }, 1, { botId: bot.id, slot: 'gallery' })
  await until(() => pixai.created.length === 1, 'envoyée')
  await quiet()
  expect(pixai.created[0]!.aspectRatio).toBe('16:9')
  expect((await call<BotImage[]>('images', 'list', bot.id)).some((i) => i.slot === 'gallery')).toBe(true)
  expect(byTitle).toBeDefined()
})

it('se règle au téléphone, et la clé s’enlève', async () => {
  await page.setViewportSize({ width: 412, height: 820 })
  await page.getByRole('status', { name: 'PixAI: Ready' }).waitFor()
  await shot('phone')
  await button('Settings', page.getByRole('main')).click()
  await page.getByRole('dialog').getByLabel('Engine').waitFor()
  await wait(400)
  await shot('phone-settings')
  await page.setViewportSize({ width: 1683, height: 978 })
  await call('studio', 'removeKey', 'pixai')
  expect((await state()).online.pixai.key).toBe('none')
  expect(leaks(data, NEXT_KEY)).toEqual([])
})
