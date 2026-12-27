/** Les cartes de bots : même hauteur, images alignées, un thème par tag. */
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { THEMES } from '../../src/components/cardThemes'
import { choose, fake, page, signIn, start, stop, until, wait } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }
const LONG = 'You Made a Bet With the Whole Football Team That You Could Make the Coldest Girl on Campus Fall for You Before the End of the Summer, and She Just Found Out Now'
const TEXT = '<p style="color:red"><img src="https://ella.janitorai.com/x.webp">She runs the night desk<br>and remembers every guest &amp; every lie.</p><p>Tonight you signed the book with a name that isn’t yours, and she has all night to ask about it.</p>'
const bot = (name: string, tags: string[], more: object = {}): Record<string, unknown> => ({ name, custom_tags: tags, tags: [], description: TEXT, avatar: `d-400x600-${name.length}.png`, ...more })
const THEMED: [string, string][] = [['christmas', '#Christmas'], ['winter', 'holidays2025'], ['spring', 'SpringFever'], ['valentine', 'thevalentine'], ['beach', 'redditevent'], ['matrix', '2025'], ['halloween', 'kinktober']]
const card = (title: string) => page.locator('article.bot-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const discover = async (): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  await page.getByRole('tab', { name: 'Explore' }).click()
  await choose(page.getByLabel('Show', { exact: true }), { label: 'Newest' })
  await card('No Theme At All').waitFor()
}

/** Attend les images à l'écran et la fin des messages, pour des captures complètes. */
const pictures = async (): Promise<void> => {
  await until(() => page.locator('.bot-card img').evaluateAll((all) => (all as HTMLImageElement[]).every((i) => i.getBoundingClientRect().top > innerHeight || (i.complete && i.naturalWidth > 0))), 'images affichées', 8000).catch(async (e: Error) => { throw new Error(`${e.message} : ${JSON.stringify(await page.locator('.bot-card img').evaluateAll((all) => (all as HTMLImageElement[]).slice(0, 4).map((i) => [i.src, i.complete, i.naturalWidth])))} ${fake.hits.filter((h) => h.path.includes('avatars/d-')).length} demandes`) })
  await until(async () => await page.locator('[data-sonner-toast]').count() === 0, 'messages partis', 20_000)
}

beforeAll(async () => {
  await start()
  fake.catalog = [
    bot('Wrong Chat', ['angst']), bot(LONG, ['romance']), bot('Square Picture', [], { avatar: 'd-500x500-4.png' }), bot('Wide Picture', [], { avatar: 'd-800x400-5.png', total_tokens: 12_345, stats: { chat: 988, message: 2_199 } }),
    bot('Nothing Written', [], { description: '' }), bot('Long Pseudonym', [], { creator_name: 'the_one_and_only_creator_with_the_longest_name_ever_seen' }),
    ...THEMED.map(([id, tag]) => bot(`Theme ${id}`, ['oc', tag])),
    bot('Christmas With Music On', ['xmas', 'musicmania2'], { soundcloud_track_id: '293' }), bot('Music Tag Without Track', ['musicmania2']), bot('No Theme At All', ['slowburn']),
    bot('First Tag Wins', ['halloween', 'christmas']), bot('Not The Whole Tag', ['holidays20255', 'my2025'])
  ]
  await signIn()
  await page.setViewportSize({ width: 1827, height: 995 })
  await discover()
}, 180_000)
afterAll(stop)

it('montre le même nombre que la carte de Janitor : les messages, sans arrondir au-dessus', async () => {
  const count = page.locator('article.bot-card').filter({ hasText: 'Wide Picture' }).locator('.bot-chats')
  expect(await count.innerText()).toMatch(/^2\.1k/)
  expect(await count.getAttribute('title')).toBe('988 chats, 2,199 messages')
})

