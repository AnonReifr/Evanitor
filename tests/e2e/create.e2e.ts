/** Studio → Create, contre un faux ComfyUI qui répond, refuse et tombe comme le vrai. */
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { BotImage, StudioPage, StudioState } from '../../src/shared/types'
import { choose, byTitle, call, data, launch, page, quit, signIn, start, stop, until, wait, work } from './harness'
import { fakeComfy, png, type FakeComfy } from './fakeComfy.mjs'

const out = join(work, 'out')
let comfy: FakeComfy, port = 0
const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `create-${name}.png`) }) }
const button = (name: string | RegExp, within: Locator | typeof page = page): Locator => within.getByRole('button', { name, exact: typeof name === 'string' })
const side = (): Locator => page.getByRole('complementary', { name: 'Generation settings' })
const results = (): Locator => page.getByRole('region', { name: 'Results' })
const prompt = (): Locator => page.locator('#studio-prompt')
const last = (): Record<string, { class_type: string; inputs: Record<string, unknown> }> => comfy.state.prompts.at(-1)!.prompt
const state = (): Promise<StudioState> => call('studio', 'state')
const quiet = (): Promise<void> => until(async () => (await state()).groups.every((g) => g.waiting === 0), 'file finie', 30_000)
/** Clique Generate et attend que tout soit sorti. */
const run = async (): Promise<void> => { const n = comfy.state.prompts.length; await button('Generate').click(); await until(() => comfy.state.prompts.length > n, 'envoyée'); await quiet() }
const gone = async (): Promise<void> => { for (const g of (await state()).groups) await call('studio', 'forget', g.id) }
const open = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'Create', exact: true }).click()
}
const count = async (n: number): Promise<void> => {
  const now = async (): Promise<number> => Number(await page.getByLabel('Images', { exact: true }).innerText())
  while (await now() < n) await button('One more').click()
  while (await now() > n) await button('One less').click()
}
/** La chaîne de LoRA telle que ComfyUI la suit, depuis le prompt jusqu'au modèle. */
function chain(): string[] {
  const g = last(), names: string[] = []
  for (const link of ['model', 'clip'] as const) {
    let at = (g[18]!.inputs[link] as [string, number])
    const found: string[] = []
    while (g[at[0]]!.class_type === 'LoraLoader') { found.unshift(String(g[at[0]]!.inputs.lora_name)); at = g[at[0]]!.inputs[link] as [string, number] }
    expect(at).toEqual(['4', link === 'model' ? 0 : 1])
    if (link === 'model') names.push(...found)
    else expect(found).toEqual(names)
  }
  return names
}

