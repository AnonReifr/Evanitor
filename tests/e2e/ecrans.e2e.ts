/** Chaque page vue d'un téléphone de 360×780 : rien ne déborde, un seul défilement, l'en-tête sur une ligne. */
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { bigText, flaws } from './doigt'
import { fake, page, signIn, start, stop, wait } from './harness'

vi.hoisted(() => { process.env.JCS_PHONE = '1' })
const SHOTS = process.env.JCS_SHOTS
const LONG = 'Your Extremely Long-Winded Childhood Friend Who Never Ever Stops Explaining Everything Twice'

beforeAll(async () => {
  await start()
  fake.characters[1]!.name = LONG
  fake.folders.push({ id: '99999999-9999-4999-8999-000000009999', name: `${LONG} (pictures)`, parent_id: null })
  for (let n = 1; n <= 50; n++) fake.folders.push({ id: `99999999-9999-4999-8999-${String(9000 + n).padStart(12, '0')}`, name: `Sub ${n}`, parent_id: '99999999-9999-4999-8999-000000009999' })
  const review = fake.reviews[0]!, like = { is_like: true, like_count: 2, is_liked_by_user: false, replies: [] }
  const reply = (n: number): (typeof review.replies)[number] => ({ ...review.replies[0]!, id: `rc-${n}`, content: `Reply number ${n}.` })
  review.replies = [1, 2, 3, 4, 5].map(reply)
  for (const [n, content] of ['[[gif:klipy:he-so-smol]]', 'Look at this [[gif:klipy:text-and-gif]]', '[[gif:klipy:sticker:tiny-cat]]', 'So good :heart_eyes: :nothing:', 'It was here [[gif:klipy:deleted]]', `${LONG}. ${LONG}.`].entries()) fake.reviews.push({ ...review, ...like, id: `rv-x${n}`, content, created_at: `2026-12-0${n + 1}T10:00:00Z` })
  const notice = { ...fake.notices[0]!, createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString() }
  for (const [n, name] of ['Your Brother Owed A Favour', 'Your Brother Owed A Favour', LONG].entries()) fake.notices.push({ ...notice, id: `n-x${n}`, subject: '8 new favorites', body: `${name} has 8 new favorites`, data: { characterName: name } })
  await signIn()
  await page.setViewportSize({ width: 360, height: 780 })
  page.setDefaultTimeout(6000)
}, 180_000)
afterAll(stop)

const press = (name: string | RegExp): Promise<void> => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first().click()
const menu = (name: string): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name }).click()
const tab = (name: string): Promise<void> => page.getByRole('tab', { name, exact: true }).click()
const create = async (name: string): Promise<void> => { await menu('Create'); await tab(name) }
const back = (): Promise<boolean> => page.evaluate(() => window.__jcsBack!())
const settings = async (row?: string): Promise<void> => { await menu('Settings'); if (row) await press(new RegExp(`^${row}`)) }
const shut = (): Promise<unknown> => back().then(() => wait(300))

