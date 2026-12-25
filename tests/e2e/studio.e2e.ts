/** Parcours complet de l'app construite, contre un faux Janitor local. */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FrameLocator } from 'playwright-core'
import type { SecretStatus, Bot, BotImage, ChatDetail, EndpointConfig, FirstMessage, LogEntry, BotVersion, MediaFolder, PendingWrite, PickedFiles, StatSnapshot } from '../../src/shared/types'
import { FOLDER, HIDDEN, ids, PROXY_KEY, SUBFOLDER, TOKEN } from './fakeJanitor'
import { choices, choose, chosen,
  bots, byTitle, call, clickSave, data, fake, formReady, hideJanitor, idle, inJanitor, janitorUrl, janitorVisible, launch, leaks, page, pick, quit, raw, refusal, ROOT, signIn, start, stop, until, wait,
  work, writes, zipList
} from './harness'

beforeAll(() => start())
afterAll(stop)
const SHOTS = process.env.JCS_SHOTS
const shot = async (name: string): Promise<void> => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }

describe('isolation de l’interface', () => {
  it('les pages web tournent dans un bac à sable', async () => {
    // Un processus d'affichage enfermé par bubblewrap a son propre espace de processus.
    await call('auth', 'openLogin')
    const web = execFileSync('pgrep', ['-f', 'WebKitWebProcess'], { encoding: 'utf8' }).trim().split('\n')
    const mine = web.filter((pid) => { try { return readlinkSync(`/proc/${pid}/ns/user`) !== readlinkSync('/proc/self/ns/user') } catch { return false } })
    expect(mine.length).toBeGreaterThan(0)
    await hideJanitor()
    fake.hits = []
  })
  it('ne peut joindre aucun site et n’a pas accès à Node', async () => {
    const result = await page.evaluate(async () => ({
      fetch: await fetch('https://janitorai.com/').then(() => 'ouvert', () => 'bloqué'),
      image: await new Promise((done) => {
        const img = new Image()
        img.onload = () => done('ouvert')
        img.onerror = () => done('bloqué')
        // Les images https sont permises exprès : portraits et pages perso des créateurs.
        img.src = 'http://exemple.test/x.png'
      }),
      node: typeof (window as never as { require?: unknown }).require
    }))
    expect(result).toEqual({ fetch: 'bloqué', image: 'bloqué', node: 'undefined' })
    // Le fond d'écran est livré avec l'app : rien n'est chargé au démarrage.
    expect(fake.hits.map((h) => `${h.method} ${h.host}${h.path}`)).toEqual([])
  })
  it('jcs:// ne sort pas du dossier des images', async () => {
    writeFileSync(join(data, 'secret.png'), 'x')
    const status = (path: string): Promise<number> => page.evaluate((p) => fetch(p).then((r) => r.status, () => 0), path)
    expect(await status('http://jcs.localhost/bots/%2e%2e%2fsecret.png')).toBe(404)
    expect(await status('http://jcs.localhost/bots/Marlowe/..%2f..%2f..%2fsecret.png')).toBe(404)
    expect(await status('http://jcs.localhost/cache/..%2fstudio.db')).toBe(404)
  })
  it('refuse de mémoriser les identifiants sans trousseau', async () => {
    const status = await call<{ canSave: boolean; backend: string; help: string }>('auth', 'credentialStatus')
    expect(status).toMatchObject({ canSave: false, backend: 'none' })
    expect(status.help).toContain('gnome-keyring')
    expect(await refusal('auth', 'saveCredentials', 'moi@exemple.test', 'motdepasse-de-test')).toBe('KEYRING')
    expect(leaks(data, 'motdepasse-de-test')).toEqual([])
  })
})

