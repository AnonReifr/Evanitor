/** Les pages des sites dans la vraie fenêtre de l'app. Tensor.Art : c'est « moi » qui m'y connecte, l'app n'en rapporte que la clé.
 * PixAI sans clé : l'app remplit sa page, c'est « moi » qui clique son Generate, et mes téléchargements arrivent dans Studio. */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { SITES } from '../../src/rules/create'
import type { StudioPage, StudioState } from '../../src/shared/types'
import { ask, call, data, fake, leaks, settings, start, stop, until, wait } from './harness'
import { FakeTensor, KEY } from './fakeTensor'
import { PIXAI_PAGE } from './fakePixaiPage'

/** Exécute une fonction dans la page de l'interface. */
const inside = <T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> => ask('main', { js: `return await (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})` })
/** Dans la page du site, là où l'app la lit. */
const there = <T, A = undefined>(fn: (arg: A) => T, arg?: A): Promise<T> => ask('site', { js: `return (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})` })
const placed = (): Promise<number[] | null> => ask('site')
const state = (): Promise<StudioState> => call('studio', 'state')
const shot = (name: string): void => { if (process.env.JCS_SHOTS) execFileSync('import', ['-window', 'root', join(process.env.JCS_SHOTS, `${name}.png`)]) }
const saw = (what: string): Promise<void> => until(() => inside((w) => document.body.innerText.includes(w), what), what)
/** Clique un élément par son nom, comme le ferait la souris. */
const press = (name: string, role = 'button'): Promise<void> => until(() => inside(([n, r]) => {
  const hit = [...document.querySelectorAll<HTMLElement>(r === 'button' ? 'button' : `[role=${r}]`)].find((el) => el.getClientRects().length > 0 && (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === n)
  if (!hit) return false
  const at = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }
  for (const type of ['pointerdown', 'mousedown']) hit.dispatchEvent(new (type === 'pointerdown' ? PointerEvent : MouseEvent)(type, at))
  hit.focus()
  hit.click()
  return true
}, [name, role] as const), `${role} « ${name} »`)

