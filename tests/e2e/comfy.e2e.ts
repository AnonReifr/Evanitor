/** Le ComfyUI de ce PC : trouvé, démarré, utilisé avec mon workflow, puis fermé. JCS_REAL_COMFY=1 : le vrai, images dans un dossier jetable. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fromPreset, reuse } from '../../src/rules/create'
import type { StudioCatalog, StudioFlow, StudioPage, StudioRead, StudioSharing, StudioState, WorkflowInfo } from '../../src/shared/types'
import { call, data, launch, page, pick, quit, raw, ROOT, signIn, start, stop, until, wait, work } from './harness'

const REAL = Boolean(process.env.JCS_REAL_COMFY)
const PORT = REAL ? 8199 : 8198
const at = `http://127.0.0.1:${PORT}`
const install = join(work, 'Anon')
const seen = join(work, 'comfy.json')
/** Ce que mon ComfyUI a déjà lancé, relu par le faux serveur à chaque demande. */
const past = join(work, 'history.json')
const FAKE = join(ROOT, 'tests/e2e/fakeComfy.mjs')
const answering = (): Promise<boolean> => fetch(`${at}/system_stats`).then((r) => r.ok, () => false)
const requests = (): { args: string[]; cwd: string; prompts: { client_id: string; prompt: Record<string, { inputs: Record<string, unknown> }> }[]; posts: { path: string; body: unknown }[] } => JSON.parse(readFileSync(seen, 'utf8')) as never

/** Mon workflow, comme ComfyUI le garde dans son historique. */
const mine = {
  5: { class_type: 'LoraLoader', inputs: { lora_name: 'Nyantatat2.safetensors', strength_model: 0.25, strength_clip: 0.25 } },
  12: { class_type: 'KSampler', inputs: { seed: 1, steps: 14, cfg: 1, sampler_name: 'euler_ancestral', scheduler: 'normal', positive: ['18', 2], negative: ['11', 0], latent_image: ['17', 0] } },
  18: { class_type: 'ImpactWildcardEncode', inputs: { model: ['5', 0], clip: ['5', 1], wildcard_text: 'score_9, nsfw, my own style,\n\n1girl, red hair', populated_text: 'x', mode: 'populate' } },
  11: { class_type: 'CLIPTextEncode', inputs: { text: 'NegPip' } },
  17: { class_type: 'EmptyLatentImage', inputs: { width: ['13', 0], height: ['13', 1], batch_size: 1 } },
  13: { class_type: 'ResolutionSelector', inputs: { aspect_ratio: '3:4 (Portrait Standard)', megapixels: 1.2 } }
}
const run = (n: number, client: string, prompt: unknown): unknown => ({ prompt: [n, 'id', prompt, { client_id: client }, ['9']], outputs: { 9: { images: [{ filename: 'a.png' }] } }, status: { status_str: 'success' } })

beforeAll(async () => {
  // Les dossiers que ComfyUI Desktop écrit, à la même place que sur mon PC.
  const share = join(work, 'session/data/comfyui-desktop-2'), config = join(work, 'session/config/comfyui-desktop-2')
  for (const dir of [share, config, join(share, 'instance-model-paths'), join(work, 'out')]) mkdirSync(dir, { recursive: true })
  const options = { outputDir: join(work, 'out'), inputDir: REAL ? join(homedir(), 'ComfyUI-Shared/input') : work }
  writeFileSync(join(config, 'settings.json'), JSON.stringify(options))
  if (REAL) cpSync(join(homedir(), '.local/share/comfyui-desktop-2'), share, { recursive: true })
  else {
    mkdirSync(join(install, 'ComfyUI/.venv/bin'), { recursive: true })
    writeFileSync(join(install, 'ComfyUI/.venv/bin/python3'), `#!/bin/sh\nFAKE_COMFY_NOTE="${seen}" FAKE_COMFY_PAST="${past}" exec "${process.execPath}" "${FAKE}" "$@"\n`)
    chmodSync(join(install, 'ComfyUI/.venv/bin/python3'), 0o755)
    writeFileSync(join(share, 'instance-model-paths/inst-1.yaml'), 'comfy: {}')
    writeFileSync(join(share, 'installations.json'), JSON.stringify([{ id: 'inst-0', status: 'installed', installPath: '/nowhere' }, { id: 'inst-1', status: 'installed', installPath: install, launchArgs: '--enable-manager' }]))
  }
  await start()
  await call('settings', 'set', { comfyUrl: at })
  await signIn()
}, 60_000)
afterAll(stop)

const studio = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: 'Create', exact: true }).click()
}
const done = (): Promise<void> => until(async () => (await call<StudioState>('studio', 'state')).groups.length === 0, 'file finie', REAL ? 170_000 : 20_000)

