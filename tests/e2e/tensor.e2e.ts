/** Studio → Create avec Tensor.Art, contre une fausse API qui a leur vraie liste d'outils. Rien n'est payé sans que son prix ait été vu, et rien n'est demandé deux fois. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { SITES } from '../../src/rules/create'
import type { StudioPage, StudioState } from '../../src/shared/types'
import { choose as pickIn, call, data, launch, leaks, page, quit, raw, settings, signIn, start, stop, until, wait, work } from './harness'
import { FakePixai, GOOD_KEY } from './fakePixai'
import { FakeTensor, FLUX_LORA, KREA, KREA_LORA, H3_LORA, KEY, NEXT_KEY, OLD, QWEN_LORA, RAIN, WAI, XL } from './fakeTensor'
import { fakeComfy, type FakeComfy } from './fakeComfy.mjs'

let tensor: FakeTensor, pixai: FakePixai, comfy: FakeComfy
const out = join(work, 'out')
const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `tensor-${name}.png`) }) }
const button = (name: string | RegExp, within: Locator | typeof page = page): Locator => within.getByRole('button', { name, exact: typeof name === 'string' })
const side = (): Locator => page.getByRole('complementary', { name: 'Generation settings' })
const state = (): Promise<StudioState> => call('studio', 'state')
const images = async (): Promise<StudioPage['groups'][number]['items']> => (await call<StudioPage>('studio', 'images', {})).groups.flatMap((g) => g.items)
const quiet = (): Promise<void> => until(async () => (await state()).groups.every((g) => g.waiting === 0), 'file finie', 30_000)
const failure = async (): Promise<string> => (await state()).groups.find((g) => g.failed)?.error ?? ''
const engine = (id: string): Promise<unknown> => pickIn(page.getByLabel('Engine'), id)
const write = (text: string): Promise<void> => page.locator('#studio-prompt').fill(text)
const link = (id: string): string => `https://tensor.art/models/${id}/Some-Name`
const open = async (): Promise<void> => {
  await page.setViewportSize({ width: 1683, height: 978 })
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'Create', exact: true }).click()
}
const list = (): Locator => page.getByRole('dialog').getByRole('list', { name: 'Files' })
const paste = (id: string): Promise<void> => page.getByRole('dialog').getByLabel('Search').fill(link(id))
const choose = async (id: string, title: string): Promise<void> => {
  await button('Change the model').click()
  await paste(id)
  await button(title, list()).click()
  await button(`Model: ${title}`).waitFor()
}
const mode = async (name: string): Promise<void> => { await button(name, page.getByRole('group', { name: 'Mode' })).click(); await until(async () => await button(name, page.getByRole('group', { name: 'Mode' })).getAttribute('aria-pressed') === 'true', name) }
/** Le prix à l'écran, celui de toutes les images demandées. */
const price = (text: string): Promise<void> => until(async () => await page.getByLabel('Price').innerText().catch(() => '') === text, `prix « ${text} »`)
const count = async (n: number): Promise<void> => {
  const now = async (): Promise<number> => Number(await page.getByLabel('Images', { exact: true }).innerText())
  while (await now() < n) await button('One more').click()
  while (await now() > n) await button('One less').click()
}
/** Clique Generate sans attendre la fin. */
const ask = async (n: number): Promise<void> => {
  await count(n)
  const before = tensor.created.length
  await button('Generate').click()
  await until(() => tensor.created.length > before, 'envoyée')
}
const run = async (n: number): Promise<void> => { await ask(n); await quiet() }
const key = async (text: string): Promise<void> => { await call('app', 'copy', text); await button('Paste key').click() }

