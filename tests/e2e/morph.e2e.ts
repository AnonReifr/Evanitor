/** Ce qui se transforme : la pilule des onglets et du menu, la loupe en recherche, une icône en une autre. */
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Locator } from 'playwright-core'
import { film } from './film'
import { choose, fake, page, signIn, start, stop, until, wait } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `morph-${name}.png`) }) }
const tab = (name: string): Locator => page.getByRole('tab', { name, exact: true })
const nav = (name: string | RegExp): Locator => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name }).filter({ visible: true })
const pace = async (is: string): Promise<void> => {
  await page.evaluate((level) => localStorage.setItem('jcs.motion', level), is)
  await page.reload()
  await nav('Discover').waitFor()
  await until(async () => await page.evaluate(() => document.documentElement.dataset.motion) === is, is)
  await wait(500)
}
type Step = { t: number; x: number; y: number; w: number; h: number; n: number; slide: number; fade: number }
/** Clique, puis relève à chaque image où est la pilule, combien il y en a, et où en est le contenu. */
const watch = async (button: Locator, bar: string, ms = 450): Promise<Step[]> => {
  const el = await button.elementHandle()
  return page.evaluate(async ([el, bar, ms]) => {
    const steps: Step[] = [], began = performance.now()
    ;(el as HTMLElement).click()
    while (performance.now() - began < ms) {
      const all = [...document.querySelectorAll(`${bar} button > span[aria-hidden="true"]:first-child > span`)].filter((e) => e.getBoundingClientRect().width > 0), r = all.at(-1)?.getBoundingClientRect()
      const part = document.querySelector('main [data-slide]'), css = part && getComputedStyle(part), whole = getComputedStyle(document.querySelector('[data-screen]')!)
      const move = (v: string | undefined): number => (v && v !== 'none' ? Number(v.split(',')[4]) || Number(v.split(',')[5]?.replace(')', '')) : 0)
      if (r) steps.push({ t: performance.now() - began, x: r.x, y: r.y, w: r.width, h: r.height, n: all.length, slide: move(css?.transform) || move(whole.transform), fade: Math.min(Number(css?.opacity ?? 1), Number(whole.opacity)) })
      await new Promise((r) => requestAnimationFrame(r))
    }
    return steps
  }, [el, bar, ms] as const)
}
/** Va d'un seul côté, passe entre les deux, s'arrête juste : ni saut, ni double. */
const glides = (steps: Step[], axis: 'x' | 'y'): void => {
  const at = steps.map((s) => s[axis] + s[axis === 'x' ? 'w' : 'h'] / 2), from = at[0]!, to = at.at(-1)!, way = Math.sign(to - from)
  expect(way).not.toBe(0)
  expect(new Set(steps.map((s) => s.n))).toEqual(new Set([1]))
  expect(at.filter((p) => (p - from) * way > 3 && (to - p) * way > 3).length, `entre les deux : ${at.map(Math.round).join(' ')}`).toBeGreaterThan(2)
  at.slice(1).forEach((p, i) => expect((p - at[i]!) * way, `recule à l’image ${i} : ${at.map(Math.round).join(' ')}`).toBeGreaterThan(-1.5))
}
const TABS = 'main [role="tablist"]', MENU = 'nav[aria-label="Main menu"]'
const size = async (where: 'pc' | 'tel'): Promise<void> => { await page.setViewportSize(where === 'pc' ? { width: 1520, height: 840 } : { width: 412, height: 820 }); await wait(400) }

beforeAll(async () => {
  await start()
  fake.catalog = Array.from({ length: 34 }, (_, n) => ({ name: `Night Desk ${n}`, avatar: `d-400x600-${n % 9}.png`, custom_tags: ['oc'], tags: [], description: '<p>She runs the night desk.</p>' }))
  await signIn()
  page.setDefaultTimeout(6000)
  await nav('Discover').click()
  await until(async () => await page.locator('[data-sonner-toast]').count() === 0, 'messages partis', 20_000)
}, 180_000)
afterAll(stop)
beforeEach(async () => {
  await page.mouse.move(700, 5)
  if (await page.locator('.phone-find').count()) { await page.keyboard.press('Escape'); await wait(500) }
})

