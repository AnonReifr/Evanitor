/**
 * PhotoCraft : modèles, calques, pinceaux, détourage, retouche, polices. ComfyUI est joué par un petit serveur.
 * Pour voir le vrai rendu : JCS_CRAFT_COMFY=adresse d'un vrai ComfyUI, JCS_CRAFT_IMAGE=une image.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { BotImage, Design, DesignCard, ImageLayer, TextLayer } from '../../src/shared/types'
import { bots, call, data, pick, page, start, signIn, stop, until, wait, work, ROOT, refusal } from './harness'

const REAL = process.env.JCS_CRAFT_COMFY
const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `craft-${name}.png`) }) }

function png(width: number, height: number, colour: (x: number, y: number) => number[]): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(colour(x, y), y * (width * 4 + 1) + 1 + x * 4)
  const chunk = (type: string, body: Buffer): Buffer => {
    const named = Buffer.concat([Buffer.from(type), body]), out = Buffer.alloc(body.length + 12)
    out.writeUInt32BE(body.length)
    named.copy(out, 4)
    out.writeUInt32BE(crc32(named), body.length + 8)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width)
  head.writeUInt32BE(height, 4)
  head.set([8, 6], 8)
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
/** Un fond bleu, un disque orange : le sujet. */
const W = 400, H = 600
const subject = (x: number, y: number): boolean => (x - 200) ** 2 + (y - 330) ** 2 < 130 ** 2
const PICTURE = process.env.JCS_CRAFT_IMAGE ? readFileSync(process.env.JCS_CRAFT_IMAGE) : png(W, H, (x, y) => (subject(x, y) ? [240, 130, 40, 255] : [30, 60, 160 + (y % 40), 255]))
const MASK = png(W, H, (x, y) => (subject(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 255]))

/** Le damier rendu par un agrandissement : la taille demandée, reconnaissable. */
const larger = (n: number): Buffer => png(W * n, H * n, (x, y) => (subject(x / n, y / n) ? [250, 200, 40, 255] : [30, 60, 160, 255]))
const asked: { path: string; body: string }[] = []
let hold = false
const comfy: Server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x'), json = (v: unknown): void => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
  if (url.pathname === '/system_stats') return json({ system: { comfyui_version: '0.49.2' } })
  if (url.pathname === '/history') return json({})
  if (url.pathname === '/object_info/RemoveBackground') return json({ RemoveBackground: {} })
  if (url.pathname === '/internal/folder_paths') return json({ background_removal: [join(work, 'models')], upscale_models: [join(work, 'models')] })
  if (url.pathname.startsWith('/history/')) {
    const id = url.pathname.split('/')[2]!
    return json(hold ? {} : { [id]: { status: { status_str: 'success' }, outputs: { 9: { images: [{ filename: `${id}.png`, subfolder: '', type: 'temp' }] } } } })
  }
  if (url.pathname === '/view') {
    const up = /^up(\d)/.exec(url.searchParams.get('filename')!)
    if (up) return void res.writeHead(200, { 'content-type': 'image/png' }).end(larger(Number(up[1])))
    const cut = url.searchParams.get('filename')!.startsWith('cut')
    return void res.writeHead(200, { 'content-type': 'image/png' }).end(cut ? MASK : png(512, 512, () => [20, 220, 60, 255]))
  }
  const parts: Buffer[] = []
  req.on('data', (c: Buffer) => parts.push(c)).on('end', () => {
    const body = Buffer.concat(parts).toString('latin1')
    asked.push({ path: url.pathname, body })
    if (url.pathname === '/upload/image') return json({ name: 'sent.png', subfolder: '', type: 'temp' })
    if (url.pathname === '/prompt') return json({ prompt_id: `${body.includes('ImageUpscaleWithModel') ? `up${body.includes('ImageScaleBy') ? 2 : 4}-` : body.includes('RemoveBackground') ? 'cut' : 'draw'}${asked.length}` })
    json({})
  })
})

