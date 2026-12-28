/**
 * La règle des 3 clics : chaque action part du menu et se termine en trois boutons au plus.
 * Comptent : boutons, entrées du menu, onglets, cartes. Ne comptent pas : écrire, choisir dans une liste, faire défiler.
 */
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BotImage, Lorebook, PromptBoard, Settings, Team } from '../../src/shared/types'
import { fakeComfy } from './fakeComfy.mjs'
import { ids, STRANGER } from './fakeJanitor'
import { choices, choose as pickIn, chosen, bots, byTitle, call, clickSave, clipboard as clip, fake, formReady, hideJanitor, idle, inJanitor, janitorUrl, janitorVisible, janitorWindow, page, pick, ROOT, signIn, start, stop, until, wait, work, writes, raw } from './harness'

const OUT = process.env.JCS_CLICKS
let clicks = 0
const tap = async (target: Locator): Promise<void> => {
  await target.click({ timeout: 10_000 })
  clicks++
}
const button = (name: string | RegExp, exact = true): Locator => page.getByRole('button', typeof name === 'string' ? { name, exact } : { name }).first()
const menu = (name: string): Promise<void> => tap(page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name, exact: true }))
const tab = (name: string): Promise<void> => tap(page.getByRole('tab', { name, exact: true }))
const press = (name: string | RegExp, inside: Locator = page.locator('body')): Promise<void> => tap(inside.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first())
const more = async (label: string, item: string): Promise<void> => {
  await press(label)
  await tap(page.getByRole('menuitem', { name: item, exact: true }))
}
/** Tout ce qui se règle : l'avatar, puis une ligne de la liste. */
const account = async (item: string): Promise<void> => {
  await tap(page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ }))
  await tap(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: new RegExp(`^${item}`) }))
}
const workers = async (): Promise<void> => { await account('Advanced'); await tap(page.getByRole('main').getByRole('button', { name: 'Workers', exact: true })) }
const choose = (label: string, value: string | { label: string }): Promise<unknown> => pickIn(page.getByLabel(label, { exact: true }).first(), value)
/** Le « Undo » du bon message : un plus ancien peut encore être à l'écran. */
const undo = (about: string): Promise<void> => page.locator('[data-sonner-toast]').filter({ hasText: about }).getByRole('button', { name: 'Undo' }).first().click()
const saw = (text: string | RegExp): Promise<void> => page.getByText(text).first().waitFor({ timeout: 15_000 })
const settings = (): Promise<Settings> => call<Settings>('settings', 'get')

const janitorSize = async (): Promise<number[] | undefined> => (await janitorWindow())?.size

/** Un chemin : `go` clique depuis le menu, puis `check` vérifie le résultat. */
function path(action: string, way: string, expected: number, go: () => Promise<void>, check?: () => Promise<unknown>): void {
  it(`${action} : ${way}`, async () => {
    clicks = 0
    let used = 0
    try {
      await go()
      used = clicks
      await check?.()
    } catch (e) {
      if (OUT) await page.screenshot({ path: `${OUT}.${action.replace(/[^\p{L}]+/gu, '-')}.png` })
      throw e
    }
    expect(used).toBe(expected)
    // Son plan du chat range la conversation entière sous « ⋯ » : quatre clics depuis le menu, deux une fois dedans.
    // Et il a rangé Workers sous « Advanced » : ce qu'on y lance à la main est à quatre clics.
    expect(used).toBeLessThanOrEqual(/^(Chats → la conversation → ⋯|Avatar → Advanced → Workers →)/.test(way) ? 4 : 3)
    if (OUT) appendFileSync(OUT, `${JSON.stringify({ action, way, used })}\n`)
  }, 60_000)
}

const comfy = fakeComfy(join(work, 'comfy-out'))
const picture = (name: string): string => {
  const to = join(work, name)
  copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), to)
  return to
}

beforeAll(async () => {
  await start(true)
  await signIn()
  await call('settings', 'set', { comfyUrl: `http://127.0.0.1:${await comfy.listen()}` })
  await page.reload()
  await page.getByRole('navigation', { name: 'Main menu' }).waitFor()
}, 180_000)
afterAll(async () => {
  await stop()
  await comfy.die()
})

describe('menu', () => {
  it('une seule barre : quatre entrées, l’avatar en bas avec le reste', async () => {
    const nav = page.getByRole('navigation', { name: 'Main menu' })
    expect((await nav.getByRole('button').allInnerTexts()).slice(0, 4)).toEqual(['Discover', 'Chats', 'Characters', 'Studio'])
    await nav.getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('navigation', { name: 'Settings sections' }).waitFor()
    const rows = await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button').allInnerTexts()
    expect(rows.map((t) => t.split('\n')[0]!.trim())).toEqual(['Notifications', 'Replies', 'Instructions', 'Chat look', 'ComfyUI', 'Online engines', 'Theme', 'General', 'Backup', 'About and updates', 'Janitor account', 'Following', 'Advanced'])
    expect(await page.getByText('Workers', { exact: true }).count()).toBe(0)
  })
  it('les onglets sont ceux du plan, et chaque écran a au plus un bouton corail', async () => {
    const plan: [string, string[]][] = [
      ['Discover', ['Explore', 'Creators', 'Liked']], ['Chats', ['Chats', 'Personas']], ['Characters', []], ['Studio', ['Lorebooks', 'Create', 'Gallery', 'PhotoCraft']]
    ]
    for (const [entry, tabs] of plan) {
      await menu(entry)
      await until(async () => (await page.getByRole('tab').allInnerTexts()).join() === tabs.join(), `onglets de ${entry}`)
      for (const name of tabs) {
        await tab(name)
        await wait(400)
        const coral = await page.locator('main button[data-variant="default"]').allInnerTexts()
        expect(coral.length, `${entry} / ${name} : ${coral.join(', ')}`).toBeLessThanOrEqual(1)
      }
    }
  })
  path('Ouvrir la recherche', 'Avatar → Search (ou Ctrl+K)', 2, async () => { await tap(page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ })); await press('Search the app') }, async () => {
    await page.getByPlaceholder('A bot, a screen, an action…').waitFor()
    await page.keyboard.press('Escape')
  })
  path('Voir les notifications', 'Avatar → Notifications', 2, () => account('Notifications'), () => page.getByRole('heading', { name: 'Notifications' }).waitFor())
  path('Voir les créateurs suivis', 'Avatar → Following', 2, () => account('Following'), () => until(() => fake.hits.some((h) => h.path === '/hampter/following/v2/myfollowing'), 'créateurs suivis'))
  path('Ouvrir une notification', 'Avatar → Notifications → la notification', 3, async () => { await account('Notifications'); await press(/published a bot/) }, async () => { await button('Start RP Chat').waitFor(); expect(fake.notices[0]!.isRead).toBe(true) })
})

