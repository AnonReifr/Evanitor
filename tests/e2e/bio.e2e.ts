/** L'éditeur de bio de la fiche : la barre, le code, les images, et ce qui part vraiment sur Janitor. */
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FrameLocator, Locator } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, BotImage, PendingWrite } from '../../src/shared/types'
import { FOLDER } from './fakeJanitor'
import { call, choices, choose, clickSave, fake, formReady, page, pick, ROOT, signIn, start, stop, until, wait, work } from './harness'

const PERSO = '99999999-9999-4999-8999-999999999999'
let id = ''
const shot = async (name: string): Promise<void> => { if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, `bio-${name}.png`) }) }
const bar = (): Locator => page.getByRole('toolbar', { name: 'Bio' })
const tool = (name: string): Locator => bar().getByRole('button', { name, exact: true })
const frame = (): FrameLocator => page.frameLocator('iframe#bio')
const box = (): Locator => frame().getByRole('textbox', { name: 'Bio' })
const stored = async (): Promise<string | null> => (await call<Bot>('bots', 'get', id)).bio.manualHtml
const becomes = (test: (html: string) => boolean, label: string): Promise<void> => until(async () => test(await stored() ?? ''), label)
const pressed = (name: string): Promise<string | null> => tool(name).getAttribute('aria-pressed')
/** Choisit un mot, comme avec un double clic. */
const mark = (word: string): Promise<void> => box().evaluate((root, w) => {
  const texts = root.ownerDocument.createTreeWalker(root, 4)
  while (texts.nextNode()) {
    const at = (texts.currentNode as Text).data.indexOf(w)
    if (at < 0) continue
    const range = root.ownerDocument.createRange()
    range.setStart(texts.currentNode, at)
    range.setEnd(texts.currentNode, at + w.length)
    ;(root as HTMLElement).focus()
    const selection = root.ownerDocument.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return
  }
  throw new Error(`« ${w} » absent`)
}, word)
const open = async (title: string): Promise<void> => {
  await page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await page.getByRole('button', { name: title }).first().click()
  await box().waitFor()
}
const make = async (title: string, bio: Partial<Bot['bio']> = {}): Promise<Bot> => {
  const bot = await call<Bot>('bots', 'create', title)
  id = bot.id
  await call('bots', 'update', id, { title, personalityRaw: 'A 28 year old pilot.', tags: ['Female'], bio: { ...bot.bio, ...bio } })
  // La liste de l'écran suit.
  await page.evaluate(() => (window as never as { __emit(n: string, p: unknown): void }).__emit('changed', ['bots']))
  return bot
}

beforeAll(async () => { await start(true); await signIn() }, 180_000)
afterAll(stop)

it('la fiche n’a ni blocs ni avis de style', async () => {
  await make('Plain words')
  await open('Plain words')
  await page.locator('#messages textarea').first().fill('*I push you against the wall. {{user}} nods. {{char}}')
  await wait(800)
  const text = await page.locator('main').innerText()
  for (const gone of ['Second-person', 'First-person', 'asterisks', 'Macro', 'Blocks', 'goal 13', 'Tip:']) expect(text).not.toContain(gone)
  expect(await page.getByLabel('Warning').count()).toBe(0)
  expect(await page.getByText('Write the bio with').count()).toBe(0)
  await box().waitFor()
  await shot('empty')
})

