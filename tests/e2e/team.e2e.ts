/** Un bot à deux : deux vraies apps, chacune avec ses données et son écran, reliées par un relais local. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright-core'
import type { Bot, BotImage, FirstMessage, Team } from '../../src/shared/types'
import { bots, call, clipboard, data, filesUnder, freePort, launch, leaks, page as mine, palPath, pick, quit, ROOT, second, settings, signIn, start, stop, until, wait, writes, type Second } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (page: Page, name: string): Promise<void> => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await wait(500)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}
const PICTURE = join(ROOT, 'src-tauri/icons/icon.png')
let pal: Second
let id = ''
let copy = ''
let code = ''
let link = ''
/** Le relais tourne dans mon app : lui aussi repart quand je la rouvre. */
let relay = ''
const team = async (of: { call: typeof call } = { call }): Promise<Team | undefined> => (await of.call<Team[]>('team', 'list'))[0]
const value = (page: Page, field: string): Promise<string> => page.locator(`#${field}`).inputValue()
/** La bio s'écrit dans un cadre. */
const bio = (page: Page): Locator => page.frameLocator('iframe#bio').getByRole('textbox', { name: 'Bio' })
const both = async (field: string, wanted: string): Promise<void> => {
  await until(async () => await value(mine, field) === wanted && await value(pal.page, field) === wanted, `${field} pareil des deux côtés`).catch(async (e: unknown) => { throw new Error(`${String(e)}\nmoi : ${await value(mine, field)}\nami : ${await value(pal.page, field)}\nattendu : ${wanted}`) })
}
/** Tape à la fin d'un champ, comme au clavier. */
const typeAt = async (page: Page, field: string, text: string, key = 'Control+End'): Promise<void> => {
  await page.locator(`#${field}`).focus()
  await page.keyboard.press(key)
  await page.keyboard.type(text, { delay: 25 })
}

beforeAll(async () => {
  relay = String(await freePort())
  // JCS_PUBLIC_RELAY=1 : par les vrais relais d'Internet, comme entre deux maisons. Seul ce faux bot y passe, chiffré.
  if (!process.env.JCS_PUBLIC_RELAY) Object.assign(settings, { JCS_RELAY_PORT: relay, JCS_RELAY: `http://127.0.0.1:${relay}` })
  await start(true)
  delete settings.JCS_RELAY_PORT
  await signIn()
  pal = await second('ami')
  await pal.call('settings', 'set', { manualUsername: 'Robin' })
}, 180_000)
afterAll(async () => {
  await pal?.quit()
  await stop()
})

it('une relecture en arrière-plan n’efface pas ce que j’écris au même moment', async () => {
  const solo = await call<Bot>('bots', 'create', 'Solo')
  await mine.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await mine.getByRole('button', { name: 'Solo' }).first().click()
  const messages = mine.locator('#messages textarea')
  await messages.first().waitFor()
  const before = await messages.count()
  // La lecture traîne une demi-seconde : j'ai le temps d'écrire pendant qu'elle revient avec l'ancien texte.
  await mine.evaluate(() => {
    const g = window as never as { bridge: { invoke(...a: unknown[]): Promise<unknown> }; __emit(name: string, payload: unknown): void }
    const { invoke } = g.bridge
    g.bridge.invoke = async (...a) => { const out = await invoke(...a); if (a[0] === 'messages' && a[1] === 'list') await new Promise((done) => setTimeout(done, 500)); return out }
    g.__emit('changed', ['bots'])
  })
  await wait(150)
  await mine.getByRole('button', { name: 'Add a message' }).click()
  await typeAt(mine, 'title', '!')
  await wait(3000)
  expect(await messages.count()).toBe(before + 1)
  expect(await value(mine, 'title')).toBe('Solo!')
  expect(await call<FirstMessage[]>('messages', 'list', solo.id)).toHaveLength(before + 1)
  await mine.reload()
  await call('bots', 'remove', solo.id)
}, 40_000)

it('j’invite : un clic, et le lien est copié', async () => {
  const bot = await call<Bot>('bots', 'create', 'Mika')
  id = bot.id
  await call('bots', 'update', id, { title: 'Mika of the pier', personalityRaw: 'She runs the last bar on the pier.', tags: ['Female'], bio: { ...bot.bio, manualHtml: '<p>Neon.</p>' } })
  // Une image publique et une perso : la seconde ne doit jamais partir.
  await pick([PICTURE])
  await call('images', 'import', id, 'avatar')
  await call('images', 'import', id, 'perso')
  await mine.evaluate(() => undefined)
  await mine.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await mine.getByRole('button', { name: 'Mika of the pier' }).first().click()
  await mine.getByRole('button', { name: 'Invite a friend' }).click()
  await mine.getByRole('dialog').getByText('Work on this together').waitFor()
  link = (await team())!.link!
  code = link.split('#')[1]!
  expect(code).toMatch(/^[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/)
  await until(async () => await clipboard() === link, 'lien copié')
  await until(async () => (await team())!.status === 'online', 'relié au relais')
  await shot(mine, 'team-1-invite')
  // Le code est au trousseau, jamais en clair sur le disque.
  expect(leaks(data, code)).toEqual([])
  await mine.keyboard.press('Escape')
})

it('un mauvais code ne donne rien', async () => {
  const bad = code.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))
  await expect(pal.call('team', 'join', 'hello')).rejects.toThrow('isn’t an invitation')
  await expect(pal.call('team', 'join', bad)).rejects.toThrow('Nobody answers')
}, 60_000)