/** Leur page : la connexion d'abord, puis les clés. Une nouvelle clé ne s'affiche entière qu'une fois. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Access key</title><style>body{background:#181818;color:#eee;font:16px sans-serif;padding:40px}</style>
<div id="app"></div><script>
const app = document.getElementById('app'), signed = () => document.cookie.includes('ta_token=')
function draw() {
  app.innerHTML = signed() ? '<h1>Access keys</h1><p>ak_tensor_ab12cd34****</p><p>Example: ak_tensor_exemple-de-leur-page-0000</p><button id="new">Create key</button><p id="key"></p>' : '<h1>Sign in</h1><input id="mail"><input id="pass" type="password"><button id="in">Sign in</button>'
  if (signed()) document.getElementById('new').onclick = () => { document.getElementById('key').textContent = '${KEY}' }
  else document.getElementById('in').onclick = () => { document.cookie = 'ta_token=session-de-tensor-0123456789; path=/; max-age=9999999; secure'; draw() }
}
draw()
</script>`
let tensor: FakeTensor, loads = 0, pages = 0

beforeAll(async () => {
  tensor = await FakeTensor.start()
  Object.assign(settings, { JCS_TENSOR: tensor.url })
  await start(true, true)
  fake.sites['tensor.art'] = (_, path) => { if (path !== '/settings/access-key') return [404, 'text/plain', 'Not found']; loads++; return [200, 'text/html', PAGE] }
  fake.sites['pixai.art'] = (_, path) => { if (path !== '/generator/image') return [404, 'text/plain', 'Not found']; pages++; return [200, 'text/html', PIXAI_PAGE] }
  await until(() => Promise.race([inside(() => document.querySelector('button') !== null).catch(() => false), wait(1500).then(() => false)]), 'interface affichée')
  await until(async () => { if (await inside(() => document.querySelector('nav[aria-label="Main menu"]') !== null)) return true; await press('Work offline'); return false }, 'app ouverte', 30_000)
  await press('Studio')
  await press('Create', 'tab')
  await until(() => inside(() => document.querySelector('#studio-prompt') !== null), 'Create')
  await press('Engine')
  await until(() => inside(() => { const o = document.querySelector<HTMLElement>('[role=option][data-value="tensor"]'); o?.click(); return o !== null }), 'moteur choisi')
}, 120_000)
afterAll(async () => { await stop(); tensor.stop() })

it('ouvre leur vraie page dans l’app, sans rien y toucher', async () => {
  await press('Sign in with Tensor.Art')
  await until(async () => { const p = await placed(); return p !== null && p[0]! >= 0 && p[2]! > 600 && p[3]! > 400 }, 'page posée')
  await until(() => there(() => document.getElementById('in') !== null), 'page chargée')
  await saw('then create an access key')
  await wait(600)
  expect(await there(() => [document.querySelector<HTMLInputElement>('#mail')!.value, document.cookie])).toEqual(['', ''])
  shot('signin')
})

it('une fenêtre de l’app passe devant ; Close ferme et oublie ma session', async () => {
  await there(() => document.getElementById('in')!.click())
  await until(() => there(() => document.cookie.includes('ta_token')), 'connecté')
  await press('Close Tensor.Art')
  await until(async () => await placed() === null && (await state()).signIn === null, 'fermée')
  await press('Sign in with Tensor.Art')
  await until(() => there(() => document.getElementById('in') !== null).catch(() => false), 'de nouveau à la connexion')
  expect(loads).toBeGreaterThan(1)
})

it('ne prend ni une clé masquée ni un exemple refusé, puis prend la mienne dès qu’elle s’affiche', async () => {
  await there(() => document.getElementById('in')!.click())
  await until(() => there(() => document.getElementById('new') !== null), 'mes clés')
  await wait(1200)
  expect((await state()).online.tensor.key).toBe('none')
  expect((await state()).signIn).toMatchObject({ site: 'tensor', checking: false, asked: false })
  shot('signin-keys')
  await there(() => document.getElementById('new')!.click())
  await until(async () => (await state()).online.tensor.key === 'ok', 'clé prise')
  await until(async () => await placed() === null && (await state()).signIn === null, 'page fermée seule')
  await saw('Tensor.Art is connected.')
  await saw('Ready')
  expect(await call('settings', 'secretStatus')).toMatchObject({ [SITES.tensor.secret]: 'chiffré' })
  // Ni ma clé ni ma session du site ne restent sur le disque, et rien n'a été créé ni payé.
  expect([leaks(data, KEY), leaks(data, 'session-de-tensor')]).toEqual([[], []])
  expect(tensor.created).toEqual([])
  shot('signin-done')
})

// ───────────── PixAI, sans clé ─────────────
/** Ce que leur page a reçu. */
interface Got { model: string; prompt: string; count: string; ratio: string; speed: string; negative?: string; steps?: string; cfg?: string; seed?: string; helper: boolean; loras: string[]; made: number }
/** Le script de l'app vit à part des leurs : la page se lit par son contenu seulement. */
const read = (): Promise<Got> => there(() => JSON.parse(document.getElementById('state')!.textContent!) as Got)
const pictures = async (): Promise<StudioPage['groups'][number]['items']> => (await call<StudioPage>('studio', 'images', {})).groups.flatMap((g) => g.items)
const HARUKA = '1861558740588989558', LIGHT = '00000001-1111-4222-8333-444444444444'
const request = { flow: 'pixai', model: HARUKA, prompt: '1girl, (red coat:1.2)', tags: 'best quality', negative: 'blurry', format: '16:9', width: 1280, height: 720, steps: 22, cfg: 6.5, sampler: '', scheduler: '', seed: 1234, more: {},
  loras: [{ name: '11', strength: 1, on: true }], files: [{ name: HARUKA, title: 'Haruka v2', family: 'SDXL', thumb: null }, { name: '11', title: 'Soft light', family: 'SDXL', thumb: `jcs://pixai/${LIGHT}` }] }
const filled = (): Promise<void> => until(async () => (await state()).signIn?.filled === true, 'page remplie', 30_000)