it('écrit comme sur Janitor : style, titre, couleur, alignement', async () => {
  await box().click()
  await page.keyboard.type('The Night Ferry')
  await choose(page.getByRole('combobox', { name: 'Text style' }), 'h2')
  await becomes((h) => h === '<h2>The Night Ferry</h2>', 'titre')
  // Le curseur est revenu dans le texte tout seul.
  await wait(200)
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await choose(page.getByRole('combobox', { name: 'Text style' }), 'p')
  await wait(200)
  await page.keyboard.type('She waits for you in the rain.')
  await mark('waits')
  await tool('Bold').click()
  await becomes((h) => /<(b|strong)>waits<\/(b|strong)>/.test(h), 'gras')
  expect(await pressed('Bold')).toBe('true')
  await mark('rain')
  await tool('Italic').click()
  await tool('Underline').click()
  await becomes((h) => /<i><u>rain|<u><i>rain/.test(h), 'italique souligné')
  await mark('you')
  await tool('Text colour').click()
  await page.getByRole('button', { name: 'Text colour #ff8a7a' }).click()
  await becomes((h) => /color: rgb\(255, 138, 122\);?">you</.test(h), 'couleur')
  await mark('She')
  await tool('Highlight').click()
  await page.getByRole('button', { name: 'Highlight #7a5a1e' }).click()
  await becomes((h) => /background-color: rgb\(122, 90, 30\);?">She</.test(h), 'surligné')
  await mark('Night')
  await tool('Align centre').click()
  await becomes((h) => /<h2 style="text-align: center;?">/.test(h), 'centré')
  expect(await pressed('Align centre')).toBe('true')
  await shot('written')
  await mark('you')
  await tool('Text colour').click()
  await page.getByRole('button', { name: 'No colour' }).click()
  await becomes((h) => !h.includes('255, 138, 122') && !h.includes('1, 2, 3') && h.includes('for you in'), 'couleur retirée')
  expect(await stored()).toContain('122, 90, 30')
})

it('lien : ajouté, changé, retiré', async () => {
  await mark('rain')
  await tool('Link').click()
  await page.getByLabel('Link address').fill('example.org/ferry')
  await page.keyboard.press('Enter')
  await becomes((h) => h.includes('href="https://example.org/ferry"'), 'lien')
  await mark('rain')
  await tool('Link').click()
  expect(await page.getByLabel('Link address').inputValue()).toBe('https://example.org/ferry')
  await page.getByRole('button', { name: 'Remove the link' }).click()
  await becomes((h) => !h.includes('href') && h.includes('rain'), 'lien retiré')
})

it('HTML : le code de la même bio, à écrire à la main', async () => {
  // Laisse l'enregistrement finir.
  await wait(900)
  const before = await stored()
  await tool('Show the HTML').click()
  const code = page.locator('textarea#bio')
  expect(await code.inputValue()).toBe(before)
  expect(await tool('Bold').isDisabled()).toBe(true)
  await shot('html')
  const mine = '<p>One</p><div style="background:url(\'data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27/%3E\');padding:4px">Two <script>alert(1)</script><iframe src="https://example.org/x"></iframe></div>'
  await code.fill(mine)
  await becomes((h) => h === mine, 'code gardé')
  await tool('Show the HTML').click()
  await box().waitFor()
  // Regarder ne change rien.
  await wait(900)
  expect(await stored()).toBe(mine)
  // Ce qui ne s'affiche pas ici est gardé tel quel quand j'écris à côté.
  await mark('One')
  await page.keyboard.type('First')
  await becomes((h) => h === mine.replace('One', 'First'), 'le reste intact')
})

it('coller du code le pose en forme, coller du texte reste du texte', async () => {
  const paste = (text: string): Promise<void> => box().evaluate((root, t) => {
    const data = new DataTransfer()
    data.setData('text/plain', t)
    root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
  await tool('Show the HTML').click()
  await page.locator('textarea#bio').fill('')
  await tool('Show the HTML').click()
  await box().click()
  await paste('a < b & c')
  await becomes((h) => h === '<p>a &lt; b &amp; c</p>', 'texte')
  await box().click()
  await page.keyboard.press('Control+a')
  await paste('<h3>Rules</h3><p onclick="x()">Be <b>kind</b>.</p>')
  await becomes((h) => h.includes('<h3>Rules</h3>') && h.includes('<b>kind</b>') && !h.includes('onclick'), 'code')
})

it('une ancienne bio en blocs s’affiche entière et ne change qu’à la première lettre', async () => {
  const bot = await make('Old blocks', { theme: 'manga', manualHtml: null, blocks: [{ id: 'a', type: 'text', title: 'About', body: 'She keeps the light.' }] })
  expect(bot.title).toBe('Old blocks')
  copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), join(work, 'top.png'))
  await pick([join(work, 'top.png')])
  await call('images', 'import', id, 'top')
  await open('Old blocks')
  await frame().getByText('She keeps the light.').waitFor()
  await until(() => box().evaluate((root) => { const i = root.querySelector('img'); return Boolean(i?.complete && i.naturalWidth > 0) }), 'image du disque affichée')
  await wait(900)
  expect(await stored()).toBeNull()
  await shot('blocks')
  await mark('light')
  await page.keyboard.type('lamp')
  const [image] = await call<BotImage[]>('images', 'list', id)
  await becomes((h) => h.includes('She keeps the lamp.') && h.includes(`src="jcs:${image!.id}"`) && !h.includes('jcs://') && !h.includes('jcs.localhost'), 'convertie, image gardée par son numéro')
})

it('image : seulement celles de ma Galerie, le dossier du personnage d’abord, jamais « perso »', async () => {
  fake.folders.push({ id: PERSO, name: 'Perso', parent_id: null })
  fake.files.push({ id: 'f9', name: 'secret.png', url: 'https://ella.janitorai.com/media-approved/SECRET.webp', folder_id: PERSO })
  for (const folder of [FOLDER, PERSO, '']) await call('sync', 'folder', folder)
  await make('Lighthouse', { manualHtml: '<p>Boarding.</p>' })
  await open('Lighthouse')
  await box().click()
  await page.keyboard.press('Control+End')
  await tool('Image').click()
  const inserts = page.getByRole('button', { name: /^Insert / })
  await until(async () => (await inserts.allInnerTexts()).length === 1 && await inserts.first().getAttribute('aria-label') === 'Insert top-1.png', 'dossier du personnage')
  for (const gone of ['Choose a file', 'Add']) expect(await page.getByRole('button', { name: gone, exact: true }).count()).toBe(0)
  expect(await page.getByLabel('Image address').count()).toBe(0)
  await wait(400)
  await shot('image')
  const folders = page.getByRole('combobox', { name: 'Folder' })
  expect((await choices(folders)).some((n) => /perso/i.test(n))).toBe(false)
  await choose(folders, { label: 'All my images' })
  await until(async () => await inserts.count() === 2, 'toute la Galerie')
  expect(await page.getByRole('button', { name: 'Insert secret.png' }).count()).toBe(0)
  await shot('image-tout')
  await page.getByRole('button', { name: 'Insert profile_bg.webp' }).click()
  await becomes((h) => h.includes('<img src="https://ella.janitorai.com/media-approved/BG.webp">'), 'adresse dans la bio')
})

it('une image de l’ordinateur déjà dans la bio part avec elle, et son adresse la remplace', async () => {
  await make('Ferry girl', { manualHtml: '<p>Boarding.</p>' })
  copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), join(work, 'ferry.png'))
  await pick([join(work, 'ferry.png')])
  await call('images', 'import', id, 'avatar')
  await call('images', 'import', id, 'gallery')
  const gallery = async (): Promise<BotImage | undefined> => (await call<BotImage[]>('images', 'list', id)).find((i) => i.slot === 'gallery')
  const image = (await gallery())!
  await call('bots', 'update', id, { bio: { ...(await call<Bot>('bots', 'get', id)).bio, manualHtml: `<p>Boarding.</p><p><img src="jcs:${image.id}"></p>` } })
  await open('Ferry girl')
  await becomes((h) => h.includes(`<img src="jcs:${image.id}">`), 'image dans la bio')
  await until(() => box().evaluate((root) => { const i = root.querySelector('img'); return Boolean(i?.complete && i.naturalWidth > 0) }), 'image visible')

  const messages = await call<{ id: string }[]>('messages', 'list', id)
  await call('messages', 'save', messages.map((m) => ({ ...m, content: '*She waves.* "Hi."', isSelected: true })))
  fake.hits = []
  const publish = await call<PendingWrite>('write', 'prepare', { kind: 'save', botId: id })
  expect(publish.diffs.find((d) => d.field === 'images')?.after).toBe(image.file)
  await call('write', 'commit', publish.token)
  await formReady('Ferry girl')
  await clickSave()
  await until(async () => (await call<Bot>('bots', 'get', id)).janitorId !== null, 'publié', 40_000)
  const url = (await gallery())!.mediaUrl
  expect(url).toMatch(/^https:/)
  const online = fake.characters.find((c) => c.name === 'Ferry girl')!
  expect(online.description).toContain(`<img src="${url}">`)
  expect(online.description).not.toContain('jcs:')
  await becomes((h) => h.includes(`<img src="${url}">`) && !h.includes('jcs:'), 'adresse gardée ici aussi')
}, 90_000)

it('un changement venu d’ailleurs s’affiche sans déplacer mon curseur', async () => {
  const bot = await make('From afar', { manualHtml: '<p>Hello there</p>' })
  await open('From afar')
  await box().click()
  await page.keyboard.press('Control+End')
  await wait(700)
  await call('bots', 'update', id, { bio: { ...bot.bio, manualHtml: '<p>Oh! Hello there</p>' } })
  await page.evaluate(() => (window as never as { __emit(n: string, p: unknown): void }).__emit('changed', ['bots']))
  await frame().getByText('Oh! Hello there').waitFor()
  await page.keyboard.type(', you')
  await becomes((h) => h === '<p>Oh! Hello there, you</p>', 'suite au bon endroit')
})