it('démarre mon ComfyUI en ouvrant Create, sans rien importer', async () => {
  // Déjà lancé dans ComfyUI, avant l'app : son historique le dit.
  if (!REAL) writeFileSync(past, JSON.stringify({ a: run(3, 'onglet', mine) }))
  expect(await answering()).toBe(false)
  await studio()
  await page.getByRole('status', { name: 'ComfyUI: Ready' }).waitFor({ timeout: REAL ? 170_000 : 20_000 })
  await page.locator('#studio-prompt').fill('1girl, solo, adult woman, long black hair, green eyes, yellow raincoat, (sitting on a harbour wall:1.2), from side, lighthouse, sunset, vibrant colors')
  await page.getByRole('button', { name: 'Generate', exact: true }).click()
  await until(async () => (await call<StudioState>('studio', 'state')).groups.length > 0, 'demandée')
  await done()
  const made = (await call<StudioPage>('studio', 'images', { words: 'harbour wall' })).groups[0]!.items[0]!
  expect(made.meta).toMatchObject({ model: 'hosekiLustrousmixAnima_animaV10.safetensors', steps: 14, sampler: 'euler_ancestral', scheduler: 'normal' })
  expect(made.meta.loras).toHaveLength(5)
  if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, 'comfy-studio.png') })
}, 300_000)

it.skipIf(REAL)('le lance avec mes dossiers et mes options, pour cet ordinateur seulement', () => {
  const { args, cwd, prompts } = requests()
  expect(cwd).toBe(install)
  expect(args.join(' ')).toContain('-s ComfyUI/main.py --enable-manager --extra-model-paths-config')
  expect(args.join(' ')).toContain(`--output-directory ${join(work, 'out')} --listen 127.0.0.1 --port ${PORT}`)
  expect(prompts[0]!.prompt[18]!.inputs.populated_text).toMatch(/^score_9, .*\n1girl, solo, adult woman/s)
})

it.skipIf(REAL)('les retouches de PhotoCraft suivent mon dernier workflow, même oublié par ComfyUI', async () => {
  expect(await call<WorkflowInfo>('comfy', 'workflowInfo')).toMatchObject({ source: 'comfyui', loras: [{ name: 'Nyantatat2.safetensors', strength: 0.25 }] })
})

it.skipIf(REAL)('s’ouvre à mon réseau seulement si je le demande, jamais à tout le monde', async () => {
  const before = await call<StudioSharing>('studio', 'sharing')
  expect(before).toMatchObject({ on: false, own: true, port: PORT })
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^ComfyUI/ }).click()
  await page.getByRole('switch', { name: 'Let my home network reach ComfyUI' }).click()
  await until(() => call<StudioSharing>('studio', 'sharing').then((s) => s.on), 'partagé')
  await until(answering, 'redémarré')
  const listen = (): string => { const { args } = requests(); return args[args.indexOf('--listen') + 1]! }
  if (before.url) {
    const ip = new URL(before.url).hostname
    await until(() => listen() === `127.0.0.1,${ip}`, 'écoute sur mon réseau')
    await page.getByText(before.url, { exact: true }).waitFor()
    await page.getByText(`sudo ufw allow from ${before.network} to any port ${PORT} proto tcp`).waitFor()
  }
  expect(listen()).not.toContain('0.0.0.0')
  if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, 'comfy-settings.png') })
  await page.getByRole('switch', { name: 'Let my home network reach ComfyUI' }).click()
  await until(() => call<StudioSharing>('studio', 'sharing').then((s) => !s.on), 'refermé')
  await until(answering, 'redémarré')
  await until(() => listen() === '127.0.0.1', 'cet ordinateur seulement')
}, 60_000)

it.skipIf(REAL)('importe mon workflow, l’utilise, puis le retire', async () => {
  const file = join(work, 'My SDXL.json')
  writeFileSync(file, JSON.stringify({
    4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'x.safetensors' } }, 5: { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216, batch_size: 1 } },
    6: { class_type: 'CLIPTextEncode', inputs: { text: 'a', clip: ['4', 1] } }, 7: { class_type: 'CLIPTextEncode', inputs: { text: 'bad', clip: ['4', 1] } },
    3: { class_type: 'KSampler', inputs: { seed: 1, steps: 20, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } }, 9: { class_type: 'SaveImage', inputs: { filename_prefix: 'x', images: ['8', 0] } }
  }))
  await pick([file])
  await page.getByRole('button', { name: 'Import workflow' }).click()
  await page.getByRole('list', { name: 'Workflows' }).getByText('My SDXL').waitFor()
  await studio()
  await page.getByRole('button', { name: 'Presets' }).click()
  await page.getByRole('menuitem', { name: 'My SDXL' }).click()
  await page.getByRole('button', { name: 'Model: x' }).waitFor()
  await page.locator('#studio-prompt').fill('a red fox')
  await page.getByRole('button', { name: 'Generate', exact: true }).click()
  await until(() => requests().prompts.some((p) => JSON.stringify(p.prompt).includes('a red fox')), 'demandée')
  await done()
  const g = requests().prompts.at(-1)!.prompt
  expect(g[6]!.inputs.text).toContain('a red fox')
  expect(g[7]!.inputs.text).toBe('bad')
  expect(g[3]!.inputs).toMatchObject({ steps: 20, cfg: 7 })
  const mine_ = (await call<StudioFlow[]>('studio', 'flows')).find((f) => f.mine)!
  await call('studio', 'removeFlow', mine_.id)
  expect((await call<StudioFlow[]>('studio', 'flows')).some((f) => f.mine)).toBe(false)
}, 60_000)