describe('Discover', () => {
  const card = (): Promise<void> => press(/^The Trending Girl/)
  path('Suivre un créateur', 'Discover → la carte → Follow', 3, async () => { await menu('Discover'); await card(); await press('Follow') }, async () => {
    await button('Following').waitFor({ timeout: 30_000 })
    // L'écran change avant la réponse de Janitor.
    await until(() => [...fake.followed].join() === STRANGER, 'suivi sur Janitor')
  })
  path('Ne plus suivre', 'Discover → la carte → Following', 3, async () => { await menu('Discover'); await card(); await press('Following') }, async () => {
    await button('Follow').waitFor({ timeout: 30_000 })
    await until(() => fake.followed.size === 0, 'plus suivi sur Janitor')
  })
  path('Garder un bot', 'Discover → ⋯ de la carte → Like', 3, async () => { await menu('Discover'); await more('Actions for The Trending Girl', 'Like') }, () => until(() => fake.favorites.has(ids[2]), 'favori sur Janitor'))
  path('Discuter depuis Liked', 'Discover → Liked → Chat', 3, async () => { await menu('Discover'); await tab('Liked'); await press('Chat') }, () => page.getByLabel('Your message').waitFor({ timeout: 30_000 }))
  path('Retirer de Liked', 'Discover → Liked → cœur', 3, async () => { await menu('Discover'); await tab('Liked'); await press('Unlike The Trending Girl') }, async () => { await saw('Nothing liked yet'); await until(() => fake.favorites.size === 0, 'favori retiré de Janitor') })
  path('Garder depuis la page du bot', 'Discover → la carte → cœur', 3, async () => { await menu('Discover'); await card(); await press('Like') }, () => button('Unlike').waitFor())
  path('Exporter en PNG', 'Discover → ⋯ de la carte → Export PNG', 3, async () => { await menu('Discover'); await more('Actions for The Trending Girl', 'Export PNG') }, async () => {
    const file = join(work, 'data/downloads/The Trending Girl.png')
    await until(() => existsSync(file), 'carte PNG')
    expect(readFileSync(file).includes('chara')).toBe(true)
  })
  path('Exporter en PNG depuis Liked', 'Discover → Liked → Export PNG', 3, async () => { await menu('Discover'); await tab('Liked'); await press('Export PNG of The Trending Girl') }, () => until(() => existsSync(join(work, 'data/downloads/The Trending Girl (2).png')), 'seconde carte'))
  path('Chiffres d’un tag', 'Discover → Look it up', 2, async () => { await idle(); await menu('Discover'); await page.getByLabel('Search Janitor').fill('roommate'); await press(/^Look it up/) }, async () => { await saw('42 bots on Janitor'); await page.getByLabel('Search Janitor').fill('') })
  path('Écrire un commentaire', 'Discover → la carte → Comment', 3, async () => { await menu('Discover'); await card(); await page.getByLabel('Write a comment').fill('Nice'); await press('Comment') }, () => until(() => fake.reviews.some((r) => r.content === 'Nice' && r.is_like), 'commentaire publié'))
  path('Supprimer mon commentaire', 'Discover → la carte → Delete', 3, async () => { await menu('Discover'); await card(); await press('Delete my comment') }, () => until(() => !fake.reviews.some((r) => r.content === 'Nice'), 'commentaire supprimé après 10 secondes', 25_000))
  path('Aimer un commentaire', 'Discover → la carte → cœur du commentaire', 3, async () => { await menu('Discover'); await card(); await press('Like the comment of Stranger_dev') }, () => until(() => fake.reviews[0]!.like_count === 4, 'like'))
  path('Répondre à un commentaire', 'Discover → la carte → Reply', 3, async () => { await menu('Discover'); await card(); await page.getByLabel('Reply to Stranger_dev').fill('Thanks!'); await press('Reply') }, () => until(() => fake.reviews[0]!.replies.some((r) => r.content === 'Thanks!'), 'réponse publiée'))
  path('Voir un créateur', 'Discover → @créateur sur la carte', 2, async () => { await menu('Discover'); await tap(page.locator('main').getByRole('link', { name: '@Stranger_dev', exact: true }).first()) }, () => saw('I write slow burns.'))
  path('Chercher dans tout Janitor', 'Discover → la carte trouvée', 2, async () => { await menu('Discover'); await page.getByLabel('Search Janitor').fill('harbor nights'); await press(/^Harbor Nights/) }, async () => { await button('Start RP Chat').waitFor(); await menu('Discover'); await page.getByLabel('Search Janitor').fill('') })
  path('Chercher un créateur', 'Discover → le créateur trouvé', 2, async () => { await menu('Discover'); await page.getByLabel('Search Janitor').fill('@stranger'); await press(/^@Stranger_dev/) }, async () => { await saw('I write slow burns.'); await menu('Discover'); await page.getByLabel('Search Janitor').fill('') })
  path('Suivre un créateur proposé', 'Discover → Creators → Follow', 3, async () => { await menu('Discover'); await tab('Creators'); await press('Follow Stranger_dev') }, async () => { await until(() => fake.followed.has(STRANGER), 'créateur suivi'); await button('Unfollow Stranger_dev').click(); await until(() => !fake.followed.has(STRANGER), 'plus suivi') })
  path('Ouvrir un bot d’un créateur proposé', 'Discover → Creators → l’image', 3, async () => { await menu('Discover'); await tab('Creators'); await press('Open The Trending Girl') }, async () => { await button('Start RP Chat').waitFor(); await menu('Discover'); await tab('Explore') })
  path('Discuter avec un bot', 'Discover → la carte → Start RP Chat', 3, async () => { await menu('Discover'); await card(); await press('Start RP Chat') }, async () => {
    await page.getByLabel('Your message').waitFor({ timeout: 30_000 })
    expect(fake.chats.length).toBeGreaterThan(1)
  })
})

