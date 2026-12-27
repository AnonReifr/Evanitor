/** L'onglet Creators : ses cartes à trois largeurs, les cas tordus, Follow, les pages qui suivent et la copie gardée. */
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ids } from './fakeJanitor'
import { fake, page, signIn, start, stop, until, wait } from './harness'

const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `creators-${name}.png`) }) }
const uid = (n: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
const NAMES = ['sebasxo', 'midnight_harbor', 'lanternkeeper', 'velvetstorm', 'oh.willow', 'northpier', 'saltandsmoke', 'paperboats']
const BOTS = ['Your Brother’s Best Friend', 'The Lighthouse Keeper Lies', 'Cold Prince, Warm Hands', 'Rival Barista', 'Roommate Who Never Sleeps', 'The Night Ferry']
const LONG_NAME = 'a_very_long_creator_name_30_ch', LONG_BOT = 'She Was Supposed To Leave At Dawn '.repeat(5).slice(0, 150)
const bot = (n: number, name = BOTS[n % BOTS.length]!): object => ({ id: n === 0 ? ids[2] : uid(9000 + n), name, avatar: `d-400x600-${n}.png`, message_count: [880_400, 2_512_000, 19_300, 740][n % 4], public_chat_count: 5 })
const creator = (n: number, over: object = {}): Record<string, unknown> => ({
  id: uid(n), user_name: (n < NAMES.length ? '' : `x${n}_`) + NAMES[n % NAMES.length]!, avatar: `d-200x200-${n + 3}.png`, is_verified: n % 3 === 0, followers_count: 19_200 - n * 311, character_count: 116 - n,
  character_avatar_previews: [bot(n * 3), bot(n * 3 + 1), bot(n * 3 + 2)], ...over
})
const cards = (): Locator => page.locator('.cr-card:not([aria-hidden])')
const card = (name: string): Locator => cards().filter({ hasText: `@${name}` })
const tab = (name: string): Promise<void> => page.getByRole('tab', { name, exact: true }).click()
const asked = (): number[] => fake.hits.filter((h) => h.path.startsWith('/hampter/profiles/search')).map((h) => Number(new URL(h.path, 'https://x').searchParams.get('page')))

beforeAll(async () => {
  await start()
  fake.creators = Array.from({ length: 13 }, (_, n) => creator(n))
  // Le même créateur revient sur la page suivante : il ne s'affiche qu'une fois.
  fake.creators[6] = creator(5)
  fake.creators.splice(4, 1, creator(4, { user_name: LONG_NAME, character_avatar_previews: [bot(12, LONG_BOT), bot(13), bot(14)] }))
  fake.creators.splice(2, 1, creator(2, { avatar: null, character_count: 1, character_avatar_previews: [bot(6)] }))
  fake.creators.splice(3, 1, creator(3, { avatar: 'https://ella.janitorai.com/avatars/d-200x200-9.png?width=200' }))
  fake.creatorSize = 6
  await signIn()
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  await page.locator('main h3').first().waitFor()
}, 180_000)
afterAll(stop)

it('quatre cartes grises, puis les vraies, sans que rien ne bouge', async () => {
  fake.hits = []
  fake.slow = { on: /profiles\/search/, ms: 900 }
  await tab('Creators')
  await wait(300)
  await shot('gris')
  // La lecture passe par la file de Janitor : les cartes grises tiennent la place en attendant.
  const grey = await page.locator('.cr-card').first().boundingBox()
  expect(await page.locator('.cr-card[aria-hidden]').count()).toBe(4)
  await card('sebasxo').waitFor()
  fake.slow = null
  const real = (await cards().first().boundingBox())!
  expect([real.x, real.y, Math.round(real.width), Math.round(real.height)]).toEqual([grey!.x, grey!.y, Math.round(grey!.width), Math.round(grey!.height)])
  await page.getByText('Picked from who you follow. Updated daily.').waitFor()
  expect(await page.getByRole('tab').allInnerTexts()).toEqual(['Explore', 'Creators', 'Liked'])
})
it('dit tout d’un créateur, avec des nombres courts', async () => {
  const first = card('sebasxo')
  expect(await first.locator('.cr-meta').innerText()).toBe('19k followers · 116 bots')
  expect(await first.locator('.cr-stat').allInnerTexts()).toEqual(['880k', '2.5m', '19k'])
  expect(await first.getByLabel('Verified').count()).toBe(1)
  expect(await card('midnight_harbor').getByLabel('Verified').count()).toBe(0)
  const css = (q: string, p: string): Promise<string> => first.locator(q).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), p)
  expect([await css('.cr-ava', 'width'), await css('.cr-ava', 'border-radius'), await css('.cr-bot', 'border-radius')]).toEqual(['52px', '50%', '14px'])
})
it.each([[1520, 840, 2], [1101, 840, 2], [728, 732, 1], [360, 780, 1]])('%i×%i : %i carte(s) par ligne, trois images, rien ne dépasse', async (width, height, columns) => {
  await page.setViewportSize({ width, height })
  await wait(500)
  const seen = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.cr-card')].map((el) => el.getBoundingClientRect())
    const out = [...document.querySelectorAll<HTMLElement>('.cr-card *')].filter((el) => { const c = el.closest('.cr-card')!.getBoundingClientRect(), r = el.getBoundingClientRect(); return !el.closest('.cr-bot') && r.width > 0 && (r.right > c.right + 0.5 || r.left < c.left - 0.5) }).map((el) => el.className)
    const bots = [...document.querySelectorAll('.cr-bot')].map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) + 'x' + (r.height / r.width).toFixed(2) })
    const names = [...document.querySelectorAll<HTMLElement>('.cr-bot b')].map((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
    const main = [...document.querySelectorAll<HTMLElement>('main, main *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.closest('[role=tablist]')).map((el) => el.className)
    return { columns: new Set(all.map((r) => Math.round(r.x))).size, out, bots: [...new Set(bots)], lines: Math.max(...names), main, page: document.documentElement.scrollWidth, head: document.querySelector('.phone-head')?.getBoundingClientRect().height ?? null }
  })
  expect([seen.columns, seen.out, seen.main]).toEqual([columns, [], []])
  // Un créateur avec un seul bot garde la même taille d'image.
  expect(seen.bots.length).toBeLessThanOrEqual(2)
  expect(seen.bots.every((b) => b.endsWith('1.25')), seen.bots.join()).toBe(true)
  expect(seen.lines).toBeLessThanOrEqual(2.05)
  expect(seen.page).toBe(width)
  if (width < 700) { expect(seen.head).toBe(56); expect(await page.getByText('Updated daily').count()).toBe(0) }
  await shot(`${width}`)
})
it('les deux formes d’avatar s’affichent, et un avatar absent laisse son initiale', async () => {
  await page.setViewportSize({ width: 1520, height: 840 })
  for (const name of ['sebasxo', 'velvetstorm']) await until(() => card(name).locator('img.cr-ava').evaluate((el) => (el as HTMLImageElement).naturalWidth > 0), name)
  expect(await card('velvetstorm').locator('img.cr-ava').getAttribute('src')).toBe('https://ella.janitorai.com/avatars/d-200x200-9.png?width=200')
  expect(await card('lanternkeeper').locator('.cr-ava').innerText()).toBe('L')
  expect(await card('lanternkeeper').locator('.cr-bot').count()).toBe(1)
  expect(await card(LONG_NAME).locator('.cr-name span').evaluate((el) => (el as HTMLElement).innerText)).toBe(`@${LONG_NAME}`)
})
it('les pages suivantes arrivent en descendant, sans doublon, jusqu’à la dernière', async () => {
  for (let n = 0; n < 8; n++) { await page.mouse.move(700, 500); await page.mouse.wheel(0, 3000); await wait(400) }
  await until(async () => await cards().count() === 12, 'toutes les cartes')
  await wait(1500)
  expect(asked()).toEqual([1, 2, 3])
  const names = await cards().locator('.cr-name').allInnerTexts()
  expect(new Set(names).size).toBe(12)
})
it('Follow change tout de suite ; un refus de Janitor revient en arrière et le dit', async () => {
  const follow = card('sebasxo').locator('.cr-follow')
  fake.broken = '/hampter/following/follow'
  fake.slow = { on: /following\/follow/, ms: 900 }
  await follow.scrollIntoViewIfNeeded()
  await follow.click()
  await until(async () => await follow.innerText() === 'Following', 'suivi à l’écran', 700)
  await until(async () => await follow.innerText() === 'Follow', 'retour en arrière')
  await page.locator('[data-sonner-toast]').first().waitFor()
  expect(fake.followed.size).toBe(0)
  fake.broken = fake.slow = null
  await follow.click()
  await until(async () => fake.followed.has(uid(0)), 'suivi sur Janitor')
  expect(await follow.getAttribute('aria-pressed')).toBe('true')
  await until(async () => await follow.innerText() === 'Following', 'le mot a fini de changer')
  await page.mouse.move(5, 5)
  await wait(400)
  expect(await follow.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 138, 122)')
  await shot('suivi')
  // Il reste dans la liste, et deux clics rapides finissent sur le dernier.
  await follow.click()
  await follow.click()
  await until(async () => fake.hits.filter((h) => /following\/(un)?follow/.test(h.path)).length === 4, 'deux demandes de plus')
  await wait(500)
  expect([await follow.innerText(), fake.followed.has(uid(0))]).toEqual(['Following', true])
})
it('l’avatar et le pseudo ouvrent sa page, une image ouvre le bot', async () => {
  await card('sebasxo').getByRole('button', { name: 'Open the page of sebasxo' }).click()
  await page.getByRole('heading', { name: '@sebasxo' }).waitFor()
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  await tab('Creators')
  await card('sebasxo').locator('.cr-bot').first().click()
  await page.getByRole('button', { name: 'Start RP Chat' }).waitFor()
})
it('la liste se garde quatre heures, même app rouverte', async () => {
  const creators = async (): Promise<void> => {
    await page.reload()
    await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
    fake.hits = []
    await tab('Creators')
    await card('sebasxo').waitFor()
  }
  await creators()
  await wait(1500)
  expect(asked()).toEqual([])
  await page.evaluate(() => { const kept = JSON.parse(localStorage.getItem('jcs.discover.creators')!) as { at: number }; localStorage.setItem('jcs.discover.creators', JSON.stringify({ ...kept, at: kept.at - 5 * 3_600_000 })) })
  await creators()
  await until(() => asked().length === 1, 'relue')
})
it('sans personne à proposer, il mène à Explore', async () => {
  fake.creators = []
  await page.evaluate(() => localStorage.removeItem('jcs.discover.creators'))
  await page.reload()
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  await tab('Creators')
  await page.getByText('Follow a few creators to get suggestions.').waitFor()
  await shot('vide')
  await page.getByRole('main').getByRole('button', { name: 'Explore', exact: true }).click()
  await page.getByLabel('Search Janitor').waitFor()
})