beforeAll(async () => {
  await new Promise<void>((done) => comfy.listen(0, '127.0.0.1', done))
  mkdirSync(join(work, 'models'))
  for (const file of ['lucida.safetensors', 'birefnet_v2_dis5k_bf16.safetensors', 'RealESRGAN_x4plus_anime_6B.pth']) writeFileSync(join(work, 'models', file), '')
  writeFileSync(join(work, 'girl.png'), PICTURE)
  await start()
  await call('settings', 'set', { comfyUrl: REAL ?? `http://127.0.0.1:${(comfy.address() as AddressInfo).port}` })
  await signIn()
  if (process.env.JCS_CRAFT_FINDERS) {
    mkdirSync(join(data, 'models'), { recursive: true })
    for (const f of readdirSync(process.env.JCS_CRAFT_FINDERS)) copyFileSync(join(process.env.JCS_CRAFT_FINDERS, f), join(data, 'models', f))
  }
}, 150_000)
afterAll(async () => { await stop(); comfy.close() })

const designs = (): Promise<DesignCard[]> => call('craft', 'list')
const design = async (at = 0): Promise<Design> => call('craft', 'get', (await designs())[at]!.id)
/** L'enregistrement automatique est passé. */
const saved = async (): Promise<Design> => {
  await wait(1100)
  await page.getByText('Saved', { exact: true }).waitFor()
  await wait(300)
  return design()
}
const home = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'PhotoCraft', exact: true }).click()
}
const fromMyFiles = async (file = 'girl.png'): Promise<void> => {
  await pick([join(work, file)])
  await page.getByRole('button', { name: 'From my files' }).click()
}
const quiet = (ms = 20_000): Promise<void> => page.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached', timeout: ms })
const layerNames = (): Promise<string[]> => page.getByRole('list', { name: 'Layers' }).locator('li > button:first-child').allInnerTexts()
/** Couleur affichée à un endroit de la toile, de 0 à 1. */
const colourAt = (x: number, y: number): Promise<number[]> => page.locator('.craft-room canvas[aria-label^="Design"]').evaluate((el, [px, py]) => {
  const c = el as HTMLCanvasElement
  return [...c.getContext('2d')!.getImageData(Math.floor(c.width * px!), Math.floor(c.height * py!), 1, 1).data]
}, [x, y])
const LONG = REAL ? 170_000 : 20_000

it('fait une affiche à partir d’une seule image', async () => {
  await home()
  await wait(500)
  await shot('home')
  await page.getByRole('button', { name: /^Name poster/ }).click()
  await page.getByRole('dialog').waitFor()
  await wait(500)
  await shot('picker')
  await fromMyFiles()
  await page.getByRole('complementary', { name: 'Tools' }).waitFor({ timeout: LONG })
  await quiet()
  expect(await layerNames()).toEqual(['Signature', 'Character', 'Big name', 'Halftone', 'Background'])
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Big name', exact: true }).click()
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('MIKA')
  await wait(400)
  await shot('poster')
  const d = await saved(), name = d.layers.find((l): l is TextLayer => l.type === 'text' && l.text === 'MIKA')!
  expect(name.width).toBeLessThanOrEqual(d.width)
  expect(d.layers.at(-1)).toMatchObject({ name: 'Signature', text: 'Mika' })
  expect((d.layers[3] as ImageLayer).mask).toBeTruthy()
  // Le personnage passe devant le nom, le nom devant le décor.
  if (!REAL) expect((await colourAt(0.5, 0.55))[0]).toBeGreaterThan(200)
}, 200_000)

it('déplace, agrandit, annule et refait', async () => {
  await page.keyboard.press('Escape')
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Big name', exact: true }).click()
  const before = await saved(), of = (d: Design): TextLayer => d.layers[2] as TextLayer
  const grip = page.locator('[data-handle="se"]'), box = (await grip.boundingBox())!
  await page.mouse.move(box.x + 14, box.y + 14)
  await page.mouse.down()
  await page.mouse.move(box.x - 60, box.y - 40, { steps: 6 })
  await page.mouse.up()
  const smaller = await saved()
  expect(of(smaller).width).toBeLessThan(of(before).width * 0.95)
  expect(of(smaller).width / of(smaller).height).toBeCloseTo(of(before).width / of(before).height, 1)
  await page.keyboard.press('Control+z')
  expect(of(await saved()).width).toBeCloseTo(of(before).width, 3)
  await page.keyboard.press('Control+Shift+z')
  expect(of(await saved()).width).toBeCloseTo(of(smaller).width, 3)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('ArrowRight')
  expect(of(await saved()).x).toBeCloseTo(of(before).x + 2, 3)
}, 40_000)

