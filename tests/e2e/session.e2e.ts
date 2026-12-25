/** Les cookies du site ne grossissent pas d'une ouverture à l'autre : au-delà de 16 Ko, Janitor refuse tout (431). */
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ask, bots, call, data, fake, filesUnder, idle, inJanitor, launch, leaks, pick, quit, refusal, ROOT, start, stop, until, wait, work } from './harness'
import { TOKEN } from './fakeJanitor'

const list = { page: 1, sort: 'latest', search: '' }
/** Comme le vrai site : la session, renouvelée à chaque ouverture, tient en plusieurs cookies propres à janitorai.com. */
const session = (size: number): string => `
const json = JSON.stringify({ access_token: ${JSON.stringify(TOKEN.slice(7))}, refresh_token: 'r' + Date.now(), user: 'u'.repeat(${size}) })
const whole = 'base64-' + btoa(json).replace(/=/g, '')
for (let i = 0; i * 3180 < whole.length; i++) document.cookie = 'sb-auth-auth-token.' + i + '=' + whole.slice(i * 3180, (i + 1) * 3180) + '; path=/; max-age=34560000; samesite=lax'
document.cookie = 'theme=dark; path=/; max-age=34560000'`
const names = (): string[] => (fake.cookies.at(-1) ?? '').split('; ').map((c) => c.split('=')[0]!)
const twice = (): string[] => names().filter((n, i, all) => all.indexOf(n) !== i)
const connected = (): Promise<void> => until(async () => (await call<{ status: string }>('auth', 'state')).status === 'connected', 'connecté')

beforeAll(async () => {
  await start(true)
}, 60_000)
afterAll(stop)

it('garde un seul exemplaire de chaque cookie après plusieurs redémarrages', async () => {
  fake.onHome = session(6000)
  await call('browse', 'bots', list)
  await connected()
  await idle()
  for (let i = 0; i < 3; i++) {
    await quit()
    await launch(data, true)
    await call('browse', 'bots', list)
    await wait(1500)
    await call('browse', 'bots', { ...list, page: 2 })
    expect(twice()).toEqual([])
    expect(names()).toEqual(expect.arrayContaining(['sb-auth-auth-token.0', 'sb-auth-auth-token.2', 'theme']))
    await connected()
    await idle()
  }
  expect(fake.refused).toBe(0)
  expect(leaks(data, 'sb-auth-auth-token')).toEqual([])
}, 180_000)

/** La session gardée par la version 0.6.0 : chaque cookie y est deux fois, dont une copie périmée. */
const cookie = (header: string): Promise<unknown> => ask('cookie', { header })
it('ignore les doubles et les traceurs rangés par une ancienne version', async () => {
  await cookie(`theme=vieux; Domain=.janitorai.com; Path=/; Max-Age=1000`)
  await wait(1500)
  await call('browse', 'bots', { ...list, page: 3 })
  expect(twice()).toEqual([])
  expect(fake.cookies.at(-1)).toContain('theme=dark')
}, 60_000)

it('allège les cookies et recommence quand Janitor refuse une demande trop lourde', async () => {
  const before = fake.refused
  fake.onHome = `${session(6000)}
for (let i = 0; i < 4; i++) document.cookie = '_tracker' + i + '=' + 'z'.repeat(2500) + '; path=/; max-age=34560000'`
  await quit()
  await launch(data, true)
  await call('browse', 'bots', list)
  await call('browse', 'bots', { ...list, page: 2 })
  expect(fake.refused).toBeGreaterThan(before)
  expect(names().filter((n) => n.startsWith('_tracker'))).toEqual([])
  expect(names()).toContain('sb-auth-auth-token.2')
  await connected()
  // Les traceurs ne reviennent pas à l'ouverture suivante.
  await idle()
  fake.onHome = session(6000)
  await quit()
  await launch(data, true)
  const refused = fake.refused
  await call('browse', 'bots', list)
  await idle()
  expect(fake.refused).toBe(refused)
  expect(names().filter((n) => n.startsWith('_tracker'))).toEqual([])
}, 180_000)

it('répare aussi une réponse de chat refusée', async () => {
  const before = fake.refused
  await inJanitor(() => { for (let i = 0; i < 4; i++) document.cookie = `_tracker${i}=${'z'.repeat(2500)}; path=/; max-age=34560000` })
  fake.replies = ['*She waves.* "Hi."']
  // Seule la réponse au fil de l'eau est refusée : les autres lectures ne la réparent pas à sa place.
  fake.limited = /^\/generateAlpha/
  const chat = await call<{ messages: { text: string }[] }>('chats', 'send', '1', 'Hello', { personaId: null, model: 'janitor' })
  fake.limited = /^\/(hampter|generateAlpha)/
  expect(JSON.stringify(chat)).toContain('She waves.')
  expect(fake.refused).toBeGreaterThan(before)
  expect(names().filter((n) => n.startsWith('_tracker'))).toEqual([])
}, 60_000)

it('le dit une seule fois quand la session elle-même est trop lourde', async () => {
  fake.headerLimit = 4000
  const from = fake.refused
  expect(await refusal('browse', 'bots', { ...list, page: 4 })).toBe('SESSION')
  expect(fake.refused - from).toBeLessThanOrEqual(3)
  expect((await call<{ status: string }>('auth', 'state')).status).toBe('connected')
  fake.headerLimit = 16_384
  await call('browse', 'bots', { ...list, page: 5 })
}, 60_000)

it('après la reprise de l’ancienne version, les images se rangent dans le dossier de l’app', async () => {
  await quit()
  const fresh = join(work, 'reprise')
  process.env.JCS_IMPORT_DIR = data
  await launch(fresh, true)
  delete process.env.JCS_IMPORT_DIR
  expect((await call<{ storageDir: string }>('settings', 'get')).storageDir).toBe(fresh)
  const [bot] = await bots()
  copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), join(work, 'mine.png'))
  await pick([join(work, 'mine.png')])
  expect(await call('images', 'import', bot!.id, 'gallery')).toBe(1)
  expect(filesUnder(join(fresh, 'bots')).some((f) => f.endsWith('.webp'))).toBe(true)
}, 60_000)
