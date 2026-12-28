/**
 * Photographie toutes les pages de l'app, toujours pareil : node scripts/page/pages.mjs <dossier> [thème] [filtre]
 * La vraie interface (dist-ui, ou JCS_UI) avec le compte d'exemple. Sert à comparer deux versions, ou deux thèmes.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = resolve(import.meta.dirname, '../..'), UI = resolve(process.env.JCS_UI ?? join(ROOT, 'dist-ui'))
const OUT = resolve(process.argv[2] ?? 'pages'), THEME = process.argv[3] ?? '', ONLY = process.argv[4] ? new RegExp(process.argv[4]) : null
mkdirSync(OUT, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
const WALL = join(import.meta.dirname, 'wallpaper.webp')
const CROPS = ['300x375+0+440', '300x375+590+130', '300x375+350+440', '300x375+130+130', '300x375+688+400', '300x375+0+200', '300x375+430+0', '300x375+360+250', '300x375+180+465', '300x375+20+0']
const crop = (at, size) => execFileSync('magick', [WALL, '-crop', at, '+repage', '-resize', size, 'webp:-'], { maxBuffer: 1 << 26 })
const pictures = Object.fromEntries([...CROPS.map((c, i) => [`/demo/${i}.webp`, crop(c, '600x750')]), ['/demo/poster.webp', crop('672x840+316+0', '832x1040!')]])

/** Ce que le compte d'exemple n'a pas : la page d'un bot, des créateurs, des commentaires, des images. */
function EXTRA() {
  const img = (n) => `http://jcs.localhost/demo/${n % 10}.webp`, at = '2026-12-24T10:00:00Z', ask = window.bridge.invoke
  const names = ['saltmere', 'nightbus', 'quietroof', 'paperlantern', 'clockwork']
  const creator = (n) => ({ id: `c${n}`, name: names[n], avatarUrl: n === 3 ? null : img(n + 3), followers: 12800 >> n, about: 'Small towns, long nights.', verified: n === 0, bots: 14 + n, top: [0, 1, 2].map((k) => ({ id: `t${n}${k}`, name: ['Tea at the End of the War', 'First Snow, Last Train', 'Radio Silence at 3 AM'][k], avatarUrl: img(n + k * 3), messages: 48200 >> (n + k), chats: 900 })) })
  const review = (n) => ({ id: `r${n}`, userId: `c${n}`, userName: names[n], avatarUrl: img(n + 2), text: ['The second cup got me. **Ten out of ten.**', 'She keeps talking about the weather, I love it.', 'A little slow at the start.'][n], at, likes: 12 - n * 4, liked: n === 0, positive: n < 2, replies: n === 0 ? 2 : 0, pinned: n === 0, mine: n === 1 })
  const files = [0, 1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, url: img(n), name: `rooftop-${n}.webp`, width: 600, height: 750, bytes: 90000, createdAt: at }))
  const more = {
    'browse.creators': () => ({ items: names.map((_, n) => creator(n)), total: 5, more: false }), 'browse.following': () => [creator(0), creator(2)], 'browse.creator': () => creator(0),
    'browse.reviews': () => ({ items: [0, 1, 2].map(review), total: 3, more: false }), 'browse.replies': () => [],
    'browse.notices': () => ({ items: [0, 1, 2].map((n) => ({ id: `n${n}`, title: '8 new favorites', body: 'The Lighthouse Keeper Lies has 8 new favorites', name: 'Wren', at, read: n > 0, avatarUrl: img(n), url: '' })), total: 3, more: false }),
    'browse.bot': async (id) => { const b = (await ask('browse', 'bots', [{}])).value.items.find((x) => x.id === id); return { ...b, name: 'Wren', bioHtml: '<h2>The Lighthouse Keeper</h2><p>No ship has passed in years. The logbook says one docked <b>last night</b>.</p>', greetings: ['*The door opens before you knock twice.*', '*Clear sky, flat sea.*'], messages: 48200, allowProxy: true, definition: { personality: 'Dry, patient, a very bad liar.', scenario: 'A storm has closed the coast road.', examples: '' }, mine: false } },
    'settings.get': async () => { const s = (await ask('settings', 'get', [])).value; return { ...s, pages: { ...s.pages, bot: 'https://janitorai.com/characters/{param}' } } },
    'media.list': () => [{ janitorId: 'root', name: 'Rooftops', parentId: null, files, fetchedAt: at }, { janitorId: 'sub', name: 'Harbour', parentId: null, files: files.slice(0, 2), fetchedAt: at }]
  }
  // Les cartes à thème (Noël, Halloween…), à la demande.
  let dressed = false
  window.dressUp = () => { dressed = true }
  const tags = ['christmas', 'halloween', 'springfever', 'thevalentine', 'reddit', '2025', 'holidays2025']
  const list = async (q) => { const v = (await ask('browse', 'bots', [q])).value; return dressed ? { ...v, items: v.items.map((b, n) => (tags[n] ? { ...b, tags: [tags[n]] } : b)) } : v }
  more['browse.bots'] = list
  window.bridge.invoke = async (ns, method, args) => (more[`${ns}.${method}`] ? { ok: true, value: await more[`${ns}.${method}`](...args) } : ask(ns, method, args))
}