it('efface, remet et floute au pinceau', async () => {
  await home()
  await page.getByRole('button', { name: /^Edit an image/ }).click()
  await fromMyFiles()
  await page.getByRole('group', { name: 'Brush' }).waitFor({ timeout: 10_000 })
  const canvas = page.locator('.craft-room canvas[aria-label^="Design"]'), box = (await canvas.boundingBox())!
  const stroke = async (): Promise<void> => {
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.55)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.55, { steps: 8 })
    await page.mouse.up()
    await wait(300)
  }
  await until(async () => (await colourAt(0.5, 0.55))[3] === 255, 'image montrée')
  const full = await colourAt(0.5, 0.55)
  await page.getByRole('button', { name: 'Erase', exact: true }).click()
  await stroke()
  const gone = await colourAt(0.5, 0.55)
  expect(gone).not.toEqual(full)
  let d = await saved()
  expect((d.layers[0] as ImageLayer).mask!.src).toMatch(/^jcs:\/\/craft\/[0-9a-f]+\.\w+$/)
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await stroke()
  expect(await colourAt(0.5, 0.55)).toEqual(full)
  await page.getByRole('button', { name: 'Blur brush', exact: true }).click()
  await stroke()
  d = await saved()
  expect((d.layers[0] as ImageLayer).image.src).not.toBe((d.layers[0] as ImageLayer).mask!.src)
  await shot('brush')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z')
  expect((await saved()).layers[0]).toMatchObject({ mask: null })
}, 60_000)

it('enlève le fond et floute le décor, sans toucher l’original', async () => {
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
  const start = (await saved()).layers[0] as ImageLayer
  await page.getByRole('button', { name: 'Blur background' }).click()
  await page.getByRole('list', { name: 'Layers' }).getByText('Subject').waitFor({ timeout: LONG })
  await quiet()
  await wait(500)
  await shot('blur')
  const d = await saved()
  expect(d.layers.map((l) => l.name)).toEqual(['Background', 'Subject'])
  expect((d.layers[0] as ImageLayer).adjust.blur).toBeGreaterThan(5)
  expect((d.layers[1] as ImageLayer).original).toEqual(start.image)
  await page.keyboard.press('Control+z')
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
  await page.getByRole('button', { name: 'Remove background' }).click()
  await page.getByRole('button', { name: 'Original', exact: true }).waitFor({ timeout: LONG })
  await quiet()
  await wait(400)
  await shot('cutout')
  await page.getByRole('button', { name: 'Original', exact: true }).click()
  expect((await saved()).layers[0]).toMatchObject({ mask: null, image: start.image })
}, 200_000)