/** Chaque page : comment y aller, et comment refermer ce qu'elle a ouvert. */
const PAGES: [string, () => Promise<unknown>, (() => Promise<unknown>)?][] = [
  ['discover', () => menu('Discover')],
  ['discover-filtre', () => press('Filter and sort'), shut],
  ['creators', () => tab('Creators')],
  ['liked', () => tab('Liked')],
  ['bot', async () => { await menu('Discover'); await page.locator('main h3').first().click(); await page.getByRole('heading', { name: 'Comments' }).waitFor() }],
  ['comments', async () => { await page.getByRole('list', { name: 'Comments' }).evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.getByText('GIF unavailable').or(page.getByText('It was here')).first().scrollIntoViewIfNeeded(); await page.getByText('GIF unavailable').waitFor() }],
  ['chats', () => menu('Chats')],
  ['chat', () => page.locator('main li button').first().click(), back],
  ['personas', () => tab('Personas')],
  ['persona-new', () => press('New persona'), shut],
  ['characters', () => create('Characters')],
  ['characters-filtre', () => press('Filter and sort'), shut],
  ['characters-plus', () => press('New character'), shut],
  ['edition', async () => { await page.locator('main h3').first().click(); await page.getByLabel('Title', { exact: false }).first().waitFor() }],
  ['edition-outils', () => press('Tools'), shut],
  ['lorebooks', () => create('Lorebooks')],
  ['lorebooks-plus', () => press('Add a lorebook'), shut],
  ['lorebook', () => press('Open Harbour lore'), back],
  ['images', () => create('Images')],
  ['images-reglages', async () => { await page.getByRole('main').getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('dialog').getByLabel('Engine').waitFor() }, shut],
  ['gallery', () => create('Gallery')],
  ['gallery-filtre', () => press('Filter and sort'), shut],
  ['photocraft', () => create('PhotoCraft')],
  ['editeur', async () => { await press(/^Blank: portrait/); await press('Text') }, async () => { for (let n = 0; n < 5 && await page.getByRole('navigation', { name: 'Main menu' }).count() === 0; n++) await shut() }],
  ['notifications', async () => { await settings(); await press(/^Notifications/) }],
  ['following', async () => { await settings(); await press(/^Following/) }],
  ['settings', () => settings()],
  ...['Replies', 'Instructions', 'Chat look', 'ComfyUI', 'Online engines', 'Theme', 'General', 'Backup', 'About and updates', 'Janitor account', 'Advanced'].map((row) => [`settings-${row.toLowerCase().replaceAll(' ', '-')}`, () => settings(row)] as [string, () => Promise<unknown>]),
  ['workers', async () => { await settings('Advanced'); await page.getByRole('main').getByRole('button', { name: 'Workers' }).click() }]
]

const only = process.env.JCS_ONLY ? new RegExp(process.env.JCS_ONLY) : null
async function visit(suffix: string, check: (name: string) => Promise<string[]>): Promise<Record<string, string[]>> {
  const problems: Record<string, string[]> = {}
  for (const [name, open, close] of PAGES) {
    if (only && !only.test(name)) continue
    try {
      await open()
      await wait(600)
      const found = await check(name)
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}${suffix}.png`) })
      if (found.length) problems[name] = found
      await close?.()
    } catch (error) {
      problems[name] = [String(error).split('\n').slice(0, 3).join(' ')]
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}${suffix}-echec.png`) })
      for (let n = 0; n < 6 && await page.getByRole('dialog').count(); n++) await shut()
    }
  }
  return problems
}
const head = (name: string): Promise<string[]> => page.evaluate((name) => {
  const at = document.querySelector('main .phone-head')?.getBoundingClientRect()
  if (!at) return /editeur|chat$|lorebook$/.test(name) ? [] : ['pas d’en-tête']
  return [...(at.height > 57 ? [`en-tête de ${at.height} px`] : []), ...(at.bottom > 130 && at.top >= 0 ? [`le contenu commence à ${at.bottom} px`] : [])]
}, name)

it('chaque page tient sur 360 px, avec un seul défilement et un en-tête d’une ligne', async () => {
  expect(await visit('', async (name) => [...await flaws(), ...await head(name)])).toEqual({})
}, 170_000)

it('avec le grand texte d’Android (130 %), rien ne déborde', async () => {
  const grown = async (): Promise<string[]> => { await bigText(1.3); await wait(100); return (await flaws()).filter((f) => !f.startsWith('trop petit')) }
  // Les tailles posées pour l'essai restent sur les éléments gardés : chaque page repart d'une interface neuve.
  expect(await visit('-130', async () => { const found = await grown(); return found })).toEqual({})
}, 170_000)