const browser = await chromium.launch()
async function open(phone) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36' }
    : { viewport: { width: 1520, height: 840 } })
  await context.route('**/*', (route) => {
    const at = new URL(route.request().url())
    if (at.host === 'jcs.localhost') return pictures[at.pathname] ? route.fulfill({ body: pictures[at.pathname], headers: { 'content-type': 'image/webp', 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404 })
    const path = join(UI, at.pathname === '/' ? 'index.html' : at.pathname)
    return at.host === 'app.localhost' && existsSync(path) ? route.fulfill({ body: readFileSync(path), headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } }) : route.abort()
  })
  await context.addInitScript({ path: join(import.meta.dirname, 'sample.js') })
  await context.addInitScript(EXTRA)
  await context.addInitScript((theme) => {
    localStorage.setItem('jcs.motion', 'off')
    if (theme) localStorage.setItem('jcs.theme', theme)
  }, THEME)
  const page = await context.newPage()
  page.setDefaultTimeout(4000)
  page.on('pageerror', (e) => console.error('page :', e.message))
  await page.goto('http://app.localhost/')
  return page
}

const S = ['Replies', 'Instructions', 'Chat look', 'ComfyUI', 'Online engines', 'Theme', 'General', 'Backup', 'About and updates', 'Janitor account', 'Advanced']
const slug = (t) => t.toLowerCase().replaceAll(' ', '-')
/** Un groupe = une fenêtre neuve. Chaque étape : [nom, geste, retour]. */
function groups(page, phone) {
  const menu = (name) => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name }).click()
  const tab = (name) => page.getByRole('tab', { name, exact: true }).first().click()
  const press = (name) => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first().click()
  const shut = () => page.keyboard.press('Escape')
  const text = (t) => page.getByText(t).first().click()
  const make = async (name) => { if (phone) { await menu('Create'); await tab(name === 'Create' ? 'Images' : name) } else if (name === 'Characters') await menu('Characters'); else { await menu('Studio'); await tab(name) } }
  const bottom = (re) => page.getByRole('heading', { name: re }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
  return {
    discover: [
      ['discover', () => menu('Discover')],
      ['discover-survol', async () => { if (!phone) await page.locator('.bot-card').nth(1).hover() }, async () => page.mouse.move(2, 2)],
      ['discover-menu', async () => { if (phone) await press('Filter and sort'); else await page.getByRole('combobox').first().click() }, shut],
      ['discover-carte-menu', async () => { await page.locator('.bot-more button').first().click({ force: true }) }, shut],
      ['discover-cherche', async () => { if (phone) await press('Search Janitor'); await page.getByRole('searchbox').first().fill('rooftop') }, async () => { if (phone) await press('Close the search'); else await page.getByRole('searchbox').first().fill('') }],
      ['discover-tags', async () => {
        await page.evaluate(() => window.dressUp())
        if (phone) await press('Filter and sort')
        await page.getByRole('combobox').first().click()
        await page.getByRole('option', { name: 'Popular' }).click()
        if (phone) { await page.waitForTimeout(300); await shut(); await page.waitForTimeout(300) }
      }],
      ['creators', () => tab('Creators')], ['liked', () => tab('Liked')],
      ['bot', async () => { await tab('Explore'); await page.locator('.bot-open').first().click() }],
      ['bot-bas', async () => { await bottom(/Comments/) }]
    ],
    chats: [
      ['chats', () => menu('Chats')],
      ['chat', () => page.locator('main li button').first().click()],
      ['chat-menu', () => page.locator('.chat-head button').last().click()],
      ['chat-reglages', () => page.getByRole(phone ? 'button' : 'menuitem', { name: /Chat settings/ }).or(page.getByText('Chat settings')).first().click()]
    ],
    personas: [['personas', async () => { await menu('Chats'); await tab('Personas') }], ['persona-new', () => (phone ? press(/^New persona/) : undefined), shut]],
    characters: [
      ['characters', () => make('Characters')],
      ['stats', async () => { if (!phone) await page.getByRole('radio', { name: 'Statistics' }).click() }],
      ['stats-bas', async () => { if (!phone) await bottom(/Compare/) }, async () => { if (!phone) await page.getByRole('radio', { name: 'Cards' }).click() }],
      ['edition', () => page.locator('.bot-open').first().click()],
      ['edition-messages', () => bottom(/Initial messages/)],
      ['edition-menu', async () => { await page.getByRole('combobox').first().click() }, shut]
    ],
    studio: [
      ['lorebooks', () => make('Lorebooks')],
      ['lorebook', () => text('Saltmere coast')]
    ],
    images: [['images', () => make('Create')], ['gallery', () => make('Gallery')], ['photocraft', () => make('PhotoCraft')],
      ['photocraft-editeur', async () => { await press(/Rooftop poster/); await page.waitForTimeout(500) }]],
    ...Object.fromEntries([S.slice(0, 5), S.slice(5)].map((list, n) => [`settings${n}`, [
      ...(n ? [] : [['settings', () => menu(/^Settings/)]]),
      ...list.map((s) => [`settings-${slug(s)}`, async () => { await menu(/^Settings/); if (phone && await page.getByRole('button', { name: 'Back', exact: true }).count()) await press('Back'); await press(new RegExp(`^${s}`)) }])
    ]])),
    rest: [
      ['workers', async () => { await menu(/^Settings/); await press(/^Advanced/); await page.getByRole('main').getByRole('button', { name: 'Workers' }).last().click() }],
      ['notifications', async () => { await menu(/^Settings/); if (phone && await page.getByRole('button', { name: 'Back', exact: true }).count()) await press('Back'); await press(/^Notifications/) }],
      ['following', async () => { await menu(/^Settings/); await press(/^Following/) }],
      ['palette', async () => { await page.keyboard.press('Control+k') }, shut]
    ]
  }
}

const missed = []
const jobs = [false, true].flatMap((phone) => Object.keys(groups(null, phone)).map((g) => [phone, g]))
await Promise.all(Array.from({ length: 7 }, async () => {
  for (let job; (job = jobs.shift());) {
    const [phone, group] = job, page = await open(phone)
    for (const [name, go, close] of groups(page, phone)[group]) {
      const file = `${phone ? 'tel' : 'pc'}-${name}`
      try {
        await go()
        await page.waitForTimeout(450)
        if (!ONLY || ONLY.test(file)) await page.screenshot({ path: join(OUT, `${file}.png`) })
        await close?.()
        await page.waitForTimeout(100)
      } catch (e) { missed.push(`${file} : ${String(e.message).split('\n')[0]}`); await page.screenshot({ path: join(OUT, `rate-${file}.png`) }); await page.keyboard.press('Escape') }
    }
    await page.context().close()
  }
}))
await browser.close()
console.log(missed.length ? `ratés :\n${missed.join('\n')}` : 'toutes les pages')
