/** Les lorebooks de bout en bout, contre le faux Janitor : aucun lorebook réel n'est touché. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Lorebook, LoreEntry } from '../../src/shared/types'
import { ids } from './fakeJanitor'
import { choices, choose, call, fake, idle, page, pick, signIn, start, stop, until, wait, work, writes } from './harness'

const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) { await wait(350); await page.screenshot({ path: join(SHOTS, `lore-${name}.png`) }) } }
const button = (name: string | RegExp, inside: Locator = page.locator('body')): Locator => inside.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first()
const undo = (about: string): Promise<void> => page.locator('[data-sonner-toast]').filter({ hasText: about }).getByRole('button', { name: 'Undo' }).first().click()
const more = async (label: string, item: string): Promise<void> => { await button(label).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }
const home = async (): Promise<void> => { await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click(); await page.getByRole('tab', { name: 'Lorebooks', exact: true }).click(); await page.getByRole('heading', { name: 'My Lorebooks' }).waitFor() }
const open = async (name: string): Promise<void> => { await home(); await button(`Open ${name}`).click(); await page.locator('#lb-title').waitFor(); await wait(300) }
const list = (): Locator => page.getByRole('region', { name: 'Entries', exact: true })
const names = (): Promise<string[]> => list().getByRole('listitem').evaluateAll((all) => all.map((li) => ({ y: li.getBoundingClientRect().y, name: li.querySelector('button span')!.textContent! })).sort((a, b) => a.y - b.y).map((r) => r.name))
const content = (): Locator => page.getByLabel('Content', { exact: true })
const keys = (): Locator => page.getByRole('textbox', { name: 'Keys', exact: true })
const chips = (): Promise<string[]> => page.locator('.lore-chip').allInnerTexts()
const say = (text: string): Promise<void> => page.getByRole('textbox', { name: 'Message', exact: true }).fill(text)
const status = (): Locator => page.locator('header').getByRole('status').first()
const online = (id: string): (typeof fake.scripts)[number] => fake.scripts.find((s) => s.id === id)!

/** Une entrée telle que Janitor les renvoie aujourd'hui, avec un champ que l'app ne connaît pas. */
const real = (n: number, patch: Record<string, unknown> = {}): LoreEntry => ({
  activationMode: 'standard', activationScript: '', case_sensitive: false, category: 'general', comment: '', constant: false, content: `Fact number ${n}.`, enabled: true, extensions: {}, groupWeight: 100, id: `real-${n}`,
  inclusionGroupRaw: '', insertion_order: (n + 1) * 100, key: [`word${n}`], keyMatchPriority: false, keysecondary: [], keysecondaryRaw: '', keysRaw: `word${n}`, matchWholeWords: true, minMessages: 0, name: `Entry ${n}`,
  prioritizeInclusion: false, priority: n + 1, probability: 100, selectiveLogic: 0, tags: n % 2 ? ['odd'] : [], future_field: { kept: [n, null, 1.5] }, ...patch
})
const place = (id: string, title: string, entries: LoreEntry[], extra: object = {}): void => {
  fake.scripts.push({ id, name: title, title, type: 'lorebook', description: '', settings: '{"depth":3,"secret_setting":7}', theme: 'teal', characters: [], updated_at: '2026-07-23T10:00:00Z', draft_hash: `d-${id}`, script: JSON.stringify(entries, null, 2), message_count: 578, versions: [], ...extra })
}
const GUN = real(0, { name: 'GunV', key: ['hangar', '/gun(s|, big)?/i'], keysRaw: 'hangar, /gun(s|, big)?/i', content: 'GunV is the oldest mech in the hangar.' })
const PILOTS = real(1, { name: 'Pilots', constant: true, content: 'Every pilot sleeps next to a mech.' })
const STORM = real(2, { name: 'Storm', key: ['storm'], keysRaw: 'storm', probability: 40, content: 'The storm cuts the radio.' })

