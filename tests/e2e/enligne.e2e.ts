/** Mise à jour depuis GitHub, et seulement de là : regardée une fois par jour, installée seulement d'un clic. */
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Bot, UpdateState } from '../../src/shared/types'
import { fakeUpdates, type FakeUpdates } from './fakeUpdates'
import { call, data, launch, page, quit, refusal, settings as env, start, stop, until, wait, work } from './harness'

const image = join(work, 'App.AppImage')
/** Une AppImage est un programme Linux : le module de Tauri refuse tout autre fichier. */
const app = (version: string): Buffer => Buffer.concat([Buffer.from(`\x7fELF nouvelle app ${version}`, 'latin1'), Buffer.alloc(2_000_000, version)])
const state = (): Promise<UpdateState> => call<UpdateState>('update', 'state')
const check = (): Promise<UpdateState> => call<UpdateState>('update', 'check')
const unchanged = (): void => expect(readFileSync(image, 'utf8')).toBe('ancienne app')
let site: FakeUpdates

beforeAll(async () => {
  writeFileSync(image, 'ancienne app')
  chmodSync(image, 0o755)
  site = await fakeUpdates()
  Object.assign(env, site.env, { APPIMAGE: image })
  await start()
  await page.getByRole('button', { name: 'Work offline' }).click()
}, 120_000)
afterAll(async () => { site.close(); await stop() })

it('GitHub injoignable : c’est dit dans Settings, et l’app continue', async () => {
  await until(async () => (await state()).look === 'failed', 'recherche ratée')
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /^About and updates/ }).click()
  await page.getByText('GitHub can’t be reached. The app works as usual; try again later.').waitFor()
  expect(await page.locator('[data-sonner-toast]').count()).toBe(0)
  expect(await page.getByText(/phone|Wi-Fi|QR/i).count()).toBe(0)
  await call('bots', 'create', 'Made offline')
  expect((await call<Bot[]>('bots', 'list')).map((b) => b.title)).toEqual(['Made offline'])
})

it('ne revient pas voir le même jour, même rouverte ; « Check for updates », si', async () => {
  const before = site.looks
  await quit()
  await launch(data)
  await page.getByRole('button', { name: 'Work offline' }).click()
  await wait(1500)
  expect(site.looks).toBe(before)
  site.publish('0.0.1', 'appimage', app('0.0.1'))
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /^About and updates/ }).click()
  await page.getByRole('button', { name: 'Check for updates' }).click()
  await page.getByText(/^Up to date\. Checked/).waitFor()
  expect(site.looks).toBe(before + 1)
})

it('refuse une version que je n’ai pas signée, abîmée, ou une ancienne déguisée', async () => {
  site.publish('98.0.0', 'appimage', app('98.0.0'), { forged: true })
  expect(await check()).toMatchObject({ look: 'failed', found: null })
  expect(await refusal('update', 'install')).toBe('APP')
  for (const how of [{ damaged: true }, { older: true }]) {
    site.publish('98.1.0', 'appimage', app('98.1.0'), how)
    expect(await check()).toMatchObject({ look: 'ok', found: { version: '98.1.0' } })
    expect(await refusal('update', 'install')).toBe('APP')
    unchanged()
  }
})

it('montre les nouveautés, ne télécharge rien, puis se met à jour d’un clic', async () => {
  site.asked.length = 0
  site.publish('99.0.0', 'appimage', app('99.0.0'), { notes: '**Faster** chats\n- New Settings page' })
  await check()
  await page.getByText('New Settings page').waitFor()
  await wait(500)
  expect(site.asked).toEqual([])
  unchanged()
  // Fermée puis rouverte, elle s'en souvient, et ne s'installe toujours pas seule.
  await quit()
  unchanged()
  await launch(data)
  await page.getByRole('button', { name: 'Work offline' }).click()
  const offer = page.locator('[data-sonner-toast]').filter({ hasText: 'Version 99.0.0 is available.' })
  await offer.getByRole('button', { name: 'What’s new' }).click()
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  await until(() => readFileSync(image).equals(app('99.0.0')), 'app remplacée')
  expect(statSync(image).mode & 0o111).toBe(0o111)
  // Mes données n'ont pas bougé.
  expect((await call<Bot[]>('bots', 'list')).map((b) => b.title)).toEqual(['Made offline'])
  expect(existsSync(join(data, 'online'))).toBe(false)
})