it('chaque menu monte du bas, opaque, et le bouton retour le ferme sans quitter la page', async () => {
  if (only && !only.test('menus')) return
  const seen: Record<string, number> = {}
  const look = async (screen: string): Promise<void> => {
    // Un panneau ouvert couvre la page : seuls ses menus se touchent.
    const all = page.locator(`${await page.getByRole('dialog').count() ? '[role="dialog"]' : 'main'} button[role="combobox"]`)
    for (let i = 0; i < await all.count(); i++) {
      const button = all.nth(i)
      if (!await button.isVisible() || await button.isDisabled()) continue
      const label = (await button.getAttribute('aria-label'))!, before = await button.getAttribute('data-value'), title = await page.locator('main h1').first().innerText().catch(() => '')
      await button.click()
      const list = page.getByRole('listbox').last(), box = list.locator('xpath=ancestor::*[@role="dialog"][1]')
      await list.waitFor()
      await wait(350)
      const at = (await box.boundingBox())!, style = await box.evaluate((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.borderTopLeftRadius] })
      expect([label, style], `${screen} : ${label}`).toEqual([label, ['rgb(18, 20, 31)', '22px']])
      expect(at.height, `${screen} : ${label}`).toBeLessThanOrEqual(780 * 0.7 + 1)
      expect(Math.round(at.y + at.height), `${screen} : ${label}`).toBe(780)
      for (const row of await list.getByRole('option').all()) { const h = (await row.boundingBox())!.height; expect(h).toBe(48); break }
      const count = await list.getByRole('option').count()
      seen[`${screen} : ${label}`] = count
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `menu-${screen}-${label.toLowerCase().replaceAll(' ', '-')}.png`) })
      await back()
      await list.waitFor({ state: 'detached' })
      expect(await button.getAttribute('data-value')).toBe(before)
      expect(await page.locator('main h1').first().innerText().catch(() => '')).toBe(title)
    }
  }
  for (const [name, open, close] of PAGES.filter(([n]) => /^(discover-filtre|chat|personas|persona-new|characters-filtre|edition-outils|images-reglages|gallery-filtre|settings-replies|settings-chat-look|settings-instructions)$/.test(n))) {
    if (name === 'discover-filtre') await menu('Discover')
    if (name === 'chat' || name === 'personas') { await menu('Chats'); if (name === 'chat') await tab('Chats') }
    if (name === 'persona-new') await wait(100)
    if (name === 'characters-filtre') await create('Characters')
    if (name === 'edition-outils') { await create('Characters'); await page.locator('main h3').first().click() }
    if (name === 'images-reglages') await create('Images')
    if (name === 'gallery-filtre') await create('Gallery')
    await open()
    await wait(500)
    await look(name)
    await close?.()
  }
  expect(Object.values(seen).some((n) => n >= 8) && Object.values(seen).some((n) => n > 50), JSON.stringify(seen)).toBe(true)
  if (SHOTS) console.log(JSON.stringify(seen))
}, 170_000)

it('clavier ouvert : la case où j’écris reste visible', async () => {
  if (only && !only.test('clavier')) return
  const typing = async (name: string, go: () => Promise<unknown>, field: () => ReturnType<typeof page.locator>): Promise<void> => {
    await page.setViewportSize({ width: 360, height: 780 })
    await go()
    await field().click()
    // Le clavier d'Android prend environ 300 px.
    await page.setViewportSize({ width: 360, height: 480 })
    await wait(400)
    const box = (await field().boundingBox())!
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `clavier-${name}.png`) })
    expect(box.y, name).toBeGreaterThanOrEqual(0)
    expect(box.y + Math.min(box.height, 60), name).toBeLessThanOrEqual(480)
    expect((await flaws()).filter((f) => !f.startsWith('trop petit')), name).toEqual([])
  }
  await typing('comment', async () => { await menu('Discover'); await page.locator('main h3').first().click(); await page.getByRole('list', { name: 'Comments' }).getByRole('listitem').first().waitFor(); await page.getByPlaceholder('Write a comment…').scrollIntoViewIfNeeded() }, () => page.getByPlaceholder('Write a comment…'))
  await typing('chat', async () => { await menu('Chats'); await tab('Chats'); await page.locator('main li button').first().click() }, () => page.getByPlaceholder(/^Message /))
  await back()
  await typing('persona', async () => { await menu('Chats'); await tab('Personas'); await press('New persona') }, () => page.getByRole('dialog').getByLabel('Who you are'))
  await back()
  await typing('prompt', () => create('Images'), () => page.locator('#studio-prompt'))
  await typing('recherche', async () => { await create('Gallery'); await press('Search the gallery') }, () => page.getByRole('searchbox'))
  await page.setViewportSize({ width: 360, height: 780 })
}, 120_000)
