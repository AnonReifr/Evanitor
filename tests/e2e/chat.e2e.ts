/** L'écran de chat vu d'un téléphone : le texte d'abord, une ligne d'en-tête, une case d'écriture basse. */
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flaws } from './doigt'
import { choose, call, clipboard, fake, page, signIn, start, stop, until, wait } from './harness'

vi.hoisted(() => { process.env.JCS_PHONE = '1' })
const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }
const button = (name: string): Locator => page.getByRole('button', { name, exact: true }).first()
const nav = (): Locator => page.getByRole('navigation', { name: 'Main menu' })
const box = (): Locator => page.getByLabel('Your message')
const messages = (): Locator => page.locator('ol[aria-label="Messages"] > li')
const back = (): Promise<boolean> => page.evaluate(() => window.__jcsBack!())
const open = async (): Promise<void> => {
  if (await box().count()) await back()
  await page.getByRole('button', { name: /^The Trending Girl/ }).click()
  await box().waitFor()
  await until(async () => await messages().count() > 0, 'messages')
}
/** Appui long d'un vrai doigt. */
const hold = async (target: Locator): Promise<void> => {
  const { x, y, width } = (await target.boundingBox())!
  const touch = await page.context().newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + Math.min(40, width / 2), y: y + 8 }] })
  await wait(700)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.getByRole('dialog').waitFor({ timeout: 5000 }).catch(async (e: Error) => { await shot('echec-appui'); throw e })
}
const measure = (): Promise<{ head: number; composer: number; share: number; wide: string[]; gap: number; under: number }> => page.evaluate(() => {
  const rect = (q: string): DOMRect => document.querySelector(q)!.getBoundingClientRect()
  const list = document.querySelector('.chat-list')!
  const wide = [...document.querySelectorAll<HTMLElement>('.chat, .chat *')].filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && getComputedStyle(el).position !== 'absolute' && (r.right > innerWidth + 0.5 || r.left < -0.5)
  }).map((el) => `${el.tagName}.${el.className}`)
  if (list.scrollWidth > list.clientWidth) wide.push(`liste ${list.scrollWidth} > ${list.clientWidth}`)
  if (document.documentElement.scrollWidth > innerWidth) wide.push('page')
  const last = [...document.querySelectorAll('.msg')].at(-1)!.getBoundingClientRect()
  return { head: rect('.chat-head').height, composer: rect('.composer').height, share: rect('.chat-list').height / innerHeight, wide, gap: innerHeight - rect('.composer').bottom, under: last.bottom - rect('.chat-list').bottom }
})
const history = (count: number): void => {
  const chat = fake.chats[0]!
  chat.messages = Array.from({ length: count }, (_, n) => ({ id: 9000 + n, chat_id: chat.id, is_bot: n % 2 === 0, is_main: true, created_at: `2026-12-20T10:${String(n).padStart(2, '0')}:00Z`, message: n % 2 === 0
    ? `*She leans on the counter, watching the rain slide down the window, and turns her cup around twice before she looks up.* "You came back, ${n}."\n\n*Her smile takes a moment to arrive.* "Sit down. It is not going to stop tonight."`
    : `"I said I would." I hang my coat, ${n}.` })) as never
}

beforeAll(async () => {
  await start()
  page.setDefaultTimeout(8000)
  await signIn()
  history(9)
  // Le message de fin d'analyse passerait devant ce que je touche.
  await until(async () => await page.locator('[data-sonner-toast]').count() === 0, 'aucun message', 20_000)
  await nav().getByRole('button', { name: 'Chats' }).click()
}, 150_000)
afterAll(stop)
beforeEach(() => page.setViewportSize({ width: 412, height: 915 }))