beforeAll(async () => {
  await start()
  await signIn()
  await idle()
  place('lb-mech', 'Mech bay', [GUN, PILOTS, STORM], { characters: [{ id: ids[0], name: 'x' }], versions: [{ version_number: 96, created_at: '2026-12-20T09:00:00Z', content: JSON.stringify([GUN]) }, { version_number: 97, created_at: '2026-12-22T09:00:00Z', content: JSON.stringify([GUN, PILOTS, STORM]), is_published: true }] })
  place('lb-big', 'Two hundred', Array.from({ length: 200 }, (_, n) => real(n)), { message_count: 12_345, updated_at: '2026-06-01T10:00:00Z', theme: 'orange' })
  place('lb-none', 'Nothing yet', [], { message_count: 0, updated_at: '2026-05-01T10:00:00Z' })
  place('lb-code', 'Dice roller', [], { type: 'script', script: '[]', message_count: 3, updated_at: '2026-04-01T10:00:00Z' })
  await call('sync', 'lorebooks')
  await until(async () => (await call<Lorebook[]>('lorebooks', 'list')).length === 5, 'lorebooks lus')
}, 180_000)
afterAll(stop)
beforeEach(async () => { await page.keyboard.press('Escape') })

describe('My Lorebooks', () => {
  it('une ligne de 72 px par lorebook, avec ses chiffres ; recherche et tri', async () => {
    await home()
    const rows = page.getByRole('list', { name: 'My Lorebooks' }).getByRole('listitem')
    expect(await rows.count()).toBe(5)
    expect(await rows.evaluateAll((all) => all.map((r) => r.getBoundingClientRect().height))).toEqual([72, 72, 72, 72, 72])
    expect(await rows.filter({ hasText: 'Mech bay' }).innerText()).toContain('578 messages · 1 character · Jul 23')
    expect(await rows.filter({ hasText: 'Dice roller' }).innerText()).toContain('Code script')
    await shot('liste')
    await choose(page.getByLabel('Sort', { exact: true }), 'used')
    expect((await rows.first().innerText())).toContain('Two hundred')
    await page.getByLabel('Search lorebooks').fill('mech')
    expect(await rows.count()).toBe(1)
    await page.getByLabel('Search lorebooks').fill('')
    await choose(page.getByLabel('Sort', { exact: true }), 'latest')
    await button('Actions for Mech bay').click()
    expect(await page.getByRole('menuitem').allInnerTexts()).toEqual(['Settings', 'Characters', 'Import JSON', 'Upload text', 'JSON view', 'Move to a new folder', 'Script page', 'Delete'])
    await shot('menu')
  })
})

describe('le format de Janitor', () => {
  it('ouvrir puis publier sans rien changer est impossible, et Download rend exactement le même JSON', async () => {
    fake.hits = []
    await open('Mech bay')
    expect(await button('Publish').isDisabled()).toBe(true)
    expect(await button('Publish').getAttribute('data-variant')).toBe('secondary')
    await more('Lorebook actions', 'JSON view')
    await button('Download').click()
    const file = join(work, 'data/downloads/Mech bay.json')
    await until(() => existsSync(file), 'fichier')
    expect(readFileSync(file, 'utf8')).toBe(online('lb-mech').script)
    expect(writes()).toEqual([])
  })
  it('importer ce fichier dans un lorebook vide puis le publier rend le même contenu, champs inconnus compris', async () => {
    const file = join(work, 'data/downloads/Mech bay.json')
    await pick([file])
    await open('Nothing yet')
    expect(await names()).toEqual([])
    await shot('zero')
    await more('Lorebook actions', 'Import JSON')
    await button('Add 3 entries').waitFor()
    await shot('import')
    await button('Add 3 entries').click()
    await until(async () => (await names()).length === 3, 'entrées ajoutées')
    await button('Publish').click()
    await page.getByText('Published on Janitor.').first().waitFor()
    expect(online('lb-none').script).toBe(readFileSync(file, 'utf8'))
    expect(online('lb-none').settings, 'réglage inconnu du site gardé').toContain('secret_setting')
  })
  it('un changement ne touche que son champ', async () => {
    await open('Nothing yet')
    await button('Open the entry Storm').click()
    await content().fill('The storm is over.')
    await button('Publish').click()
    await until(() => online('lb-none').script.includes('The storm is over.'), 'publié')
    expect(JSON.parse(online('lb-none').script)).toEqual([GUN, PILOTS, { ...STORM, content: 'The storm is over.' }])
  })
  it('SillyTavern, Markdown et texte : un aperçu d’abord, puis les entrées s’ajoutent sous les miennes', async () => {
    await open('Nothing yet')
    const drop = (name: string, text: string): Promise<void> => page.locator('.lore-zones').evaluate((el, [n, t]) => {
      const data = new DataTransfer()
      data.items.add(new File([t!], n!))
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    }, [name, text])
    await drop('tavern.json', JSON.stringify({ entries: { 0: { uid: 0, key: ['low'], comment: 'Low', content: 'l', order: 1 }, 1: { uid: 1, key: ['high'], comment: 'High', content: 'h', order: 90 } } }))
    await page.getByText('Converted to Janitor’s format.').waitFor()
    await button('Add 2 entries').click()
    await until(async () => (await names()).join() === 'GunV,Pilots,Storm,High,Low', 'ajoutées, la plus forte au-dessus')
    await drop('notes.md', '# The dock\nKeys: dock, pier\nWood and salt.\n\n# The bar\nOpen all night.')
    await button('Add 2 entries').click()
    await until(async () => (await names()).length === 7, 'Markdown ajouté')
    await button('Open the entry The dock').click()
    expect(await chips()).toEqual(['dock', 'pier'])
    expect(await content().inputValue()).toBe('Wood and salt.')
    await drop('broken.json', '{\n "entries": [\n  {,}\n ]\n}')
    await page.getByRole('alert').getByText(/Line 3/).waitFor()
    await shot('import-casse')
    await page.keyboard.press('Escape')
    expect((await names()).length).toBe(7)
  })
})