for (const where of ['pc', 'tel'] as const) {
  it(`${where} : la pilule des onglets glisse d’un écran à l’autre, et le contenu suit dans le même sens`, async () => {
    await size(where)
    await nav('Discover').click()
    await tab('Explore').click()
    await wait(500)
    for (const [name, way] of [['Creators', 1], ['Liked', 1], ['Explore', -1]] as const) {
      const steps = await watch(tab(name), TABS)
      glides(steps, 'x')
      const slides = steps.map((s) => s.slide).filter((v) => v !== 0)
      expect(slides.length, 'le contenu glisse').toBeGreaterThan(1)
      expect(slides.every((v) => Math.sign(v) === -way && Math.abs(v) <= 16)).toBe(true)
      expect(steps.some((s) => s.fade < 0.8)).toBe(true)
      expect(steps.at(-1)!.fade).toBe(1)
      const [pill, button] = [steps.at(-1)!, (await tab(name).boundingBox())!]
      expect(Math.abs(pill.x + pill.w / 2 - button.x - button.width / 2)).toBeLessThan(1)
      expect(Math.max(...steps.map((s) => s.w))).toBeLessThan(button.width * 2)
      expect(await page.evaluate(() => { const box = document.querySelector('main .phone-page, main .overflow-y-auto')!; return box.scrollWidth - box.clientWidth })).toBe(0)
    }
  })
  it(`${where} : celle du menu aussi`, async () => {
    await size(where)
    await nav('Discover').click()
    await wait(500)
    for (const name of where === 'pc' ? ['Chats', 'Studio', 'Discover', /^Settings/] as const : ['Chats', 'Create', 'Discover', /^Settings/] as const) {
      const steps = await watch(nav(name), MENU)
      glides(steps, where === 'pc' ? 'y' : 'x')
      expect(steps.some((s) => s.slide !== 0), `${String(name)} glisse`).toBe(true)
      await wait(300)
    }
    await nav('Discover').click()
    await wait(400)
  })
}
it('deux onglets coup sur coup : la pilule repart d’où elle est', async () => {
  await size('pc')
  await tab('Explore').click()
  await wait(500)
  const first = await watch(tab('Liked'), TABS, 80), second = await watch(tab('Explore'), TABS)
  expect(Math.abs(second[0]!.x - first.at(-1)!.x)).toBeLessThan(60)
  expect(Math.abs(second.at(-1)!.x - first[0]!.x)).toBeLessThan(1)
})
const loupe = (): Locator => page.getByRole('main').getByRole('button', { name: 'Search Janitor' })
const field = (): Locator => page.getByRole('searchbox', { name: 'Search Janitor' })
/** Image par image : ce qu'on voit au plus du titre et du champ en même temps. */
const mixed = (click: string): Promise<number> => page.evaluate(async (sel) => {
  let most = 0
  document.querySelector(sel)!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  for (const began = performance.now(); performance.now() - began < 500;) {
    await new Promise((r) => requestAnimationFrame(r))
    const input = document.querySelector('.phone-find input')
    most = Math.max(most, Math.min(Number(getComputedStyle(document.querySelector('.phone-head h1')!).opacity), input ? Number(getComputedStyle(input).opacity) : 0))
  }
  return most
}, click)
it('la loupe s’étire en champ, le clavier est prêt tout de suite, et le retour la ramène', async () => {
  await size('tel')
  const from = (await loupe().boundingBox())!
  const run = await page.evaluate(async () => {
    const seen: { w: number; x: number; text: string; icon: number; opacity: number }[] = []
    ;[...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === 'Search Janitor')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // La même tâche que le clic : c'est ce qu'il faut à Android pour ouvrir son clavier.
    await Promise.resolve()
    const ready = document.activeElement?.matches('.phone-find input') ?? false, began = performance.now()
    while (performance.now() - began < 700) {
      await new Promise((r) => requestAnimationFrame(r))
      const frame = document.querySelector('.phone-find-frame')!.getBoundingClientRect(), input = document.querySelector('.phone-find input')!
      seen.push({ w: frame.width, x: frame.x, text: getComputedStyle(input).transform, icon: document.querySelector('.phone-find svg')!.getBoundingClientRect().x, opacity: Number(getComputedStyle(input).opacity) })
    }
    return { ready, seen }
  })
  expect(run.ready, 'le champ a le clavier dès le clic').toBe(true)
  expect(run.seen[0]!.w).toBeLessThan(from.width * 3)
  expect(run.seen.at(-1)!.w).toBeCloseTo(412 - 32, 0)
  expect(run.seen.filter((s) => s.w > 60 && s.w < 370).length).toBeGreaterThan(3)
  expect(run.seen.every((s) => s.text === 'none'), 'le texte ne s’étire pas').toBe(true)
  expect(run.seen[0]!.icon).toBeGreaterThan(run.seen.at(-1)!.icon + 100)
  expect(Math.max(...run.seen.map((s) => s.w))).toBeLessThan(412 - 32 + 6)
  await shot('loupe-ouverte')
  await field().fill('night')
  expect(await page.getByRole('main').getByRole('heading', { level: 1 }).isVisible()).toBe(false)
  await page.keyboard.press('Escape')
  await until(async () => await page.locator('.phone-find').count() === 0, 'champ parti')
  expect(await loupe().evaluate((e) => e === document.activeElement), 'le clavier revient sur la loupe').toBe(true)
  await page.getByRole('main').getByRole('heading', { level: 1, name: 'Discover' }).waitFor()
  await loupe().click()
  expect(await field().inputValue()).toBe('')
  // Le bouton retour d'Android la ferme aussi, sans quitter l'écran.
  expect(await page.evaluate(() => window.__jcsBack!())).toBe(true)
  await until(async () => await page.locator('.phone-find').count() === 0, 'champ parti')
  await loupe().waitFor()
  expect(await mixed('.phone-head [aria-label="Search Janitor"]'), 'à l’aller, le titre part avant le texte').toBeLessThan(.15)
  await field().fill('night')
  expect(await mixed('.phone-find [aria-label="Close the search"]'), 'au retour aussi').toBeLessThan(.15)
  expect(await page.locator('.phone-head h1').evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
})
it('ouvrir et fermer la recherche 30 fois, puis très vite : rien ne reste', async () => {
  await size('tel')
  for (let i = 0; i < 30; i++) {
    await loupe().click()
    await wait(i < 5 ? 250 : i * 7 % 90)
    await page.getByRole('button', { name: 'Close the search' }).evaluate((e) => (e as HTMLElement).click())
    await wait(i * 13 % 70)
  }
  await until(async () => await page.locator('.phone-find').count() === 0, 'champ parti')
  await wait(500)
  expect(await loupe().evaluate((e) => { const r = e.getBoundingClientRect(), i = e.querySelector('svg')!.getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - i.x - i.width / 2) < 1 && getComputedStyle(e).opacity === '1' })).toBe(true)
  await shot('loupe-fermee')
})
/** Laquelle des deux faces se voit. */
const face = (at: Locator): Promise<string> => at.locator('.swap').first().evaluate((e) => (getComputedStyle(e.firstElementChild!).visibility === 'visible' ? 'avant' : 'après'))
it('Follow devient « Following ✓ », et le cœur se remplit, sans que rien ne bouge autour', async () => {
  await size('pc')
  await choose(page.getByLabel('Show', { exact: true }), { label: 'Newest' })
  await page.locator('.bot-open').first().click()
  await page.getByRole('button', { name: 'Start RP Chat' }).waitFor()
  await wait(700)
  const heart = page.getByRole('button', { name: /^(Like|Unlike)$/ }), follow = page.getByRole('main').getByRole('button', { name: /^Follow/ }).filter({ visible: true }).first()
  const box = await heart.boundingBox()
  expect(await face(heart)).toBe('avant')
  await heart.click()
  await until(async () => await face(heart) === 'après', 'cœur plein')
  expect(await heart.boundingBox()).toEqual(box)
  await heart.click()
  await until(async () => await face(heart) === 'avant', 'cœur vide')
  await until(() => follow.isEnabled(), 'suivis lus')
  const wide = (await follow.boundingBox())!.width
  await follow.click()
  await until(async () => await follow.innerText() === 'Following', 'suivi')
  expect((await follow.boundingBox())!.width).toBe(wide)
  await shot('suivi')
  await follow.click()
  await until(async () => await follow.innerText() === 'Follow', 'plus suivi')
  await page.keyboard.press('Escape')
  await until(async () => await page.getByRole('button', { name: 'Start RP Chat' }).count() === 0, 'page partie')
})
it('la flèche devient ■ pendant la réponse, puis redevient une flèche', async () => {
  await nav('Chats').click()
  await page.locator('main li button').first().click()
  const send = page.locator('.chat-send')
  await send.waitFor()
  expect(await face(send)).toBe('avant')
  await page.getByLabel('Your message').fill('Hello there')
  await page.evaluate(() => {
    const w = window as never as { seen: string[] }, el = document.querySelector('.chat-send')!
    w.seen = []
    new MutationObserver(() => w.seen.push(`${el.getAttribute('aria-label')} ${el.querySelector('.swap')!.hasAttribute('data-on')}`)).observe(el, { attributes: true, subtree: true })
  })
  await send.click()
  await until(async () => await page.evaluate(() => (window as never as { seen: string[] }).seen.includes('Stop true')), 'Stop vu', 10_000)
  await until(async () => await send.getAttribute('aria-label') === 'Send' && await face(send) === 'avant', 'flèche revenue', 15_000)
})
it('Copy devient ✓ une seconde et demie', async () => {
  await nav('Studio').click()
  await tab('Gallery').click()
  const copy = page.getByRole('button', { name: 'Copy profile_bg.webp' })
  await copy.waitFor()
  await copy.scrollIntoViewIfNeeded()
  await copy.click()
  await until(async () => await face(copy) === 'après', '✓')
  const from = Date.now()
  await until(async () => await face(copy) === 'avant', 'Copy revenu')
  expect(Date.now() - from).toBeGreaterThan(1000)
  expect(Date.now() - from).toBeLessThan(2000)
})
it('Light et Off : la pilule est à sa place tout de suite', async () => {
  for (const level of ['light', 'off']) {
    await pace(level)
    await nav('Discover').click()
    await tab('Explore').click()
    await wait(300)
    const steps = await watch(tab('Liked'), TABS)
    expect(new Set(steps.slice(2).map((s) => Math.round(s.x))).size, level).toBe(1)
    expect(steps.every((s) => s.slide === 0), level).toBe(true)
    await size('tel')
    await loupe().or(page.getByRole('main').getByRole('button', { name: 'Search Liked' })).first().click()
    await wait(80)
    expect(await page.locator('.phone-find-frame').evaluate((e) => e.getBoundingClientRect().width), level).toBeCloseTo(380, 0)
    await page.keyboard.press('Escape')
    await until(async () => await page.locator('.phone-find').count() === 0, 'champ parti')
    await size('pc')
  }
  await pace('full')
})
it('film', async () => {
  for (const where of ['pc', 'tel'] as const) {
    // Une conversation ouverte cache le menu du téléphone.
    await size('pc')
    await nav('Discover').click()
    await size(where)
    await tab('Explore').click()
    await wait(600)
    await film(`etape-3-${where}`, async () => {
      for (const name of ['Creators', 'Liked', 'Explore']) { await tab(name).click(); await wait(550) }
      for (const name of where === 'pc' ? ['Chats', 'Studio', 'Discover'] : ['Chats', 'Create', 'Discover']) { await nav(name).click(); await wait(600) }
      if (where === 'tel') {
        await loupe().click()
        await wait(600)
        await page.keyboard.type('night', { delay: 60 })
        await wait(400)
        await page.getByRole('button', { name: 'Close the search' }).click()
        await wait(700)
      }
      await page.locator('.bot-open').first().click()
      await page.getByRole('button', { name: 'Start RP Chat' }).waitFor()
      await wait(900)
      for (const button of [page.getByRole('button', { name: /^(Like|Unlike)$/ }), page.getByRole('main').getByRole('button', { name: /^Follow/ }).filter({ visible: true }).first()]) {
        await button.click(); await wait(700)
        await button.click(); await wait(500)
      }
      await page.keyboard.press('Escape')
      await wait(800)
      await nav('Chats').click()
      await wait(400)
      await page.locator('main li button').first().click()
      await page.getByLabel('Your message').fill('Hello there')
      await wait(500)
      await page.locator('.chat-send').click()
      await wait(2500)
    })
    if (where === 'tel') await page.evaluate(() => window.__jcsBack!())
  }
}, 90_000)