it('garde la même hauteur et aligne les images, quoi que contienne le bot', async () => {
  const measure = (): Promise<{ row: number; height: number; image: string; head: number; foot: number }[]> => page.locator('article.bot-card').evaluateAll((all) => all.map((el) => {
    const r = (q: string): DOMRect => el.querySelector(q)!.getBoundingClientRect()
    const box = el.getBoundingClientRect(), img = r('.bot-img')
    return { row: Math.round(box.top), height: Math.round(box.height * 10) / 10, image: `${Math.round(img.top)}-${Math.round(img.bottom)}`, head: r('.bot-head').height, foot: r('.bot-foot').height }
  }))
  await pictures()
  await shot('cartes-1827x995')
  for (const [width, height] of [[1827, 995], [390, 844]] as const) {
    await page.setViewportSize({ width, height })
    // Du PC au téléphone, les cartes sont neuves : posé plus tôt, ce style se perd et une carte hors de l'écran garde sa taille estimée (430 px).
    await wait(400)
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.bot-card').forEach((c) => { c.style.contentVisibility = 'visible' }))
    const cards = await measure()
    expect(cards.length).toBe(18)
    expect(new Set(cards.map((c) => c.height)).size, `hauteurs à ${width} px`).toBe(1)
    expect(new Set(cards.map((c) => `${c.head} ${c.foot}`)), 'titre et pied').toEqual(new Set(['50 36']))
    for (const row of new Set(cards.map((c) => c.row))) expect(new Set(cards.filter((c) => c.row === row).map((c) => c.image)).size, `images alignées à ${width} px`).toBe(1)
  }
  expect(await page.locator('.bot-tokens').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)), 'tokens entiers').toEqual([])
  await pictures()
  await shot('cartes-390x844')
  await page.setViewportSize({ width: 1827, height: 995 })
  // Du téléphone au PC, tout l'écran se redessine : ses cartes sont neuves.
  await wait(400)
  await pictures()
})