describe('la page', () => {
  it('trois zones, l’entrée ouverte montre quatre choses, le reste est replié', async () => {
    await open('Mech bay')
    await until(async () => (await status().innerText()) === 'Published v97', 'version')
    const widths = await page.locator('.lore-zones > *:not(.lore-scrim)').evaluateAll((all) => all.map((z) => Math.round(z.getBoundingClientRect().width)))
    expect([widths[0], widths[2]]).toEqual([300, 360])
    expect(await page.getByRole('region', { name: 'Entry', exact: true }).locator('label').allInnerTexts()).toEqual(['Name', 'Always on', 'Keys', 'Content'])
    await shot('page')
    await button('More options').click()
    expect(await page.getByRole('region', { name: 'Entry', exact: true }).getByRole('heading').allInnerTexts()).toEqual(['WHEN IT ACTIVATES', 'WHERE IT GOES', 'GROUPS', 'NOTES'])
    expect(await page.getByLabel('Depth', { exact: true }).getAttribute('placeholder')).toBe('Uses lorebook default (3)')
    await page.getByRole('switch', { name: 'Case sensitive' }).click()
    await page.getByLabel('Probability', { exact: true }).fill('60')
    await page.keyboard.press('Enter')
    await button(/^More options · 2 changed/).waitFor()
    await page.getByLabel('Secondary keys', { exact: true }).fill('night,')
    expect(await choices(page.getByLabel('Secondary keys rule'))).toEqual(['Only if at least one is present', 'Only if all are present', 'Only if none is present', 'Only if not all are present'])
    expect(await page.getByLabel('Activation script').count()).toBe(0)
    await choose(page.getByLabel('Mode', { exact: true }), 'advanced')
    await page.getByLabel('Activation script').waitFor()
    await choose(page.getByLabel('Mode', { exact: true }), 'standard')
    await shot('options')
    // Dernière entrée modifiée : déjà ouverte au retour, brouillon gardé.
    await open('Mech bay')
    expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe('GunV')
    expect(await status().innerText()).toBe('Draft · unsaved changes on Janitor')
    expect(await button('Publish').getAttribute('data-variant')).toBe('default')
  })
  it('les mots-clés : virgule ou Entrée, × enlève, une RegEx reste entière, les doublons se nettoient sur demande', async () => {
    await open('Mech bay')
    await button('+ Entry').or(button('Entry')).first().click()
    await until(() => page.evaluate(() => document.activeElement?.id === 'lore-name'), 'curseur dans le nom')
    await page.keyboard.type('Keys test')
    await keys().pressSequentially('mech,')
    await keys().pressSequentially('/a{1,3}b/')
    await keys().press('Enter')
    await keys().pressSequentially('Mech')
    await keys().press('Enter')
    expect(await chips()).toEqual(['mech', '/a{1,3}b/', 'Mech'])
    await page.getByText('One key is repeated.').waitFor()
    await button('Clean').click()
    expect(await chips()).toEqual(['mech', '/a{1,3}b/'])
    await button('Remove mech').click()
    expect(await chips()).toEqual(['/a{1,3}b/'])
    await keys().fill('/broken(/,')
    await keys().press('Enter')
    await page.getByText(/isn’t a valid RegEx/).waitFor()
    await content().fill('Everyone knows this.')
    await page.getByRole('switch', { name: 'Always on' }).click()
    expect(await keys().count()).toBe(0)
    expect(await list().getByRole('listitem').filter({ hasText: 'Keys test' }).innerText()).toContain('Always on')
  })
  it('« Undo » après avoir quitté puis rouvert la page rend l’entrée sans effacer ce que j’ai écrit depuis', async () => {
    await open('Mech bay')
    await more('Actions for the entry Pilots', 'Delete')
    await open('Mech bay')
    await button('Open the entry GunV').click()
    await content().fill('Written after coming back.')
    await undo('“Pilots” deleted')
    await until(async () => (await names()).includes('Pilots'), 'entrée revenue')
    expect(await content().inputValue()).toBe('Written after coming back.')
  })
  it('10 000 caractères : la zone grandit et rien ne ralentit', async () => {
    await open('Mech bay')
    await button('Open the entry Keys test').click()
    await content().fill('Lorem ipsum dolor sit. '.repeat(435).slice(0, 10_000))
    await page.getByText(/^10,000 characters, about [\d,]+ tokens/).waitFor()
    const box = await content().evaluate((el) => ({ inner: el.scrollHeight, outer: el.clientHeight }))
    expect(box.inner).toBeLessThanOrEqual(box.outer + 1)
    const slow = await content().evaluate(async (el: HTMLTextAreaElement) => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      const times: number[] = []
      for (let i = 0; i < 12; i++) {
        const t = performance.now()
        set.call(el, `${el.value}x`)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
        times.push(performance.now() - t)
      }
      return times.sort((a, b) => a - b)[6]!
    })
    expect(slow).toBeLessThan(80)
    await more('Actions for the entry Keys test', 'Delete')
    await undo('“Keys test” deleted')
    expect(await names()).toContain('Keys test')
    await more('Actions for the entry Keys test', 'Delete')
  })
  it('la priorité : glisser, Move up, et A à Z qui ne la change pas', async () => {
    await open('Two hundred')
    await until(async () => (await names()).length > 8, 'lignes')
    // Seules les lignes visibles existent.
    expect((await names()).length).toBeLessThan(40)
    await page.getByText('200 entries.').waitFor()
    await shot('200')
    const grip = (name: string): Locator => list().getByRole('listitem').filter({ has: page.getByRole('button', { name: `Open the entry ${name}`, exact: true }) }).locator('span').first()
    const from = (await grip('Entry 4').boundingBox())!
    const to = (await grip('Entry 1').boundingBox())!
    await page.mouse.move(from.x + 8, from.y + 30)
    await page.mouse.down()
    await page.mouse.move(from.x + 8, from.y - 40, { steps: 4 })
    await page.mouse.move(to.x + 8, to.y + 28, { steps: 6 })
    await shot('glisser')
    await page.mouse.up()
    await until(async () => (await names()).slice(0, 5).join() === 'Entry 0,Entry 4,Entry 1,Entry 2,Entry 3', 'déplacée')
    await more('Actions for the entry Entry 1', 'Move up')
    await until(async () => (await names()).slice(0, 3).join() === 'Entry 0,Entry 1,Entry 4', 'remontée')
    await choose(page.getByLabel('Sort entries'), 'name')
    expect((await names()).slice(0, 3)).toEqual(['Entry 0', 'Entry 1', 'Entry 2'])
    await button('Publish').click()
    await until(() => online('lb-big').script.indexOf('Entry 4"') < online('lb-big').script.indexOf('Entry 2"'), 'ordre publié')
    const sent = JSON.parse(online('lb-big').script) as LoreEntry[]
    expect(sent.map((e) => e.priority)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
    expect(sent.slice(0, 3).map((e) => [e.name, e.insertion_order])).toEqual([['Entry 0', 100], ['Entry 1', 200], ['Entry 4', 300]])
    await choose(page.getByLabel('Sort entries'), 'rank')
    await choose(page.getByLabel('Filter by tag'), 'odd')
    expect((await names())[0]).toBe('Entry 1')
  })
  it('200 entrées : la phrase du test répond à chaque lettre', async () => {
    await open('Two hundred')
    await say('word7 and word12')
    await until(async () => (await page.locator('.lore-row[data-lit="on"]').count()) === 2, 'deux entrées allumées')
    const slow = await page.getByRole('textbox', { name: 'Message', exact: true }).evaluate(async (el: HTMLTextAreaElement) => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      const times: number[] = []
      for (let i = 0; i < 12; i++) {
        const t = performance.now()
        set.call(el, `${el.value} word${i}`)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
        times.push(performance.now() - t)
      }
      return times.sort((a, b) => a - b)[6]!
    })
    expect(slow).toBeLessThan(80)
  })
  it('le test dit pourquoi, pourquoi pas, « may activate », et les tokens', async () => {
    await open('Mech bay')
    // GunV : retour à ses réglages publiés.
    await button(/^Published|^Draft/).click()
    await page.getByRole('menuitem', { name: /^v97/ }).click()
    await until(async () => (await names()).join() === 'GunV,Pilots,Storm', 'version 97')
    await say('Two guns in the hangar, and a storm')
    const said = page.getByRole('region', { name: 'Activated entries' })
    await said.getByText('GunV · matched “hangar”, /gun(s|, big)?/i').waitFor()
    await said.getByText(/Pilots.*always on/).waitFor()
    await said.getByText(/Storm.*may activate.*40% chance/).waitFor()
    await said.getByText(/about \+\d+ to \d+ tokens/).waitFor()
    expect(await page.locator('.lore-row[data-lit="maybe"]').count()).toBe(1)
    await shot('test')
    await say('Nothing here')
    await said.getByRole('button', { name: /Why not the other 2/ }).click()
    await said.getByText(/GunV.*None of its keys is present/).waitFor()
    expect(fake.hits.some((h) => h.path === '/generateAlpha')).toBe(false)
    await say('')
    await until(async () => await said.count() === 0, 'essai vidé')
    await button('Close the test').click()
    expect(await page.getByRole('dialog', { name: 'Test this lorebook' }).isVisible()).toBe(false)
    await button('Test').click()
  })
})