beforeAll(async () => {
  const config = join(work, 'session/config/comfyui-desktop-2')
  for (const d of [config, join(out, '2026-12-20'), join(out, 'Kaede_final'), join(out, 'perso')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ outputDir: out }))
  // Des images d'avant l'app, avec le texte que mon ComfyUI écrit.
  const text = '1girl, solo, old harbour, lantern\nNegative prompt: NegPip\nSteps: 14, Sampler: euler_a_simple, CFG scale: 1.0, Seed: 777, Size: 968x1296, Model: '
  writeFileSync(join(out, '2026-12-20/old_1.png'), png(968, 1296, 'old1', { parameters: text }))
  writeFileSync(join(out, 'Kaede_final/wide.png'), png(1456, 816, 'wide'))
  writeFileSync(join(out, 'perso/secret.png'), png(300, 400, 'secret'))
  for (const f of ['2026-12-20/old_1.png', 'Kaede_final/wide.png', 'perso/secret.png']) utimesSync(join(out, f), 1_766_000_000, 1_766_000_000)
  comfy = fakeComfy(out)
  port = await comfy.listen()
  await start()
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${port}` })
  await signIn()
  await page.setViewportSize({ width: 1683, height: 978 })
  await open()
}, 90_000)
afterAll(async () => { await stop(); await comfy.die() })
beforeEach(async () => { comfy.state.pace = 15; await gone() })

it('s’ouvre prête : modèle, cinq LoRA, format et état viennent de ComfyUI', async () => {
  await button('Model: hosekiLustrousmixAnima animaV10').waitFor()
  expect(await side().getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count()).toBe(5)
  expect(await side().getByRole('textbox', { name: 'Nyantatat2 strength value' }).inputValue()).toBe('0.25')
  expect(await button(/^Portrait/, side()).getAttribute('aria-pressed')).toBe('true')
  await page.getByRole('status', { name: 'ComfyUI: Ready' }).waitFor()
  expect(Math.round((await side().boundingBox())!.width)).toBe(440)
  // Seulement les modes qui ont un workflow.
  expect(await page.getByRole('group', { name: 'Mode' }).getByRole('button').allInnerTexts()).toEqual(['Text2Img', 'Img2Img'])
  // Ses images d'avant sont là, le dossier perso non.
  await results().getByRole('button', { name: 'Open old_1.png' }).waitFor()
  await results().getByRole('button', { name: 'Open wide.png' }).waitFor()
  expect(await results().getByRole('button', { name: 'Open secret.png' }).count()).toBe(0)
  expect(await page.getByText(/UNETLoader|KSampler/).count()).toBe(0)
  await shot('ready')
})

it('génère en suivant les étapes, et range l’image avec ses réglages', async () => {
  comfy.state.pace = 120
  await prompt().fill('(sitting on a pier:1.3), from side, red raincoat, sunset')
  const sent = comfy.state.prompts.length
  await prompt().press('Control+Enter')
  const card = page.getByRole('article', { name: 'Generation in progress' })
  await card.getByText(/^\d+ \/ 14 steps$/).waitFor()
  await card.getByRole('img', { name: 'Preview' }).waitFor()
  await page.getByRole('status', { name: 'ComfyUI: Generating' }).waitFor()
  await shot('running')
  expect(comfy.state.prompts.length).toBe(sent + 1)
  await quiet()
  const g = last(), words = String(g[18]!.inputs.wildcard_text)
  expect(g[18]!.inputs.populated_text).toBe(words)
  expect(words).toMatch(/^score_9, .*\n1girl, solo,\n\(sitting on a pier:1\.3\), from side, red raincoat, sunset$/s)
  expect(words).not.toMatch(/:-/)
  expect(g[12]!.inputs).toMatchObject({ steps: 14, cfg: 1, sampler_name: 'euler_ancestral', scheduler: 'normal' })
  expect(g[17]!.inputs.aspect_ratio).toBe('3:4 (Portrait Standard)')
  expect(chain()).toHaveLength(5)
  const first = results().getByRole('article').first()
  await first.getByText('hosekiLustrousmixAnima animaV10').waitFor()
  await first.getByText('(sitting on a pier:1.3), from side, red raincoat, sunset').waitFor()
  expect(await first.getByRole('list', { name: 'LoRAs used' }).getByRole('listitem').count()).toBe(5)
  await button('Details', first).click()
  await first.getByText('968 × 1296').waitFor()
  await first.getByText('euler_ancestral, normal').waitFor()
  await shot('done')
})

it('une série de dix reste groupée, et la file s’allonge pendant qu’elle tourne', async () => {
  const before = comfy.state.prompts.length
  await count(10)
  await prompt().fill('night market')
  await button('Generate').click()
  await until(async () => (await state()).status === 'generating', 'en route')
  await count(1)
  await prompt().fill('one more, quiet library')
  await button('Generate').click()
  await page.getByRole('article', { name: 'Generation in progress' }).nth(1).getByText(/In line|Next in line/).waitFor()
  await quiet()
  expect(comfy.state.prompts.length - before).toBe(11)
  const seeds = comfy.state.prompts.slice(before, before + 10).map((p) => p.prompt[12]!.inputs.seed)
  expect(new Set(seeds).size).toBe(10)
  await results().getByRole('article', { name: '10 images' }).waitFor()
  await shot('series')
}, 60_000)

it('0, 1 puis 8 LoRA : la chaîne reste reliée', async () => {
  await prompt().fill('chain test')
  const made = async (): Promise<string[]> => { await run(); expect((await state()).groups).toEqual([]); return chain() }
  // Coupée, elle reste dans la liste mais pas dans la chaîne.
  await side().getByRole('switch', { name: 'Nyantatat2 on' }).click()
  expect(await made()).toHaveLength(4)
  for (const name of await side().getByRole('list', { name: 'LoRAs' }).getByRole('button', { name: /^Remove/ }).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!))) await button(name, side()).click()
  expect(await made()).toEqual([])
  await button('Add LoRA').click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Search' }).fill('nyan')
  await page.getByRole('dialog').getByRole('button', { name: 'Nyantatat2', exact: true }).click()
  await button('Done', page.getByRole('dialog')).click()
  expect(await made()).toEqual(['Nyantatat2.safetensors'])
  await button('Add LoRA').click()
  const dialog = page.getByRole('dialog')
  await shot('loras')
  for (const name of ['anima-turbo-lora-v0.2(1)', 'MoriiMee Anima epoch 10', 'SushiSpin Anima v2', 'S1 Dramatic Lighting Anima V2', 'glow anima', 'rain anima', 'mystery']) await dialog.getByRole('button', { name, exact: true }).click()
  for (let i = 0; i < 2; i++) await dialog.getByRole('button', { name: 'inkwash illustrious', exact: true }).click()
  await button('Done', dialog).click()
  expect(await made()).toHaveLength(8)
  // Une valeur tapée peut dépasser le slider.
  const value = side().getByRole('textbox', { name: 'glow anima strength value' })
  await value.fill('2.6')
  await value.press('Enter')
  await run()
  expect(Object.values(last()).find((n) => n.inputs.lora_name === 'glow_anima.safetensors')!.inputs).toMatchObject({ strength_model: 2.6, strength_clip: 2.6 })
}, 60_000)

it('prévient pour une autre famille, et laisse choisir une famille inconnue', async () => {
  await choose(side().getByRole('combobox', { name: 'Family of mystery' }), 'SDXL')
  await side().getByText('Made for SDXL, your model is Anima.').waitFor()
  await button('Remove mystery', side()).click()
  await button('Add LoRA').click()
  await page.getByRole('dialog').getByText('not Anima').first().waitFor()
  await page.keyboard.press('Escape')
})

it('le prompt : LoRA au clavier, poids, Undo, 2 000 caractères, tags de qualité', async () => {
  await prompt().fill('')
  await prompt().pressSequentially('red coat <ink')
  await page.getByRole('option', { name: /inkwash illustrious/ }).waitFor()
  await prompt().press('Enter')
  expect(await prompt().inputValue()).toBe('red coat ')
  await side().getByRole('listitem', { name: 'inkwash illustrious' }).waitFor()
  await prompt().fill('red coat, rain')
  await prompt().evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(0, 8))
  await prompt().press('Control+ArrowUp')
  await prompt().press('Control+ArrowUp')
  expect(await prompt().inputValue()).toBe('(red coat:1.2), rain')
  await prompt().press('Control+ArrowDown')
  expect(await prompt().inputValue()).toBe('(red coat:1.1), rain')
  await button('Undo the prompt').click()
  expect(await prompt().inputValue()).toBe('(red coat:1.2), rain')
  await button('Clear the prompt').click()
  expect(await prompt().inputValue()).toBe('')
  await button('Undo the prompt').click()
  expect(await prompt().inputValue()).toBe('(red coat:1.2), rain')
  const long = 'a lighthouse in the storm, '.repeat(75).slice(0, 2000)
  await prompt().fill(long)
  const box = (await prompt().boundingBox())!
  expect(Math.round(box.height)).toBe(144)
  await run()
  expect(String(last()[18]!.inputs.populated_text)).toContain(long.trim())
  await button('Quality tags').click()
  await page.getByRole('switch', { name: 'Quality tags on' }).click()
  await page.keyboard.press('Escape')
  await prompt().fill('bare')
  await run()
  expect(last()[18]!.inputs.wildcard_text).toBe('bare')
  await button('Quality tags off').click()
  await page.getByRole('switch', { name: 'Quality tags on' }).click()
  await page.keyboard.press('Escape')
  await page.getByText('Not used at CFG 1').waitFor()
}, 60_000)

it('format, seed et scheduler', async () => {
  await prompt().fill('settings test')
  await button(/^Landscape/, side()).click()
  await button('Fixed', side()).click()
  await side().getByRole('textbox', { name: 'Seed value' }).fill('4242')
  await run()
  expect(last()[17]!.inputs.aspect_ratio).toBe('16:9 (Widescreen)')
  expect(last()[12]!.inputs.seed).toBe(4242)
  await button('Custom', side()).click()
  await side().getByRole('textbox', { name: 'Width' }).fill('900')
  await side().getByRole('textbox', { name: 'Height' }).fill('700')
  await side().getByRole('textbox', { name: 'Height' }).press('Enter')
  await run()
  expect(last()[16]!.inputs).toMatchObject({ width: 904, height: 704 })
  await button('Random', side()).click()
  await button('Use the last seed', side()).click()
  expect(await side().getByRole('textbox', { name: 'Seed value' }).inputValue()).toBe('4242')
  await button(/^Advanced/, side()).click()
  await choose(side().getByLabel('Scheduler', { exact: true }), 'simple')
  await side().getByText(/gives grey images/).waitFor()
  await shot('advanced')
  await choose(side().getByLabel('Scheduler', { exact: true }), 'normal')
  await button(/^Advanced/, side()).click()
})

it('Reset et presets', async () => {
  await button('Presets', side()).click()
  await page.getByRole('menuitem', { name: 'Save these settings' }).click()
  await page.getByRole('textbox', { name: 'Preset name' }).fill('Wide storm')
  await button('Save', page.getByRole('dialog')).click()
  await button('Reset', side()).click()
  expect(await button(/^Portrait/, side()).getAttribute('aria-pressed')).toBe('true')
  expect(await side().getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count()).toBe(5)
  expect(await prompt().inputValue()).toBe('settings test')
  await button('Presets', side()).click()
  await page.getByRole('menuitem', { name: /^Wide storm/ }).click()
  await until(async () => (await side().getByRole('textbox', { name: 'Width' }).inputValue().catch(() => '')) === '904', 'preset remis')
  await button('Presets', side()).click()
  await page.getByRole('menuitem', { name: 'Bleh', exact: true }).click()
  await until(async () => (await button(/^Portrait/, side()).getAttribute('aria-pressed')) === 'true', 'Bleh remis')
})

it('Reuse remet tout, même d’une ancienne image, et dit ce qui manque', async () => {
  const mine = results().getByRole('article').filter({ hasText: 'settings test' }).nth(1)
  await mine.getByRole('button', { name: 'Open' }).first().hover().catch(() => undefined)
  await button('Reuse', mine).click()
  await until(async () => (await button(/^Landscape/, side()).getAttribute('aria-pressed')) === 'true', 'format remis')
  expect(await side().getByRole('textbox', { name: 'Seed value' }).inputValue()).toBe('4242')
  expect(await side().getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count()).toBeGreaterThan(5)
  await button('Filter').click()
  await page.getByRole('textbox', { name: 'Words in the prompt' }).fill('lantern')
  await page.keyboard.press('Escape')
  const old = results().getByRole('article').first()
  await old.getByText('1girl, solo, old harbour, lantern').waitFor()
  await button('Reuse', old).click()
  await until(async () => (await side().getByRole('textbox', { name: 'Seed value' }).inputValue()) === '777', 'ancienne remise')
  await page.getByText(/doesn’t name its model or LoRAs/).waitFor()
  await button('Filter').click()
  await button('Clear the filter').click()
  await page.keyboard.press('Escape')
})

it('Paste data : un texte, ce qui n’est pas reconnu, puis une image de ComfyUI', async () => {
  await button('Paste data', side()).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Generation text' }).fill('1girl, snow <lora:Nyantatat2:0.7> <lora:nowhere:1>\nSteps: 20, Sampler: euler, CFG scale: 3, Seed: 99, Size: 968x1296, Model: ghostModel, Clip skip: 2')
  await button('Fill in', dialog).click()
  await dialog.getByText(/ghostModel/).waitFor()
  await dialog.getByText(/nowhere/).waitFor()
  await dialog.getByText(/Clip skip/).waitFor()
  await shot('paste')
  await button('Done', dialog).click()
  expect(await side().getByRole('textbox', { name: 'Seed value' }).inputValue()).toBe('99')
  expect(await side().getByRole('textbox', { name: 'Nyantatat2 strength value' }).inputValue()).toBe('0.7')
  // Une image faite plus tôt, avec le graphe de ComfyUI dedans.
  const { settings } = await call<{ settings: Record<string, unknown> }>('studio', 'readImage', png(64, 64, 'x', { prompt: JSON.stringify(comfy.state.prompts[0]!.prompt) }).toString('base64'))
  expect(settings).toMatchObject({ steps: 14, cfg: 1, sampler: 'euler_ancestral', scheduler: 'normal', model: 'hosekiLustrousmixAnima_animaV10.safetensors' })
  await button('Reset', side()).click()
})

it('une image noire est marquée, la série s’arrête, Retry la refait', async () => {
  const before = comfy.state.prompts.length
  comfy.state.pace = 60
  await count(3)
  await prompt().fill('all black')
  await button('Generate').click()
  const card = page.getByRole('article', { name: 'Failed generation' })
  await card.getByText(/entirely black/).waitFor()
  await quiet()
  expect(Object.values(comfy.state.history).length).toBeLessThanOrEqual(before + 2)
  await results().getByText('Failed', { exact: true }).first().waitFor()
  await shot('black')
  await button('Retry', card).click()
  await until(() => comfy.state.prompts.length > before + 3, 'relancée')
  await card.getByText(/entirely black/).waitFor()
  await quiet()
  await button('Dismiss', card).click()
  await card.waitFor({ state: 'detached' })
  await count(1)
})

it('dit exactement ce qui manque, et propose plus petit quand la mémoire est pleine', async () => {
  const card = page.getByRole('article', { name: 'Failed generation' })
  await prompt().fill('too heavy')
  await button('Generate').click()
  await card.getByText(/ran out of memory/).waitFor()
  await button('Show details', card).click()
  await card.getByText(/OutOfMemoryError/).waitFor()
  await shot('memory')
  await button(/^Retry at/, card).click()
  await card.waitFor({ state: 'detached' })
  await quiet()
  expect(Number(last()[16]!.inputs.width) * Number(last()[16]!.inputs.height)).toBeLessThan(900_000)
  await call('studio', 'generate', { flow: 'bleh', model: 'gone.safetensors', loras: [], format: '3:4 (Portrait Standard)', width: 0, height: 0, seed: 1, steps: 14, cfg: 1, sampler: 'euler', scheduler: 'normal', prompt: 'x', tags: '', negative: '', more: {} }, 1)
  await card.getByText('The model “gone.safetensors” is missing from ComfyUI.').waitFor()
  await gone()
  comfy.state.missing.add('CLIPNegPip')
  await page.reload()
  await open()
  await side().getByText(/Missing from ComfyUI: CLIPNegPip/).waitFor()
  expect(await button('Generate').isDisabled()).toBe(true)
  comfy.state.missing.clear()
  await page.reload()
  await open()
  await until(() => button('Generate').isEnabled(), 'de nouveau prête')
})

it('Cancel n’arrête que l’image en cours', async () => {
  comfy.state.go = false
  await count(3)
  await prompt().fill('take your time')
  const before = comfy.state.posts.length
  await button('Generate').click()
  const card = page.getByRole('article', { name: 'Generation in progress' })
  await card.getByText(/\d+ \/ 14 steps/).waitFor()
  await until(async () => comfy.state.prompts.length > 0 && comfy.state.pending.length === 2, 'trois envoyées')
  await button('Cancel', card).click()
  await page.getByText('Image cancelled. 2 more are waiting.').waitFor()
  await until(() => comfy.state.pending.length === 1, 'la suivante est partie')
  expect(comfy.state.posts.slice(before).some((p) => 'clear' in p.body)).toBe(false)
  await button('Cancel them too').click()
  await until(async () => (await state()).groups.length === 0 && !comfy.state.running, 'file vidée')
  expect(comfy.state.posts.slice(before).some((p) => 'clear' in p.body)).toBe(false)
  await count(1)
})

it('l’app fermée en pleine génération retrouve ses images', async () => {
  comfy.state.go = false
  await count(2)
  await prompt().fill('take your time, blue hour')
  await button('Generate').click()
  await page.getByRole('article', { name: 'Generation in progress' }).getByText(/\d+ \/ 14 steps/).waitFor()
  await quit()
  comfy.state.go = true
  await until(() => !comfy.state.running && comfy.state.pending.length === 0, 'ComfyUI a fini seul')
  await launch(data)
  await page.setViewportSize({ width: 1683, height: 978 })
  await button('Work offline').click({ timeout: 3000 }).catch(() => undefined)
  await open()
  await results().getByRole('article', { name: '2 images' }).filter({ hasText: 'take your time, blue hour' }).waitFor({ timeout: 20_000 })
  expect((await state()).groups).toEqual([])
}, 60_000)

it('ComfyUI coupé en pleine génération, puis de retour', async () => {
  comfy.state.go = false
  await prompt().fill('take your time, cut')
  await count(1)
  await button('Generate').click()
  await page.getByRole('article', { name: 'Generation in progress' }).getByText(/\d+ \/ 14 steps/).waitFor()
  await comfy.die()
  await page.getByText('Start ComfyUI, then retry. Your prompt is safe.').waitFor({ timeout: 25_000 })
  await button('Offline').waitFor()
  await page.getByRole('article', { name: 'Failed generation' }).getByText(/ComfyUI stopped before the end/).waitFor()
  expect(await prompt().inputValue()).toBe('take your time, cut')
  await button('Model: hosekiLustrousmixAnima animaV10').waitFor()
  await shot('offline')
  comfy = fakeComfy(out)
  comfy.state.go = true
  await comfy.listen(port)
  await button('Retry', page.getByRole('article', { name: 'Failed generation' })).click()
  await quiet()
  await page.getByRole('status', { name: 'ComfyUI: Ready' }).waitFor()
  await results().getByRole('article').filter({ hasText: 'take your time, cut' }).first().waitFor()
}, 60_000)

it('les actions d’une image : Img2Img, personnage, grand affichage, suppression avec Undo', async () => {
  const first = results().getByRole('article').first(), menu = async (item: string): Promise<void> => { await button('More actions', first).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }
  await menu('Use as bot image')
  await page.getByRole('dialog').getByRole('list', { name: 'Characters' }).getByRole('button').first().click()
  await page.getByText(/^Added to/).waitFor()
  await menu('Send to Img2Img')
  await page.getByRole('region', { name: 'Start image' }).getByRole('img', { name: 'Start' }).waitFor()
  await run()
  expect(comfy.state.uploads).toHaveLength(1)
  expect(Object.values(last()).some((n) => n.class_type === 'LoadImage' && n.inputs.image === 'up_1.png [temp]')).toBe(true)
  expect(last()[12]!.inputs.denoise).toBe(0.55)
  await shot('img2img')
  await button('Text2Img').click()
  await results().getByRole('button', { name: /^Open / }).first().click()
  const viewer = page.getByRole('dialog')
  await viewer.getByRole('heading', { name: /^Image 1 of/ }).waitFor()
  await page.keyboard.press('ArrowRight')
  await viewer.getByRole('heading', { name: /^Image 2 of/ }).waitFor()
  await shot('viewer')
  await page.keyboard.press('Escape')
  const total = async (): Promise<number> => (await call<StudioPage>('studio', 'images', {})).total, before = await total()
  await menu('Delete')
  await button('Undo', page.locator('[data-sonner-toast]').filter({ hasText: 'Image deleted.' })).click()
  await wait(400)
  expect(await total()).toBe(before)
})

it('les images d’un personnage passent par la même file', async () => {
  const bot = await byTitle('The Lighthouse Keeper Lies'), about = async (): Promise<BotImage[]> => (await call<BotImage[]>('images', 'list', bot.id)).filter((i) => i.slot === 'about')
  const before = (await about()).length
  await call('studio', 'generate', { flow: 'bleh', model: 'hosekiLustrousmixAnima_animaV10.safetensors', loras: [], format: 'custom', width: 1344, height: 768, seed: null, steps: 14, cfg: 1, sampler: 'euler_ancestral', scheduler: 'normal', prompt: 'a keeper on the stairs', tags: '', negative: '', more: {} }, 2, { botId: bot.id, slot: 'about' })
  await quiet()
  expect(await about()).toHaveLength(before + 2)
  expect((await about()).every((i) => i.qcStatus !== 'ok')).toBe(true)
  await expect(call('studio', 'generate', { flow: 'bleh', prompt: 'x' }, 1, { botId: bot.id, slot: 'perso' })).rejects.toThrow()
})

it('reste légère avec plus de 500 images', async () => {
  const dir = join(out, 'many')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < 520; i++) { const f = join(dir, `m${i}.png`); writeFileSync(f, png(96, i % 3 ? 128 : 54, `m${i}`)); utimesSync(f, 1_767_000_000 - i * 60, 1_767_000_000 - i * 60) }
  await call('studio', 'refresh')
  await until(async () => (await call<StudioPage>('studio', 'images', {})).total > 520, 'dossier relu')
  await button('Grid').click()
  await results().getByRole('button', { name: /^Open m/ }).first().waitFor()
  await shot('grid')
  const slow = await page.evaluate(async () => {
    const box = document.querySelector('[aria-label="Results"]')!.closest('.overflow-y-auto')!, times: number[] = []
    let last = performance.now(), most = 0
    for (let i = 0; i < 240; i++) {
      box.scrollTop += 140
      await new Promise(requestAnimationFrame)
      const now = performance.now()
      times.push(now - last)
      last = now
      most = Math.max(most, document.querySelectorAll('[aria-label="Results"] figure').length)
    }
    times.sort((a, b) => a - b)
    return { most, p95: times[Math.floor(times.length * 0.95)]!, top: box.scrollTop }
  })
  if (process.env.JCS_SHOTS) writeFileSync(join(process.env.JCS_SHOTS, 'create-500.json'), JSON.stringify(slow))
  expect(slow.top).toBeGreaterThan(5000)
  expect(slow.most).toBeLessThan(90)
  expect(slow.p95).toBeLessThan(50)
  await button('List').click()
}, 90_000)