describe('lecture automatique du compte', () => {
  it('n’appelle rien tant que je ne suis pas connecté', async () => {
    expect(await refusal('sync', 'bots')).toBe('ENDPOINT')
    expect(fake.hits).toHaveLength(0)
  })
  it('après la connexion, analyse le compte et synchronise tout, sans aucune action', async () => {
    await call('bots', 'create', 'The Lighthouse Keeper Lies')
    await signIn()

    const endpoints = await call<EndpointConfig[]>('endpoints', 'list')
    expect(endpoints.filter((e) => e.validated).map((e) => e.op).sort()).toEqual(
      ['analytics', 'getCharacter', 'myCharacters', 'myLorebooks', 'profile', 'searchTag', 'trending'])
    expect(endpoints.filter((e) => e.validated).every((e) => e.auto)).toBe(true)
    // Aucune écriture : seul le POST que la page d'accueil fait d'elle-même. Le bouton d'un formulaire n'est jamais cliqué.
    expect(fake.hits.filter((h) => h.method !== 'GET' && h.path !== '/api/preferences')).toEqual([])
    // Les lectures que les pages ne font pas elles-mêmes : celles du code du site, une fois chacune.
    const asked = fake.api().map((h) => h.path.split('?')[0])
    for (const path of ['/hampter/profiles/mine', `/hampter/characters/${ids[0]}`, '/hampter/script/mine', `/hampter/characters/${ids[0]}/analytics`]) {
      expect(asked.filter((p) => p === path).length, path).toBeGreaterThanOrEqual(1)
    }
    expect(await janitorVisible()).toBe(false)
    expect(leaks(data, 'jeton-de-test-tres-secret')).toEqual([])
    // Rien de ce que la page envoie n'est gardé.
    expect(leaks(data, 'moi@exemple.test')).toEqual([])

    expect(await call('auth', 'state')).toMatchObject({ status: 'connected', username: 'Anon_test' })
    expect(await byTitle('The Lighthouse Keeper Lies')).toMatchObject({ janitorId: ids[1], source: 'local', chats: 2000, messageCount: 20_000 })
    const imported = await byTitle('Your Bully Needs A Favour')
    expect(imported).toMatchObject({
      source: 'import', status: 'publie', tags: ['Female'], nsfw: true, chatName: 'Your', personalityRaw: 'A 24 year old accountant.',
      avatarUrl: 'https://ella.janitorai.com/bot-avatars/avatar0.webp?width=400', bioImageCount: 1
    })
    expect(imported.bio.manualHtml).toContain('Old bio')
    // Tous les messages sont là, dans l'ordre ; le premier est celui qui s'ouvre.
    expect((await call<FirstMessage[]>('messages', 'list', imported.id)).map((m) => [m.content, m.isSelected])).toEqual([['*She looks up.* "Hi."', true], ['*She is late.* "Sorry."', false]])
    // Le bot d'un autre créateur, glissé dans la liste, n'entre pas.
    expect((await bots()).map((b) => b.title).sort()).toEqual(['The Lighthouse Keeper Lies', 'Your Bully Needs A Favour'])
    expect(await call('tags', 'official')).toEqual(expect.arrayContaining(['Female', 'Male', 'Angst']))
    // Le projet local relié garde sa définition : rien n'est importé dessus sans que je le demande.
    expect(await byTitle('The Lighthouse Keeper Lies')).toMatchObject({ personalityRaw: '' })
    expect(await call('lorebooks', 'list')).toMatchObject([{ janitorId: 'lb-harbour', name: 'Harbour lore', entries: 3, characters: [ids[1]] }])
    const media = await call<MediaFolder[]>('media', 'list')
    expect(media.map((f) => [f.janitorId, f.parentId, f.files.map((x) => x.name)]).sort()).toEqual([['', null, ['profile_bg.webp']], [FOLDER, null, ['top-1.png']], [SUBFOLDER, FOLDER, []]])
    // Analytics : seulement pour le bot publié, taux calculés comme sur le site.
    const stats = await call<StatSnapshot[]>('stats', 'list')
    const full = stats.filter((s) => s.pageViews === 1200)
    expect(full.map((s) => s.range).sort()).toEqual(['7d', 'all'])
    expect(full[0]).toMatchObject({ newChats: 300, chatRate: 25, messagesPerChatter: 20, sessionSeconds: 600, favorites: 40, quickSkips: 10, chats: 1000 })
    expect((await call<{ settings: unknown }>('settings', 'get') as unknown as { pages: { lorebooks: string } }).pages.lorebooks).toBe('https://janitorai.com/scripts')
    if (process.env.JCS_SHOTS) {
      // Tour de toutes les sections de l'interface, une capture par écran.
      const dir = process.env.JCS_SHOTS
      // Le tour échoue si un écran plante ou écrit une erreur dans la console.
      const errors: string[] = []
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 800)) })
      page.on('pageerror', (e) => errors.push(String(e)))
      const shot = (name: string): Promise<Buffer> => page.screenshot({ path: join(dir, `${name.replace(/[^a-z0-9]+/gi, '-')}.png`) })
      const entry = (label: string): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: label, exact: true }).click()
      const tab = (label: string): Promise<void> => page.getByRole('tab', { name: label, exact: true }).click()
      const tour: [string, string[]][] = [
        ['Discover', ['Explore', 'Liked']], ['Chats', ['Personas']], ['Characters', []], ['Studio', ['Lorebooks', 'Create', 'Gallery', 'PhotoCraft']]
      ]
      for (const [name, tabs] of tour) {
        await entry(name)
        if (tabs.length === 0) { await wait(1000); await shot(name) }
        for (const label of tabs) {
          await tab(label)
          await wait(1000)
          await shot(`${name}-${label}`)
        }
      }
      const avatar = page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ })
      for (const label of ['Notifications', 'Replies', 'Advanced']) {
        await avatar.click()
        await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: new RegExp(`^${label}`) }).click()
        await wait(700)
        await shot(label)
      }
      await entry('Studio')
      await page.getByRole('tab', { name: 'Lorebooks', exact: true }).click()
      await page.getByRole('button', { name: 'Open Harbour lore' }).click()
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Tell me about the harbour')
      await page.getByRole('button', { name: 'Send' }).click()
      await wait(800)
      await shot('Lorebook-editor')
      await entry('Discover')
      await page.getByRole('button', { name: /^The Trending Girl/ }).first().click()
      await wait(1000)
      await shot('Discover-bot')
      await entry('Characters')
      await wait(500)
      await page.getByRole('button', { name: /^Actions for The Lighthouse/ }).click()
      await wait(300)
      await shot('Card-menu')
      await page.keyboard.press('Escape')
      await choose(page.getByLabel('View'), 'stats')
      await wait(900)
      await shot('Characters-stats')
      await choose(page.getByLabel('View'), 'cards')
      await page.getByRole('button', { name: /^Your Bully/ }).first().click()
      await wait(1200)
      await shot('Bot')
      for (const [id, label] of [['images', 'Images'], ['stats', 'Statistics'], ['tags', 'Tag-numbers'], ['export', 'Export'], ['planning', 'Planning']] as const) {
        await choose(page.getByLabel('Tools'), id)
        await wait(700)
        await shot(`Bot-${label}`)
      }
      await choose(page.getByLabel('Tools'), 'none')
      await page.locator('#messages').scrollIntoViewIfNeeded()
      await wait(400)
      await shot('Bot-messages')
      await page.getByText('Lorebooks', { exact: true }).last().scrollIntoViewIfNeeded()
      await shot('Bot-end')
      await page.keyboard.press('Control+k')
      await wait(400)
      await shot('Palette')
      await page.keyboard.press('Escape')
      await page.setViewportSize({ width: 480, height: 820 })
      await wait(700)
      await shot('Narrow-bot')
      for (const name of ['Characters', 'Lorebooks']) {
        await entry('Create')
        await tab(name)
        await wait(700)
        await shot(`Narrow-${name}`)
      }
      await page.setViewportSize({ width: 1520, height: 840 })
      expect(errors).toEqual([])
    }
  }, 200_000)
  it('resynchronise à la demande, une requête par seconde au plus', async () => {
    await until(async () => (await bots()).filter((b) => (b as Bot & { avatarImage: string | null }).avatarImage).length >= 2, 'avatars en cache')
    fake.hits = []
    expect(await call('sync', 'bots')).toEqual({ created: 0, updated: 2, removed: 0 })
    await until(async () => (await call<unknown[]>('janitor', 'queue')).length === 0, 'file vide')
    // Avatars déjà en cache : une seule page de la liste part, le total est atteint.
    expect(fake.hits.map((h) => h.path.replace(/\?.*page=(\d+).*$/, '?page=$1'))).toEqual(['/hampter/characters/v2/mine?page=1'])
    expect(fake.api().every((h) => h.auth === TOKEN)).toBe(true)
    for (let i = 1; i < fake.hits.length; i++) expect(fake.hits[i]!.at - fake.hits[i - 1]!.at).toBeGreaterThanOrEqual(950)
  })
  it('range Created du plus récent au plus ancien, avec les dates de Janitor', async () => {
    const mine = (await bots()).filter((b) => b.janitorId)
    for (const bot of mine) expect(new Date(bot.createdAt).getTime()).toBe(Math.floor(new Date(fake.characters.find((c) => c.id === bot.janitorId)!.created_at).getTime()))
    await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Characters', exact: true }).click()
    const wanted = [...await bots()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((b) => b.title)
    await until(async () => JSON.stringify(await page.locator('main h3').allInnerTexts()) === JSON.stringify(wanted), 'ordre Created')
  })
  it('remplit les messages laissés vides par l’ancienne version, sans toucher aux miens', async () => {
    const online = fake.characters[0]!
    const before = online.first_messages
    online.first_messages = ['*She looks up.* "Hi."', 'Second scene.', 'Third scene.', 'Fourth scene.']
    const id = (await bots()).find((b) => b.janitorId === online.id)!.id
    const [first] = await call<FirstMessage[]>('messages', 'list', id)
    await call('messages', 'save', ['*She looks up.* "Hi."', '', 'My own third.', ''].map((content, n) => ({ ...first!, id: `${first!.id}-${n}`, position: n, content, isSelected: n === 0 })))
    execFileSync('python3', ['-I', '-c', 'import sqlite3, sys; db = sqlite3.connect(sys.argv[1], timeout=5); db.execute("DELETE FROM settings WHERE key = \'_messagesRead\'"); db.commit()', join(data, 'studio.db')])
    await call('sync', 'all')
    expect((await call<FirstMessage[]>('messages', 'list', id)).map((m) => m.content)).toEqual(['*She looks up.* "Hi."', 'Second scene.', 'My own third.', 'Fourth scene.'])
    online.first_messages = before
    await call('messages', 'save', before.map((content, n) => ({ ...first!, id: `${first!.id}-${n}`, position: n, content, isSelected: n === 0 })))
  }, 120_000)
  it('retire un bot importé qui n’est plus sur mon compte, garde celui où j’ai travaillé', async () => {
    const extra = ['Somebody Else’s Bot', 'Edited Here First'].map((name, i) => ({ ...fake.characters[0]!, id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${i}`, name }))
    fake.characters.push(...extra)
    expect(await call('sync', 'bots')).toEqual({ created: 2, updated: 2, removed: 0 })
    await call('bots', 'update', (await byTitle('Edited Here First')).id, { title: 'Edited Here Twice' })
    fake.characters.splice(-2)
    expect(await call('sync', 'bots')).toEqual({ created: 0, updated: 2, removed: 1 })
    expect((await bots()).map((b) => b.title).sort()).toEqual(['Edited Here Twice', 'The Lighthouse Keeper Lies', 'Your Bully Needs A Favour'])
    expect(readdirSync(join(data, 'cleanup')).filter((f) => f.endsWith('.db'))).toHaveLength(1)
    await call('bots', 'remove', (await byTitle('Edited Here Twice')).id)
  })
})

describe('Chats dans l’app', () => {
  const chat = (): (typeof fake.chats)[number] => fake.chats.find((c) => c.id === '1')!
  const options = { personaId: null, model: null }
  const asked = (): { hit: (typeof fake.hits)[number]; body: { generateMode: string; userConfig: Record<string, unknown>; chatMessages: { message: string }[] } } => {
    const hit = fake.hits.findLast((h) => h.path === '/generateAlpha')!
    return { hit, body: JSON.parse(hit.body) }
  }
  it('répond avec mon proxy, enregistre la conversation sur Janitor et ne garde ni clé ni définition cachée', async () => {
    fake.hits = []
    expect(await call('chats', 'models')).toMatchObject({ active: 'px-1', userName: 'Anon_test', models: [{ id: 'janitor', label: 'Janitor’s model', proxy: false, prompt: 'janitor' }, { id: 'px-1', label: 'My Mimo', proxy: true, prompt: 'proxy' }], library: false, backgroundUrl: null, settings: { temperature: 0.9, maxTokens: null, context: null, streaming: true, autoscroll: true, colorfulEditing: false } })
    await page.evaluate(() => { const w = window as never as { live: { text: string }[]; bridge: { on(e: string, f: (p: { text: string }) => void): void } }; w.live = []; w.bridge.on('chat', (p) => w.live.push(p)) })
    fake.pace = 90
    const done = await call<ChatDetail>('chats', 'send', '1', 'How are you?', options)
    fake.pace = 5
    expect(done.messages.at(-1)).toMatchObject({ isBot: true, text: '*She smiles.* "Hello again."' })
    expect(chat().messages.map((m) => m.message).slice(-2)).toEqual(['How are you?', '*She smiles.* "Hello again."'])
    // Le texte est arrivé petit à petit.
    expect(await page.evaluate(() => new Set((window as never as { live: { text: string }[] }).live.map((x) => x.text).filter(Boolean)).size)).toBeGreaterThan(1)
    const proxy = fake.hits.find((h) => h.host.startsWith('proxy.example.test'))!
    expect(proxy.auth).toBe(`Bearer ${PROXY_KEY}`)
    expect(JSON.parse(proxy.body)).toMatchObject({ model: 'mimo-test', stream: true, messages: [{ content: HIDDEN }, {}, {}, {}, { message: 'How are you?' }] })
    expect(proxy.body).not.toContain('debug')
    expect(asked().body).toMatchObject({ generateMode: 'NEW', userConfig: { reverseProxyKey: PROXY_KEY, openAiModel: 'mimo-test' } })
    expect(asked().body.userConfig.proxyConfigurations).toBeUndefined()
    expect(JSON.stringify(done) + JSON.stringify(await page.evaluate(() => (window as never as { live: unknown[] }).live))).not.toMatch(new RegExp(`${HIDDEN}|${PROXY_KEY}`))
    expect(leaks(data, PROXY_KEY)).toEqual([])
    expect(leaks(data, HIDDEN)).toEqual([])
  })
  it('régénère, garde la version choisie et efface l’autre quand la conversation avance', async () => {
    fake.replies = ['"Better."']
    const again = await call<ChatDetail>('chats', 'reply', '1', 'again', options)
    expect(asked().body.chatMessages.at(-1)!.message).toBe('How are you?')
    const [old, fresh] = again.messages.slice(-2)
    expect([old!.isMain, fresh!.isMain]).toEqual([false, true])
    await call('chats', 'pick', '1', old!.id)
    await call('chats', 'send', '1', 'Fine.', { personaId: 'p-robin', model: 'janitor' })
    expect(chat().messages.some((m) => m.id === fresh!.id)).toBe(false)
    expect(chat().messages.find((m) => m.id === old!.id)!.is_main).toBe(true)
    expect(chat().messages.at(-2)).toMatchObject({ message: 'Fine.', metadata: { persona_id: 'p-robin', persona_name: 'Robin' } })
    // Le modèle de Janitor répond directement : rien ne part vers un proxy.
    expect(asked().body.userConfig.api).toBe('janitor')
  })
  it('Stop garde ce qui est déjà écrit', async () => {
    fake.pace = 300
    fake.replies = ['One two three four five six seven eight nine ten.']
    const reply = call<ChatDetail>('chats', 'send', '1', 'Count.', options)
    await until(() => page.evaluate(() => (window as never as { live: { text: string }[] }).live.some((x) => x.text.startsWith('One two'))), 'début de la réponse')
    await call('chats', 'stop', '1')
    const text = (await reply).messages.at(-1)!.text
    fake.pace = 5
    expect(text).toMatch(/^One/)
    expect(text).not.toContain('ten.')
    expect(chat().messages.at(-1)!.message).toBe(text)
  })
  it('montre les refus de Janitor sans insister ni bloquer le reste', async () => {
    const before = chat().messages.length
    for (const [status, body, code] of [[449, { match: 'x' }, 'SAFETY'], [429, { code: 'BUDGET_EXHAUSTED', reset_at: '2026-12-23T00:00:00Z' }, 'CHAT'], [403, { code: 'JANITOR_ROUTER_DISABLED' }, 'CHAT']] as const) {
      fake.refuse = { status, body }
      fake.hits = []
      expect(await refusal('chats', 'reply', '1', 'again', { personaId: null, model: 'janitor' })).toBe(code)
      expect(fake.hits.filter((h) => h.path === '/generateAlpha')).toHaveLength(1)
    }
    fake.refuse = null
    expect(chat().messages).toHaveLength(before)
    expect((await call<{ blocked: string | null }>('auth', 'state')).blocked).toBeNull()
  })
  const configured = (path: string): unknown[] => fake.hits.filter((h) => h.method === 'PATCH' && h.path === path).map((h) => JSON.parse(Buffer.from(h.body, 'latin1').toString('utf8')) as unknown)
  const PROFILE = '/hampter/profiles/mine'
  const TABLE = '/hampter/api-settings'
  const settingsPart = (name: string): Promise<void> => page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: new RegExp(`^${name}`) }).click()
  const openChatSettings = async (): Promise<void> => {
    await page.reload()
    await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('heading', { name: 'Generation' }).waitFor()
  }
  const exact = async (label: string, value: string): Promise<void> => {
    await page.getByLabel(`${label}, exact value`).fill(value)
    await page.getByLabel(`${label}, exact value`).press('Enter')
  }
  it('règle les réponses là où Janitor les range, compte déplacé ou non', async () => {
    // Ancien rangement : tout est dans le profil, et le prompt n'est qu'un texte.
    fake.hits = []
    await openChatSettings()
    await exact('Temperature', '0.7')
    await exact('Top P', '0.85')
    await until(() => configured(PROFILE).length === 1, 'un seul envoi')
    expect(configured(PROFILE)).toEqual([{ config: { generation_settings: { temperature: 0.7, top_p: 0.85 } } }])
    await settingsPart('Instructions')
    expect(await page.getByLabel('Prompt name').count()).toBe(0)
    await page.getByLabel('Prompt text').fill('Écris court.')
    await page.getByLabel('Prompt text').blur()
    await until(() => configured(PROFILE).length === 2, 'prompt')
    expect(configured(PROFILE)[1]).toEqual({ config: { proxy_global_prompt: 'Écris court.' } })

    // Compte déplacé : le site n'écoute plus que « api-settings ».
    fake.table = { config: structuredClone(fake.config), slots: { proxy_global_prompt: 'pr-0' }, prompts: [{ id: 'pr-0', name: 'Test', content: 'Be kind.', kind: 'system' }, { id: 'pr-9', name: 'A prefill', content: 'x', kind: 'prefill' }] }
    fake.table.config.generation_settings.temperature = 0.5
    fake.hits = []
    await openChatSettings()
    await until(async () => (await page.getByLabel('Temperature, exact value').inputValue()) === '0.5', 'valeur du nouveau rangement')
    await exact('Context size', '48000')
    await exact('Frequency penalty', '-9')
    await settingsPart('Instructions')
    expect(await page.getByLabel('Prompt text').inputValue()).toBe('Be kind.')
    await page.getByLabel('Prefill', { exact: true }).click()
    await page.getByLabel('Prefill text').fill('She says:')
    await page.getByLabel('Forbidden words').fill('ministrations')
    await page.getByLabel('Forbidden words').press('Enter')
    await until(() => (fake.table!.config.bad_words as string[] | undefined)?.length === 1, 'mot interdit')
    expect(fake.table.config).toMatchObject({ bad_words: ['ministrations'], generation_settings: { temperature: 0.5, context_length: 48_000, frequency_penalty: -2, prefill_enabled: true, prefill_text: 'She says:' } })
    // Rien ne part vers l'ancien endroit, et un seul mot change un seul champ.
    expect(configured(PROFILE)).toEqual([])
    await page.getByRole('button', { name: 'Remove ministrations' }).click()
    await until(() => (fake.table!.config.bad_words as string[]).length === 0, 'mot retiré')
    await page.getByRole('button', { name: 'Undo' }).first().click()
    await until(() => (fake.table!.config.bad_words as string[]).length === 1, 'mot remis')

    // Bibliothèque de prompts : modifier, créer, ne rien envoyer.
    const choice = page.getByLabel('Global prompt', { exact: true }).first()
    await until(async () => (await choices(choice)).join() === 'None,Test,New prompt…', 'bibliothèque')
    await page.getByLabel('Prompt text').fill('Be kind and brief.')
    await page.getByLabel('Prompt text').blur()
    await until(() => fake.table!.prompts.find((p) => p.id === 'pr-0')!.content === 'Be kind and brief.', 'prompt modifié')
    await choose(choice, 'new')
    await page.getByLabel('Prompt name').fill('Slow burn')
    await page.getByLabel('Prompt text').fill('Take your time.')
    await page.getByLabel('Prompt text').blur()
    await until(() => fake.table!.prompts.length === 3, 'prompt créé')
    const made = fake.table.prompts[0]!
    expect(made).toMatchObject({ name: 'Slow burn', content: 'Take your time.', kind: 'system' })
    await until(() => fake.table!.slots.proxy_global_prompt === made.id, 'prompt utilisé')
    await until(async () => (await chosen(choice)) === made.id, 'prompt choisi')

    // Tout part avec le message suivant.
    await call('chats', 'send', '1', 'Settings?', options)
    expect(asked().body.userConfig).toMatchObject({ bad_words: ['ministrations'], proxy_global_prompt: 'Take your time.', generation_settings: { temperature: 0.5, prefill_text: 'She says:' } })
    await choose(choice, '')
    await until(() => fake.table!.slots.proxy_global_prompt === null, 'aucun prompt')
    expect(leaks(data, PROXY_KEY)).toEqual([])
  })
  it('refuse d’écrire quand Janitor ne dit pas où sont les réglages', async () => {
    fake.hits = []
    fake.broken = TABLE
    await call('chats', 'models')
    expect(await refusal('chats', 'configure', { temperature: 1 })).toBe('APP')
    expect(configured(PROFILE).concat(configured(TABLE))).toEqual([])
    // L'affichage reste dans le profil : il passe, et je peux toujours discuter.
    await call('chats', 'configure', { autoscroll: true })
    expect(configured(PROFILE)).toEqual([{ config: { enable_chat_autoscroll: true } }])
    fake.broken = null
    await call('chats', 'models')
  })
  it('change le texte, le fond et le défilement des conversations', async () => {
    fake.hits = []
    await openChatSettings()
    await settingsPart('Chat look')
    const background = join(work, 'sunset.png')
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), background)
    await pick([background])
    await page.getByRole('button', { name: 'Choose an image' }).click()
    await page.getByRole('button', { name: 'Remove the background' }).waitFor({ timeout: 20_000 })
    expect(fake.hits.find((h) => h.path === '/hampter/upload/uploadFile')!.body).toBe('{"extension":"webp","type":"background-image"}')
    await exact('Background opacity', '25')
    await exact('Background blur', '2')
    await exact('Font size', '18')
    await choose(page.getByLabel('Font family'), { label: 'VT323 (Retro)' })
    await page.getByLabel('Dialogue colour code').fill('ff8a7a')
    await page.getByLabel('Dialogue colour code').press('Enter')
    await page.getByLabel('Text colour code').fill('pas une couleur')
    await page.getByLabel('Text colour code').press('Enter')
    expect(await page.getByLabel('Text colour code').inputValue()).toBe('#FFFFFF')
    await page.getByLabel('Enable autoscroll').click()
    await page.getByLabel('Colorful message editing').click()
    await until(() => fake.config.chat_custom_colorful_editing === true, 'apparence enregistrée')
    expect(fake.config).toMatchObject({ chat_custom_background_opacity: 25, chat_custom_background_blur: 2, chat_custom_font_size: 18, chat_custom_font_family: '"VT323", monospace', chat_custom_dialogue_color: '#ff8a7a', enable_chat_autoscroll: false })
    expect(configured(TABLE)).toEqual([])
    await wait(700)
    for (const name of ['Replies', 'Instructions', 'Janitor account', 'ComfyUI', 'General', 'Backup', 'About and updates', 'Chat look']) {
      await settingsPart(name)
      await wait(400)
      await shot(`Settings-${name}`)
    }
    await page.getByRole('heading', { name: 'While chatting' }).scrollIntoViewIfNeeded()
    await shot('Chat-settings-text')

    await call('chats', 'send', '1', 'A long story, please.', options)
    await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Chats', exact: true }).click()
    await page.getByRole('button', { name: /^The Trending Girl/ }).click()
    const quote = page.locator('[data-message] .chat-text span').first()
    await quote.waitFor()
    const seen = await quote.evaluate((el) => { const s = getComputedStyle(el); return [s.color, s.fontSize, s.fontFamily] })
    expect(seen).toEqual(['rgb(255, 138, 122)', '18px', 'VT323, monospace'])
    expect(await page.evaluate(async () => (await document.fonts.load('18px VT323')).length)).toBe(1)
    const image = page.locator('[data-chat-background]')
    expect(await image.evaluate((el) => [(el as HTMLImageElement).src.replace(/avatar-\d+/, 'x'), el.style.opacity, el.style.filter])).toEqual(['https://ella.janitorai.com/background-image/x.webp', '0.25', 'blur(2px)'])

    // Sans défilement automatique, la réponse s'écrit sans emporter l'écran.
    const box = page.locator('ol[aria-label="Messages"]').locator('..')
    fake.pace = 25
    fake.replies = [Array.from({ length: 160 }, (_, i) => `*Line* ${i}.\n\n`).join('')]
    await page.getByLabel('Your message').fill('Go on.')
    await page.getByLabel('Your message').press('Enter')
    await page.getByText('Line', { exact: true }).nth(3).waitFor()
    const top = await box.evaluate((el) => el.scrollTop)
    await until(async () => (await page.getByRole('button', { name: 'Stop' }).count()) === 0, 'réponse finie', 30_000)
    await wait(300)
    expect(Math.abs((await box.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(60)
    expect(await box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(500)
    fake.pace = 5
    await box.evaluate((el) => { el.scrollTop = 0 })
    await wait(300)
    await shot('Chat-custom')
    const first = page.locator('[data-message]').first()
    await first.hover()
    await first.getByRole('button', { name: 'Edit' }).click()
    expect(await page.locator('.chat-edit-colorful .chat-dialogue').first().evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 138, 122)')
    await shot('Chat-edit')
    await page.keyboard.press('Escape')

    // Tout remettre comme au départ, en un clic, et pouvoir revenir en arrière.
    await openChatSettings()
    await settingsPart('Chat look')
    await page.getByRole('button', { name: 'Reset text settings' }).click()
    await until(() => fake.config.chat_custom_font_size === 16, 'texte remis à zéro')
    expect(fake.config).toMatchObject({ chat_custom_font_family: 'inherit', chat_custom_dialogue_color: '', chat_custom_foreground_color: '#FFFFFF' })
    await page.getByRole('button', { name: 'Remove the background' }).click()
    await until(() => fake.config.chat_custom_background_image === '', 'fond retiré')
    await call('chats', 'configure', { autoscroll: true, colorfulEditing: false })
    fake.table = null
    await call('chats', 'models')
  })
  it('affiche la conversation et la fiche sans exécuter ce que contient la bio', async () => {
    const nav = page.getByRole('navigation', { name: 'Main menu' })
    await nav.getByRole('button', { name: 'Chats', exact: true }).click()
    await page.getByRole('button', { name: /^The Trending Girl/ }).click()
    await page.getByText('She waves at Anon_test.').waitFor()
    const { x, y } = (await page.getByLabel('Your message').boundingBox())!
    expect(x > 0 && y < 840).toBe(true)
    await wait(1500)
    await shot('Chat')
    await page.getByRole('button', { name: 'About Mira', exact: true }).click()
    await page.getByRole('button', { name: 'Open the full page' }).click()
    await page.getByText('Loved every minute.').waitFor({ timeout: 30_000 })
    await page.frameLocator('iframe[title="Character bio"]').getByText('A slow burn.').waitFor()
    expect(await page.evaluate(() => 'hacked' in window || document.querySelector<HTMLIFrameElement>('iframe[title="Character bio"]')!.contentDocument!.querySelector('script, [onclick]') !== null)).toBe(false)
    await idle()
    await shot('Bot-page')
    await page.getByRole('button', { name: '@Stranger_dev' }).first().click()
    await page.getByText('I write slow burns.').waitFor()
    await idle()
    await shot('Creator')
    await page.setViewportSize({ width: 480, height: 820 })
    await nav.getByRole('button', { name: 'Chats', exact: true }).click()
    await page.getByRole('button', { name: /^The Trending Girl/ }).click()
    await page.getByText('She waves at Anon_test.').waitFor()
    await wait(700)
    await shot('Narrow-chat')
    expect(await nav.isVisible()).toBe(false)
    await page.setViewportSize({ width: 1520, height: 840 })
    await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  })
})

describe('page perso d’un créateur', () => {
  const nav = (name: string): Promise<void> => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name, exact: true }).click()
  const frame = (): FrameLocator => page.frameLocator('iframe[title="Page of Stranger_dev"]')
  const css = (selector: string, name: string): Promise<string> => frame().locator(selector).first().evaluate((el, key) => getComputedStyle(el).getPropertyValue(key), name)
  it('s’ouvre depuis la carte d’un bot, telle qu’il l’a décorée, sans rien exécuter', async () => {
    fake.decor = {
      style: { background_color: '#331144', text_color: '#ffee00', background_image: 'https://images.example.test/bg.png', background_opacity: 40, custom_style: '.pp-uc-title{letter-spacing:7px}' },
      about_me: `<style>.pp-cc-wrapper{border:3px solid rgb(1, 200, 3)} .pp-uc-about-me{background:url(https://images.example.test/deco.png)}</style>
<div class="hero" onclick="window.top.hacked=1"><h1>Welcome **home**</h1></div><script>window.top.hacked = 1</script><iframe src="https://evil.example.test/"></iframe><form action="https://evil.example.test/"><input name="x"></form>

My **slow** burns. [Ko-fi](https://ko-fi.com/stranger) · [the girl](https://janitorai.com/characters/${ids[2]}_the-girl)`
    }
    const failed: string[] = []
    page.on('requestfailed', (r) => failed.push(`${r.url()} ${r.failure()?.errorText}`))
    await page.reload()
    await nav('Discover')
    await page.getByRole('link', { name: '@Stranger_dev' }).first().click()
    await frame().getByText('Welcome').waitFor({ timeout: 30_000 })
    await frame().locator('.pp-cc-wrapper').first().waitFor()
    expect(await css('.pp-cc-wrapper', 'border-top-color')).toBe('rgb(1, 200, 3)')
    expect(await css('.pp-uc-title', 'letter-spacing')).toBe('7px')
    expect(await css('.pp-uc-title', 'color')).toBe('rgb(255, 238, 0)')
    expect(await frame().locator('.pp-uc-about-me strong').allInnerTexts()).toEqual(['slow'])
    expect(await frame().locator('script, iframe, form, input, [onclick]').count()).toBe(0)
    expect(await page.evaluate(() => 'hacked' in window)).toBe(false)
    // Ses images partent bien (l'adresse de test ne sert pas d'image) ; le reste n'est jamais demandé.
    await until(async () => failed.some((f) => f.includes('images.example.test/deco.png')), 'image du créateur')
    expect(failed.filter((f) => f.includes('images.example.test') && f.includes('BLOCKED_BY_CLIENT'))).toEqual([])
    expect(failed.filter((f) => f.includes('evil.example.test'))).toEqual([])
    await idle()
    await shot('Creator-custom')
  })
  it('ses liens restent dans l’app', async () => {
    const url = page.url()
    await frame().getByRole('link', { name: 'Ko-fi' }).click()
    await page.getByText('Link to ko-fi.com copied.').waitFor()
    await frame().locator('.pp-uc-follow-button').click()
    await until(async () => fake.followed.size === 1, 'créateur suivi')
    await frame().getByText('FOLLOWING').waitFor()
    await frame().getByRole('link', { name: 'the girl' }).click()
    await page.getByRole('button', { name: 'Start RP Chat' }).waitFor()
    expect(page.url()).toBe(url)
    fake.followed.clear()
    fake.decor = {}
  })
  it('montre les images bord à bord et la liste des créateurs', async () => {
    await nav('Discover')
    await page.getByRole('button', { name: /^The Trending Girl/ }).first().waitFor()
    const fits = await page.locator('main .bot-img').evaluateAll((all) => all.map((el) => getComputedStyle(el).objectFit))
    expect(fits.length > 0 && fits.every((f) => f === 'cover')).toBe(true)
    await wait(800)
    await shot('Discover-images')
    await page.getByRole('tab', { name: 'Creators' }).click()
    await page.getByRole('button', { name: /^@Stranger_dev/ }).waitFor({ timeout: 30_000 })
    await shot('Discover-creators')
    await page.getByRole('tab', { name: 'Explore' }).click()
  })
})

describe('écritures', () => {
  let bot: Bot
  let pending: PendingWrite
  const oldBio = '<p><img src="https://ella.janitorai.com/media-approved/old.webp"></p><p>Old bio</p>'
  const newBio = '<p><img src="https://ella.janitorai.com/media-approved/new.webp"></p>\n<div><p><img src="https://ella.janitorai.com/media-approved/about.webp"></p><p>Nouvelle bio, « é » compris</p></div>'

  // Je clique moi-même sur le bouton de la page : l'app ne le fait jamais.
  it('prepare calcule le diff sans rien envoyer', async () => {
    bot = await byTitle('Your Bully Needs A Favour')
    await call('bots', 'update', bot.id, { bio: { ...bot.bio, manualHtml: newBio } })
    // Les lectures de l'écran Chats, ouvert juste avant, finissent d'abord.
    await idle()
    fake.hits = []
    pending = await call('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['bio'] })
    expect(pending.diffs).toEqual([{ field: 'bio', label: 'Bio', before: oldBio, after: newBio }])
    expect(pending.notes.join(' ')).toContain('Update Character')
    expect(fake.api().map((h) => h.method)).toEqual(['GET'])
  })
  it('annuler invalide la confirmation', async () => {
    const other = await call<PendingWrite>('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['bio'] })
    await call('write', 'cancel', other.token)
    expect(await refusal('write', 'commit', other.token)).toBe('APP')
    expect(fake.api().every((h) => h.method === 'GET')).toBe(true)
  })
  it('commit ouvre la page de Janitor déjà remplie ; rien ne part avant mon clic, et seul le champ choisi change', async () => {
    fake.hits = []
    const before = structuredClone(fake.characters[0]!)
    await call('write', 'commit', pending.token)
    expect(await refusal('write', 'commit', pending.token)).toBe('APP')
    await formReady(before.name)
    expect(writes()).toEqual([])
    await clickSave()
    await until(async () => (await call<LogEntry[]>('log', 'list'))[0]?.field === 'Bio', 'journal')
    expect(writes().map((h) => `${h.method} ${h.path}`)).toEqual([`PATCH /hampter/characters/${ids[0]}`])
    expect(fake.characters[0]).toMatchObject({ ...before, description: newBio })
    expect((await call<LogEntry[]>('log', 'list'))[0]).toMatchObject({ botId: bot.id, field: 'Bio', before: oldBio, after: newBio, ok: true })
    await idle()
  }, 60_000)
  it('restaure la version précédente, elle aussi après confirmation', async () => {
    const version = (await call<BotVersion[]>('bots', 'versions', bot.id)).find((v) => v.origin === 'remote')!
    const restore = await call<PendingWrite>('write', 'prepare', { kind: 'restore', versionId: version.id })
    expect(fake.characters[0]!.description).toBe(newBio)
    await call('write', 'commit', restore.token)
    await formReady(fake.characters[0]!.name)
    await clickSave()
    await until(() => fake.characters[0]!.description === oldBio, 'bio restaurée')
    await idle()
  }, 60_000)
  it('un passage en Limited arrive bien en Limited, malgré le brouillon rouvert en Limitless', async () => {
    await call('bots', 'update', bot.id, { nsfw: false })
    const save = await call<PendingWrite>('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['nsfw', 'greetings'] })
    expect(save.diffs.map((d) => [d.field, d.after])).toEqual([['nsfw', 'Limited (SFW)']])
    await call('write', 'commit', save.token)
    await formReady(fake.characters[0]!.name)
    await until(() => inJanitor(() => (document.getElementById('is_nsfw-limited') as HTMLInputElement).checked).catch(() => false), 'case Limited')
    await clickSave()
    await until(() => !fake.characters[0]!.is_nsfw, 'Limited en ligne')
    expect(fake.characters[0]!.first_messages).toHaveLength(2)
    await idle()
  }, 60_000)
  it('fermer la fenêtre sans cliquer : rien n’est envoyé, l’app le dit et permet de recommencer', async () => {
    await call('bots', 'update', bot.id, { scenario: 'A rainy office.' })
    fake.hits = []
    const save = await call<PendingWrite>('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['scenario'] })
    await call('write', 'commit', save.token)
    await formReady(fake.characters[0]!.name)
    await wait(1500)
    await hideJanitor()
    await until(async () => (await call<LogEntry[]>('log', 'list'))[0]?.ok === false, 'échec au journal')
    expect(writes()).toEqual([])
    expect(fake.characters[0]!.scenario).toBe('')
    await call('bots', 'update', bot.id, { scenario: '' })
  }, 60_000)
  it('« Update Character » ne prépare que ce qui a changé, jamais la visibilité', async () => {
    fake.hits = []
    const push = await call<PendingWrite>('write', 'prepare', { kind: 'push', botId: bot.id })
    expect(push.diffs.map((d) => d.field)).toContain('bio')
    expect(push.diffs.map((d) => d.field)).not.toContain('visibility')
    expect(fake.api().every((h) => h.method === 'GET')).toBe(true)
    await call('write', 'cancel', push.token)
  })
  it('visibilité et proxy partent directement, sans ouvrir de page', async () => {
    fake.characters[0]!.is_public = false
    fake.characters[0]!.description = newBio
    await call('bots', 'update', bot.id, { visibility: 'private', allowProxy: true })
    fake.hits = []
    const publish = await call<PendingWrite>('write', 'prepare', { kind: 'publish', botId: bot.id })
    expect(publish.diffs.map((d) => d.field).sort()).toEqual(['allowProxy', 'visibility'])
    expect(writes()).toEqual([])
    await call('write', 'commit', publish.token)
    expect(writes().map((h) => [h.method, h.path, h.auth, JSON.parse(h.body)])).toEqual([
      ['PATCH', `/hampter/characters/${ids[0]}`, TOKEN, { allow_proxy: true }],
      ['POST', `/hampter/characters/${ids[0]}/publish`, TOKEN, { desired_new_public_state: true }]
    ])
    expect(await call<Bot>('bots', 'get', bot.id)).toMatchObject({ status: 'publie', visibility: 'public', allowProxy: true })
    expect(fake.characters[0]).toMatchObject({ is_public: true, allow_proxy: true })
  })
  it('le style ne bloque jamais un envoi ; un âge sous 18 ans et une image perso, si', async () => {
    await call('bots', 'update', bot.id, { bio: { ...bot.bio, manualHtml: '<div>`</div>' } })
    const allowed = async (field: string): Promise<void> => {
      const free = await call<PendingWrite>('write', 'prepare', { kind: 'fields', botId: bot.id, fields: [field] })
      expect(free.diffs.map((d) => d.field)).toEqual([field])
      await call('write', 'cancel', free.token)
    }
    await allowed('bio')
    await call('bots', 'update', bot.id, { bio: { ...bot.bio, manualHtml: '<p><img src="https://x.test/perso/a.webp"></p>' } })
    expect(await refusal('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['bio'] })).toBe('LINT')
    const messages = await call<FirstMessage[]>('messages', 'list', bot.id)
    await call('messages', 'save', messages.map((m, i) => ({ ...m, isSelected: i === 0, content: i === 0 ? '*{{char}} waves.* "Hi."' : m.content })))
    await allowed('greetings')
    await call('messages', 'save', messages.map((m, i) => ({ ...m, isSelected: i === 0, content: i === 0 ? '*She is 15 years old.* "Hi."' : m.content })))
    expect(await refusal('write', 'prepare', { kind: 'fields', botId: bot.id, fields: ['greetings'] })).toBe('LINT')
  })
})

describe('images et dossier perso', () => {
  let bot: Bot
  let images: BotImage[]
  it('importe, sépare perso, n’envoie que le public validé', async () => {
    // Le fond de conversation, envoyé par un essai d'avant, ne compte pas ici.
    fake.stored = []
    bot = await byTitle('The Lighthouse Keeper Lies')
    const source = join(work, 'source.png')
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), source)
    await pick([source])
    expect(await call('images', 'import', bot.id, 'top')).toBe(1)
    expect(await call('images', 'import', bot.id, 'perso')).toBe(1)
    images = await call('images', 'list', bot.id)
    const secret = images.find((i) => i.slot === 'perso')!
    const top = images.find((i) => i.slot === 'top')!
    expect(existsSync(join(data, 'bots', bot.folder, 'perso', secret.file))).toBe(true)
    await call('images', 'update', top.id, { qcStatus: 'ok' })
    await call('images', 'update', secret.id, { qcStatus: 'ok' })
    const folder = await call<PendingWrite>('write', 'prepare', { kind: 'folder', botId: bot.id, name: 'Lighthouse "é"' })
    await call('write', 'commit', folder.token)
    const made = fake.folders.find((f) => f.name === 'Lighthouse "é"')!
    expect(await refusal('write', 'prepare', { kind: 'upload', botId: bot.id, imageIds: [top.id, secret.id] })).toBe('APP')
    const upload = await call<PendingWrite>('write', 'prepare', { kind: 'upload', botId: bot.id, imageIds: [top.id] })
    expect(fake.stored).toEqual([])
    await call('write', 'commit', upload.token)
    // Convertie en WebP comme le site, déposée à l'adresse signée sans mon jeton.
    expect(fake.stored).toHaveLength(1)
    expect(fake.stored[0]!.auth).toBeUndefined()
    expect(fake.stored[0]!.bytes.subarray(8, 12).toString('latin1')).toBe('WEBP')
    expect(fake.files.at(-1)).toMatchObject({ folder_id: made.id, name: top.file.replace(/\.\w+$/, '.webp') })
    expect(leaks(data, 'secret-signature')).toEqual([])
    images = await call('images', 'list', bot.id)
    expect(images.find((i) => i.slot === 'top')!.mediaUrl).toContain('https://ella.janitorai.com/media-approved/')
  })
  it('récupère les URLs affichées dans la page Media Library', async () => {
    await call('janitor', 'openPage', 'media', '')
    await until(async () => (await janitorUrl()).includes('media'), 'page Media Library')
    await wait(500)
    const found = await call<{ name: string; url: string }[]>('janitor', 'readMediaPage')
    expect(found).toEqual([{ name: 'top-1.png', url: 'https://ella.janitorai.com/media-approved/T0P.webp' }])
    const top = images.find((i) => i.slot === 'top')!
    expect(await call('images', 'matchUrls', bot.id, [{ name: top.file, url: found[0]!.url }])).toBe(1)
  })
  it('n’exporte jamais perso', async () => {
    const zip = await call<string>('exports', 'zip', bot.id)
    const json = await call<string>('exports', 'json', bot.id)
    const names = zipList(zip)
    expect(names).toContain(images.find((i) => i.slot === 'top')!.file)
    for (const text of [names, readFileSync(json, 'utf8')]) expect(text).not.toMatch(/[-/]perso[-/]|"perso"/i)
  })
})

describe('Media Library : un explorateur de dossiers', () => {
  const list = (): Promise<MediaFolder[]> => call<MediaFolder[]>('media', 'list')
  const send = async (request: object): Promise<void> => {
    const ask = await call<PendingWrite>('write', 'prepare', request)
    await call('write', 'commit', ask.token)
  }
  it('crée un sous-dossier, y envoie des images, les renomme, déplace et supprime', async () => {
    await idle()
    await send({ kind: 'folder', botId: null, name: 'Rain', parentId: FOLDER })
    await until(async () => (await list()).some((f) => f.name === 'Rain' && f.parentId === FOLDER), 'sous-dossier affiché')
    const rain = (await list()).find((f) => f.name === 'Rain')!.janitorId
    expect(await refusal('write', 'prepare', { kind: 'folder', botId: null, name: 'rain', parentId: FOLDER })).toBe('APP')

    const [good, bad] = ['storm.png', 'refused.png'].map((n) => join(work, n))
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), good!)
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), bad!)
    await pick([bad!, good!])
    const picked = await call<PickedFiles>('media', 'pick')
    const upload = await call<PendingWrite>('write', 'prepare', { kind: 'files', folderId: rain, pickId: picked.pickId })
    const res = await raw('write', 'commit', upload.token)
    // L'image refusée par la modération n'empêche pas l'autre, et la raison est affichée.
    expect(res).toMatchObject({ ok: false, error: { message: expect.stringContaining('test reason') as string } })
    const inRain = async (): Promise<string[]> => (await list()).find((f) => f.janitorId === rain)?.files.map((f) => f.name) ?? []
    await until(async () => (await inRain()).includes('storm.webp'), 'image affichée')

    const id = fake.files.find((f) => f.name === 'storm.webp')!.id
    await send({ kind: 'mediaRename', target: 'file', id, name: 'lightning.webp' })
    await until(async () => (await inRain()).includes('lightning.webp'), 'image renommée')
    await send({ kind: 'mediaMove', fileIds: [id], folderId: '' })
    await until(async () => (await list()).find((f) => f.janitorId === '')!.files.some((f) => f.id === id), 'image à la racine')
    expect(fake.files.find((f) => f.id === id)!.folder_id).toBeNull()
    await idle()
    await send({ kind: 'mediaDelete', fileIds: [id], folderIds: [rain] })
    await until(async () => !(await list()).some((f) => f.janitorId === rain || f.files.some((x) => x.id === id)), 'dossier et image partis')
    expect(fake.folders.some((f) => f.id === rain)).toBe(false)
    await idle()
  }, 90_000)
  it('ouvre un dossier dans l’interface et en ressort par la liste', async () => {
    await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Studio', exact: true }).click()
    await page.getByRole('tab', { name: 'Gallery' }).click()
    await page.getByRole('button', { name: 'Enlarge profile_bg.webp' }).waitFor()
    await page.getByRole('button', { name: 'Open the folder Lighthouse', exact: true }).dblclick()
    await page.getByRole('button', { name: 'Open the folder Storm' }).waitFor()
    await page.getByRole('button', { name: 'Enlarge top-1.png' }).waitFor()
    if (process.env.JCS_SHOTS) await page.screenshot({ path: join(process.env.JCS_SHOTS, 'Gallery-folder.png') })
    await choose(page.getByLabel('Folder', { exact: true }), '')
    await page.getByRole('button', { name: 'Enlarge profile_bg.webp' }).waitFor()
  })
})

describe('création sur Janitor', () => {
  it('publie un nouveau bot en un clic : page remplie avec l’avatar, je clique Create, l’app finit seule', async () => {
    const title = 'The Night Ferry Waits'
    const created = await call<Bot>('bots', 'create', title)
    await call('bots', 'update', created.id, { chatName: 'Maren', personalityRaw: 'A 28 year old ferry pilot.\nAll characters are 18+' })
    const messages = await call<FirstMessage[]>('messages', 'list', created.id)
    // Bio par blocs : ses images doivent partir avant elle.
    await call('bots', 'update', created.id, { bio: { ...created.bio, manualHtml: null }, tags: ['Female', 'Ferry pilot'], customTags: ['slow burn'] })
    await call('messages', 'save', messages.map((m, i) => ({ ...m, isSelected: i === 0, content: i === 0 ? '*She checks the tide.* "Boarding, {{user}}?"' : m.content })))
    const source = join(work, 'ferry.png')
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), source)
    await pick([source])
    await call('images', 'import', created.id, 'avatar')
    await pick([source])
    await call('images', 'import', created.id, 'top')
    for (const image of await call<BotImage[]>('images', 'list', created.id)) await call('images', 'update', image.id, { qcStatus: 'ok' })
    fake.hits = []
    const publish = await call<PendingWrite>('write', 'prepare', { kind: 'publish', botId: created.id })
    expect(publish.diffs.map((d) => d.field)).toEqual(['folder', 'images', 'avatar', 'title', 'chatName', 'bio', 'tags', 'customTags', 'nsfw', 'personality', 'greetings', 'visibility'])
    expect(writes()).toEqual([])
    await call('write', 'commit', publish.token)
    await formReady(title)
    // Dossier, image et avatar sont partis ; la fiche attend mon clic.
    expect(writes().map((h) => h.path.replace(/up\d+/, 'ID'))).toEqual(['/hampter/media/folders', '/hampter/media/files', '/hampter/media/files/ID/upload-complete', '/hampter/upload/uploadFile'])
    await clickSave()
    await until(async () => (await call<Bot>('bots', 'get', created.id)).status === 'publie', 'bot publié', 40_000)
    expect(await call<Bot>('bots', 'get', created.id)).toMatchObject({ janitorId: ids[3], visibility: 'public' })
    const online = fake.characters.find((c) => c.id === ids[3])!
    expect(online).toMatchObject({ name: title, chat_name: 'Maren', is_public: true, is_nsfw: true, first_messages: ['*She checks the tide.* "Boarding, {{user}}?"'] })
    expect(online.personality).toContain('A 28 year old ferry pilot.')
    expect(online.avatar).toMatch(/^avatar-\d+\.webp$/)
    expect(online.tags.map((t) => t.slug)).toEqual(['female'])
    // Un tag que Janitor ne connaît pas part comme tag personnalisé.
    expect([...online.custom_tags].sort()).toEqual(['Ferry pilot', 'slow burn'])
    expect(online.description).toContain('media-approved/up')
    await idle()
  }, 90_000)
})

describe('blocage', () => {
  const failing = async (status: number, html = false): Promise<void> => {
    await hideJanitor()
    fake.force = { status, html }
    fake.hits = []
    const codes = await Promise.all([refusal('sync', 'bots'), refusal('sync', 'bots'), refusal('sync', 'bots')])
    expect(codes).toEqual(['BLOCKED', 'BLOCKED', 'BLOCKED'])
    await wait(2500)
    // Une seule requête : la file est vidée, rien n'est retenté.
    expect(fake.api()).toHaveLength(1)
    expect(await janitorVisible()).toBe(true)
    expect(await refusal('sync', 'bots')).toBe('BLOCKED')
    expect(fake.api()).toHaveLength(1)
    fake.force = null
    await call('auth', 'resume')
    await call('sync', 'bots')
  }
  it('403', () => failing(403))
  it('429', () => failing(429))
  it('challenge Cloudflare servi en 503', () => failing(503, true))
  it('401 : session expirée, page de connexion rouverte', async () => {
    fake.force = { status: 401 }
    expect(await refusal('sync', 'bots')).toBe('EXPIRED')
    fake.force = null
    await until(() => janitorUrl().then((u) => u.endsWith('/login')), 'page de connexion')
    expect(await call('auth', 'state')).toMatchObject({ status: 'expired' })
  })
})

describe('enregistrement et sauvegarde', () => {
  it('autosave depuis l’interface, puis sauvegarde et restauration complètes', async () => {
    await page.reload()
    await wait(1000)
    const skip = page.getByRole('button', { name: 'Work offline' })
    if (await skip.isVisible()) await skip.click()
    await page.getByRole('button', { name: /Lighthouse Keeper/ }).first().click()
    const title = page.locator('#title')
    await title.fill('The Lighthouse Keeper Lies Twice')
    await until(async () => (await bots()).some((b) => b.title === 'The Lighthouse Keeper Lies Twice'), 'autosave')
    const zip = await call<string>('backup', 'create')
    const names = zipList(zip)
    expect(names).toMatch(/studio\.db/)
    expect(names).toMatch(/perso/)
    expect(names).not.toMatch(/secrets\.json/)
    await call('bots', 'update', (await byTitle('The Lighthouse Keeper Lies Twice')).id, { title: 'Perdu' })
    writeFileSync(join(work, 'faux.zip'), 'pas une archive')
    await pick([join(work, 'faux.zip')])
    expect(await refusal('backup', 'restore')).toBe('APP')
    expect((await bots()).some((b) => b.title === 'Perdu')).toBe(true)
    // La restauration relance l'app : ici on la ferme et on la rouvre nous-mêmes.
    await pick([zip])
    expect(await call('backup', 'restore')).toBe(true)
    await quit()
    await launch(data)
    expect((await bots()).map((b) => b.title)).toContain('The Lighthouse Keeper Lies Twice')
    expect((await bots()).map((b) => b.title)).not.toContain('Perdu')
    expect(readdirSync(data).some((f) => f.startsWith('studio.db.before-restore-'))).toBe(true)
  })
})

describe('trousseau', () => {
  it('chiffre les secrets et pré-remplit la connexion sans l’envoyer', async () => {
    await quit()
    const second = join(work, 'data-trousseau')
    mkdirSync(second)
    await launch(second, true)
    expect(await call('auth', 'credentialStatus')).toMatchObject({ canSave: true, backend: 'secret-service' })
    await call('auth', 'saveCredentials', 'moi@exemple.test', 'motdepasse-de-test')
    expect(leaks(second, 'motdepasse-de-test')).toEqual([])

    fake.hits = []
    await call('auth', 'openLogin')
    await until(() => inJanitor(() => (document.querySelector('input[type=password]') as HTMLInputElement)?.value === 'motdepasse-de-test'), 'pré-remplissage')
    await wait(500)
    expect(fake.hits.some((h) => h.path === '/api/submitted')).toBe(false)

    const zip = await call<string>('backup', 'create')
    expect(zipList(zip)).not.toMatch(/secrets/)
  })
  it('une clé de site va dans le trousseau, jamais en clair ni dans les réglages', async () => {
    const second = join(work, 'data-trousseau')
    await call('settings', 'setSecret', 'pixaiKey', 'sk-cle-de-test')
    expect((await call<SecretStatus>('settings', 'secretStatus')).pixaiKey).toBe('chiffré')
    expect(JSON.stringify(await call('settings', 'get'))).not.toContain('sk-cle')
    expect(leaks(second, 'sk-cle')).toEqual([])
    await call('settings', 'setSecret', 'pixaiKey', '')
  })
  it('garde la connexion dans le trousseau, et la retrouve au démarrage suivant', async () => {
    const second = join(work, 'data-trousseau')
    await signIn()
    await wait(3000)
    expect(leaks(second, 'cookie-de-session-de-test')).toEqual([])
    expect((await call<{ status: string }>('auth', 'state')).status).toBe('connected')
  }, 180_000)
})