beforeAll(async () => {
  const config = join(work, 'session/config/comfyui-desktop-2')
  for (const d of [config, out]) mkdirSync(d, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ outputDir: out }))
  comfy = fakeComfy(out)
  const port = await comfy.listen()
  tensor = await FakeTensor.start()
  pixai = await FakePixai.start()
  Object.assign(settings, { JCS_TENSOR: tensor.url, JCS_PIXAI: pixai.url })
  await start(true)
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${port}` })
  await signIn()
  await open()
}, 90_000)
afterAll(async () => { await stop(); tensor.stop(); pixai.stop(); await comfy.die() })
beforeEach(async () => {
  Object.assign(tensor, { hold: false, drop: false, dearer: 0, exact: false, poor: false, broken: false, busy: false, fail: false })
  for (const g of (await state()).groups) await call('studio', 'forget', g.id)
})

it('sans clé : montre les modèles, dit comment me connecter, et n’envoie rien', async () => {
  await write('a lighthouse at dusk')
  await engine('tensor')
  await page.getByRole('status', { name: 'Tensor.Art: No key' }).waitFor()
  const box = page.getByRole('region', { name: 'Tensor.Art key' })
  await button('Sign in with Tensor.Art', box).waitFor()
  await box.getByText('you see the price before each one').waitFor()
  expect(await page.locator('#studio-prompt').inputValue()).toBe('a lighthouse at dusk')
  // Leur liste est publique : tout est là avant même la clé.
  await button('Model: WAI Illustrious').waitFor()
  await shot('no-key')
  await button('Generate').click()
  await page.getByText('Sign in to Tensor.Art first.').waitFor()
  expect([(await state()).groups, tensor.created, tensor.quotes]).toEqual([[], [], []])
})

it('vérifie la clé collée sans rien générer, et la garde seulement dans le trousseau', async () => {
  await key('https://evil.example jeton-qui-irait-ailleurs')
  await page.getByText('That isn’t a Tensor.Art access key').waitFor()
  await key('ak_tensor_une-cle-effacee-000')
  await page.getByText('Tensor.Art refused this key').waitFor()
  expect((await state()).online.tensor.key).toBe('none')
  await key(` ${KEY}\n`)
  await page.getByText('Your Tensor.Art key works.').waitFor()
  await page.getByRole('status', { name: 'Tensor.Art: Ready' }).waitFor()
  expect(tensor.created).toEqual([])
  expect((await state()).online.pixai.key).toBe('none')
  expect(await call('settings', 'secretStatus')).toMatchObject({ [SITES.tensor.secret]: 'chiffré', pixaiKey: 'absent' })
  expect(leaks(data, KEY)).toEqual([])
})

it('un modèle tout prêt : son prix à l’écran, une demande, une image', async () => {
  // Celui de départ a tout : LoRA, étapes et CFG.
  await button('Add LoRA').waitFor()
  await button(/^Advanced/).getByText('25 steps · CFG 6').waitFor()
  await price('About 1 credit')
  await button('Change the model').click()
  await button('Krea 2 Quick', list()).click()
  await price('About 0.8 credits')
  await side().getByText('No LoRAs, steps or CFG with this one.').waitFor()
  expect(await button('Add LoRA').count()).toBe(0)
  await button('Negative').click()
  await page.getByLabel('Negative prompt').fill('blurry')
  await run(1)
  expect(tensor.created).toHaveLength(1)
  const { inputs, toolName } = tensor.last, seed = tensor.options.seed as number
  expect(toolName).toBe('text2image_krea_2')
  expect(inputs.slice(0, 3).map((i) => i.value)).toEqual(['a lighthouse at dusk', 896, 1184])
  expect(tensor.options).toEqual({ negativePrompt: 'blurry', seed })
  expect(seed > 0 && seed < 2 ** 32).toBe(true)
  // La seed est connue : la même image peut être refaite.
  const made = (await images()).find((i) => i.own)!
  expect(made.meta).toMatchObject({ flow: 'tensor', seed, credits: 0.8 })
  expect(made.meta.steps ?? null).toBeNull()
  await page.getByRole('region', { name: 'Results' }).getByText('Krea 2 Quick', { exact: true }).waitFor()
  await shot('result')
  await count(3)
  await price('About 2.4 credits')
  expect([tensor.leaked, pixai.created.length, comfy.state.prompts.length]).toEqual([0, 0, 0])
})

it('Krea 2 Turbo prend des LoRA, avec ses propres étapes', async () => {
  await button('Change the model').click()
  await button('Krea 2 Turbo', list()).click()
  await button('Model: Krea 2 Turbo').waitFor()
  await button(/^Advanced/).getByText('8 steps · CFG 1').waitFor()
  await button('Add LoRA').click()
  await paste(FLUX_LORA)
  await page.getByText('LoRA does not match the checkpoint').waitFor()
  await paste(KREA_LORA)
  await button('Paper Lantern', list()).click()
  await button('Done').click()
  await count(1)
  await price('About 1.3 credits')
  await shot('krea-lora')
  await run(1)
  expect(tensor.last.toolName).toBe('community_text2image')
  expect(tensor.last.inputs[1]!.value).toBe(KREA)
  expect(tensor.options).toMatchObject({ steps: 8, cfgScale: 1, loras: [{ modelId: KREA_LORA, weight: 0.8 }] })
  await button('Remove Paper Lantern').click()
})

it('trouve un modèle de la communauté par son lien, avec les réglages de son auteur', async () => {
  await count(3)
  const paid = tensor.created.length
  tensor.quotes = []
  await button('Change the model').click()
  await button('WAI Anima', list()).waitFor()
  await list().getByText('0.8 credits').first().waitFor()
  await shot('model')
  await paste('999999999999')
  await page.getByText('Tensor.Art can’t use this model: checkpoint is not available').waitFor()
  await paste(XL)
  await button('Harbor Light XL 2', list()).click()
  await button('Model: Harbor Light XL 2').waitFor()
  await button(/^Advanced/).click()
  expect(await page.getByLabel('Steps value').inputValue()).toBe('28')
  expect(await page.getByLabel('CFG value').inputValue()).toBe('5')
  await button('Add LoRA').click()
  await paste(FLUX_LORA)
  await page.getByText('LoRA does not match the checkpoint').waitFor()
  await paste(RAIN)
  await button('Rainy Glass v3', list()).click()
  await button('Done').click()
  expect(await side().getByLabel('Rainy Glass v3 strength value').inputValue()).toBe('0.8')
  await side().getByLabel('Rainy Glass v3 strength value').fill('9')
  await side().getByLabel('Rainy Glass v3 strength value').blur()
  await count(1)
  await price('About 1.3 credits')
  await shot('community')
  // Chercher et demander un prix ne crée rien, et mon prompt n'y va pas.
  expect(tensor.created).toHaveLength(paid)
  expect(JSON.stringify(tensor.quotes)).not.toContain('dusk')
  await run(1)
  expect(tensor.last.toolName).toBe('community_text2image')
  expect(tensor.last.inputs.slice(0, 2).map((i) => i.value)).toEqual(['a lighthouse at dusk', XL])
  expect(tensor.options).toMatchObject({ width: 896, height: 1152, steps: 28, cfgScale: 5, negativePrompt: 'blurry', loras: [{ modelId: RAIN, weight: 2 }] })
  expect(tensor.options).not.toHaveProperty('sampler')
  expect((await images()).find((i) => i.own)!.meta.files?.map((f) => f.title)).toEqual(['Harbor Light XL 2', 'Rainy Glass v3'])
})

it('trois images : trois demandes, trois seeds ; un vieux modèle a ses tailles', async () => {
  tensor.created = []
  await button('Fixed').click()
  await page.getByLabel('Seed value').fill('100')
  await page.getByLabel('Seed value').blur()
  await run(3)
  expect(tensor.created.map((b) => (b.inputs.at(-1)!.value as { seed: number }).seed)).toEqual([100, 101, 102])
  expect(new Set(tensor.created.map((b) => b.confirmedQuote)).size).toBe(3)
  await button('Random').click()
  await choose(OLD, 'Sample Toon v1.0')
  await side().getByText('Made for SDXL, your model is SD 1.5.').waitFor()
  // Ce mélange n'a pas de prix : leurs mots, et rien ne part.
  await page.getByRole('alert').getByText('LoRA does not match the checkpoint').waitFor()
  await button('Remove Rainy Glass v3').click()
  await count(1)
  await price('About 1 credit')
  await run(1)
  expect(tensor.options).toMatchObject({ width: 768, height: 1024, steps: 20 })
  expect(tensor.options.loras).toBeUndefined()
})

it('plus cher que prévu : rien ne part sans mon accord', async () => {
  const paid = tensor.images, asked = tensor.created.length
  await price('About 1 credit')
  tensor.dearer = 2
  await count(2)
  await button('Generate').click()
  await until(async () => (await state()).groups.some((g) => g.failed === 2), 'demande arrêtée')
  expect([tensor.images - paid, tensor.created.length - asked]).toEqual([0, 0])
  const card = page.getByLabel('Price to accept')
  await card.getByText('This costs 6 credits').waitFor()
  await shot('price')
  await wait(700)
  expect(tensor.images).toBe(paid)
  await button('Make them', card).click()
  await until(() => tensor.images === paid + 2, 'faites après mon clic')
  await quiet()
  expect((await state()).groups).toEqual([])
})

it('plus de crédits, image ratée : le dit, et ne refait rien seule', async () => {
  tensor.poor = true
  const paid = tensor.images, asked = tensor.created.length
  // L'ancien prix à l'écran est un plafond : moins cher passe.
  await run(3)
  expect(await failure()).toBe('Tensor.Art says: insufficient credits. Nothing was made. Check your credits on Tensor.Art.')
  expect([tensor.images - paid, tensor.created.length - asked]).toEqual([0, 1])
  tensor.poor = false
  tensor.fail = true
  await call('studio', 'forget', (await state()).groups[0]!.id)
  await run(1)
  await page.getByText('Tensor.Art couldn’t make this one: out of memory.').waitFor()
  tensor.fail = false
  await wait(700)
  expect(tensor.images).toBe(paid + 1)
  await button('Retry').click()
  await quiet()
  expect([tensor.images, (await state()).groups.length]).toEqual([paid + 2, 0])
})

it('trop vite : la demande attend, puis part une seule fois', async () => {
  tensor.busy = true
  const paid = tensor.images
  await ask(1)
  await page.getByText('Tensor.Art asks to slow down. This one goes next.').waitFor()
  tensor.busy = false
  await quiet()
  expect(tensor.images).toBe(paid + 1)
})

it('part d’une image, en modifie une, en fait une vidéo', async () => {
  const start = (await images()).find((i) => i.own)!.src
  await mode('Img2Img')
  // Mon modèle de la communauté y marche aussi.
  await button('Model: Sample Toon v1.0').waitFor()
  await write('a harbour at night')
  await count(1)
  await button('Generate').click()
  await page.getByText('Choose the image to start from.').waitFor()
  await button('Choose the start image').click()
  await page.getByRole('dialog').getByRole('button').filter({ has: page.locator('img') }).first().click()
  // L'image choisie change la demande : son prix est redemandé. Sans lui, l'app n'enverrait rien et poserait la question.
  await button('Choose the start image').waitFor({ state: 'hidden' })
  await wait(600)
  await price('About 1 credit')
  await run(1)
  expect(tensor.last.toolName).toBe('community_img2img')
  expect(tensor.last.inputs[2]!.value).toMatchObject({ url: expect.stringContaining('/shown/') as string, mimeType: 'image/png' })
  expect(tensor.options).toMatchObject({ denoisingStrength: 0.75 })
  expect(tensor.uploads).toHaveLength(1)
  expect(start).toBeTruthy()

  await mode('Edit')
  await button('Model: Qwen Edit Turbo').waitFor()
  // Les LoRA de l'autre mode n'y vont pas ; celles de Qwen, si.
  await button(/^Advanced/).getByText('8 steps · CFG 1').waitFor()
  await button('Add LoRA').click()
  await paste(QWEN_LORA)
  await button('Some Name', list()).click()
  await button('Done').click()
  await shot('edit')
  await count(1)
  await button('Generate').click()
  await button('Make it').click()
  await until(() => tensor.last.toolName === 'image_edit_qwen_image_21_turbo', 'demande partie avec le nouveau modèle')
  await quiet()
  expect(tensor.options).toMatchObject({ steps: 8, cfgScale: 1, resolution: '1MP', loras: [{ modelId: QWEN_LORA, weight: 0.8 }] })
  await button('Change the model').click()
  await button('Remove background', list()).click()
  // Pas de mots pour celui-ci, mais les miens reviennent avec le suivant.
  await page.getByPlaceholder('This one needs no prompt').waitFor()
  expect(await page.locator('#studio-prompt').inputValue()).toBe('')
  await price('About 0.9 credits')
  await run(1)
  expect(tensor.last).toMatchObject({ toolName: 'background_remover', inputs: [{ type: 'FILE' }] })
  expect((await images()).find((i) => i.own)!.meta.prompt ?? '').toBe('')
  // La même image n'est envoyée qu'une fois ; de leurs deux résultats, l'app garde la découpe.
  expect(tensor.uploads).toHaveLength(1)

  await mode('Video')
  await button('Model: MiniMax H3').waitFor()
  await button(/^Advanced/).getByText('15 steps').waitFor()
  await button('Add LoRA').click()
  await paste(FLUX_LORA)
  await page.getByText('LoRA does not match the checkpoint').waitFor()
  await paste(H3_LORA)
  await button('Slow Pan', list()).click()
  await button('Done').click()
  // Le nombre de secondes se lit en entier.
  expect(await side().getByLabel('Seconds').evaluate((b) => [...b.querySelectorAll('.truncate')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent))).toEqual([])
  await shot('h3')
  await price('About 1.3 credits')
  expect(await page.locator('#studio-prompt').inputValue()).toBe('a harbour at night')
  await write('waves roll in')
  await button('Change the model').click()
  await button('LTX 2.3', list()).click()
  await price('About 15 credits')
  // S'ils savent dire le prix exact, c'est lui qui compte.
  tensor.exact = true
  await pickIn(side().getByLabel('Seconds'), '8')
  await price('About 24 credits')
  await shot('video')
  await run(1)
  expect(tensor.last.toolName).toBe('image2video_ltx23')
  expect(tensor.last.inputs.map((i) => i.value)).toEqual(['waves roll in', expect.stringContaining('/shown/'), 'keep-399360', '8'])
  expect((await images()).find((i) => i.own)!.file).toMatch(/\.mp4$/)
  await button('Remove the start image').click()
  await price('About 24 credits')
  await run(1)
  expect(tensor.last).toMatchObject({ toolName: 'text2video_ltx23', inputs: [{ value: 'waves roll in' }, { value: '9:16-399360' }, { value: '8' }] })
  // Chaque mode rend le modèle que j'y avais.
  await mode('Edit')
  await button('Model: Remove background').waitFor()
  await mode('Text2Img')
  await button('Model: Sample Toon v1.0').waitFor()
  await button('Change the model').click()
  await button('WAI Illustrious', list()).click()
  await price('About 1 credit')
  await run(1)
  expect(tensor.last.inputs[1]!.value).toBe(WAI)
  expect(tensor.options).toMatchObject({ steps: 25, cfgScale: 6 })
  await choose(XL, 'Harbor Light XL 2')
  expect(tensor.leaked).toBe(0)
}, 90_000)

it('coupée pendant l’envoi, une demande ne repart jamais seule, même après un redémarrage', async () => {
  await price('About 1 credit')
  tensor.drop = true
  const paid = tensor.images, asked = tensor.created.length
  await ask(3)
  await quiet()
  expect(await failure()).toContain('Tensor.Art may have made and charged this one')
  tensor.drop = false
  await wait(1200)
  await quit()
  await launch(data, true)
  await wait(1200)
  expect([tensor.images - paid, tensor.created.length - asked]).toEqual([1, 1])
  await open()
  await engine('tensor')
  await write('a fox in the snow')
  await choose(XL, 'Harbor Light XL 2')
})

it('app fermée après l’envoi : l’image payée arrive au retour', async () => {
  await price('About 1 credit')
  tensor.hold = true
  const paid = tensor.images, had = (await images()).length
  await ask(1)
  await until(async () => (await state()).groups.some((g) => g.waiting === 1 && g.unsent === 0), 'notée')
  await quit()
  tensor.hold = false
  tensor.broken = true
  await launch(data, true)
  // Le téléchargement échoue d'abord : l'image est redemandée, jamais refaite.
  await until(async () => (await state()).online.tensor.note.includes('isn’t answering'), 'dit', 15_000)
  tensor.broken = false
  await quiet()
  expect([tensor.images, (await images()).length]).toEqual([paid + 1, had + 1])
  await open()
  await engine('tensor')
  await write('a fox in the snow')
  await choose(XL, 'Harbor Light XL 2')
})

it('clé refusée en route : tout attend la nouvelle', async () => {
  await price('About 1 credit')
  tensor.hold = true
  const paid = tensor.images
  await ask(1)
  tensor.keys = [NEXT_KEY]
  await page.getByRole('status', { name: 'Tensor.Art: Key refused' }).waitFor({ timeout: 10_000 })
  await shot('refused')
  tensor.hold = false
  expect(await raw('studio', 'generate', (await state()).groups[0]!.settings, 1)).toMatchObject({ ok: false, error: { code: 'ONLINE_KEY' } })
  await key(NEXT_KEY)
  await page.getByText('Your Tensor.Art key works.').waitFor()
  await quiet()
  expect(tensor.images).toBe(paid + 1)
})

it('les deux sites travaillent chacun de leur côté, sans se mélanger', async () => {
  await engine('pixai')
  await button('Model: Tsubaki 3.5').waitFor()
  expect(await page.getByLabel('Price').count()).toBe(0)
  await key(GOOD_KEY)
  await page.getByText('Your PixAI key works.').waitFor()
  tensor.hold = pixai.hold = true
  const before = [tensor.images, pixai.images]
  await count(1)
  await button('Generate').click()
  await until(() => pixai.images === before[1]! + 1, 'chez PixAI')
  await engine('tensor')
  // Mon modèle de Tensor.Art m'attendait.
  await button('Model: Harbor Light XL 2').waitFor()
  await price('About 1 credit')
  await ask(1)
  await page.getByText('Waiting at PixAI…').waitFor()
  await page.getByText('Waiting at Tensor.Art…').waitFor()
  tensor.hold = pixai.hold = false
  await quiet()
  expect([tensor.images, pixai.images]).toEqual([before[0]! + 1, before[1]! + 1])
  expect(comfy.state.prompts.length).toBe(0)
})

it('se règle au téléphone, et la clé s’enlève sans toucher à l’autre', async () => {
  await page.setViewportSize({ width: 412, height: 820 })
  await page.getByRole('status', { name: 'Tensor.Art: Ready' }).waitFor()
  await price('About 1 credit')
  await shot('phone')
  await button('Settings', page.getByRole('main')).click()
  await page.getByRole('dialog').getByLabel('Engine').waitFor()
  await wait(400)
  await shot('phone-settings')
  await page.setViewportSize({ width: 1683, height: 978 })
  await call('studio', 'removeKey', 'tensor')
  expect([(await state()).online.tensor.key, (await state()).online.pixai.key]).toEqual(['none', 'ok'])
  expect(leaks(data, NEXT_KEY)).toEqual([])
})
