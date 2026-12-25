/** Inviter par un lien ou par Discord, et l'activité Discord. Deux vraies apps, chacune avec son faux Discord. */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, Settings, Team } from '../../src/shared/types'
import { FakeDiscord } from './fakeDiscord'
import { ask, call, clipboard, freePort, page as mine, quit, launch, data, ROOT, second, settings, signIn, start, stop, until, wait, work, type Second } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await wait(400)
  await mine.screenshot({ path: join(SHOTS, `${name}.png`) })
}
const ID = '123456789012345678'
const my = new FakeDiscord(join(work, 'session/run')), theirs = new FakeDiscord(join(work, 'session-ami/run'))
let pal: Second
let id = '', link = '', code = ''
const team = async (of: { call: typeof call } = { call }): Promise<Team | undefined> => (await of.call<Team[]>('team', 'list'))[0]
const shows = (of: FakeDiscord, details: string): Promise<void> => until(() => of.shown?.details === details, `« ${details} » sur Discord`).catch((e: unknown) => { throw new Error(`${String(e)} : ${JSON.stringify(of.shown)}`) })
const press = (name: string | RegExp): Promise<void> => mine.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first().click()

beforeAll(async () => {
  const relay = String(await freePort())
  Object.assign(settings, { JCS_RELAY_PORT: relay, JCS_RELAY: `http://127.0.0.1:${relay}`, JCS_DISCORD_ID: ID, JCS_E2E_LINKS: '1' })
  await my.open()
  await theirs.open()
  await start(true)
  delete settings.JCS_RELAY_PORT
  await signIn()
}, 180_000)
afterAll(async () => {
  await pal?.quit()
  await stop()
  my.close()
  theirs.close()
})

it('Discord dit ce que je fais, avec le bouton vers GitHub', async () => {
  await press('Characters')
  await shows(my, 'Choosing a character')
  expect(my.clientId).toBe(ID)
  expect(my.subscribed).toEqual(['ACTIVITY_JOIN'])
  expect(my.shown!.buttons).toEqual([{ label: 'Open on GitHub', url: 'https://github.com/AnonReifr/Evanitor' }])
  await press('Chats')
  await shows(my, 'Choosing a chat')
  await press(/^The Trending Girl/)
  await shows(my, 'Chatting with Mira')
  await press('Studio')
  await until(() => /^(Making|Writing|Looking|Designing)/.test(my.shown?.details ?? ''), 'Studio')
  const bot = await call<Bot>('bots', 'create', 'Mika')
  id = bot.id
  await press('Characters')
  await press('Mika')
  await shows(my, 'Creating Mika')
  expect(my.shown!.secrets).toBeUndefined()
}, 60_000)

it('changer dix fois de page n’envoie pas dix messages', async () => {
  const before = my.heard.split('SET_ACTIVITY').length
  for (let i = 0; i < 5; i++) { await press('Discover'); await wait(330); await press('Characters'); await wait(330) }
  await shows(my, 'Choosing a character')
  expect(my.heard.split('SET_ACTIVITY').length - before).toBeLessThanOrEqual(5)
  expect(my.heard).not.toContain('Anon_test')
})