describe('l’écran', () => {
  it.each([[360, 780], [412, 915]])('%i×%i : en-tête de 56 px, saisie de 104 px au plus, 70 pour cent pour les messages, rien ne dépasse', async (width, height) => {
    await page.setViewportSize({ width, height })
    await open()
    await wait(300)
    const seen = await measure()
    expect(seen.head).toBe(56)
    expect(seen.composer).toBeLessThanOrEqual(104)
    expect(seen.share).toBeGreaterThanOrEqual(0.7)
    expect(seen.wide).toEqual([])
    expect(await nav().isVisible()).toBe(false)
    expect(await page.locator('.composer').evaluate((el) => getComputedStyle(el).borderRadius)).toBe('20px')
    console.log(`${width}×${height} : messages ${(seen.share * 100).toFixed(1)} %, saisie ${seen.composer} px`)
    await shot(`apres-ferme-${width}`)
  })
  it.each([[360, 440], [412, 560]])('clavier ouvert, %i×%i : la case reste au-dessus et le dernier message visible', async (width, height) => {
    await page.setViewportSize({ width, height: height + 340 })
    await open()
    await box().click()
    await page.setViewportSize({ width, height })
    await wait(300)
    const seen = await measure()
    expect(seen.gap).toBeGreaterThanOrEqual(8)
    expect(seen.gap).toBeLessThanOrEqual(12)
    expect(seen.under).toBeLessThanOrEqual(0)
    expect(seen.wide).toEqual([])
    await shot(`apres-ouvert-${width}`)
  })
  it('un message très long, un mot de 200 lettres et un nom sans fin ne font rien défiler sur le côté', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    await open()
    fake.nickname = 'Princess Anastasia Wilhelmina of the Seven Northern Lighthouses and All Their Keepers'
    history(5)
    fake.chats[0]!.messages.at(-1)!.message = `${'A'.repeat(200)}\n\n${'*The tide comes in, slow and grey.* "Stay." '.repeat(120)}`
    await back()
    await open()
    await until(async () => (await page.locator('.chat-bot').innerText()).includes('Princess'), 'nouveau nom')
    await wait(300)
    expect((await measure()).wide).toEqual([])
    await page.locator('.chat-list').evaluate((el) => { el.scrollTop = 0 })
    await wait(200)
    await shot('apres-long')
    await box().fill('A line\n'.repeat(20))
    expect(await box().evaluate((el) => el.clientHeight)).toBe(144)
    const seen = await measure()
    expect(seen.wide).toEqual([])
    await box().fill('')
    expect((await measure()).composer).toBeLessThanOrEqual(104)
    fake.nickname = 'Mira'
    history(9)
    await back()
    await open()
  })
  it('pas de bulle : le texte part de la marge, sous l’avatar, sur toute la largeur', async () => {
    await open()
    const li = messages().last()
    // Mesurés ensemble : la conversation peut encore défiler jusqu'en bas.
    const [text, face] = await li.evaluate((el) => ['.msg-text', '.msg-head span'].map((q) => { const r = el.querySelector(q)!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width } })) as [DOMRect, DOMRect]
    const screen = 412
    expect(text.x).toBe(16)
    expect(text.width).toBe(screen - 32)
    expect(face.width).toBe(36)
    expect(text.y).toBeGreaterThanOrEqual(face.y + 36)
    const css = (q: string): Promise<string[]> => li.locator(q).first().evaluate((el) => { const s = getComputedStyle(el); return [s.color, s.fontSize, s.lineHeight, s.fontStyle] })
    expect(await css('em')).toEqual(['rgb(184, 181, 198)', '16px', '25.6px', 'italic'])
    expect((await css('.msg-text p > span'))[0]).toBe('rgb(255, 255, 255)')
    expect(await li.locator('.msg-text p').first().evaluate((el) => getComputedStyle(el).marginBottom)).toBe('14px')
  })
})