describe('publier', () => {
  it('Janitor a changé entre-temps : rien n’est écrasé, et les deux versions se réunissent', async () => {
    await open('Mech bay')
    await button('Open the entry GunV').click()
    await content().fill('My own GunV.')
    await until(async () => /^Draft/.test(await status().innerText()), 'brouillon')
    // Pendant ce temps, sur le site : Storm change, et une entrée arrive.
    online('lb-mech').script = JSON.stringify([GUN, PILOTS, { ...STORM, content: 'Edited on the site.' }, real(9, { name: 'From the site' })], null, 2)
    online('lb-mech').draft_hash = 'elsewhere'
    fake.hits = []
    await button('Publish').click()
    await page.getByRole('dialog', { name: 'This lorebook changed on Janitor' }).waitFor()
    await shot('conflit')
    expect(writes()).toEqual([])
    await button('Bring both together').click()
    await until(async () => (await names()).join() === 'GunV,Pilots,Storm,From the site', 'réunies')
    expect(await content().inputValue()).toBe('My own GunV.')
    await undo('Both versions are together')
    await until(async () => (await names()).length === 3, 'mon brouillon revenu')
    await until(async () => /newer changes/.test(await status().innerText()), 'toujours en retard')
    // Même après « Undo », Publish n'écrase pas.
    await button('Publish').click()
    await button('Bring both together').click()
    await until(async () => (await names()).length === 4, 'réunies à nouveau')
    await button('Publish').click()
    await until(() => online('lb-mech').script.includes('My own GunV.'), 'publié')
    expect(online('lb-mech').script).toContain('Edited on the site.')
  })
  it('un JSON invalide montre sa ligne et bloque Publish', async () => {
    await open('Mech bay')
    await more('Lorebook actions', 'JSON view')
    const area = page.getByLabel('Entries as JSON')
    const good = await area.inputValue()
    await shot('json')
    await area.fill(good.replace('"content": "My own GunV."', '"content": "My own GunV.'))
    const line = good.split('\n').findIndex((l) => l.includes('My own GunV.')) + 1
    await button(new RegExp(`^Line ${line}:`)).waitFor()
    await shot('json-casse')
    await page.keyboard.press('Escape')
    await page.getByText(`JSON error, line ${line}`).waitFor()
    fake.hits = []
    await button('Publish').click()
    expect(await area.inputValue(), 'mon texte cassé est toujours là').toContain('"content": "My own GunV.,')
    expect(writes()).toEqual([])
    await area.fill(good.replace('My own GunV.', 'Typed in JSON.'))
    await until(async () => (await button(/^Line/).count()) === 0, 'réparé')
    await page.keyboard.press('Escape')
    await until(async () => (await content().inputValue()) === 'Typed in JSON.', 'le formulaire suit')
    await button('Publish').click()
    await until(() => online('lb-mech').script.includes('Typed in JSON.'), 'publié')
  })
})