describe('Chats', () => {
  const open = async (): Promise<void> => { await menu('Chats'); await press(/^The Trending Girl/) }
  const ready = (): Promise<void> => page.getByRole('button', { name: 'Send' }).waitFor({ timeout: 30_000 })
  path('Reprendre un chat', 'Chats → la conversation', 2, open, () => page.getByLabel('Your message').waitFor({ timeout: 30_000 }))
  path('Envoyer un message', 'Chats → la conversation → Send', 3, async () => { await open(); await page.getByLabel('Your message').fill('Good evening'); await press('Send') }, async () => { await saw('Hello again.'); await ready() })
  path('Régénérer la réponse', 'Chats → la conversation → Regenerate', 3, async () => { fake.replies = ['"Second version."']; await open(); await press('Regenerate') }, async () => { await saw('Second version.'); await saw('2/2'); await ready() })
  path('Revoir l’autre version', 'Chats → la conversation → ‹', 3, async () => { await open(); await press('Previous version') }, () => saw('1/2'))
  path('Continuer la réponse', 'Chats → la conversation → Continue', 3, async () => { fake.replies = ['*And she leaves.*']; await open(); await press('Continue') }, async () => { await saw('And she leaves.'); await ready() })
  path('Modifier un message', 'Chats → la conversation → Edit', 3, async () => { await open(); await press('Edit', page.locator('main ol li').nth(1)); await page.getByLabel('Edit the message').fill('Good morning'); await page.keyboard.press('Control+Enter') }, () => until(() => fake.chats.some((c) => c.messages.some((x) => x.message === 'Good morning')), 'message modifié'))
  path('Supprimer un message', 'Chats → la conversation → ⋯ du message → Delete', 4, async () => { await open(); await page.locator('main ol li').nth(1).hover(); await press('Message actions', page.locator('main ol li').nth(1)); await tap(page.getByRole('menuitem', { name: 'Delete', exact: true })) }, () => until(() => !fake.chats.some((c) => c.messages.some((x) => x.message === 'Good morning')), 'message supprimé après 10 secondes', 25_000))
  path('Écrire la mémoire du chat', 'Chats → la conversation → ⋯ → Memory (enregistrée en fermant)', 4, async () => { await open(); await press('Chat actions'); await press('Memory'); await page.locator('#chat-memory').fill('She hates rain.'); /* le menu finit de se fermer : il prendrait la touche */ await wait(400); await page.keyboard.press('Escape') }, () => until(() => fake.chats.some((c) => c.summary === 'She hates rain.'), 'mémoire'))
  path('Régler les réponses sans quitter le chat', 'Chats → la conversation → ⋯ → Chat settings', 4, async () => { await open(); await press('Chat actions'); await press('Chat settings') }, async () => { await page.getByRole('dialog', { name: 'Chat panel' }).getByLabel('Temperature', { exact: true }).waitFor(); await button('Close the panel').click() })
  path('Voir l’image du bot en grand', 'Chats → la conversation → son image', 3, async () => { await open(); await press('Show the picture of Mira') }, async () => { await page.getByRole('dialog', { name: 'Picture of Mira' }).waitFor(); await button('Close the picture').click() })
  path('Lire la description du bot', 'Chats → la conversation → son nom', 3, async () => { await open(); await press('About Mira') }, async () => { await page.frameLocator('iframe[title="Character bio"]').getByText('A slow burn.').waitFor(); await page.keyboard.press('Escape') })
  path('Changer de modèle', 'Chats → la conversation (liste Model)', 2, async () => { await open(); await choose('Model', { label: 'Janitor’s model' }) }, () => choose('Model', { label: 'My Mimo' }))
  path('Changer de persona', 'Chats → la conversation (liste Persona)', 2, async () => { await open(); await choose('Persona', { label: 'Robin' }) }, () => choose('Persona', { label: 'Anon_test' }))
  path('Recommencer avec ce bot', 'Chats → ⋯ de la conversation → New chat', 3, async () => { fake.hits = []; await menu('Chats'); await more('Actions for The Trending Girl', 'New chat') }, () => until(() => fake.hits.some((h) => h.method === 'POST' && h.path === '/hampter/chats'), 'nouveau chat'))
  path('Cacher la liste des chats', 'Chats → la conversation → Hide your chats', 3, async () => { await open(); await press('Hide your chats') }, async () => {
    const list = page.getByRole('complementary', { name: 'Your chats' })
    expect(await list.isVisible()).toBe(false)
    // Le choix reste d'une fois sur l'autre, et le menu ramène toujours la liste.
    await page.reload()
    await open()
    await page.getByLabel('Your message').waitFor({ timeout: 30_000 })
    expect(await list.isVisible()).toBe(false)
    if (OUT) await page.screenshot({ path: `${OUT}.cachee.png` })
    await button('Show your chats').click()
    expect(await list.isVisible()).toBe(true)
  })
  path('Ouvrir la vraie page', 'Chats → la conversation → ⋯ → Open on Janitor', 4, async () => { fake.hits = []; await open(); await press('Chat actions'); await press('Open on Janitor') }, () => until(() => fake.hits.some((h) => /^\/chats\/\d+$/.test(h.path)), 'page de Janitor'))
  path('Supprimer un chat', 'Chats → ⋯ de la conversation → Delete', 3, async () => { fake.hits = []; await menu('Chats'); await press('Actions for The Trending Girl'); await tap(page.getByRole('menuitem', { name: /^Delete/ })) }, () => until(() => fake.hits.some((h) => h.method === 'DELETE' && /^\/hampter\/chats\/\d+$/.test(h.path)), 'chat supprimé après 10 secondes', 25_000))
  path('Créer une persona', 'Chats → Personas → Create Persona', 3, async () => { await menu('Chats'); await tab('Personas'); await page.locator('#new-persona-name').fill('Alex'); await press('Create Persona') }, async () => {
    await until(() => fake.personas.some((p) => p.name === 'Alex'), 'persona créée')
    await button('Delete Alex').waitFor()
  })
  path('Modifier une persona', 'Chats → Personas (enregistré seul)', 2, async () => { await menu('Chats'); await tab('Personas'); await page.locator('#p-robin-name').fill('Robin B.'); await page.locator('#p-robin-look').focus() }, () => until(() => fake.personas.some((p) => p.name === 'Robin B.' && p.appearance === 'Tall, freckles.'), 'persona modifiée'))
  it('Undo ramène une persona, sans rien envoyer', async () => {
    await button('Delete Alex').click()
    await undo('Alex')
    await button('Delete Alex').waitFor()
    await wait(10_500)
    expect(fake.personas).toHaveLength(2)
  })
  path('Supprimer une persona', 'Chats → Personas → Delete', 3, async () => { await menu('Chats'); await tab('Personas'); await press('Delete Alex') }, async () => {
    expect(fake.personas).toHaveLength(2)
    await until(() => fake.personas.length === 1, 'persona supprimée après 10 secondes', 20_000)
  })
})

