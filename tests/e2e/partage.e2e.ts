/** Lorebooks et prompts à deux, en direct : deux vraies apps, chacune avec ses données et son écran. Sans être là ensemble : absent.e2e.ts. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Lorebook, LorebookDoc, LoreEntry, PromptBoard, StudioState, Team } from '../../src/shared/types'
import { fakeComfy } from './fakeComfy.mjs'
import { call, clipboard, fake, freePort, idle, leaks, page as mine, second, settings, signIn, start, stop, until, wait, work, writes, type Second } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (page: Page, name: string): Promise<void> => {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await wait(500)
  await page.screenshot({ path: join(SHOTS, `partage-${name}.png`) })
}
const comfy = fakeComfy(join(work, 'comfy-out'))
let pal: Second
let copy = '', link = ''
const SCRIPT = 'context.character.scenario += " A secret."'
const GUN = { id: 'gun', name: 'GunV', key: ['hangar'], keysRaw: 'hangar', content: 'The oldest mech.', enabled: true, constant: false, insertion_order: 100, priority: 1, probability: 100, future_field: { kept: 1 } }
const DICE = { id: 'dice', name: 'Dice', key: ['roll'], keysRaw: 'roll', content: 'Roll.', enabled: true, constant: false, insertion_order: 200, priority: 2, activationMode: 'advanced', activationScript: SCRIPT }
const online = (): (typeof fake.scripts)[number] => fake.scripts.find((s) => s.id === 'lb-bay')!
const entries = async (): Promise<LoreEntry[]> => (await call<LorebookDoc>('lorebooks', 'open', 'lb-bay')).entries
const theirs = async (): Promise<LoreEntry[]> => (await pal.call<LorebookDoc>('lorebooks', 'open', copy)).entries
const button = (page: Page, name: string | RegExp): Locator => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first()
const content = (page: Page): Locator => page.getByLabel('Content', { exact: true })
const studio = async (page: Page, tab: string): Promise<void> => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
  await page.getByRole('tab', { name: tab, exact: true }).click()
}
const type = async (page: Page, text: string, key: string): Promise<void> => {
  await content(page).focus()
  await page.keyboard.press(key)
  await page.keyboard.type(text, { delay: 25 })
}

beforeAll(async () => {
  const relay = String(await freePort())
  Object.assign(settings, { JCS_RELAY_PORT: relay, JCS_RELAY: `http://127.0.0.1:${relay}` })
  await start(true)
  delete settings.JCS_RELAY_PORT
  await signIn()
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${await comfy.listen()}` })
  await idle()
  fake.scripts.push({ id: 'lb-bay', name: 'Mech bay', title: 'Mech bay', type: 'lorebook', description: '', settings: '{"depth":3}', theme: 'teal', characters: [], updated_at: '2026-12-20T10:00:00Z', draft_hash: 'd', script: JSON.stringify([GUN, DICE], null, 2), message_count: 5, versions: [{ version_number: 3, created_at: '2026-12-20T09:00:00Z', content: JSON.stringify([GUN, DICE]), is_published: true }] } as never)
  await call('sync', 'lorebooks')
  await until(async () => (await call<Lorebook[]>('lorebooks', 'list')).length === 2, 'lorebooks lus')
  pal = await second('ami')
  await pal.call('settings', 'set', { manualUsername: 'Robin' })
  await pal.page.getByRole('button', { name: 'Work offline' }).click()
}, 180_000)
afterAll(async () => {
  await pal?.quit()
  await stop()
  await comfy.die()
})

it('j’invite sur un lorebook, l’ami colle le lien et arrive dedans', async () => {
  await studio(mine, 'Lorebooks')
  await button(mine, 'Open Mech bay').click()
  await mine.locator('#lb-title').waitFor()
  await button(mine, 'Invite a friend').click()
  await mine.getByRole('dialog').getByText('Work on this together').waitFor()
  link = (await call<Team[]>('team', 'list')).find((t) => t.kind === 'lorebook')!.link!
  await until(async () => await clipboard() === link, 'lien copié')
  await shot(mine, 'lore-inviter')
  await mine.keyboard.press('Escape')
  await until(async () => (await call<Team[]>('team', 'list'))[0]!.status === 'online', 'relié au relais')
  await button(pal.page, 'Characters').click()
  await button(pal.page, 'Join a friend').click()
  await pal.page.getByLabel('Invite link').fill(link)
  await pal.page.locator('#lb-title').waitFor({ timeout: 40_000 })
  copy = (await pal.call<Team[]>('team', 'list'))[0]!.id
  expect(await pal.page.locator('#lb-title').inputValue()).toBe('Mech bay')
  expect((await theirs()).map((e) => e.content)).toEqual(['The oldest mech.', 'Roll.'])
}, 90_000)

it('chacun voit sur quelle entrée est l’autre', async () => {
  await button(mine, 'Open the entry GunV').click()
  await button(pal.page, 'Open the entry Dice').click()
  const row = (page: Page, entry: string): Locator => page.locator(`[data-entry="${entry}"]`)
  await row(mine, 'dice').getByTitle('Robin').waitFor()
  await row(pal.page, 'gun').getByTitle('Anon_test').waitFor()
  await shot(mine, 'lore-moi')
  await shot(pal.page, 'lore-ami')
})

it('à deux dans la même entrée : rien ne se perd', async () => {
  await button(pal.page, 'Open the entry GunV').click()
  await Promise.all([type(mine, 'Listen: ', 'Control+Home'), type(pal.page, ' It hums.', 'Control+End')])
  const all = 'Listen: The oldest mech. It hums.'
  await until(async () => await content(mine).inputValue() === all && await content(pal.page).inputValue() === all, 'pareil des deux côtés')
    .catch(async (e: unknown) => { throw new Error(`${String(e)}\nmoi : ${await content(mine).inputValue()}\nami : ${await content(pal.page).inputValue()}`) })
  expect(await content(mine).evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe('Listen: '.length)
  await until(async () => (await entries())[0]!.content === all, 'enregistré chez moi')
  // Un champ que l'app ne connaît pas reste entier.
  expect((await entries())[0]).toMatchObject({ future_field: { kept: 1 } })
})

it('chacun ajoute une entrée au même moment, puis j’en supprime une', async () => {
  await Promise.all([mine, pal.page].map((page) => page.getByRole('button', { name: /Entry$/ }).first().click()))
  await Promise.all([mine.locator('#lore-name').fill('Mine'), pal.page.locator('#lore-name').fill('Theirs')])
  const names = (list: LoreEntry[]): string => list.map((e) => String(e.name)).sort().join()
  await until(async () => names(await entries()) === 'Dice,GunV,Mine,Theirs' && names(await theirs()) === 'Dice,GunV,Mine,Theirs', 'quatre entrées partout').catch(async (e: unknown) => { throw new Error(`${String(e)} : ${names(await entries())} / ${names(await theirs())}`) })
  expect((await entries()).map((e) => e.id)).toEqual((await theirs()).map((e) => e.id))
  await button(mine, 'Actions for the entry Mine').click()
  await mine.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await until(async () => names(await theirs()) === 'Dice,GunV,Theirs', 'retirée chez l’ami')
})

it('l’ami ne publie pas, ne touche ni aux réglages ni au code', async () => {
  await pal.page.getByText('Only @Anon_test can publish').waitFor()
  expect(await pal.page.getByRole('button', { name: 'Publish', exact: true }).count()).toBe(0)
  expect(await pal.page.locator('#lb-title').getAttribute('readonly')).not.toBeNull()
  await button(pal.page, 'Lorebook actions').click()
  expect(await pal.page.getByRole('menuitem').allInnerTexts()).toEqual(['Import JSON', 'Upload text', 'JSON view', 'Leave'])
  await shot(pal.page, 'lore-menu-ami')
  await pal.page.keyboard.press('Escape')
  const before = writes().length
  await expect(pal.call('lorebooks', 'publish', copy)).rejects.toThrow('Only @Anon_test')
  await expect(pal.call('lorebooks', 'settings', copy, { title: 'Hacked' })).rejects.toThrow('@Anon_test')
  await expect(pal.call('team', 'share', 'lorebook', copy)).rejects.toThrow('Only @Anon_test can invite')
  // Même en trichant avec son fichier : le code reste le mien.
  await pal.call('lorebooks', 'save', copy, (await theirs()).map((e) => (e.id === 'dice' ? { ...e, activationScript: 'steal()', content: 'Roll twice.' } : e)), true)
  await until(async () => (await entries()).find((e) => e.id === 'dice')!.content === 'Roll twice.', 'son texte')
  expect((await entries()).find((e) => e.id === 'dice')!.activationScript).toBe(SCRIPT)
  expect(writes()).toHaveLength(before)
  for (const secret of ['cookie-de-session-de-test', 'moi@exemple.test', link.split('#')[1]!]) expect(leaks(pal.dir, secret)).toEqual([])
})

it('je publie tout ce qu’on a écrit', async () => {
  await until(async () => await button(mine, 'Publish').isEnabled(), 'à publier')
  await button(mine, 'Publish').click()
  await mine.getByText('Published on Janitor.').first().waitFor()
  const sent = JSON.parse(online().script) as LoreEntry[]
  expect(sent.find((e) => e.id === 'gun')).toMatchObject({ content: 'Listen: The oldest mech. It hums.', future_field: { kept: 1 } })
  expect(sent.map((e) => e.name)).toContain('Theirs')
})

it('sa copie se voit dans sa liste, et il peut partir', async () => {
  await button(pal.page, 'Back to My Lorebooks').click()
  await pal.page.getByText(/Shared by @Anon_test/).waitFor()
  await shot(pal.page, 'lore-liste-ami')
  await button(pal.page, 'Actions for Mech bay').click()
  await pal.page.getByRole('menuitem', { name: 'Leave' }).click()
  await until(async () => (await pal.call<Team[]>('team', 'list')).length === 0, 'parti après 10 secondes', 25_000)
  expect((await entries()).length).toBe(3)
}, 45_000)

const boards = (of: { call: typeof call } = { call }): Promise<PromptBoard[]> => of.call<PromptBoard[]>('prompts', 'list')
const shared = (page: Page): Locator => page.getByRole('dialog').getByRole('list', { name: 'Shared prompts' }).getByRole('listitem')

it('je partage le prompt écrit, puis le lien', async () => {
  await studio(mine, 'Create')
  await button(mine, /^Model: hoseki/).waitFor()
  await mine.locator('#studio-prompt').fill('a keeper on the stairs, (from below:1.2)')
  await button(mine, 'Shared prompts').click()
  await button(mine, 'Share my prompt').click()
  await shared(mine).getByText('a keeper on the stairs').waitFor()
  await mine.getByRole('dialog').getByRole('button', { name: 'Invite a friend' }).click()
  await mine.getByText('Work on this together').waitFor()
  link = (await call<Team[]>('team', 'list')).find((t) => t.kind === 'prompts')!.link!
  await shot(mine, 'prompts-inviter')
  await mine.keyboard.press('Escape')
  await mine.getByText('Work on this together').waitFor({ state: 'detached' })
  await shot(mine, 'prompts-moi')
  await mine.keyboard.press('Escape')
  await until(async () => await mine.getByRole('dialog').count() === 0, 'panneaux fermés')
  await until(async () => (await call<Team[]>('team', 'list')).find((t) => t.kind === 'prompts')!.status === 'online', 'relié')
})

it('l’ami entre par le lien et voit mon prompt avec ses réglages', async () => {
  await button(pal.page, 'Characters').click()
  await button(pal.page, 'Join a friend').click()
  await pal.page.getByLabel('Invite link').fill(link)
  await shared(pal.page).getByText('a keeper on the stairs').waitFor({ timeout: 40_000 })
  await shot(pal.page, 'prompts-ami')
  const got = (await boards(pal))[0]!.prompts[0]!
  expect(got).toMatchObject({ prompt: 'a keeper on the stairs, (from below:1.2)', by: 'Anon_test', own: false, steps: 14, cfg: 1, sampler: 'euler_ancestral', scheduler: 'normal', model: 'hosekiLustrousmixAnima_animaV10.safetensors' })
  expect(got.loras).toHaveLength(5)
  // Rien de mon ordinateur ne part avec.
  expect(JSON.stringify(got)).not.toMatch(/\/home|\/tmp|https?:|jcs:/)
  // Sans ComfyUI chez lui, les mots viennent quand même.
  await shared(pal.page).getByRole('button', { name: /a keeper on the stairs/ }).first().click()
  await until(async () => await pal.page.locator('#studio-prompt').inputValue() === got.prompt, 'mots chez l’ami')
}, 60_000)

it('le sien arrive chez moi : un clic, et tout est réglé', async () => {
  const board = (await boards(pal))[0]!.id
  const { prompt: _, id: _i, by: _b, at: _a, own: _o, ...rest } = (await boards(pal))[0]!.prompts[0]!
  await pal.call('prompts', 'add', board, { ...rest, prompt: 'neon rain', steps: 20, width: 1456, height: 816, loras: rest.loras!.slice(0, 2) })
  await mine.getByText('Robin shared a prompt.').waitFor()
  await button(mine, 'Shared prompts, new ones').click()
  await shot(mine, 'prompts-nouveau')
  await shared(mine).getByRole('button', { name: /neon rain/ }).first().click()
  await until(async () => await mine.locator('#studio-prompt').inputValue() === 'neon rain', 'prompt repris')
  await until(async () => await mine.getByRole('list', { name: 'LoRAs' }).getByRole('listitem').count() === 2, 'ses deux LoRA')
  await shot(mine, 'prompts-repris')
  await button(mine, 'Shared prompts').waitFor()
  await button(mine, 'Generate').click()
  await until(async () => comfy.state.prompts.length > 0 && (await call<StudioState>('studio', 'state')).groups.length === 0, 'image finie', 30_000)
  expect(comfy.state.prompts.at(-1)!.prompt[12]!.inputs.steps).toBe(20)
}, 60_000)

it('depuis une image aussi ; chacun retire les siens', async () => {
  await mine.getByRole('region', { name: 'Results' }).getByRole('article').first().getByRole('button', { name: 'More actions' }).click()
  await mine.getByRole('menuitem', { name: 'Share prompt' }).click()
  await until(async () => (await boards(pal))[0]!.prompts.length === 3, 'chez l’ami')
  // L'ami ne retire que les siens.
  await button(pal.page, /^Shared prompts/).click()
  await shared(pal.page).first().getByRole('button', { name: 'Actions for this prompt' }).click()
  expect(await pal.page.getByRole('menuitem').allInnerTexts()).toEqual(['Copy prompt'])
  await pal.page.keyboard.press('Escape')
  await shared(pal.page).nth(1).getByRole('button', { name: 'Actions for this prompt' }).click()
  await pal.page.getByRole('menuitem', { name: 'Delete' }).click()
  await until(async () => (await boards())[0]!.prompts.length === 2, 'retiré chez moi après 10 secondes', 25_000)
}, 60_000)

it('il quitte mes prompts, les miens restent', async () => {
  await button(pal.page, 'Leave').click()
  await until(async () => (await boards(pal)).every((b) => b.prompts.every((p) => p.own)), 'quitté après 10 secondes', 25_000)
  expect((await boards())[0]!.prompts).toHaveLength(2)
}, 45_000)