describe('Settings et Characters', () => {
  it('les réglages partent tout de suite, avec Undo ; seul le clonage demande', async () => {
    await open('Mech bay')
    await more('Lorebook actions', 'Settings')
    await page.getByText('Goes live immediately').waitFor()
    await page.getByRole('radio', { name: 'sunset' }).click()
    await until(() => online('lb-mech').theme === 'sunset', 'couleur en ligne')
    await choose(page.getByLabel('Message Depth'), '5')
    await until(() => (JSON.parse(online('lb-mech').settings) as { depth: number }).depth === 5, 'profondeur en ligne')
    expect(online('lb-mech').settings).toContain('secret_setting')
    await undo('Message depth changed')
    await until(() => (JSON.parse(online('lb-mech').settings) as { depth: number }).depth === 3, 'profondeur rendue')
    await button('Choose').click()
    await page.getByRole('button', { name: /^Use / }).first().click()
    await until(() => (online('lb-mech').image_url ?? '').startsWith('https://'), 'image en ligne')
    const clone = page.getByRole('switch', { name: 'Allow cloning' })
    await until(() => clone.isEnabled(), 'clonage lu')
    await clone.click()
    await page.getByText(/copies already made can’t be taken back/).waitFor()
    await shot('reglages')
    expect(online('lb-mech').cloneable ?? false).toBe(false)
    await button('Allow cloning', page.getByRole('alert')).click()
    await until(() => online('lb-mech').cloneable === true, 'clonage permis')
    await clone.click()
    await until(() => online('lb-mech').cloneable === false, 'clonage retiré')
    await idle()
  })
  it('un personnage coché pendant la relecture du site reste coché', async () => {
    await home()
    // La relecture revient deux secondes plus tard, avec l'ancienne liste.
    await page.evaluate(() => {
      const g = window as never as { bridge: { invoke(...a: unknown[]): Promise<unknown> } }
      const { invoke } = g.bridge
      g.bridge.invoke = async (...a) => { const out = await invoke(...a); if (a[0] === 'lorebooks' && a[1] === 'fresh') { await new Promise((done) => setTimeout(done, 2000)); g.bridge.invoke = invoke } return out }
    })
    const before = online('lb-mech').characters.length
    online('lb-mech').updated_at = new Date().toISOString()
    await button('Open Mech bay').click()
    await page.locator('#lb-title').waitFor()
    await more('Lorebook actions', 'Characters')
    const box = page.getByRole('checkbox').nth(1)
    await wait(1300)
    await box.click()
    await wait(2500)
    expect(await box.isChecked()).toBe(true)
    await until(() => online('lb-mech').characters.length === before + 1, 'envoyé')
    await box.click()
    await until(() => online('lb-mech').characters.length === before, 'retiré')
    await page.keyboard.press('Escape')
  })
  it('les personnages se cochent, et leurs lorebooks se rangent', async () => {
    online('lb-none').characters = [{ id: ids[0], name: 'x' }]
    await open('Mech bay')
    await more('Lorebook actions', 'Characters')
    const box = page.getByRole('checkbox')
    expect(await box.first().isChecked()).toBe(true)
    await box.nth(1).click()
    await until(() => online('lb-mech').characters.length === 2, 'second personnage')
    await box.nth(1).click()
    await until(() => online('lb-mech').characters.length === 1, 'retiré')
    await button(/^Order of the lorebooks of/).click()
    await button('Move Mech bay down').click()
    await until(() => fake.order[ids[0]]?.join() === 'lb-none,lb-mech', 'ordre changé')
    await shot('personnages')
    await undo('Order changed on Janitor')
    await until(() => fake.order[ids[0]]?.join() === 'lb-mech,lb-none', 'ordre rendu')
  })
})

it('déposer un fichier sur la liste commence un nouveau lorebook', async () => {
  await home()
  writeFileSync(join(work, 'x.txt'), 'x')
  await page.getByRole('list', { name: 'My Lorebooks' }).evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File([JSON.stringify({ name: 'Dropped world', entries: { 0: { uid: 0, key: ['moon'], content: 'It is close.' } } })], 'world.json'))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
  })
  await button('Add 1 entry').click()
  await until(async () => (await page.locator('#lb-title').inputValue()) === 'Dropped world', 'nom repris')
  expect(await names()).toEqual(['moon'])
  expect(await status().innerText()).toBe('Draft · not on Janitor yet')
})