describe('Characters', () => {
  const mine = 'Your Bully Needs A Favour'
  const keeper = 'The Lighthouse Keeper Lies'
  path('Créer un bot', 'Characters → Create Character → Publish', 3, async () => {
    await menu('Characters')
    await press('Create Character')
    // Image choisie dans la fenêtre du système : c'est une liste, elle ne compte pas.
    await page.locator('#title').waitFor()
    const blank = (await bots()).find((b) => b.title === '')!
    await pick([picture('new.png')])
    await call('images', 'import', blank.id, 'avatar')
    await page.locator('#title').fill('The Night Ferry Waits')
    await page.locator('#personality').fill('A 28 year old ferry pilot.')
    // La bio s'écrit telle qu'on la verra ; aucun avis de style nulle part, et l'app laisse poster.
    await page.frameLocator('#bio').getByRole('textbox', { name: 'Bio' }).fill('No top image, `free` style.')
    await page.locator('#messages textarea').first().fill('{{char}} waves. Boarding?')
    await until(async () => (await byTitle('The Night Ferry Waits'))?.personalityRaw?.includes('ferry') ?? false, 'enregistrement seul')
    await page.getByAltText('Bot avatar').waitFor()
    await press('Publish')
  }, async () => {
    await formReady('The Night Ferry Waits')
    // Janitor vérifie que je suis humain : ce clic-là est sur sa page, l'app ne le fait jamais.
    expect(writes().some((h) => h.path === '/hampter/characters')).toBe(false)
    // L'image part même sans contrôle qualité, et seule une petite fenêtre s'ouvre, bouton sélectionné.
    expect(writes().some((h) => h.path === '/hampter/upload/uploadFile')).toBe(true)
    expect(await janitorSize()).toEqual([560, 340])
    expect(await inJanitor(() => document.activeElement?.id)).toBe('save')
    // Entrée sur un bouton sélectionné vaut un clic.
    await inJanitor(() => (document.activeElement as HTMLElement).click())
    await until(async () => (await byTitle('The Night Ferry Waits')).status === 'publie', 'bot publié', 40_000)
    expect(await janitorVisible()).toBe(false)
    expect(fake.characters.find((c) => c.name === 'The Night Ferry Waits')).toMatchObject({ is_public: true, first_message: '{{char}} waves. Boarding?' })
    await idle()
  })
  it('Publish sur une fiche vide va droit au champ manquant et n’envoie rien', async () => {
    fake.hits = []
    await menu('Characters')
    await button('Create Character').click()
    await page.locator('#title').waitFor()
    await button('Publish').click()
    await until(() => page.evaluate(() => document.activeElement?.closest('#bot-image') !== null), 'image d’abord')
    const blank = (await bots()).find((b) => b.title === '')!
    await pick([picture('x.png')])
    await button('Choose an image').click()
    await page.getByAltText('Bot avatar').waitFor()
    await button('Publish').click()
    await until(() => page.evaluate(() => document.activeElement?.id === 'title'), 'puis le titre')
    expect(writes()).toEqual([])
    await call('bots', 'remove', blank.id)
    await menu('Characters')
  })
  path('Modifier un bot', 'Characters → la carte → Save', 3, async () => { fake.hits = []; await menu('Characters'); await press(new RegExp(`^${mine}`)); await page.locator('#scenario').fill('A rainy office.'); await press('Save') }, async () => {
    await formReady(mine)
    await clickSave()
    await until(() => fake.characters[0]!.scenario === 'A rainy office.', 'fiche modifiée')
    await idle()
  })
  it('un changement hors des règles est refusé, et la page va au champ', async () => {
    fake.hits = []
    await page.locator('#scenario').fill('She is 15 years old.')
    await button('Save').click()
    await until(() => page.evaluate(() => document.activeElement?.id === 'scenario' && document.querySelector('[data-sonner-toast]')?.textContent?.includes('Scenario') === true), 'champ refusé')
    expect(writes()).toEqual([])
    await page.locator('#scenario').fill('A rainy office.')
    await wait(800)
  })
  path('Changer la visibilité', 'Characters → la carte → Save', 3, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await choose('Visibility', 'private'); await press('Save') }, async () => {
    await until(() => !fake.characters[0]!.is_public, 'bot privé')
    await idle()
  })
  it('un ![](adresse) écrit dans un message se voit en image sous le champ', async () => {
    await menu('Characters')
    await button(new RegExp(`^${mine}`)).click()
    const field = page.getByLabel(/^Message 1/)
    const before = await field.inputValue()
    await field.fill(`${before}\n\n![](https://ella.janitorai.com/media-approved/scene.webp)`)
    const seen = page.getByRole('group', { name: 'Images in this text' }).locator('img')
    await until(async () => await seen.count() === 1, 'image sous le message')
    expect(await seen.getAttribute('src')).toBe('https://ella.janitorai.com/media-approved/scene.webp')
    await field.fill(before)
    await until(async () => await seen.count() === 0, 'image partie avec son texte')
    await wait(800)
  })
  path('Relier un lorebook et une musique', 'Characters → la carte → Save', 3, async () => {
    await menu('Characters')
    await press(new RegExp(`^${mine}`))
    await choose('Add a lorebook', { label: 'Harbour lore' })
    await until(async () => (await byTitle(mine)).lorebooks !== null, 'lorebook choisi')
    await press('Save')
  }, async () => {
    await until(() => fake.scripts[0]!.characters.some((c) => c.id === ids[0]), 'lorebook relié')
    await page.getByLabel('Add a SoundCloud track').fill('https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/293000111')
    await until(async () => (await byTitle(mine)).music === '293000111', 'musique')
    expect((await settings()).tracks).toMatchObject([{ id: '293000111' }])
    await pickIn(page.getByLabel('Music', { exact: true }), '')
    await idle()
  })
  path('Ajouter un message', 'Characters → la carte → Add a message', 3, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await press('Add a message') }, async () => {
    expect(await page.locator('#messages textarea').count()).toBe(3)
    await button('Delete message 3').click()
    await undo('Message 3 deleted')
    expect(await page.locator('#messages textarea').count()).toBe(3)
    await button('Delete message 3').click()
    expect(await page.locator('#messages textarea').count()).toBe(2)
  })
  path('Inviter un ami', 'Characters → la carte → Invite a friend', 3, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await press('Invite a friend') }, async () => {
    await saw('Work on this together')
    const link = (await call<Team[]>('team', 'list'))[0]!.link!
    await until(async () => await clip() === link, 'lien copié')
    await page.keyboard.press('Escape')
  })
  path('Retrouver le lien', 'Characters → la carte → les avatars', 3, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await press(/^Working together/) }, async () => { await saw((await call<Team[]>('team', 'list'))[0]!.link!); await page.keyboard.press('Escape') })
  path('Arrêter le partage', 'Characters → ⋯ de la carte → Stop sharing', 3, async () => { await menu('Characters'); await more(`Actions for ${mine}`, 'Stop sharing') }, () => until(async () => (await call<Team[]>('team', 'list')).length === 0, 'partage arrêté'))
  path('Rejoindre un ami', 'Characters → Join a friend', 2, async () => { await menu('Characters'); await press('Join a friend') }, async () => { await page.getByLabel('Invite link', { exact: true }).waitFor(); await page.keyboard.press('Escape') })
  path('Revenir à une ancienne version', 'Characters → la carte (liste Version)', 2, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await page.locator('#scenario').waitFor() }, async () => {
    const list = page.getByLabel('Version', { exact: true })
    await until(async () => (await choices(list)).length > 1, 'versions')
    await pickIn(list, { index: 1 })
    await saw('Version loaded')
    await undo('Version loaded')
    await wait(400)
  })
  path('Importer une image du bot', 'Characters → la carte → Import (liste Tools)', 3, async () => { await pick([picture('g1.png'), picture('g2.png')]); await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'images'); await press('Import') }, async () => {
    await until(async () => (await call<BotImage[]>('images', 'list', (await byTitle(keeper)).id)).filter((i) => i.slot === 'gallery').length === 2, 'images')
    // Convertie en WebP dès l'ajout.
    expect((await call<BotImage[]>('images', 'list', (await byTitle(keeper)).id)).every((i) => i.file.endsWith('.webp'))).toBe(true)
  })
  path('Contrôler une image', 'Characters → la carte (liste Quality)', 2, async () => { await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'images'); await pickIn(page.getByLabel(/^Quality of/).first(), 'ok') }, async () => {
    const id = (await byTitle(keeper)).id
    await until(async () => (await call<BotImage[]>('images', 'list', id)).some((i) => i.qcStatus === 'ok'), 'image acceptée')
  })
  path('Envoyer ses images sur Janitor', 'Characters → la carte → Upload (liste Tools)', 3, async () => { await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'images'); await press('Upload 1 image(s)') }, () => until(() => fake.stored.some((s) => s.path.includes('/media/')), 'image envoyée'))
  path('Générer une image du bot', 'Characters → la carte → Generate (liste Tools)', 3, async () => { await idle(); await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'images'); await press('Generate') }, () => until(() => comfy.state.prompts.length >= 1, 'génération'))
  path('Lire les tags', 'Characters → la carte → Read the tags (liste Tools)', 3, async () => { await idle(); fake.hits = []; await menu('Characters'); await press(new RegExp(`^${mine}`)); await choose('Tools', 'tags'); await press('Read the tags') }, () => until(() => fake.hits.some((h) => h.path.includes('custom_tags')), 'lecture des tags'))
  path('Choisir l’image du bot', 'Characters → la carte → Change the image', 3, async () => { await pick([picture('face.png')]); await menu('Characters'); await press(new RegExp(`^${mine}`)); await press('Change the image') }, async () => {
    const id = (await byTitle(mine)).id
    await until(async () => (await call<BotImage[]>('images', 'list', id)).some((i) => i.slot === 'avatar' && i.chosen), 'image choisie')
  })
  path('Télécharger une image du bot', 'Characters → la carte → Download (liste Tools)', 3, async () => { await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'images'); await press(/^Download /) }, () => saw(/^Saved: /))
  path('Exporter le bot en ZIP', 'Characters → la carte → ZIP (liste Tools)', 3, async () => { await idle(); await menu('Characters'); await press(new RegExp(`^${mine}`)); await choose('Tools', 'export'); await press('ZIP') }, () => saw(/^Saved: .*\.zip/))
  path('Copier la fiche', 'Characters → la carte → Whole sheet (liste Tools)', 3, async () => { await menu('Characters'); await press(new RegExp(`^${mine}`)); await choose('Tools', 'export'); await press('Whole sheet') }, async () => { await saw('Whole sheet: copied.'); expect(await clip()).toContain('accountant') })
  // Le 15 du mois prochain. Choisir un jour dans le calendrier compte comme choisir dans une liste.
  const day = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 15)
  path('Planifier une sortie', 'Characters → la carte → la date (liste Tools)', 3, async () => { await menu('Characters'); await press(new RegExp(`^${keeper}`)); await choose('Tools', 'planning'); await tap(page.locator('#planned')); await button('Next month').click(); await button(day.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })).click() }, () => until(async () => (await byTitle(keeper)).plannedAt?.startsWith(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-15`) ?? false, 'date'))
  path('Faire un strip', 'Characters → ⋯ de la carte → Strip Maker', 3, async () => { await menu('Characters'); await more(`Actions for ${keeper}`, 'Strip Maker') }, async () => {
    await page.getByAltText('Strip', { exact: true }).waitFor()
    const id = (await byTitle(keeper)).id
    const strips = async (): Promise<BotImage[]> => (await call<BotImage[]>('images', 'list', id)).filter((i) => i.slot === 'gallery')
    const before = (await strips()).length
    await choose('Layout', 'column')
    await wait(1500)
    expect((await strips()).length).toBe(before)
    await page.keyboard.press('Escape')
  })
  path('Envoyer seulement la bio', 'Characters → ⋯ de la carte → Save only the bio', 3, async () => {
    const bot = await byTitle(mine)
    await call('bots', 'update', bot.id, { bio: { ...bot.bio, manualHtml: '<p><img src="https://ella.janitorai.com/media-approved/new.webp"></p><p><img src="https://ella.janitorai.com/media-approved/line.webp"></p><p>New bio</p>' } })
    await menu('Characters')
    await more(`Actions for ${mine}`, 'Save only the bio')
  }, async () => {
    await formReady(mine)
    await clickSave()
    await until(() => fake.characters[0]!.description.includes('New bio'), 'bio en ligne')
    await idle()
  })
  path('Recharger depuis Janitor', 'Characters → ⋯ de la carte → Reload from Janitor', 3, async () => { fake.characters[0]!.scenario = 'Changed on the site.'; await menu('Characters'); await more(`Actions for ${mine}`, 'Reload from Janitor') }, () => until(async () => (await byTitle(mine)).scenario === 'Changed on the site.', 'fiche relue'))
  path('Ouvrir le bot sur Janitor', 'Characters → ⋯ de la carte → Open on Janitor', 3, async () => { await menu('Characters'); await more(`Actions for ${mine}`, 'Open on Janitor') }, async () => {
    await until(janitorVisible, 'fenêtre Janitor')
    await until(() => janitorUrl().then((u) => u.includes(ids[0])), 'page du bot')
    expect((await janitorSize())![0]).toBeGreaterThan(1000)
    await hideJanitor()
  })
  path('Voir les statistiques', 'Characters (liste View)', 1, async () => { await menu('Characters'); await choose('View', 'stats') }, () => button('Read the numbers').waitFor())
  path('Lire les statistiques', 'Characters → Read the numbers (liste View)', 2, async () => { await idle(); fake.hits = []; await menu('Characters'); await choose('View', 'stats'); await press('Read the numbers') }, async () => {
    await until(() => fake.hits.some((h) => h.path.includes('/analytics')), 'statistiques')
    await choose('View', 'cards')
    await idle()
  })
  path('Épingler un commentaire', 'Characters → la carte → Pin (liste Tools)', 3, async () => {
    fake.reviews.push({ ...fake.reviews[0]!, id: 'rv-mine', character_id: ids[0], content: 'Best bully.', replies: [] })
    await menu('Characters')
    await press(new RegExp(`^${mine}`))
    await choose('Tools', 'comments')
    await press('Pin the comment')
  }, async () => {
    await until(() => fake.reviews.some((r) => r.id === 'rv-mine' && r.is_pinned), 'commentaire épinglé')
    await page.getByText('pinned', { exact: false }).first().waitFor()
    await press('Unpin the comment')
    await until(() => fake.reviews.some((r) => r.id === 'rv-mine' && !r.is_pinned), 'commentaire détaché')
  })
  path('Supprimer le commentaire de quelqu’un sur mon bot', 'Characters → la carte → Delete (liste Tools)', 3, async () => {
    await menu('Characters')
    await press(new RegExp(`^${mine}`))
    await choose('Tools', 'comments')
    await press('Delete the comment of Stranger_dev')
  }, () => until(() => !fake.reviews.some((r) => r.id === 'rv-mine'), 'commentaire supprimé après 10 secondes', 20_000))
  it('Undo ramène un bot, sans rien envoyer', async () => {
    fake.hits = []
    await menu('Characters')
    await button('Actions for The Night Ferry Waits').click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await button(/^The Night Ferry Waits/).waitFor({ state: 'detached' })
    await undo('The Night Ferry Waits')
    await button(/^The Night Ferry Waits/).waitFor()
    await wait(10_500)
    expect(writes()).toEqual([])
    expect(await byTitle('The Night Ferry Waits')).toBeDefined()
  })
  path('Supprimer un bot', 'Characters → ⋯ de la carte → Delete', 3, async () => { await menu('Characters'); await more('Actions for The Night Ferry Waits', 'Delete') }, async () => {
    await until(async () => (await byTitle('The Night Ferry Waits')) === undefined, 'bot supprimé après 10 secondes', 25_000)
    expect(fake.characters.some((c) => c.name === 'The Night Ferry Waits')).toBe(false)
  })
})

describe('Lorebooks', () => {
  // Studio rouvre son dernier onglet : ici, Lorebooks a servi.
  beforeAll(() => page.evaluate(() => localStorage.setItem('jcs.studio.tab', 'lorebooks')))
  const send = async (text: string): Promise<void> => { await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text); await press('Send') }
  const harbour = async (): Promise<void> => { await menu('Studio'); await press('Open Harbour lore'); await page.locator('#lore-name').waitFor() }
  const content = (): Locator => page.getByLabel('Content', { exact: true })
  const online = (id = 'lb-harbour'): (typeof fake.scripts)[number] => fake.scripts.find((s) => s.id === id)!
  const rows = (): Locator => page.getByRole('region', { name: 'Entries', exact: true }).getByRole('listitem')
  path('Créer un lorebook', 'Studio → Create Lorebook → Publish', 3, async () => {
    fake.hits = []
    await menu('Studio')
    await press('Create Lorebook')
    // Le curseur attend déjà dans le nom, et une première entrée est ouverte.
    await until(() => page.evaluate(() => document.activeElement?.id === 'lb-title'), 'curseur dans le nom')
    await page.keyboard.type('Lamp lore')
    await page.getByRole('textbox', { name: 'Keys', exact: true }).fill('lamp, light')
    await content().fill('The lamp hums.')
    await press('Publish')
  }, async () => {
    await until(() => fake.scripts.some((s) => s.title === 'Lamp lore' && s.script.includes('The lamp hums.')), 'lorebook publié')
    expect(JSON.parse(fake.scripts.find((s) => s.title === 'Lamp lore')!.script)).toMatchObject([{ key: ['lamp', 'light'], keysRaw: 'lamp, light' }])
    await idle()
  })
  it('Publish sans nom va droit au nom, et n’envoie rien', async () => {
    fake.hits = []
    await menu('Studio')
    await button('Create Lorebook').click()
    await page.getByRole('textbox', { name: 'Lorebook name' }).waitFor()
    await content().fill('A thing without a name.')
    await button('Publish').click()
    await saw('Give the lorebook a name.')
    await until(() => page.evaluate(() => document.activeElement?.id === 'lb-title'), 'champ du nom')
    expect(writes()).toEqual([])
  })
  path('Tester un lorebook', 'Studio → le lorebook → Send', 3, async () => { await harbour(); await send('Tell me about the harbour') }, async () => {
    await page.getByRole('list', { name: 'Entries' }).getByText('About the harbour.').waitFor()
  })
  path('Discuter avec le modèle de Janitor', 'Studio → le lorebook → Chat with…', 3, async () => { await harbour(); await press(/^Chat with/) }, async () => {
    await page.getByRole('textbox', { name: 'Your message' }).or(page.locator('.msg')).first().waitFor()
    expect(await page.locator('.msg').count()).toBeGreaterThan(0)
    await until(async () => (await chosen(page.getByLabel('Model', { exact: true }))) === 'janitor', 'modèle de Janitor')
  })
  // Un essai d'avant a pu relier un autre personnage : publier n'en change aucun.
  const linked = (): string[] => online().characters.map((c) => c.id).sort()
  let before: string[] = []
  path('Modifier une entrée', 'Studio → le lorebook → Publish', 3, async () => { before = linked(); await harbour(); await content().fill('A new harbour.'); await press('Publish') }, async () => {
    await until(() => online().script.includes('A new harbour.'), 'lorebook modifié')
    expect(before).toContain(ids[1])
    expect(linked()).toEqual(before)
    await saw(/^Published v2/)
    await idle()
  })
  path('Ajouter une entrée', 'Studio → le lorebook → + Entry', 3, async () => { await harbour(); await press('Entry') }, async () => {
    await until(() => page.evaluate(() => document.activeElement?.id === 'lore-name'), 'curseur dans le nom de l’entrée')
    expect(await rows().count()).toBe(4)
    await button('Actions for the entry New entry').click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    expect(await rows().count()).toBe(3)
    await undo('“New entry” deleted')
    expect(await rows().count()).toBe(4)
    await button('Actions for the entry New entry').click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  })
  path('Revenir à une version', 'Studio → le lorebook → Published ▾ (liste des versions)', 3, async () => { await harbour(); await press(/^Published/); await page.getByRole('menuitem', { name: /^v1/ }).click() }, async () => {
    await until(async () => (await content().inputValue()) === 'The first harbour.', 'version 1')
    expect(online().script, 'rien n’est publié tout seul').toContain('A new harbour.')
    await undo('v1 is back')
    await until(async () => await rows().count() === 3, 'mon brouillon revenu')
  })
  path('Relier un personnage', 'Studio → ⋯ du lorebook → Characters (cases)', 3, async () => { before = linked(); await menu('Studio'); await more('Actions for Harbour lore', 'Characters'); await page.getByRole('checkbox', { name: /^Your/ }).first().click() }, async () => {
    const was = before.includes(ids[0]!)
    await until(() => linked().includes(ids[0]!) !== was, 'case suivie en ligne')
    await page.getByRole('checkbox', { name: /^Your/ }).first().click()
    await until(() => linked().join() === before.join(), 'case remise comme avant')
    await page.keyboard.press('Escape')
  })
  path('Régler un lorebook', 'Studio → ⋯ du lorebook → Settings (enregistré seul)', 3, async () => { await menu('Studio'); await more('Actions for Harbour lore', 'Settings'); await page.locator('#ls-about').fill('All about the bay.'); await page.locator('#ls-name').focus() }, async () => {
    await until(() => online().description === 'All about the bay.', 'description en ligne')
    await undo('Description changed')
    await until(() => online().description === '', 'description d’avant')
    await page.keyboard.press('Escape')
  })
  path('Importer un fichier', 'Studio → ⋯ du lorebook → Import JSON (puis Add)', 3, async () => {
    const file = join(work, 'Tide.json')
    writeFileSync(file, JSON.stringify({ name: 'Tide', entries: { 0: { uid: 0, key: ['tide'], comment: 'Tides', content: 'It turns at noon.', order: 7 } } }))
    await pick([file])
    await menu('Studio')
    await more('Actions for Harbour lore', 'Import JSON')
  }, async () => {
    // Rien n'est ajouté avant que l'aperçu soit vu et accepté.
    await button('Add 1 entry').click()
    await until(async () => await rows().count() === 4, 'entrée ajoutée')
    await undo('1 entry added')
    await until(async () => await rows().count() === 3, 'entrée retirée')
  })
  path('Ouvrir la page du script', 'Studio → ⋯ du lorebook → Script page', 3, async () => { await menu('Studio'); await more('Actions for Harbour lore', 'Script page') }, async () => { await until(janitorVisible, 'fenêtre Janitor'); expect(await janitorUrl()).toContain('/scripts/lb-harbour'); await hideJanitor() })
  const books = (): Promise<string[]> => page.getByRole('list', { name: 'My Lorebooks' }).getByRole('button', { name: /^Open / }).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.slice(5)))
  const placed = async (): Promise<string | null | undefined> => (await call<Lorebook[]>('lorebooks', 'list')).find((l) => l.id === 'lb-harbour')?.folderId
  path('Créer un dossier de lorebooks', 'Studio → New folder', 2, async () => { fake.hits = []; await menu('Studio'); await press('New folder') }, async () => {
    // Le nom est déjà sélectionné : il suffit d'écrire.
    await until(() => page.evaluate(() => { const at = document.activeElement as HTMLInputElement; return at?.getAttribute('aria-label') === 'Folder name' && at.selectionEnd === at.value.length }), 'nom sélectionné')
    await page.keyboard.type('Sea stories')
    await page.keyboard.press('Enter')
    await button('Open the folder Sea stories').waitFor()
  })
  path('Ranger un lorebook', 'Studio → ⋯ du lorebook → Move to…', 3, async () => { await menu('Studio'); await more('Actions for Harbour lore', 'Move to Sea stories') }, async () => {
    await until(async () => typeof await placed() === 'string', 'lorebook rangé')
    expect(await books()).not.toContain('Harbour lore')
    await undo('is in “Sea stories”')
    await until(async () => await placed() === null, 'lorebook ressorti')
    // À la souris aussi.
    await page.getByRole('listitem').filter({ has: button('Open Harbour lore') }).dragTo(button('Open the folder Sea stories'))
    await until(async () => typeof await placed() === 'string', 'lorebook déposé')
  })
  it('un dossier s’ouvre, garde ses lorebooks après une lecture du compte, et la recherche les trouve partout', async () => {
    await button('Open the folder Sea stories').click()
    await until(async () => (await books()).join() === 'Harbour lore', 'contenu du dossier')
    await page.getByRole('navigation', { name: 'Folders' }).getByRole('button', { name: 'My Lorebooks' }).click()
    await call('sync', 'lorebooks')
    expect(typeof await placed()).toBe('string')
    await page.getByLabel('Search lorebooks').fill('harbour')
    await until(async () => (await books()).join() === 'Harbour lore', 'trouvé dans son dossier')
    await page.getByLabel('Search lorebooks').fill('')
    // Le dossier n'existe que dans l'app.
    expect(writes()).toEqual([])
  })
  path('Supprimer un dossier', 'Studio → ⋯ du dossier → Delete the folder', 3, async () => { await menu('Studio'); await more('Actions for the folder Sea stories', 'Delete the folder') }, async () => {
    await until(async () => (await books()).includes('Harbour lore'), 'ses lorebooks reviennent tout de suite')
    await undo('Its lorebooks are kept')
    await until(async () => !(await books()).includes('Harbour lore'), 'dossier revenu')
    await more('Actions for the folder Sea stories', 'Delete the folder')
    await until(async () => (await call<unknown[]>('lorebooks', 'folders')).length === 0, 'supprimé après 10 secondes', 25_000)
    expect(await placed()).toBeNull()
    expect(writes()).toEqual([])
  })
  path('Écrire un lorebook à deux', 'Studio → le lorebook → Invite a friend', 3, async () => { await menu('Studio'); await press('Open Harbour lore'); await press('Invite a friend') }, async () => {
    await saw('Work on this together')
    const link = (await call<Team[]>('team', 'list'))[0]!.link!
    await saw(link)
    await until(async () => await clip() === link, 'lien copié')
    await button('Stop sharing').click()
    await until(async () => (await call<Team[]>('team', 'list')).length === 0, 'partage arrêté')
  })
  path('Supprimer un lorebook', 'Studio → ⋯ du lorebook → Delete', 3, async () => { await menu('Studio'); await more('Actions for Lamp lore', 'Delete') }, async () => {
    expect(fake.scripts.some((s) => s.title === 'Lamp lore')).toBe(true)
    await until(() => !fake.scripts.some((s) => s.title === 'Lamp lore'), 'supprimé après 10 secondes', 25_000)
  })
})

describe('Studio', () => {
  // Studio rouvre son dernier onglet : Create, une fois qu'il a servi.
  it('ouvre Create', async () => { await menu('Studio'); await tab('Create'); await button(/^Model: hoseki/).waitFor(); await menu('Discover') })
  const typed = (): Promise<void> => page.locator('#studio-prompt').fill('a keeper on the stairs')
  const newest = (): Locator => page.getByRole('region', { name: 'Results' }).getByRole('article').first()
  path('Générer une image', 'Studio → Generate', 2, async () => { await menu('Studio'); await typed(); await press('Generate') }, () => newest().getByText('a keeper on the stairs').waitFor({ timeout: 20_000 }))
  const passed = async (): Promise<string[]> => (await call<PromptBoard[]>('prompts', 'list')).flatMap((b) => b.prompts.map((p) => p.prompt))
  path('Passer mon prompt à mes amis', 'Studio → Shared → Share my prompt', 3, async () => { await menu('Studio'); await press('Shared prompts'); await press('Share my prompt') }, async () => { await until(async () => (await passed()).length === 1, 'prompt partagé'); await page.keyboard.press('Escape') })
  path('Passer le prompt d’une image', 'Studio → ⋯ → Share prompt', 3, async () => { await menu('Studio'); await press('More actions', newest()); await tap(page.getByRole('menuitem', { name: 'Share prompt', exact: true })) }, () => until(async () => (await passed()).length === 2, 'prompt partagé'))
  path('Reprendre un prompt partagé', 'Studio → Shared → le prompt', 3, async () => { await menu('Studio'); await page.locator('#studio-prompt').fill('something else'); await press('Shared prompts'); await press(/^a keeper on the stairs/, page.getByRole('dialog')) }, () => until(async () => await page.locator('#studio-prompt').inputValue() === 'a keeper on the stairs', 'prompt repris'))
  path('Inviter un ami à mes prompts', 'Studio → Shared → Invite a friend', 3, async () => { await menu('Studio'); await press('Shared prompts'); await press('Invite a friend') }, async () => {
    await saw('Work on this together')
    await saw((await call<Team[]>('team', 'list'))[0]!.link!)
    await button('Stop sharing').click()
    await until(async () => (await call<Team[]>('team', 'list')).length === 0, 'partage arrêté')
    await page.keyboard.press('Escape')
  })
  let before = 0
  path('Refaire une image', 'Studio → Reuse → Generate', 3, async () => { before = comfy.state.prompts.length; await menu('Studio'); await press('Reuse', newest()); await press('Generate') }, async () => {
    await until(() => comfy.state.prompts.length > before, 'refaite')
    const [a, b] = comfy.state.prompts.slice(-2).map((p) => p.prompt[12]!.inputs.seed)
    expect(a).toBe(b)
  })
  path('Changer de preset', 'Studio → Presets → le preset', 3, async () => { await menu('Studio'); await press('Presets'); await tap(page.getByRole('menuitem', { name: 'Bleh', exact: true })) }, () => saw('“Bleh” is on.'))
  path('Ajouter une LoRA', 'Studio → Add LoRA → la LoRA', 3, async () => { await menu('Studio'); await press('Add LoRA'); await press('glow anima', page.getByRole('dialog')) }, async () => { await page.keyboard.press('Escape'); await page.getByRole('listitem', { name: 'glow anima' }).waitFor() })
  path('Télécharger une image', 'Studio → Download', 2, async () => { await menu('Studio'); await press('Download', newest()) }, () => saw(/^Saved: .*downloads/))
  path('Supprimer une image générée', 'Studio → ⋯ → Delete', 3, async () => { await menu('Studio'); await press('More actions', newest()); await tap(page.getByRole('menuitem', { name: 'Delete', exact: true })) }, () => undo('Image deleted.'))
  path('Retoucher une image générée', 'Studio → ⋯ → Edit in PhotoCraft', 3, async () => { await menu('Studio'); await press('More actions', newest()); await tap(page.getByRole('menuitem', { name: 'Edit in PhotoCraft', exact: true })) }, () => page.getByRole('group', { name: 'Brush' }).waitFor({ timeout: 10_000 }))
  const gallery = async (): Promise<void> => { await menu('Studio'); await tab('Gallery') }
  path('Retoucher une image de la galerie', 'Studio → Gallery → Edit', 3, async () => { await gallery(); await press('Edit profile_bg.webp') }, () => page.getByRole('group', { name: 'Brush' }).waitFor({ timeout: 10_000 }))
  // L'image se choisit dans une liste ; mes fichiers en sont la première ligne.
  path('Retoucher un fichier', 'Studio → PhotoCraft → Edit an image (liste)', 3, async () => { await pick([picture('mine.png')]); await menu('Studio'); await tab('PhotoCraft'); await press(/^Edit an image/); await page.getByRole('dialog').getByRole('button', { name: 'From my files' }).click() }, () => page.getByRole('group', { name: 'Brush' }).waitFor({ timeout: 10_000 }))
  path('Rouvrir une création', 'Studio → PhotoCraft → la création', 3, async () => { await menu('Studio'); await tab('PhotoCraft'); await tap(page.getByRole('list', { name: 'Your designs' }).getByRole('button', { name: /^Open / }).first()) }, () => page.getByRole('complementary', { name: 'Tools' }).waitFor({ timeout: 10_000 }))
  path('Supprimer une création', 'Studio → PhotoCraft → Delete', 3, async () => { await menu('Studio'); await tab('PhotoCraft'); await tap(page.getByRole('list', { name: 'Your designs' }).getByRole('button', { name: /^Delete / }).first()) }, () => until(async () => (await call<unknown[]>('craft', 'list')).length === 2, 'création supprimée après 10 secondes', 20_000))
  path('Envoyer des images', 'Studio → Gallery → Upload images', 3, async () => { await pick([picture('storm.png')]); await gallery(); await choose('Folder', { label: 'Lighthouse' }); await press('Upload images') }, async () => { await button('Enlarge storm.webp').waitFor({ timeout: 20_000 }); await idle() })
  path('Copier l’adresse d’une image', 'Studio → Gallery → Copy', 3, async () => { await gallery(); await press('Copy profile_bg.webp') }, async () => { await saw('URL copied.'); expect(await clip()).toContain('/media-approved/BG.webp') })
  path('Télécharger depuis la galerie', 'Studio → Gallery → Download', 3, async () => { await gallery(); await press('Download profile_bg.webp') }, () => saw(/^Saved: .*profile_bg/))
  path('Renommer une image', 'Studio → Gallery (champ du nom)', 2, async () => { await gallery(); const name = page.getByLabel('Name of profile_bg.webp'); await name.fill('backdrop.webp'); await name.press('Enter') }, () => until(() => fake.files.some((f) => f.name === 'backdrop.webp'), 'image renommée'))
  path('Créer un dossier', 'Studio → Gallery → Create folder', 3, async () => { await gallery(); await page.getByLabel('New folder name').fill('Rain'); await press('Create folder') }, async () => { await button('Open the folder Rain').waitFor({ timeout: 20_000 }); await idle() })
  path('Déplacer une image', 'Studio → Gallery (case, puis liste Move to)', 2, async () => { await gallery(); await page.getByLabel('Select backdrop.webp').check(); await choose('Move to', { label: 'Rain' }) }, async () => { await until(() => fake.files.find((f) => f.name === 'backdrop.webp')!.folder_id !== null, 'image déplacée'); await idle() })
  path('Supprimer un dossier', 'Studio → Gallery → Delete', 3, async () => { await gallery(); await press('Delete the folder Rain') }, async () => {
    expect(fake.folders.some((f) => f.name === 'Rain')).toBe(true)
    await until(() => !fake.folders.some((f) => f.name === 'Rain'), 'dossier supprimé après 10 secondes', 25_000)
    await idle()
  })
  path('Supprimer une image de la galerie', 'Studio → Gallery → Delete', 3, async () => { await gallery(); await choose('Folder', { label: 'Lighthouse' }); await press('Delete storm.webp') }, () => until(() => !fake.files.some((f) => f.name === 'storm.webp'), 'image supprimée', 25_000))
})

describe('Compte', () => {
  const section = account
  path('Tester ComfyUI', 'Avatar → ComfyUI → Test the connection', 3, async () => { await section('ComfyUI'); await press('Test the connection') }, () => saw('ComfyUI 0.49.2 is answering.'))
  path('Changer un réglage', 'Avatar → General (enregistré seul)', 2, async () => { await section('General'); await page.getByLabel('Time zone').fill('Europe/London'); await page.getByLabel('Sync at launch').focus() }, () => until(async () => (await settings()).timezone === 'Europe/London', 'réglage'))
  path('Régler toutes mes conversations', 'Avatar → Replies (enregistré seul)', 2, async () => { fake.hits = []; await section('Replies'); await page.getByLabel('Temperature, exact value').fill('1.2'); await page.getByLabel('Context size, exact value').focus() }, async () => {
    await saw('Saved for every chat.')
    // Seul le réglage changé part : ni clé, ni proxy.
    expect(fake.hits.filter((h) => h.method === 'PATCH' && h.path === '/hampter/profiles/mine').map((h) => JSON.parse(h.body))).toEqual([{ config: { generation_settings: { temperature: 1.2 } } }])
    await until(async () => (await page.getByLabel('Temperature', { exact: true }).inputValue()) === '1.2', 'valeur relue')
  })
  path('Oublier ma connexion', 'Avatar → Janitor account → Forget my sign-in', 3, async () => { await call('auth', 'saveCredentials', 'moi@exemple.test', 'motdepasse-de-test'); await section('Janitor account'); await press('Forget my sign-in') }, () => until(async () => !(await call<{ saved: boolean }>('auth', 'credentialStatus')).saved, 'connexion oubliée après 10 secondes', 20_000))
  path('Sauvegarder tout', 'Avatar → Backup → Back up everything', 3, async () => { await section('Backup'); await press('Back up everything') }, () => saw(/^Backup saved: /))
  path('Tout synchroniser', 'Avatar → Advanced → Workers → Sync everything', 4, async () => { fake.hits = []; await workers(); await press('Sync everything') }, () => until(() => fake.hits.some((h) => h.path.includes('/characters/v2/mine')), 'synchronisation'))
  path('Vider la file', 'Avatar → Advanced → Workers → Clear the queue', 4, async () => { for (let i = 0; i < 150; i++) void raw('browse', 'bots', { page: i + 1, sort: 'latest', search: '' }); await workers(); await press('Clear the queue') }, async () => { await saw('Queue cleared.'); await idle() })
  path('Lire le journal', 'Avatar → Advanced → Workers', 3, () => workers(), () => page.getByRole('heading', { name: 'Journal' }).waitFor())
  path('Analyser le compte', 'Avatar → Advanced → Workers → Analyse my account', 4, async () => { await idle(); fake.hits = []; await workers(); await press('Analyse my account') }, async () => {
    await until(() => fake.hits.some((h) => h.path.startsWith('/hampter/characters/v2/mine')), 'analyse')
    await until(async () => !(await call<{ running: boolean }>('setup', 'state')).running, 'fin de l’analyse', 100_000)
  })
  path('Se déconnecter', 'Avatar → Janitor account → Log out', 3, async () => { await section('Janitor account'); await press('Log out') }, () => until(async () => (await call<{ status: string }>('auth', 'state')).status !== 'connected', 'déconnecté'))
  path('Se connecter', 'Avatar → Sign in', 2, async () => { await tap(page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: /^Settings/ })); await press('Sign in') }, () => until(janitorVisible, 'fenêtre de connexion'))
})