it('n’affiche que du texte simple, et le titre entier au survol', async () => {
  expect(await card('Wrong Chat').locator('.bot-desc').innerText()).toMatch(/^She runs the night desk and remembers every guest & every lie\. Tonight/)
  expect(await card('Nothing Written').locator('.bot-desc').innerText()).toBe('')
  expect(await card(LONG).locator('.bot-head').getAttribute('title')).toBe(LONG)
  // Hors de l'écran, une carte n'est pas dessinée : elle n'a pas de hauteur à mesurer.
  await card(LONG).scrollIntoViewIfNeeded()
  await wait(200)
  expect(await card(LONG).locator('.bot-name').evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBe(32)
})

it('choisit le thème du premier tag entier, et ajoute ♪ seulement avec une piste', async () => {
  const theme = (title: string): Promise<string | null> => card(title).getAttribute('data-theme')
  expect(THEMED.map(([id]) => id)).toEqual(THEMES.map((t) => t.id))
  for (const [id] of THEMED) expect(await theme(`Theme ${id}`)).toBe(id)
  expect(await theme('No Theme At All')).toBeNull()
  expect(await theme('Not The Whole Tag')).toBeNull()
  expect(await theme('First Tag Wins')).toBe('halloween')
  expect(await theme('Christmas With Music On')).toBe('christmas')
  expect(await card('Christmas With Music On').locator('.bot-music').count()).toBe(1)
  expect(await card('Music Tag Without Track').locator('.bot-music').count()).toBe(0)
})

it('fait clignoter les guirlandes à l’écran seulement, et pas si je ne veux pas d’animation', async () => {
  /** Vrai si la première guirlande change d'image pendant deux battements. */
  const blinks = async (): Promise<boolean> => {
    const seen = new Set<string>()
    for (let i = 0; i < 9; i++) { seen.add(await page.locator('.bot-lights').first().evaluate((l) => l.className)); await wait(400) }
    return seen.size > 1
  }
  await card('Theme christmas').scrollIntoViewIfNeeded()
  expect(await blinks(), 'à l’écran').toBe(true)
  await page.setViewportSize({ width: 390, height: 500 })
  await page.locator('main .overflow-y-auto, main .phone-page').first().evaluate((e) => { e.scrollTop = 0 })
  await wait(300)
  expect(await blinks(), 'hors de l’écran').toBe(false)
  await page.setViewportSize({ width: 1827, height: 995 })
  // Du téléphone au PC, la liste se redessine : les cartes d'avant disparaissent.
  await wait(400)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await card('Theme christmas').scrollIntoViewIfNeeded()
  await wait(300)
  expect(await blinks(), 'sans animation').toBe(false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
})

it('ouvre le bot, son créateur ou le menu selon l’endroit du clic', async () => {
  const first = card('Wrong Chat')
  expect(await first.locator('.bot-more').evaluate((e) => getComputedStyle(e).opacity)).toBe('0')
  await first.locator('.bot-img').hover({ force: true })
  await until(() => first.locator('.bot-more').evaluate((e) => getComputedStyle(e).opacity === '1'), '⋯ visible au survol')
  await page.getByRole('button', { name: 'Actions for Wrong Chat' }).click()
  await page.getByRole('menuitem', { name: 'Start RP Chat' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem', { name: 'Start RP Chat' }).waitFor({ state: 'detached' })
  await card('No Theme At All').waitFor()
  const box = (await first.locator('.bot-desc').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.getByRole('heading', { level: 1, name: /Trending Girl|Wrong Chat|Not My Bot/ }).waitFor()
  await discover()
  await card('Wrong Chat').getByRole('link').click()
  await page.getByRole('button', { name: /Follow/ }).first().waitFor()
  // La grille reste en dessous, cachée.
  await until(async () => await page.locator('article.bot-card:visible').count() < 18, 'page du créateur seule')
  await discover()
})

it('laisse voir une rangée entière, la suivante et tout le menu ; la fenêtre ne défile pas', async () => {
  for (const [width, height] of [[1827, 995], [390, 844], [1520, 840]] as const) {
    await page.setViewportSize({ width, height })
    await wait(300)
    await page.locator('main .overflow-y-auto, main .phone-page').first().evaluate((e) => { e.scrollTop = 0 })
    const seen = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Main menu"]')!, first = document.querySelector('.bot-card')!.getBoundingClientRect(), main = document.querySelector('main')!.getBoundingClientRect()
      const search = nav.querySelector('button')!.getBoundingClientRect()
      window.scrollTo(0, 200)
      document.querySelector('#root')!.scrollTop = 200
      const after = nav.getBoundingClientRect()
      return { menu: after.top >= 0 && after.bottom <= innerHeight && search.top >= after.top, moved: scrollY + document.querySelector('#root')!.scrollTop, next: first.bottom + 14 < main.bottom }
    })
    expect(seen, `${width}×${height}`).toEqual({ menu: true, moved: 0, next: true })
  }
  await page.setViewportSize({ width: 1827, height: 995 })
  // Un clic ne laisse pas de contour corail ; le clavier, si.
  const outline = (): Promise<string> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).evaluate((e) => getComputedStyle(e).outlineStyle === 'none' ? 'aucun' : getComputedStyle(e).outlineColor)
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Discover' }).click()
  expect(await outline()).toMatch(/, 0\)$|aucun/)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  expect(await outline()).not.toMatch(/, 0\)$|aucun/)
})

it('charge la musique seulement sur la page du bot, sans la lancer', async () => {
  expect(await page.locator('iframe').count()).toBe(0)
  fake.stranger = { ...fake.stranger, soundcloud_track_id: '293' } as typeof fake.stranger
  await choose(page.getByLabel('Show', { exact: true }), { label: 'Trending, last 24h' })
  await page.getByRole('button', { name: /^The Trending Girl/ }).click()
  const player = page.locator('iframe[title="Music, on SoundCloud"]')
  await player.waitFor()
  expect(await player.count()).toBe(1)
  expect(await player.getAttribute('src')).toMatch(/^https:\/\/w\.soundcloud\.com\/player\/\?url=https%3A%2F%2Fapi\.soundcloud\.com%2Ftracks%2F293&auto_play=false/)
})