it('l’ami colle le lien et arrive sur la fiche', async () => {
  // Première ouverture : il n'a pas besoin d'un compte pour aider.
  await pal.page.getByRole('button', { name: 'Work offline' }).click()
  await pal.page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await pal.page.getByRole('button', { name: 'Join a friend' }).click()
  await shot(pal.page, 'team-2-join')
  await pal.page.getByLabel('Invite link').fill(link)
  await pal.page.locator('#title').waitFor({ timeout: 40_000 })
  copy = (await pal.call<Bot[]>('bots', 'list'))[0]!.id
  expect(await value(pal.page, 'title')).toBe('Mika of the pier')
  await bio(pal.page).getByText('Neon.').waitFor()
  await expect.poll(() => value(pal.page, 'personality')).toBe('She runs the last bar on the pier.')
  // De quoi revenir en arrière.
  expect((await call<{ note: string }[]>('bots', 'versions', id)).map((v) => v.note)).toContain('Before Robin joined')
})

it('chacun voit l’avatar Janitor de l’autre', async () => {
  const there = pal.page.getByRole('button', { name: /^Working together: Anon_test, Robin/ })
  await there.waitFor()
  const src = await there.getByRole('img', { name: 'Anon_test' }).getAttribute('src')
  // L'image elle-même : l'app de l'ami n'ouvre aucune adresse que je lui donne.
  expect(src).toMatch(/^data:image\/webp;base64,/)
  expect(await there.getByRole('img', { name: 'Anon_test' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(96)
  await mine.getByRole('button', { name: /^Working together: Anon_test, Robin/ }).waitFor()
  await pal.page.locator('#personality').focus()
  await mine.getByText('Robin is here').waitFor()
  await mine.locator('#scenario').focus()
  await pal.page.getByText('Anon_test is here').waitFor()
  await shot(pal.page, 'team-3-friend')
  await mine.locator('#personality').scrollIntoViewIfNeeded()
  await shot(mine, 'team-4-owner')
})

it('à deux dans le même champ, en même temps : rien ne se perd et le curseur reste', async () => {
  await Promise.all([typeAt(mine, 'personality', 'Every night, ', 'Control+Home'), typeAt(pal.page, 'personality', ' She hums old songs.')])
  await both('personality', 'Every night, She runs the last bar on the pier. She hums old songs.')
  // Mon curseur est resté après ma dernière lettre, celui de l'ami aussi.
  expect(await mine.locator('#personality').evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe('Every night, '.length)
  expect(await pal.page.locator('#personality').evaluate((e: HTMLTextAreaElement) => e.value.length - e.selectionStart)).toBe(0)
  await Promise.all([typeAt(mine, 'title', '!'), typeAt(pal.page, 'scenario', 'Rain on the windows.')])
  await both('title', 'Mika of the pier!')
  await both('scenario', 'Rain on the windows.')
})

it('à deux dans la bio : chacun voit l’autre écrire, sans perdre sa place', async () => {
  await bio(pal.page).click()
  await mine.getByText('Robin is here').waitFor()
  await bio(mine).click()
  await pal.page.keyboard.press('Control+Home')
  await mine.keyboard.press('Control+End')
  await Promise.all([pal.page.keyboard.type('Pink ', { delay: 40 }), mine.keyboard.type(' Smoke.', { delay: 40 })])
  await until(async () => await bio(mine).innerText() === 'Pink Neon. Smoke.' && await bio(pal.page).innerText() === 'Pink Neon. Smoke.', 'bio pareille des deux côtés')
    .catch(async (e: unknown) => { throw new Error(`${String(e)}\nmoi : ${await bio(mine).innerHTML()}\nami : ${await bio(pal.page).innerHTML()}`) })
  await pal.page.keyboard.type('and blue ')
  await until(async () => (await call<Bot>('bots', 'get', id)).bio.manualHtml === '<p>Pink and blue Neon. Smoke.</p>', 'curseur de l’ami resté à sa place')
})

it('messages, tags et images voyagent dans les deux sens', async () => {
  await pal.page.getByRole('button', { name: 'Add a message' }).click()
  const rows = (): Promise<FirstMessage[]> => call<FirstMessage[]>('messages', 'list', id)
  await until(async () => (await rows()).length === 2, 'message ajouté par l’ami')
  await typeAt(pal.page, `msg-${(await rows())[1]!.id}`, 'Second door.')
  await until(async () => (await rows())[1]!.content === 'Second door.', 'message écrit par l’ami')
  expect((await rows()).filter((m) => m.isSelected)).toHaveLength(1)
  await Promise.all([call('bots', 'update', id, { tags: ['Female', 'OC'] }), pal.call('bots', 'update', copy, { customTags: ['bartender'] })])
  await until(async () => { const b = await pal.call<Bot>('bots', 'get', copy); return b.tags.join() === 'Female,OC' && (await call<Bot>('bots', 'get', id)).customTags.join() === 'bartender' }, 'tags des deux côtés')

  const theirs = (): Promise<BotImage[]> => pal.call<BotImage[]>('images', 'list', copy)
  await until(async () => (await theirs()).length === 1, 'mon avatar chez l’ami')
  expect((await theirs())[0]!.slot).toBe('avatar')
  await pal.ask('pick', { paths: [palPath(PICTURE)] })
  await pal.call('images', 'import', copy, 'gallery')
  await until(async () => (await call<BotImage[]>('images', 'list', id)).some((i) => i.slot === 'gallery'), 'son image chez moi')
  await wait(800)
  expect(await theirs()).toHaveLength(2)
  // Le perso reste chez moi.
  expect((await call<BotImage[]>('images', 'list', id)).filter((i) => i.isPrivate)).toHaveLength(1)
  expect(filesUnder(pal.dir).filter((f) => f.includes('perso'))).toEqual([])
})

it('l’ami ne peut ni publier, ni inviter, ni effacer mes images', async () => {
  expect(await pal.page.getByText('Only @Anon_test can publish').isVisible()).toBe(true)
  expect(await pal.page.getByRole('button', { name: 'Publish', exact: true }).count()).toBe(0)
  const before = writes().length
  await expect(pal.call('write', 'prepare', { kind: 'fields', botId: copy, fields: ['title'] })).rejects.toThrow('Only @Anon_test can publish')
  await expect(pal.call('team', 'share', 'bot', copy)).rejects.toThrow('Only @Anon_test can invite')
  const theirs = await pal.call<BotImage[]>('images', 'list', copy)
  await expect(pal.call('images', 'remove', theirs[0]!.id)).rejects.toThrow('can delete')
  expect(writes()).toHaveLength(before)
  // Rien de mon compte n'est arrivé chez lui.
  for (const secret of ['cookie-de-session-de-test', 'moi@exemple.test', code]) expect(leaks(pal.dir, secret)).toEqual([])
})

it('ce que chacun écrit pendant une coupure se retrouve ensuite', async () => {
  await quit()
  await until(async () => (await team(pal))!.status !== 'online', 'coupure vue par l’ami', 40_000)
  await typeAt(pal.page, 'personality', ' She never sleeps.')
  await wait(1200)
  if (settings.JCS_RELAY) settings.JCS_RELAY_PORT = relay
  await launch(data, true)
  await call('bots', 'update', id, { personalityRaw: 'Tonight, She runs the last bar on the pier. She hums old songs.' })
  await until(async () => (await team(pal))!.status === 'online', 'relié de nouveau', 100_000)
  await until(async () => (await call<Bot>('bots', 'get', id)).personalityRaw === 'Tonight, She runs the last bar on the pier. She hums old songs. She never sleeps.', 'les deux textes réunis').catch(async (e: unknown) => { throw new Error(`${String(e)} : ${(await call<Bot>('bots', 'get', id)).personalityRaw}`) })
  await expect.poll(() => value(pal.page, 'personality')).toBe('Tonight, She runs the last bar on the pier. She hums old songs. She never sleeps.')
}, 180_000)

it('je supprime une image : elle s’en va aussi chez l’ami', async () => {
  const gallery = (await call<BotImage[]>('images', 'list', id)).find((i) => i.slot === 'gallery')!
  await call('images', 'remove', gallery.id)
  await until(async () => (await pal.call<BotImage[]>('images', 'list', copy)).length === 1, 'image retirée chez l’ami')
})

it('j’arrête : le code ne marche plus, chacun garde sa copie', async () => {
  await mine.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await mine.getByRole('button', { name: 'Mika of the pier!' }).first().click()
  await mine.getByRole('button', { name: /^Working together/ }).click()
  await mine.getByRole('button', { name: 'Stop sharing' }).click()
  await mine.getByRole('button', { name: 'Invite a friend' }).waitFor()
  await until(async () => (await team(pal))?.status === 'ended', 'fin vue par l’ami')
  await shot(pal.page, 'team-5-ended')
  expect((await pal.call<Bot[]>('bots', 'list')).map((b) => b.title)).toEqual(['Mika of the pier!'])
  // Sa copie n'est pas une fiche à lui : elle ne se publie pas, même après.
  await expect(pal.call('write', 'prepare', { kind: 'fields', botId: copy, fields: ['title'] })).rejects.toThrow('Only @Anon_test can publish')
  await pal.call('bots', 'remove', copy)
  expect(await pal.call('team', 'list')).toEqual([])
  await expect(pal.call('team', 'join', code)).rejects.toThrow()
  expect((await bots()).some((b) => b.id === id)).toBe(true)
}, 90_000)