/** Les pixels d'un PNG, sans ses textes. */
const pixels = (path: string): string => createHash('sha256').update(execFileSync('python3', ['-I', '-c', PIXELS, path], { maxBuffer: 64 << 20 })).digest('hex')
const PIXELS = `
import sys,zlib,struct
b=open(sys.argv[1],'rb').read();i=8;d=b''
while i<len(b):
    n,=struct.unpack('>I',b[i:i+4])
    if b[i+4:i+8]==b'IDAT': d+=b[i+8:i+8+n]
    i+=n+12
sys.stdout.buffer.write(zlib.decompress(d))`
it.runIf(REAL)('même seed et mêmes réglages : la même image que le workflow lancé directement dans ComfyUI', async () => {
  const made = (await call<StudioPage>('studio', 'images', { words: 'harbour wall' })).groups[0]!.items[0]!
  const mine_ = join(work, 'out', made.folder, made.file)
  // Le workflow tel que mes notes le décrivent, envoyé sans passer par l'app.
  const { graph } = JSON.parse(readFileSync(join(ROOT, 'resources/workflows/bleh.json'), 'utf8')) as { graph: Record<string, { inputs: Record<string, unknown> }> }
  const words = [made.meta.tags, made.meta.prompt].join(',\n')
  Object.assign(graph[18]!.inputs, { wildcard_text: words, populated_text: words })
  graph[12]!.inputs.seed = made.meta.seed
  graph[14]!.inputs.filename_prefix = 'direct/raw'
  const lists = await fetch(`${at}/object_info/LoraLoader`).then((r) => r.json()) as { LoraLoader: { input: { required: { lora_name: [string[]] } } } }
  for (const n of Object.values(graph)) if (n.inputs.lora_name) n.inputs.lora_name = lists.LoraLoader.input.required.lora_name[0].find((f) => f.endsWith(String(n.inputs.lora_name)))
  // Vidé d'abord : sinon ComfyUI ressort son résultat au lieu de refaire l'image.
  await fetch(`${at}/free`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) })
  await wait(1500)
  const sent = await fetch(`${at}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: graph }) }).then((r) => r.json()) as { prompt_id: string; error?: unknown }
  expect(sent.error).toBeUndefined()
  await until(async () => sent.prompt_id in (await fetch(`${at}/history/${sent.prompt_id}`).then((r) => r.json()) as object), 'refaite', 170_000)
  const direct = join(work, 'out/direct', readdirSync(join(work, 'out/direct'))[0]!)
  if (process.env.JCS_SHOTS) { cpSync(mine_, join(process.env.JCS_SHOTS, 'real-app.png')); cpSync(direct, join(process.env.JCS_SHOTS, 'real-direct.png')) }
  expect(pixels(mine_)).toBe(pixels(direct))
}, 300_000)

/** JCS_REAL_SAMPLE : une image faite avant l'app. Elle est refaite avec Reuse ; les deux se comparent à l'œil dans JCS_SHOTS. */
it.runIf(REAL && process.env.JCS_REAL_SAMPLE)('refait une de mes anciennes images', async () => {
  const { settings } = await call<{ settings: StudioRead }>('studio', 'readImage', readFileSync(process.env.JCS_REAL_SAMPLE!).toString('base64'))
  const catalog = await call<StudioCatalog>('studio', 'catalog', 'bleh'), { next } = reuse(catalog, fromPreset(catalog), settings, catalog.qualityTags)
  await call('studio', 'generate', { ...next, prompt: settings.prompt, tags: '' }, 1)
  await done()
  const again = (await call<StudioPage>('studio', 'images', {})).groups[0]!.items[0]!
  cpSync(join(work, 'out', again.folder, again.file), join(process.env.JCS_SHOTS!, 'real-again.png'))
}, 300_000)

it('le ferme avec l’app', async () => {
  expect(await answering()).toBe(true)
  await quit()
  await until(async () => !(await answering()), 'ComfyUI fermé', 15_000)
}, 40_000)

it.skipIf(REAL)('laisse ouvert un ComfyUI que j’ai lancé moi-même, et explique un démarrage raté', async () => {
  const { spawn } = await import('node:child_process')
  const own = spawn(process.execPath, [FAKE, '--output-directory', join(work, 'out'), '--port', String(PORT)], { stdio: 'ignore' })
  await until(answering, 'mon ComfyUI')
  await launch(data)
  expect(await call('comfy', 'ping')).toBe('0.49.2')
  await quit()
  await wait(800)
  expect(await answering()).toBe(true)
  own.kill()
  await until(async () => !(await answering()), 'fermé')
  writeFileSync(join(install, 'ComfyUI/.venv/bin/python3'), '#!/bin/sh\necho "No module named torch"\nexit 1\n')
  await launch(data)
  expect(await raw('comfy', 'ping')).toMatchObject({ ok: false, error: { message: expect.stringContaining('No module named torch') as string } })
  expect(existsSync(join(data, 'comfyui.log'))).toBe(true)
}, 60_000)
