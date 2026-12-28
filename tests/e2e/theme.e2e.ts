/** Les thèmes dans la vraie fenêtre : trois clics, rien de perdu, et la bonne couleur dès la première image au redémarrage. */
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ask, data, launch, quit, signIn, start, stop, until, wait, work } from './harness'

const SHOTS = process.env.JCS_SHOTS
const inside = <T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> => ask('main', { js: `return await (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})` })
const shot = (name: string): void => { if (SHOTS) execFileSync('import', ['-window', 'root', join(SHOTS, `${name}.png`)]) }
/** Un clic sur un élément visible, par son nom. */
const press = (name: string, where = 'body'): Promise<void> => until(() => inside(([n, w]) => {
  const named = (el: Element): string => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()
  const all = [...document.querySelectorAll<HTMLElement>(`${w} :is(button, [role=button], [role=tab], [role=radio])`)].filter((el) => el.getClientRects().length > 0)
  const hit = all.find((el) => named(el) === n) ?? all.find((el) => named(el).startsWith(n))
  if (!hit) return false
  hit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  hit.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  hit.click()
  return true
}, [name, where] as const), `bouton « ${name} »`)
const look = (): Promise<{ theme?: string; dark: boolean; bg: string; font: string; scheme: string }> => inside(() => {
  const css = getComputedStyle(document.body)
  return { theme: document.documentElement.dataset.theme, dark: document.documentElement.classList.contains('dark'), bg: css.backgroundColor, font: css.fontFamily.split(',')[0]!.replaceAll(/["']/g, ''), scheme: getComputedStyle(document.documentElement).colorScheme }
})
const PARIS = { theme: 'paris-3', dark: true, bg: 'rgb(11, 12, 22)', font: 'Inter Variable', scheme: 'dark' }
const DISTRICT = { theme: 'district', dark: true, bg: 'rgb(5, 4, 8)', font: 'Figtree Variable', scheme: 'dark' }
const shown = (): Promise<void> => until(() => Promise.race([inside(() => document.querySelector('nav button') !== null).catch(() => false), wait(1500).then(() => false)]), 'interface affichée')
/** La photo de Tokyo est dessinée : sa toile n'a sa taille qu'une fois l'image lue. */
const photo = (): Promise<boolean> => inside(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas[aria-hidden=true]')].some((c) => c.width >= window.innerWidth))
/** Le fond dessiné : sa couleur moyenne, et la luminance de son point le plus clair (textes en clair posés dessus). */
const backdrop = (): Promise<{ mean: number[]; brightest: number }> => inside(() => {
  const from = [...document.querySelectorAll<HTMLCanvasElement>('canvas[aria-hidden=true]')].find((c) => c.width >= window.innerWidth)!
  const small = Object.assign(document.createElement('canvas'), { width: 480, height: 270 }), pen = small.getContext('2d')!
  pen.drawImage(from, 0, 0, 480, 270)
  const { data } = pen.getImageData(0, 0, 480, 270), sum = [0, 0, 0], line = (c: number): number => (c <= 10 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4)
  let brightest = 0
  for (let i = 0; i < data.length; i += 4) {
    for (const k of [0, 1, 2]) sum[k]! += data[i + k]!
    brightest = Math.max(brightest, 0.2126 * line(data[i]!) + 0.7152 * line(data[i + 1]!) + 0.0722 * line(data[i + 2]!))
  }
  return { mean: sum.map((s) => Math.round(s / (data.length / 4))), brightest }
})
/** Le quartier de District est violet et sombre ; la photo de Tokyo est bien plus claire et plus bleue. */
const isDistrict = ([r, g, b]: number[]): boolean => r! > g! * 1.5 && b! > g! * 2 && r! + g! + b! < 110

beforeAll(async () => {
  await start(true, true)
  await until(() => Promise.race([inside(() => document.querySelector('button') !== null).catch(() => false), wait(1500).then(() => false)]), 'interface affichée')
  await signIn()
  await shown()
}, 120_000)
afterAll(stop)

it('sans choix, c’est Paris 3.0', async () => {
  expect(await look()).toEqual(PARIS)
  await until(photo, 'photo de Tokyo dessinée')
  expect(isDistrict((await backdrop()).mean)).toBe(false)
  await press('Discover', 'nav')
  await wait(1200)
  shot('theme-paris')
})

it('Avatar → Theme → District : trois clics, appliqué tout de suite, puis retour', async () => {
  await press('Settings', 'nav[aria-label="Main menu"]')
  await press('Theme', 'nav[aria-label="Settings sections"]')
  expect(await inside(() => [...document.querySelectorAll('[role=radiogroup][aria-label=Theme] [role=radio]')].map((el) => `${el.textContent} ${el.getAttribute('aria-checked')}`))).toEqual(['Paris 3.0 true', 'District false'])
  // Une marque sur la page : si l'interface se rechargeait, elle disparaîtrait.
  await inside(() => { (window as unknown as { mark: number }).mark = 7 })
  await press('District', '[role=radiogroup]')
  await until(async () => (await look()).theme === 'district', 'District appliqué', 1500)
  await wait(500)
  expect(await look()).toEqual(DISTRICT)
  expect(await inside(() => (window as unknown as { mark?: number }).mark)).toBe(7)
  shot('theme-reglage')
  await press('Paris 3.0', '[role=radiogroup]')
  await wait(500)
  expect(await look()).toEqual(PARIS)
})

it('changer de thème ne reconstruit rien : la position, un texte en cours et ce qui est ouvert restent', async () => {
  await inside(() => {
    for (const el of document.querySelectorAll('#root *')) (el as unknown as { kept: boolean }).kept = true
    document.querySelector<HTMLElement>('[role=radio][aria-checked=true]')!.focus()
    document.querySelector('main .overflow-y-auto')!.scrollTop = 10
  })
  const at = await inside(() => document.querySelector('main .overflow-y-auto')!.scrollTop)
  await press('District', '[role=radiogroup]')
  await wait(500)
  expect(await look()).toEqual(DISTRICT)
  // Seuls changent la photo du fond et le ✓ : aucun champ, aucune liste, aucun panneau n'est refait.
  expect(await inside(() => [...document.querySelectorAll('#root *')].filter((el) => !(el as unknown as { kept?: boolean }).kept && !el.closest('svg')).map((el) => el.outerHTML.slice(0, 90)))).toEqual([])
  expect(await inside(() => document.querySelector('main .overflow-y-auto')!.scrollTop)).toBe(at)
  // La toile est la même : la photo du nouveau thème y est redessinée, à la même taille.
  await until(async () => await photo() && isDistrict((await backdrop()).mean), 'quartier de District dessiné')
  // Le texte secondaire (#a79fbd, luminance 0,360) se lit partout, même sur la fenêtre la plus claire.
  expect(0.41 / ((await backdrop()).brightest + 0.05)).toBeGreaterThan(4.5)
  await press('Discover', 'nav')
  await wait(1200)
  shot('theme-district')
})

/** Filme l'écran pendant un démarrage. Rend la couleur moyenne de chaque image, noir de l'écran vide compris. */
async function film(run: () => Promise<void>, name: string): Promise<number[][]> {
  const out = join(work, `${name}.rgb`)
  const camera = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-framerate', '60', '-video_size', '1400x760', '-i', `${process.env.DISPLAY}+60+40`, '-vf', 'scale=1:1:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', out], { stdio: ['pipe', 'ignore', 'inherit'] })
  await wait(400)
  await run()
  await wait(1200)
  const over = new Promise((done) => camera.once('exit', done))
  camera.stdin.write('q')
  await over
  const bytes = readFileSync(out)
  return Array.from({ length: Math.floor(bytes.length / 3) }, (_, n) => [...bytes.subarray(n * 3, n * 3 + 3)])
}

it('cinq redémarrages avec District : jamais une image blanche, ni une image de Paris', async () => {
  for (let n = 1; n <= 5; n++) {
    await quit()
    const seen = await film(async () => { await launch(data, true, true); await shown() }, `boot-${n}`)
    // Avant la fenêtre, l'écran d'essai est tout noir : 0, 0, 0.
    const frames = seen.filter(([r, g, b]) => r! + g! + b! > 10)
    expect(frames.length, `démarrage ${n}`).toBeGreaterThan(20)
    // District est sombre : l'écran moyen reste sous ces valeurs. Vide, il a sa couleur exacte (5, 4, 8), et non celle de Paris (11, 12, 22).
    const wrong = frames.filter(([r, g, b]) => r! > 40 || g! > 40 || b! > 48)
    expect(Math.max(...frames[0]!), `première image ${frames[0]}`).toBeLessThanOrEqual(10)
    expect(wrong, `démarrage ${n}`).toEqual([])
    expect(await look()).toEqual(DISTRICT)
    // Son quartier, jamais la photo de Tokyo.
    await until(photo, 'fond dessiné')
    expect(isDistrict((await backdrop()).mean)).toBe(true)
  }
}, 120_000)

it('un thème inconnu : Paris 3.0', async () => {
  await inside(() => { localStorage.setItem('jcs.theme', 'moon'); localStorage.removeItem('jcs.theme.scheme') })
  await quit()
  await launch(data, true, true)
  await shown()
  expect(await look()).toEqual(PARIS)
}, 60_000)
