/** Une écriture faite au moment même où arrive celle de l'autre ne se perd pas : cent fois de suite, des deux côtés. */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, Team } from '../../src/shared/types'
import { call, freePort, second, settings, signIn, start, stop, until, type Second } from './harness'

let pal: Second
beforeAll(async () => {
  const relay = String(await freePort())
  Object.assign(settings, { JCS_RELAY_PORT: relay, JCS_RELAY: `http://127.0.0.1:${relay}` })
  // Chaque fusion traîne : une écriture a le temps de tomber au milieu.
  settings.JCS_SLOW_MERGE = '80'
  await start(true)
  delete settings.JCS_RELAY_PORT
  await signIn()
  pal = await second('ami')
}, 180_000)
afterAll(async () => { await pal?.quit(); await stop() })

it('deux écritures au même instant, cent fois', async () => {
  const { id } = await call<Bot>('bots', 'create', 'Mika')
  const { link } = await call<Team>('team', 'share', 'bot', id)
  await until(async () => (await call<Team[]>('team', 'list'))[0]!.status === 'online', 'relié au relais')
  const { id: copy } = await pal.call<{ id: string }>('team', 'join', link)
  const lost: string[] = []
  for (let n = 1; n <= 100; n++) {
    // L'une part un peu avant l'autre, d'un écart qui balaie le temps du trajet.
    const [a, b] = n % 2 ? [call('bots', 'update', id, { personalityRaw: `mine ${n}` }), new Promise((done) => setTimeout(done, n * 2)).then(() => pal.call('bots', 'update', copy, { scenario: `theirs ${n}` }))]
      : [pal.call('bots', 'update', copy, { scenario: `theirs ${n}` }), new Promise((done) => setTimeout(done, n * 2)).then(() => call('bots', 'update', id, { personalityRaw: `mine ${n}` }))]
    await Promise.all([a, b])
    const same = async (): Promise<boolean> => (await Promise.all([call<Bot>('bots', 'get', id), pal.call<Bot>('bots', 'get', copy)])).every((x) => x.personalityRaw === `mine ${n}` && x.scenario === `theirs ${n}`)
    await until(same, 'pareil', 3000).catch(() => lost.push(String(n)))
  }
  expect(lost).toEqual([])
}, 400_000)
