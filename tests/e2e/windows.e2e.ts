/**
 * Ce qui change sous Windows, essayé avec le vrai programme Windows sous Wine : chemins, coffre DPAPI, sauvegarde, Corbeille.
 * À lancer avec JCS_E2E_PAL=windows. Ses fenêtres (WebView2) ne sont pas essayées ici.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Bot, BotImage, SecretStatus, StudioPage, UpdateState } from '../../src/shared/types'
import { fakeUpdates, type FakeUpdates } from './fakeUpdates'
import { alone, filesUnder, leaks, palPath, ROOT, second, settings as env, start, stop, until, WINDOWS_PAL, work, zipList, type Second } from './harness'
import { fakeComfy, type FakeComfy } from './fakeComfy.mjs'

describe.skipIf(!WINDOWS_PAL)('Windows', () => {
  let pc: Second, comfy: FakeComfy, site: FakeUpdates, exe = '', old = '', id = '', zip = ''
  const here = (path: string): string => path.replace(/^Z:/i, '').replaceAll('\\', '/')
  beforeAll(async () => {
    const out = join(work, 'out')
    mkdirSync(out, { recursive: true })
    comfy = fakeComfy(out)
    const port = await comfy.listen()
    await start(true)
    site = await fakeUpdates()
    Object.assign(env, site.env)
    exe = alone('session-pc')
    old = exe.replace(/\.exe$/, '.old.exe')
    writeFileSync(old, 'app d’avant')
    pc = await second('pc')
    await pc.call('settings', 'set', { comfyUrl: `http://127.0.0.1:${port}` })
    await pc.page.getByRole('button', { name: 'Work offline' }).click()
  }, 120_000)
  afterAll(async () => {
    await pc?.quit()
    await comfy?.die()
    site?.close()
    await stop()
  })

  it('range un bot et ses images, même avec un nom que Windows réserve', async () => {
    for (const name of ['Zoé: "night" / bar?', 'Con']) {
      const bot = await pc.call<Bot>('bots', 'create', name)
      id = bot.id
      await pc.ask('pick', { paths: [palPath(join(ROOT, 'src-tauri/icons/icon.png'))] })
      await pc.call('images', 'import', id, 'avatar')
      const [image] = await pc.call<BotImage[]>('images', 'list', id)
      expect(filesUnder(join(pc.dir, 'bots')).some((f) => basename(f) === image!.file)).toBe(true)
    }
    expect(filesUnder(pc.dir).some((f) => /\/con\//i.test(f))).toBe(false)
    // L'interface affiche l'image, servie par l'app. Importée sans elle, elle se voit au prochain chargement.
    await pc.page.reload()
    await pc.page.getByRole('button', { name: 'Characters', exact: true }).first().click()
    await until(() => pc.page.locator('main img').evaluateAll((list) => list.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length >= 2), 'images affichées')
  }, 60_000)

  it('dit ce que Windows fait, et cache ce qu’il ne fait pas', async () => {
    expect((await pc.call<{ platform: string }>('app', 'info')).platform).toBe('windows')
    expect(await pc.call('update', 'state')).toMatchObject({ found: null, how: 'install', progress: null })
    await expect(pc.call('update', 'install')).rejects.toThrow('already the latest')
  })

  it('une image de ComfyUI arrive, puis va à la Corbeille', async () => {
    await pc.page.getByRole('button', { name: 'Studio', exact: true }).first().click()
    await pc.page.getByRole('tab', { name: 'Create', exact: true }).click()
    await pc.page.locator('#studio-prompt').fill('old harbour, lantern')
    await pc.page.getByRole('button', { name: 'Generate', exact: true }).click()
    const items = async () => (await pc.call<StudioPage>('studio', 'images', {})).groups.flatMap((g) => g.items)
    await until(async () => (await items()).length > 0, 'image arrivée', 30_000)
    const made = (): string[] => filesUnder(join(pc.dir, 'studio')).filter((f) => f.endsWith('.png'))
    const before = made().length
    expect(before).toBeGreaterThan(0)
    await pc.call('studio', 'remove', (await items())[0]!.id)
    expect(made()).toHaveLength(before - 1)
  }, 60_000)

  it('garde une clé au coffre, illisible sur le disque, et la retrouve', async () => {
    await pc.call('settings', 'setSecret', 'pixaiKey', 'sk-cle-de-test-windows')
    expect((await pc.call<SecretStatus>('settings', 'secretStatus')).pixaiKey).toBe('chiffré')
    expect(leaks(pc.dir, 'sk-cle-de-test-windows')).toEqual([])
    expect(filesUnder(join(pc.dir, 'vault'))).toHaveLength(1)
    expect((await pc.call<{ canSave: boolean; backend: string }>('auth', 'credentialStatus'))).toMatchObject({ canSave: true, backend: 'windows-dpapi' })
  })

  it('sauvegarde, puis revient à la sauvegarde', async () => {
    await pc.call('bots', 'update', id, { title: 'Kept' })
    zip = here(await pc.call<string>('backup', 'create'))
    expect(existsSync(zip)).toBe(true)
    // Des chemins lisibles partout : la sauvegarde se reprend aussi sous Linux et sur le téléphone.
    expect(zipList(zip)).toMatch(/bots\/[^\\\n]+\/public\/[^\\\n]+\.webp/)
    expect(readFileSync(zip).includes('sk-cle-de-test-windows')).toBe(false)
    await pc.call('bots', 'update', id, { title: 'Lost' })
    await pc.ask('pick', { paths: [palPath(zip)] })
    expect(await pc.call('backup', 'restore')).toBe(true)
    await pc.quit()
    pc = await second('pc')
    expect((await pc.call<Bot[]>('bots', 'list')).map((b) => b.title)).toContain('Kept')
    expect((await pc.call<SecretStatus>('settings', 'secretStatus')).pixaiKey).toBe('chiffré')
  }, 90_000)

  it('le programme se remplace d’un clic, jamais tout seul', async () => {
    // Celui d'avant, laissé par la mise à jour précédente, a disparu à l'ouverture.
    await until(() => !existsSync(old), 'ancien programme effacé')
    const first = statSync(exe).size
    site.publish('99.0.0', 'windows', Buffer.from('nouvelle app 99.0.0'), { notes: '- Windows is faster' })
    expect(await pc.call<UpdateState>('update', 'check')).toMatchObject({ found: { version: '99.0.0', notes: '- Windows is faster' }, how: 'install' })
    const offer = pc.page.locator('[data-sonner-toast]').filter({ hasText: 'Version 99.0.0 is available.' })
    // L'accueil d'abord : la nouvelle attend que l'app soit ouverte.
    const offline = pc.page.getByRole('button', { name: 'Work offline' })
    await offline.waitFor()
    expect(await offer.count()).toBe(0)
    await offline.click()
    await offer.getByRole('button', { name: 'What’s new' }).click()
    await pc.page.getByText('Windows is faster').waitFor()
    // Rien n'est encore arrivé.
    expect(site.asked).toEqual([])
    expect(statSync(exe).size).toBe(first)
    await pc.page.getByRole('button', { name: 'Update', exact: true }).click()
    await until(() => readFileSync(exe, 'utf8').startsWith('nouvelle app 99.0.0'), 'programme remplacé')
    expect(statSync(old).size).toBe(first)
    site.publish('99.1.0', 'windows', Buffer.from('nouvelle app 99.1.0'))
    await pc.call('update', 'check')
    await pc.quit()
    expect(readFileSync(exe, 'utf8')).toBe('nouvelle app 99.0.0')
  }, 60_000)
})