it('PixAI sans clé : le bouton ouvre leur page, tout y est écrit, rien n’y est lancé', async () => {
  await press('Engine')
  await until(() => inside(() => { const o = document.querySelector<HTMLElement>('[role=option][data-value="pixai"]'); o?.click(); return o !== null }), 'PixAI choisi')
  await saw('No key needed: sign in once with your PixAI account.')
  shot('pixai-account')
  await inside(() => { const t = document.querySelector<HTMLTextAreaElement>('#studio-prompt')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(t, 'a lighthouse at dusk'); t.dispatchEvent(new Event('input', { bubbles: true })) })
  await press('Generate')
  await filled()
  await saw('Sign in to PixAI on this page')
  expect(await read()).toMatchObject({ prompt: 'a lighthouse at dusk', model: '2084181602237314823', count: '1', ratio: '3:4', speed: 'low', helper: false, made: 0 })
  shot('pixai-page')
  await press('Close PixAI')
  await until(async () => await placed() === null, 'fermée')
  expect((await state()).groups).toEqual([])
})

it('écrit modèle, négatif, steps, CFG, seed, paysage ; en visiteur, dit que la LoRA attend ma connexion', async () => {
  await call('studio', 'generate', request, 4)
  await filled()
  expect(await read()).toMatchObject({ model: HARUKA, prompt: 'best quality,\n1girl, (red coat:1.2)', count: '4', ratio: '16:9', negative: 'blurry', steps: '22', cfg: '6.5', seed: '1234', loras: [], made: 0 })
  expect((await state()).signIn!.missing).toEqual(['LoRA “Soft light” (sign in, then click Fill again)'])
  expect((await state()).signIn!.guest).toBe(true)
  shot('pixai-missing')
})

it('connecté : Fill again coche la bonne LoRA parmi deux du même nom ; seul mon clic lance l’image', async () => {
  await there(() => document.getElementById('login')!.click())
  await press('Fill again')
  await until(async () => (await state()).signIn?.filled === false, 'recommence')
  await filled()
  expect(await read()).toMatchObject({ loras: [LIGHT], made: 0 })
  expect((await state()).signIn!.missing).toEqual([])
  await saw('Ready. Click PixAI’s Generate, outlined in red')
  shot('pixai-ready')
  // Ce que je retouche ensuite reste, même quand WebKit oublie le script de l'app.
  await there(() => { const w = globalThis as { __jcs?: unknown }; delete w.__jcs; const seed = document.querySelector<HTMLInputElement>('[aria-label=Seed]')!; seed.value = '99'; seed.dispatchEvent(new Event('input')) })
  await wait(1500)
  expect(await read()).toMatchObject({ seed: '99', loras: [LIGHT], made: 0 })
})

it('ce que je télécharge arrive dans Studio, avec mes réglages seulement si c’est bien cette image', async () => {
  const before = (await pictures()).length
  await there(() => document.getElementById('old')!.click())
  await until(async () => (await pictures()).length === before + 1, 'ancienne image')
  await saw('Saved in Studio.')
  expect((await pictures())[0]!.meta.prompt).toBeUndefined()
  await there(() => document.querySelector<HTMLElement>('#go')!.click())
  await until(async () => (await read()).made === 1, 'lancée par mon clic')
  await wait(500)
  await there(() => document.getElementById('new')!.click())
  await until(async () => (await pictures()).length === before + 2, 'nouvelle image')
  const mine = (await pictures()).find((i) => i.meta.prompt)!
  expect(mine).toMatchObject({ width: 160, height: 90, meta: { flow: 'pixai', prompt: '1girl, (red coat:1.2)', model: HARUKA, steps: 22 } })
  // Quatre images, une seed : PixAI ne dit pas laquelle est laquelle.
  expect(mine.meta.seed).toBeUndefined()
  // Une archive n'est pas une image.
  await there(() => document.getElementById('zip')!.click())
  await saw('isn’t an image')
  expect((await pictures()).length).toBe(before + 2)
})

it('se souvient de mon compte dans le trousseau, jamais en clair ; Sign out l’oublie', async () => {
  await press('Close PixAI')
  await until(async () => await placed() === null && (await state()).online.pixai.account, 'gardé')
  await call('studio', 'signIn', 'pixai')
  await until(() => there(() => document.body.dataset.signed === 'yes').catch(() => false), 'toujours connecté')
  expect(pages).toBeGreaterThan(2)
  expect(leaks(data, 'session-de-pixai')).toEqual([])
  await call('studio', 'signOut')
  await until(async () => await placed() === null && !(await state()).online.pixai.account, 'oublié')
  await call('studio', 'signIn', 'pixai')
  await until(() => there(() => document.body.dataset.signed === 'no').catch(() => false), 'visiteur')
  await call('studio', 'signClose')
})