describe('les actions', () => {
  it('un appui long ouvre Copy, Edit et Delete ; la case d’édition garde le clavier', async () => {
    await open()
    await hold(messages().last().locator('.msg-text p').last())
    expect(await page.getByRole('dialog').getByRole('button').allInnerTexts()).toEqual(['Copy', 'Edit', 'Delete'])
    await wait(300)
    await shot('apres-appui-long')
    await page.getByRole('dialog').getByRole('button', { name: 'Copy' }).click()
    await until(async () => (await clipboard()).includes('You came back, 8'), 'texte copié')
    await hold(messages().last().locator('.msg-text p').last())
    await page.getByRole('dialog').getByRole('button', { name: 'Edit' }).click()
    const edit = page.getByLabel('Edit the message')
    await edit.waitFor()
    await wait(600)
    expect(await edit.evaluate((el) => el === document.activeElement)).toBe(true)
    await edit.press('Escape')
  })
  it('seul le dernier message du bot porte ‹ ›, Regenerate et Continue', async () => {
    await open()
    expect(await button('Regenerate').count()).toBe(1)
    fake.replies = ['*She laughs.* "Second."']
    await button('Regenerate').click()
    await page.getByText('2/2').waitFor()
    await button('Previous version').click()
    await page.getByText('1/2').waitFor()
    await wait(300)
    expect((await measure()).wide).toEqual([])
    await shot('apres-versions')
  })
  it('« ⋯ » ouvre un panneau du bas avec les conversations, la mémoire et la suppression', async () => {
    await open()
    await button('Chat actions').click()
    const sheet = page.getByRole('dialog')
    expect((await sheet.getByRole('button').allInnerTexts()).map((t) => t.split('\n')[0])).toEqual(['New chat', 'Conversations', 'Memory', 'Chat settings', 'Open on Janitor', 'Delete chat'])
    await wait(300)
    const at = (await sheet.boundingBox())!
    expect([at.x, at.width, Math.round(at.y + at.height)]).toEqual([0, 412, 915])
    await shot('apres-panneau')
    await sheet.getByRole('button', { name: 'Conversations' }).click()
    await page.getByRole('heading', { name: 'Conversations' }).waitFor()
    expect(await back(), 'retour ferme le panneau').toBe(true)
    await until(async () => await sheet.count() === 0, 'panneau fermé')
    expect(await box().count()).toBe(1)
  })
  it('« Chat settings » ouvre un panneau du bas à trois onglets, et Memory y écrit un résumé', async () => {
    await open()
    await button('Chat actions').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Chat settings' }).click()
    const sheet = page.getByRole('dialog', { name: 'Chat panel' })
    await sheet.getByRole('button', { name: /^Prefill/ }).click()
    for (const tab of ['Settings', 'Customize', 'Memory']) {
      await sheet.getByRole('tab', { name: tab }).click()
      await wait(400)
      expect(await flaws(), tab).toEqual([])
      await shot(`panneau-telephone-${tab}`)
    }
    fake.replies = ['They watched the rain together.']
    await sheet.getByRole('button', { name: /^Auto summary/ }).click()
    await until(async () => await page.locator('#chat-memory').inputValue() === 'They watched the rain together.' && fake.chats[0]!.summary === 'They watched the rain together.', 'résumé enregistré')
    expect(await back()).toBe(true)
    await until(async () => await sheet.count() === 0, 'panneau fermé')
    expect(await box().count()).toBe(1)
  })
  it('la photo s’ouvre dans une petite fenêtre, qui grandit à deux doigts ; le nom ouvre sa description', async () => {
    await open()
    await button('Show the picture of Mira').click()
    const picture = page.getByRole('dialog', { name: 'Picture of Mira' })
    await picture.waitFor()
    await wait(500)
    expect(await flaws()).toEqual([])
    await shot('photo-telephone')
    const before = (await picture.boundingBox())!
    const touch = await page.context().newCDPSession(page)
    const mid = { x: before.x + before.width / 2, y: before.y + before.height / 2 }
    const two = (d: number): { x: number; y: number; id: number }[] => [{ x: mid.x, y: mid.y - d, id: 0 }, { x: mid.x, y: mid.y + d, id: 1 }]
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(40) })
    for (const d of [45, 50, 55, 60]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(d) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await until(async () => (await picture.boundingBox())!.width > before.width * 1.2, 'image agrandie')
    const after = (await picture.boundingBox())!
    expect(after.x >= 0 && after.x + after.width <= 412).toBe(true)
    // Le bouton retour ferme l'image, pas la conversation.
    expect(await back()).toBe(true)
    await until(async () => await picture.count() === 0, 'image fermée')
    await button('About Mira').click()
    await page.frameLocator('iframe[title="Character bio"]').getByText('A slow burn.').waitFor()
    await wait(400)
    expect(await flaws()).toEqual([])
    await shot('nom-telephone')
    expect(await back()).toBe(true)
    expect(await box().count()).toBe(1)
  })
  it('le modèle se change depuis l’en-tête', async () => {
    await open()
    await choose(page.getByLabel('Model', { exact: true }), { label: 'Janitor’s model' })
    expect(await page.locator('.chat-model').innerText()).toContain('Janitor’s model')
    await choose(page.getByLabel('Model', { exact: true }), { label: 'My Mimo' })
  })
})

