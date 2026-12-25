/**
 * Une vraie AppImage se remplace par la suivante, avec la vraie interface ; mes données restent. Sauté sans les deux fichiers :
 * JCS_E2E_BIN=<copie de l'ancienne, elle sera remplacée> JCS_NEW_APP=<la suivante> npx vitest run -c tests/e2e/vitest.config.ts tests/e2e/vraiemaj.e2e.ts
 * Les deux se fabriquent avec : scripts/ubuntu.sh --bundles appimage --features e2e --config '{"version":"…"}'
 * Le numéro affiché vient de Cargo.toml, pas de ce réglage : le donner deux fois, JCS_OLD_VERSION=… JCS_NEW_VERSION=…
 * L'ancienne accepte en plus ma fausse page, qui est en http : "plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Bot, UpdateState } from '../../src/shared/types'
import { fakeUpdates } from './fakeUpdates'
import { ask, call, data, launch, quit, settings as env, start, stop, until, wait } from './harness'

const OLD = process.env.JCS_E2E_BIN, NEW = process.env.JCS_NEW_APP
const inside = <T>(js: string): Promise<T> => ask('main', { js })
const press = (name: string): Promise<void> => until(() => inside<boolean>(`const b = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(name)}) && !b.disabled); b?.click(); return Boolean(b)`), name, 30_000)
const shot = (name: string): void => { if (process.env.JCS_SHOTS) execFileSync('import', ['-window', 'root', join(process.env.JCS_SHOTS, `${name}.png`)]) }
const running = (): string[] => execFileSync('sh', ['-c', `pgrep -f "[j]anitor-creator-studio" | while read p; do tr '\\0' '\\n' < /proc/$p/environ 2>/dev/null | grep -q "^APPIMAGE=${OLD}$" && echo $p; done; true`], { encoding: 'utf8' }).split('\n').filter(Boolean)

afterAll(async () => { for (const pid of running()) process.kill(Number(pid)); await stop() })

it.skipIf(!OLD || !NEW)('une vraie AppImage passe à la version suivante, et mes données restent', async () => {
  const site = await fakeUpdates(), next = readFileSync(NEW!)
  Object.assign(env, site.env)
  site.publish('99.0.0', 'appimage', next, { notes: readFileSync(join(import.meta.dirname, '../../resources/notes/0.17.0.md'), 'utf8') })
  await start(false, true)
  const before = await call<UpdateState>('update', 'state')
  await press('Work offline')
  await call('bots', 'create', 'Kept through the update')
  await call('settings', 'set', { timezone: 'Europe/Lisbon' })
  await until(async () => (await call<UpdateState>('update', 'state')).found !== null, 'trouvée', 20_000)
  await wait(600)
  shot('maj-annonce')
  await press('Settings')
  await press('About and updates')
  await wait(800)
  shot('maj-about')
  expect(site.asked).toEqual([])
  expect(readFileSync(OLD!).equals(next)).toBe(false)
  await press('Update')
  await until(() => readFileSync(OLD!).equals(next), 'AppImage remplacée', 60_000)
  // Elle s'est rouverte toute seule, depuis le nouveau fichier.
  await wait(6000)
  shot('maj-rouverte')
  expect(running().length).toBeGreaterThan(0)
  for (const pid of running()) process.kill(Number(pid))
  await quit()
  await wait(1500)
  await launch(data, false, true)
  const after = await call<UpdateState>('update', 'state')
  expect([before.version, after.version]).toEqual([process.env.JCS_OLD_VERSION, process.env.JCS_NEW_VERSION])
  expect((await call<Bot[]>('bots', 'list')).map((b) => b.title)).toEqual(['Kept through the update'])
  expect((await call<{ timezone: string }>('settings', 'get')).timezone).toBe('Europe/Lisbon')
  site.close()
}, 180_000)
