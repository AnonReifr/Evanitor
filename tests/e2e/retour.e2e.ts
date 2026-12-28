/** De Discover à la page d'un bot et retour : un fondu court, la grille à la même place, rien qui reste derrière. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { choose, fake, page, signIn, start, stop, until, wait } from './harness'

const idOf = (n: number): string => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`
const title = (n: number): string => `Harbour ${n}`
const card = (n: number) => page.locator(`.bot-card:has([data-opens="${idOf(n)}"])`)
const opener = (n: number) => card(n).locator('.bot-open')
const pages = (): Promise<number> => page.locator('main [tabindex="-1"].absolute.inset-0').count()
const scroller = () => page.locator('main .overflow-y-auto:has(.bot-card), main .phone-page:has(.bot-card)').first()
const escape = (): Promise<void> => page.keyboard.press('Escape')
const onGrid = async (): Promise<void> => { await until(async () => await pages() === 0, 'page partie'); expect(await page.locator('.is-asleep').count()).toBe(0) }
const onPage = async (n: number): Promise<void> => { await page.getByRole('heading', { level: 1, name: title(n), exact: true }).waitFor(); expect(await pages()).toBe(1) }
const see = (n: number): Promise<void> => card(n).evaluate((e) => e.scrollIntoView({ block: 'center' }))

beforeAll(async () => {
  await start()
  fake.catalog = Array.from({ length: 34 }, (_, n) => ({ name: title(n), avatar: `d-400x600-${n}.png`, custom_tags: ['oc'], tags: [], description: '<p>She runs the night desk.</p>' }))
  fake.creators = [0].map((n) => ({ id: `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`, user_name: `keeper${n}`, avatar: `d-200x200-${n}.png`, is_verified: false, followers_count: 900, character_count: 3, character_avatar_previews: [0, 1, 2].map((i) => ({ id: idOf(i), name: title(i), avatar: `d-400x600-${i}.png`, message_count: 4200, public_chat_count: 50 })) }))
  await signIn()
  page.setDefaultTimeout(6000)
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  await choose(page.getByLabel('Show', { exact: true }), { label: 'Newest' })
  await card(0).waitFor()
}, 180_000)
afterAll(stop)
beforeEach(async () => {
  // Changer de taille redessine la grille : la suite attend qu'elle soit posée.
  if (page.viewportSize()?.width !== 1520) { await page.setViewportSize({ width: 1520, height: 840 }); await wait(500) }
  if (await pages()) { await escape(); await onGrid() }
})

it('la page arrive en fondu, tout de suite ; aucune image ne se déplace', async () => {
  await see(0)
  const seen = await page.evaluate(async (id) => {
    document.querySelector<HTMLElement>(`[data-opens="${id}"]`)!.click()
    await new Promise((r) => requestAnimationFrame(r))
    const runs = document.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).map((a) => a.effect as KeyframeEffect)
    return { ms: runs.map((e) => e.getTiming().duration), moves: runs.flatMap((e) => e.getKeyframes().flatMap((k) => Object.keys(k))).filter((k) => /transform|clip/i.test(k)), loose: [...document.body.children].filter((e) => e.tagName === 'IMG').length }
  }, idOf(0))
  expect(seen).toEqual({ ms: [150], moves: [], loose: 0 })
  await onPage(0)
})
for (const [width, height, where] of [[1520, 840, 'pc'], [412, 820, 'tel']] as const) {
  it(`${where} : Échap et le bouton retour ramènent à la même place de la grille`, async () => {
    await page.setViewportSize({ width, height })
    await wait(300)
    await see(20)
    // Les cartes voisines prennent leur vraie hauteur en se dessinant.
    await wait(500)
    const at = await scroller().evaluate((e) => e.scrollTop), y = (await card(20).boundingBox())!.y
    expect(at).toBeGreaterThan(100)
    for (const back of [escape, () => page.getByRole('main').getByRole('button', { name: where === 'pc' ? 'Discover' : 'Back' }).click()]) {
      await opener(20).evaluate((e) => (e as HTMLElement).click())
      await until(async () => await pages() === 1, 'page ouverte')
      expect(await card(20).isVisible(), 'la grille dort').toBe(false)
      await back()
      await onGrid()
      expect([await scroller().evaluate((e) => e.scrollTop), (await card(20).boundingBox())!.y]).toEqual([at, y])
      await wait(300)
      expect((await card(20).boundingBox())!.y, 'elle ne bouge pas après coup').toBe(y)
    }
  })
}
it('le clavier va sur la page ouverte, puis revient sur la carte ; Entrée l’ouvre aussi, et Tab ne va pas dans la grille cachée', async () => {
  await see(1)
  await opener(1).focus()
  await page.keyboard.press('Enter')
  await onPage(1)
  const inside = (): Promise<boolean> => page.evaluate(() => Boolean(document.activeElement?.closest('main [tabindex="-1"].absolute.inset-0')))
  expect(await inside()).toBe(true)
  await page.keyboard.press('Shift+Tab')
  expect(await page.evaluate(() => document.activeElement?.closest('.is-asleep') === null)).toBe(true)
  await escape()
  await onGrid()
  expect(await opener(1).evaluate((e) => e === document.activeElement)).toBe(true)
})
it('un double clic n’ouvre qu’une page, et ne lance rien d’autre', async () => {
  await see(0)
  const depth = await page.evaluate(() => history.length)
  await opener(0).dblclick()
  await onPage(0)
  await wait(400)
  await onPage(0)
  expect(await page.evaluate(() => history.length)).toBe(depth)
})
it('le créateur s’ouvre et se referme, par le menu aussi : sa page ne reste pas dessous', async () => {
  for (const leave of [escape, () => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()]) {
    await see(0)
    await card(0).getByRole('link').click()
    await page.getByRole('button', { name: /Follow/ }).first().waitFor()
    expect(await pages()).toBe(1)
    await leave()
    await onGrid()
    expect(await page.getByLabel('Show', { exact: true }).isVisible()).toBe(true)
  }
})
it('Creators : une image ouvre son bot, et le clavier la retrouve', async () => {
  await page.getByRole('tab', { name: 'Creators', exact: true }).click()
  const button = page.locator(`.cr-bot[data-opens="${idOf(1)}"]`)
  await button.click()
  await onPage(1)
  await escape()
  await onGrid()
  expect(await button.evaluate((e) => e === document.activeElement)).toBe(true)
  await page.getByRole('tab', { name: 'Explore', exact: true }).click()
  await card(0).waitFor()
})
it('ouvre et ferme 30 fois, puis très vite : rien ne s’accumule', async () => {
  await see(0)
  const line = await page.context().newCDPSession(page)
  await line.send('Performance.enable')
  const nodes = async (): Promise<number> => {
    // Au repos : juste après un aller-retour, les pages fermées ne sont pas encore toutes rendues.
    await wait(1500)
    await line.send('HeapProfiler.collectGarbage')
    return (await line.send('Performance.getMetrics')).metrics.find((m) => m.name === 'Nodes')!.value
  }
  const press = (n: number): Promise<void> => opener(n).evaluate((e) => (e as HTMLElement).click())
  const round = async (): Promise<void> => { await press(0); await onPage(0); await escape(); await onGrid() }
  for (let i = 0; i < 5; i++) await round()
  const early = await nodes()
  for (let i = 0; i < 25; i++) await round()
  expect(await nodes()).toBeLessThan(early * 1.1 + 200)
  for (let i = 0; i < 30; i++) {
    await press(i % 3)
    await wait(i * 17 % 130)
    await escape()
    await wait(i * 23 % 90)
  }
  await onGrid()
  await round()
}, 60_000)