describe('écrire', () => {
  it('la flèche est grise à vide et corail dès que j’écris ; Entrée va à la ligne', async () => {
    await open()
    const colour = (): Promise<string> => button('Send').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(await button('Send').isDisabled()).toBe(true)
    await box().click()
    await page.keyboard.type('One')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Two')
    expect(await box().inputValue()).toBe('One\nTwo')
    await until(async () => await colour() === 'rgb(242, 100, 90)', 'flèche corail')
    const { width, height } = (await button('Send').boundingBox())!
    expect([width, height]).toEqual([48, 48])
  })
  it('le brouillon attend mon retour, même si l’app a redémarré', async () => {
    await box().fill('Not finished')
    await back()
    await open()
    expect(await box().inputValue()).toBe('Not finished')
    await page.reload()
    await nav().getByRole('button', { name: 'Chats' }).click()
    await open()
    expect(await box().inputValue()).toBe('Not finished')
  })
  it('un envoi raté garde mon texte et propose Retry', async () => {
    await open()
    await box().fill('Are you still there?')
    fake.force = { status: 500 }
    await button('Send').click()
    await page.getByRole('alert').getByText(/^Not sent/).waitFor().catch(async (e: Error) => { await shot('echec-envoi'); fake.force = null; throw e })
    expect(await box().inputValue()).toBe('Are you still there?')
    await wait(200)
    await shot('apres-erreur')
    fake.force = null
    fake.replies = ['"Always."']
    await button('Retry').click()
    await page.getByText('Always.').waitFor()
    await until(async () => await box().inputValue() === '', 'case vidée')
    expect(await page.getByRole('alert').count()).toBe(0)
    await back()
    await open()
    expect(await box().inputValue()).toBe('')
  })
  it('une réponse ratée s’affiche sous mon message, et Retry la redemande', async () => {
    await open()
    fake.refuse = { status: 500, body: { message: 'Model overloaded' } }
    await box().fill('Tell me more.')
    await button('Send').click()
    await page.getByRole('alert').waitFor()
    expect(await messages().last().innerText()).toContain('Tell me more.')
    fake.refuse = null
    fake.replies = ['"Gladly."']
    await button('Retry').click()
    await page.getByText('Gladly.').waitFor()
  })
  it('la réponse défile seule, sauf si je suis remonté ; « ↓ » me ramène en bas', async () => {
    await open()
    const list = page.locator('.chat-list')
    const rest = (): Promise<number> => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
    expect(await button('Go to the last message').count()).toBe(0)
    fake.pace = 25
    fake.replies = [Array.from({ length: 160 }, (_, i) => `*Line* ${i}.\n\n`).join('')]
    await box().fill('A long story.')
    await button('Send').click()
    await button('Stop').waitFor()
    await page.getByText(/^Line 25\./).waitFor()
    expect(await rest()).toBeLessThan(80)
    await list.evaluate((el) => { el.scrollTop -= 500 })
    await button('Go to the last message').waitFor()
    const top = await list.evaluate((el) => el.scrollTop)
    await wait(800)
    expect(await list.evaluate((el) => el.scrollTop)).toBe(top)
    await shot('apres-remonte')
    await button('Go to the last message').click()
    await until(async () => await rest() < 80, 'revenu en bas')
    await until(async () => await button('Stop').count() === 0, 'réponse finie', 30_000)
    fake.pace = 5
  })
})

describe('le menu', () => {
  it('retour ramène à Chats, où le menu du bas réapparaît, puis à ce qui précédait', async () => {
    await open()
    expect(await back()).toBe(true)
    expect(await nav().isVisible()).toBe(true)
    await page.getByLabel('Search your chats').waitFor()
    await shot('apres-liste')
    await open()
    await button('Back to your chats').click()
    expect(await nav().isVisible()).toBe(true)
    await back()
    expect(await box().count(), 'une conversation fermée ne revient pas').toBe(0)
    while (await back());
  })
  it('« Create » ouvre tout de suite ses onglets, sans menu', async () => {
    expect((await nav().getByRole('button').allInnerTexts()).map((t) => t.trim()).filter(Boolean)).toEqual(['Discover', 'Chats', 'Create'])
    await nav().getByRole('button', { name: 'Create' }).click()
    expect(await page.getByRole('menuitem').count()).toBe(0)
    expect(await page.getByRole('tab').allInnerTexts()).toEqual(['Characters', 'Lorebooks', 'Images', 'Gallery', 'PhotoCraft'])
    await page.getByRole('tab', { name: 'Lorebooks' }).click()
    expect(await nav().getByRole('button', { name: 'Create' }).getAttribute('aria-current')).toBe('page')
  })
  it('New chat et Delete sont dans le « ⋯ » de chaque conversation', async () => {
    await nav().getByRole('button', { name: 'Chats' }).click()
    await button('Actions for The Trending Girl').click()
    expect(await page.getByRole('menuitem').allInnerTexts()).toEqual(['New chat', 'Delete chat'])
    await page.keyboard.press('Escape')
    expect(await call<unknown[]>('chats', 'with', fake.chats[0]!.character_id)).toHaveLength(1)
  })
})
