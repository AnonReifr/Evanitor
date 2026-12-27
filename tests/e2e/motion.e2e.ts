/** Les animations : leurs temps viennent d'un seul fichier, et Settings > General > Animations les règle. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { film } from './film'
import { page, ROOT, signIn, start, stop, until, wait } from './harness'

const pace = (): Promise<string | undefined> => page.evaluate(() => document.documentElement.dataset.motion)
const general = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^General/ }).click()
}
const level = (name: string): Promise<void> => page.getByRole('radiogroup', { name: 'Animations' }).getByRole('radio', { name }).click()
/** L'animation d'entrée du panneau de tri : sa durée, d'où il part, et s'il part transparent. */
const opening = async (): Promise<{ ms: number; from: string; opacity: string }> => {
  await page.getByRole('button', { name: 'Filter and sort' }).first().click()
  await page.locator('.sheet').waitFor()
  const seen = await page.locator('.sheet').evaluate((el) => {
    const css = getComputedStyle(el)
    return { ms: Math.round(Number.parseFloat(css.animationDuration) * 1e5) / 100, from: css.getPropertyValue('--tw-enter-translate-y').trim(), opacity: css.getPropertyValue('--tw-enter-opacity').trim() }
  })
  await wait(700)
  await page.keyboard.press('Escape')
  await until(async () => await page.locator('.sheet').count() === 0, 'panneau fermé')
  return seen
}
const discover = (): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()

beforeAll(async () => {
  await start()
  await signIn()
  await page.setViewportSize({ width: 412, height: 820 })
}, 180_000)
afterAll(stop)

it('aucun temps n’est écrit ailleurs que dans lib/motion.ts', () => {
  const files = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(css|tsx?)$/.test(f) && !/lib\/motion\.ts$|styles\/motion\.css$/.test(f))
  const found = files.flatMap((f) => [...readFileSync(join(ROOT, 'src', f), 'utf8').matchAll(/(?:transition|animation)[^;{}\n]*?\d(?:ms|s)\b|\bduration-\d+|cubic-bezier\([^)]*\)/g)].map((m) => `${f} : ${m[0]}`))
  expect(found).toEqual([])
})
it('Full, Light et Off changent tout de suite, et restent après une relance', async () => {
  expect(await pace()).toBe('full')
  await film('etape-1-reglage', async () => {
    await discover()
    await wait(600)
    expect(await opening()).toEqual({ ms: 220, from: '100%', opacity: '1' })
    await wait(300)
    await general()
    await page.getByRole('radiogroup', { name: 'Animations' }).scrollIntoViewIfNeeded()
    await wait(900)
    await level('Light')
    await page.getByText('Screens only fade.').waitFor()
    await wait(900)
    await level('Off')
    await page.getByText('Nothing moves.').waitFor()
    await wait(900)
    await discover()
    await wait(600)
    expect((await opening()).ms).toBeLessThan(1)
  })
  expect(await pace()).toBe('off')
  await page.reload()
  await until(async () => await pace() === 'off', 'réglage gardé')
  await general()
  await level('Full')
  expect(await pace()).toBe('full')
})
it('le système qui demande moins d’animations ne garde que des fondus de 150 ms', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await until(async () => await pace() === 'calm', 'calme')
  await page.getByText('Your device asks for less motion: the app only fades.').waitFor()
  await discover()
  expect(await opening()).toEqual({ ms: 150, from: expect.stringMatching(/^0(px)?$/) as string, opacity: '0' })
  // Off reste Off, même quand le système ne demande qu'un peu moins.
  await general()
  await level('Off')
  expect(await pace()).toBe('off')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await level('Full')
  await until(async () => await pace() === 'full', 'retour')
})
it('un rond de chargement tourne encore quand tout est coupé', async () => {
  await level('Off')
  expect(await page.evaluate(() => {
    const el = document.createElement('i')
    el.className = 'animate-spin'
    document.body.append(el)
    const time = getComputedStyle(el).animationDuration
    el.remove()
    return time
  })).toBe('1s')
  await level('Full')
})