it('agrandit l’image, sa découpe et le fichier final', async () => {
  const start = await saved(), old = start.layers[0] as ImageLayer
  const { width, height } = old.image
  await page.getByRole('button', { name: 'Remove background' }).click()
  await page.getByRole('button', { name: 'Original', exact: true }).waitFor({ timeout: LONG })
  await quiet()
  await shot('upscale-before')
  asked.length = 0
  await page.getByRole('button', { name: 'Upscale 2×' }).click()
  await page.getByText(`${width * 2} × ${height * 2} px`).waitFor({ timeout: LONG })
  await quiet()
  await wait(500)
  await shot('upscale-after')
  // L'avant et l'après se comparent sur l'image, avec un curseur qu'on tire ou qu'on pousse au clavier.
  const versus = page.getByRole('slider', { name: 'Before and after' }), split = (): Promise<number> => versus.inputValue().then(Number)
  expect(await split()).toBe(50)
  const old_ = page.getByRole('img', { name: 'Before' }), seen = (await page.locator('.craft-room').boundingBox())!
  const same = (at: string): Promise<number[]> => page.locator(`.craft-room canvas${at}`).evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height * 0.55), 1, 1).data])
  await old_.waitFor()
  if (!REAL) expect(await same('[aria-label="Before"]')).not.toEqual(await same('[aria-label^="Design"]'))
  await page.mouse.move(seen.x + seen.width / 2, seen.y + seen.height / 2)
  await page.mouse.down()
  await page.mouse.move(seen.x + seen.width * 0.6, seen.y + seen.height / 2, { steps: 4 })
  await page.mouse.up()
  expect(await split()).toBeGreaterThan(52)
  await shot('upscale-split')
  await versus.press('ArrowLeft')
  await page.getByRole('button', { name: 'Close before and after' }).click()
  expect(await old_.count()).toBe(0)
  await page.getByRole('button', { name: 'Before and after the upscale' }).click()
  await old_.waitFor()
  await page.keyboard.press('Escape')
  expect(await old_.count()).toBe(0)
  const d = await saved(), l = d.layers[0] as ImageLayer, twice = { width: width * 2, height: height * 2 }
  expect([l.image, l.mask, l.original]).toMatchObject([twice, twice, twice])
  // Rien n'a bougé sur la toile ; seul le fichier est plus grand.
  expect([l.x, l.y, l.width, l.height, d.width, d.height, d.sharp]).toEqual([old.x, old.y, old.width, old.height, start.width, start.height, 2])
  // L'image et l'original, puis le contour : sa couleur unie n'est pas envoyée.
  if (!REAL) expect(asked.filter((a) => a.path === '/prompt')).toHaveLength(3)
  const folder = join(data, 'downloads'), files = (): string[] => (existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.png')) : [])
  await page.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Download as PNG' }).click()
  await until(() => files().length === 1, 'fichier téléchargé', 20_000)
  await wait(300)
  const file = readFileSync(join(folder, files()[0]!))
  expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([width * 2, height * 2])
  await page.getByRole('button', { name: 'Original', exact: true }).click()
  expect((await saved()).layers[0]).toMatchObject({ mask: null, image: twice })
  // Annuler rend la taille d'avant.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z')
  const undone = await saved()
  expect(undone.sharp).toBeUndefined()
  expect(undone.layers[0]).toMatchObject({ image: old.image, mask: null })
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
  await page.getByRole('button', { name: 'Upscale 4×' }).click()
  await page.getByText(`${width * 4} × ${height * 4} px`).waitFor({ timeout: LONG })
  await quiet()
  await wait(500)
  await shot('upscale-4')
  expect((await saved()).sharp).toBe(4)
  if (width * height > 500_000) expect(await page.getByRole('button', { name: 'Upscale 4×' }).isDisabled()).toBe(true)
  await page.keyboard.press('Control+z')
  expect((await saved()).layers[0]).toMatchObject({ image: old.image, mask: null })
}, 200_000)

it('règle la lumière en un clic, et allume un texte', async () => {
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
  await page.getByText('Adjust', { exact: true }).click()
  const first = await saved(), of = (d: Design): ImageLayer => d.layers[0] as ImageLayer
  await page.getByRole('button', { name: 'Auto-adjust' }).click()
  const tuned = of(await saved()).adjust
  expect(tuned.whites).toBeGreaterThan(0)
  expect(tuned).toMatchObject({ blur: 0, grain: 0, vignette: 0 })
  await page.getByRole('button', { name: 'Before and after', exact: true }).click()
  await page.getByRole('img', { name: 'Before' }).waitFor()
  await wait(300)
  await shot('auto-adjust')
  await page.getByRole('textbox', { name: 'Temperature value' }).fill('-40')
  expect(of(await saved()).adjust.warmth).toBeCloseTo(-0.4, 5)
  await page.getByRole('slider', { name: 'Temperature' }).dblclick()
  expect(of(await saved()).adjust.warmth).toBe(0)
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  expect(of(await saved()).adjust).toEqual(of(first).adjust)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('Nefari')
  await page.getByRole('option', { name: 'Mrs Saint Delafield' }).click()
  await page.getByText('Outline, glow, blend').click()
  await page.getByRole('button', { name: 'Glow', exact: true }).click()
  await wait(400)
  await shot('neon')
  expect((await saved()).layers.at(-1)).toMatchObject({ text: 'Nefari', shadow: { neon: true, x: 0, y: 0 } })
  await page.keyboard.press('Escape')
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Nefari', exact: true }).click()
  await page.getByRole('button', { name: 'Delete the layer' }).click()
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
}, 60_000)

