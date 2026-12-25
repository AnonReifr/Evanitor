/** Une page Janitor lente, absente ou fermée ne doit bloquer ni les requêtes, ni l'app. */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { call, data, fake, idle, launch, quit, raw, refusal, signIn, start, stop } from './harness'

const list = { page: 1, sort: 'latest', search: '' }
const seconds = async (work: () => Promise<unknown>): Promise<number> => {
  const from = Date.now()
  await work()
  return (Date.now() - from) / 1000
}
beforeAll(async () => {
  await start(true)
  await signIn()
}, 180_000)
afterAll(stop)

it('laisse passer mes clics entre deux lectures de l’analyse du compte', async () => {
  let done = false
  const analysis = call('setup', 'run').then(() => { done = true })
  await call('browse', 'bots', list)
  expect(done).toBe(false)
  await analysis
  await idle()
})
it('envoie mes requêtes sans attendre la fin du chargement de la page', async () => {
  await quit()
  fake.endless = true
  await launch(data, true)
  expect(await seconds(() => call('browse', 'bots', list))).toBeLessThan(8)
  expect(await seconds(() => call('browse', 'bots', { ...list, page: 2 }))).toBeLessThan(3)
  fake.endless = false
})
it('se remet toute seule d’une ouverture sans réseau', async () => {
  await quit()
  fake.down = true
  await launch(data, true)
  let code = ''
  expect(await seconds(async () => { code = await refusal('browse', 'bots', list) })).toBeLessThan(10)
  expect(code).toBe('NETWORK')
  fake.down = false
  expect(await seconds(() => call('browse', 'bots', list))).toBeLessThan(8)
})
it('garde la page ouverte dans l’app quand je la range, puis se déconnecte sans planter', async () => {
  const bounds = { x: 100, y: 0, width: 400, height: 300 }
  for (let i = 0; i < 4; i++) {
    await call('play', 'show', 'https://janitorai.com/', bounds)
    await call('play', 'hide')
  }
  expect(await call('play', 'state')).toMatchObject({ url: 'https://janitorai.com/' })
  await call('auth', 'logout')
  expect((await raw('auth', 'state')).ok).toBe(true)
  expect(await call('play', 'state')).toMatchObject({ url: '' })
})