it('j’invite : le lien est copié, et Discord propose une place', async () => {
  await press('Mika')
  await press('Invite a friend')
  await mine.getByRole('dialog').getByText('Work on this together').waitFor()
  link = (await team())!.link!
  expect(link).toMatch(/^https:\/\/anonreifr\.github\.io\/Evanitor\/join\/#[2-9A-Z]{4}(-[2-9A-Z]{4}){3}$/)
  code = link.split('#')[1]!
  await until(async () => await clipboard() === link, 'lien copié')
  await until(() => my.shown?.secrets?.join === code, 'place à prendre')
  expect(my.shown).toMatchObject({ details: 'Creating Mika', state: 'Waiting for a friend', party: { size: [1, 9] } })
  expect(my.shown!.buttons).toBeUndefined()
  // Le nom du groupe est public : il ne doit rien dire du code.
  expect(my.shown!.party!.id).not.toContain(code)
  await mine.getByText('Or in Discord').waitFor()
  await shot('discord-1-inviter')
  await mine.keyboard.press('Escape')
}, 60_000)

it('l’ami clique « Rejoindre » dans Discord : il arrive sur la fiche, même à sa première ouverture', async () => {
  pal = await second('ami')
  await until(() => theirs.connected && theirs.subscribed.length === 1, 'Discord de l’ami')
  await pal.page.getByRole('button', { name: 'Work offline' }).waitFor()
  theirs.join(code)
  await pal.page.locator('#title').waitFor({ timeout: 40_000 })
  expect(await pal.page.locator('#title').inputValue()).toBe('Mika')
  await until(() => my.shown?.state === 'Working together', 'à deux')
  expect(my.shown!.party!.size).toEqual([2, 9])
  // Seul le propriétaire invite : le Discord de l'ami n'a pas de place à proposer.
  await shows(theirs, 'Creating Mika')
  expect(theirs.shown!.secrets).toBeUndefined()
  expect(theirs.heard).not.toContain(code)
}, 90_000)

it('le lien ouvert dans un navigateur fait pareil, et recliquer n’ajoute pas de copie', async () => {
  const copies = async (): Promise<string[]> => (await pal.call<Bot[]>('bots', 'list')).map((b) => b.id)
  const [copy] = await copies()
  await pal.page.getByRole('button', { name: 'Characters', exact: true }).first().click()
  await pal.ask('link', { url: `evanitor://join/${code}` })
  await pal.page.locator('#title').waitFor()
  expect(await copies()).toEqual([copy])
  await pal.call('bots', 'remove', copy)
  await pal.ask('link', { url: link })
  await until(async () => (await copies()).length === 1 && (await copies())[0] !== copy, 'nouvelle copie', 40_000)
  await pal.page.locator('#title').waitFor()
  // Une adresse abîmée n'ouvre rien.
  await pal.ask('link', { url: 'evanitor://join/../../etc/passwd' })
  await wait(500)
  expect(await copies()).toHaveLength(1)
}, 90_000)

it('la page d’invitation ouvre l’app avec le bon code, et rien d’autre', async () => {
  const site = 'https://anonreifr.github.io/Evanitor/join/', html = readFileSync(join(ROOT, 'join/index.html'), 'utf8')
  const tab = await mine.context().newPage()
  const asked: string[] = []
  tab.on('request', (r) => asked.push(r.url()))
  await tab.route('https://anonreifr.github.io/**', (route) => (route.request().url().split('#')[0] === site ? route.fulfill({ body: html, contentType: 'text/html' }) : route.fulfill({ path: join(ROOT, 'resources/page/banner.webp') })))
  await tab.goto(`${site}#${code.toLowerCase()}`, { waitUntil: 'commit' })
  const open = tab.getByRole('link', { name: 'Open Evanitor' })
  await open.waitFor()
  expect(await open.getAttribute('href')).toBe(`evanitor://join/${code}`)
  expect(asked.filter((u) => u.startsWith('https://') && u.split('#')[0]!.includes(code))).toEqual([])
  if (SHOTS) await tab.screenshot({ path: join(SHOTS, 'discord-2-page.png') })
  await tab.evaluate(() => { location.hash = '#javascript:alert(1)' })
  await tab.getByRole('heading', { name: 'This invitation is incomplete' }).waitFor()
  expect(await tab.getByRole('link', { name: 'Open Evanitor' }).isVisible()).toBe(false)
  await tab.close()
}, 30_000)

it.skipIf(process.platform !== 'linux')('le système sait que ces liens ouvrent l’app', async () => {
  const file = readFileSync(join(work, 'session/data/applications/janitor-creator-studio-handler.desktop'), 'utf8')
  expect(file).toContain('x-scheme-handler/evanitor')
  expect(file).toMatch(/Exec="?.*janitor-creator-studio"? %u/)
  // Celui que Discord ouvre quand l'app est fermée.
  expect(file).toMatch(/x-scheme-handler\/discord-\d{17,20};/)
  const chosen = (): string => { try { return readFileSync(join(work, 'session/config/mimeapps.list'), 'utf8') } catch { return '' } }
  await until(() => /x-scheme-handler\/evanitor=janitor-creator-studio-handler\.desktop/.test(chosen()), 'choisie pour ces liens')
})

it('je ferme le réglage : Discord n’affiche plus rien ; je le rouvre : ça revient', async () => {
  await call('team', 'stop', id)
  await press(/^Settings/)
  await mine.locator('.settings-line', { hasText: 'General' }).click()
  const toggle = mine.getByRole('switch', { name: 'Show my activity on Discord' })
  await toggle.waitFor()
  await shows(my, 'In the menus')
  await until(() => my.shown!.buttons?.length === 1 && !my.shown!.secrets, 'plus de place à prendre')
  await shot('discord-3-reglage')
  await toggle.click()
  await until(() => !my.connected && my.shown === null, 'activité effacée')
  expect((await call<Settings>('settings', 'get')).discordActivity).toBe(false)
  // Même après un redémarrage de l'app, rien ne repart.
  my.heard = ''
  await wait(3000)
  expect(my.heard).toBe('')
  await toggle.click()
  await shows(my, 'In the menus')
}, 60_000)

it('Discord fermé puis rouvert : l’app s’y remet toute seule', async () => {
  my.close()
  await until(async () => !(await call<{ open: boolean }>('discord', 'state')).open, 'Discord fermé')
  await mine.getByText('Discord isn’t open.').waitFor()
  await my.open()
  await shows(my, 'In the menus')
}, 30_000)

it('l’app se ferme : l’activité part avec elle', async () => {
  await quit()
  await until(() => !my.connected && my.shown === null, 'activité effacée')
  await launch(data, true)
  await until(() => my.connected, 'de retour')
  expect(await ask('window')).toBeDefined()
}, 60_000)