it('redessine seulement la zone peinte', async () => {
  await page.getByRole('button', { name: 'Paint an area' }).click()
  const box = (await page.locator('.craft-room canvas[aria-label^="Design"]').boundingBox())!
  await page.mouse.move(box.x + box.width * 0.48, box.y + box.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5, { steps: 4 })
  await page.mouse.up()
  await shot('area')
  const corner = await colourAt(0.02, 0.02)
  asked.length = 0
  await page.getByRole('textbox', { name: 'What it should look like' }).fill('green eyes')
  await page.getByRole('button', { name: 'Redraw', exact: true }).click()
  await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await quiet(LONG)
  await wait(500)
  await shot('redrawn')
  expect(await colourAt(0.02, 0.02)).toEqual(corner)
  if (REAL) return
  expect((await colourAt(0.51, 0.5))[1]).toBeGreaterThan(180)
  const graph = (JSON.parse(asked.find((a) => a.path === '/prompt')!.body) as { prompt: Record<string, { class_type: string }> }).prompt
  expect(JSON.stringify(graph)).toContain('green eyes')
  expect(Object.values(graph).some((n) => n.class_type === 'SetLatentNoiseMask' || n.class_type === 'VAEEncode')).toBe(true)
}, 200_000)

it.skipIf(!process.env.JCS_CRAFT_FINDERS)('retrouve et redessine les visages', async () => {
  await page.keyboard.press('Control+z')
  await page.getByRole('list', { name: 'Layers' }).getByRole('button', { name: 'Image', exact: true }).click()
  await shot('face-before')
  await page.getByRole('button', { name: 'Redraw', exact: true }).click()
  await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await quiet(LONG)
  await wait(500)
  await shot('face-after')
}, 200_000)

it.skipIf(Boolean(REAL))('Stop arrête un détourage, et rien ne change', async () => {
  const before = await saved()
  hold = true
  await page.getByRole('button', { name: 'Remove background' }).click()
  await page.getByText('Removing the background…').waitFor()
  await wait(300)
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await quiet()
  hold = false
  expect((await saved()).layers).toEqual(before.layers)
  await until(() => asked.some((a) => a.path === '/interrupt'), 'ComfyUI prévenu')
})

it('ajoute mes polices, et du texte avec', async () => {
  copyFileSync(join(ROOT, 'node_modules/@fontsource/monoton/files/monoton-latin-400-normal.woff2'), join(work, 'mine.woff2'))
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await pick([join(work, 'mine.woff2')])
  await page.getByRole('button', { name: 'Add my fonts' }).click()
  await page.getByRole('listbox', { name: 'Font' }).getByText('Mine', { exact: true }).waitFor()
  const [font] = await call<{ name: string }[]>('craft', 'fonts')
  expect((await saved()).layers.at(-1)).toMatchObject({ type: 'text', font: font!.name })
  await shot('text')
})

it('enregistre dans les images du personnage', async () => {
  const count = async (): Promise<BotImage[]> => (await Promise.all((await bots()).map((b) => call<BotImage[]>('images', 'list', b.id)))).flat()
  const before = await count()
  await page.getByRole('button', { name: 'Save to character' }).click()
  await page.getByText('Saved with this character’s images.').waitFor()
  const after = await count(), made = after.find((i) => !before.some((b) => b.id === i.id))!
  expect(made).toMatchObject({ slot: 'gallery', isPrivate: false })
  // Rouverte depuis Create, en un clic.
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'PhotoCraft', exact: true }).click()
  const known = (await designs()).length
  expect(known).toBe(2)
  await wait(600)
  await shot('designs')
  await page.getByRole('button', { name: /^Delete Name|^Delete Design|^Delete MIKA|^Delete / }).last().click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await wait(300)
  expect(await page.getByRole('list', { name: 'Your designs' }).locator('li').count()).toBe(2)
})

it('refuse les images perso et tout fichier hors de l’app', async () => {
  const [bot] = await bots()
  await pick([join(work, 'girl.png')])
  await call('images', 'import', bot!.id, 'perso')
  const perso = (await call<BotImage[]>('images', 'list', bot!.id)).find((i) => i.isPrivate)!
  expect(await refusal('craft', 'use', perso.src)).toBeTruthy()
  expect(await refusal('craft', 'use', 'jcs://craft/../jcs.db')).toBeTruthy()
  expect(await refusal('craft', 'use', 'https://example.com/a.png')).toBeTruthy()
  await home()
  await page.getByRole('button', { name: /^Edit an image/ }).click()
  await page.getByRole('dialog').waitFor()
  expect(await page.getByRole('button', { name: `Use ${perso.file}` }).count()).toBe(0)
  await page.keyboard.press('Escape')
  expect(existsSync(join(data, 'designs'))).toBe(true)
})
