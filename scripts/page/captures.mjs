/**
 * Refait les images de la page de téléchargement : node scripts/page/captures.mjs [dossier]
 * La vraie interface (dist-ui), avec un compte d'exemple (sample.js), posée sur le fond de l'app.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = resolve(import.meta.dirname, '../..'), UI = (process.env.JCS_UI ?? join(ROOT, 'dist-ui')), OUT = resolve(process.argv[2] ?? join(ROOT, 'resources/page'))
const WALL = join(import.meta.dirname, 'wallpaper.webp')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
const uri = (bytes, type) => `data:${type};base64,${bytes.toString('base64')}`
mkdirSync(OUT, { recursive: true })
/** Dix morceaux du fond de l'app, au format des cartes. */
const CROPS = ['300x375+0+440', '300x375+590+130', '300x375+350+440', '300x375+130+130', '300x375+688+400', '300x375+0+200', '300x375+430+0', '300x375+360+250', '300x375+180+465', '300x375+20+0']
const crop = (at, size) => execFileSync('magick', [WALL, '-crop', at, '+repage', '-resize', size, 'webp:-'], { maxBuffer: 1 << 26 })
const pictures = Object.fromEntries([...CROPS.map((c, i) => [`/demo/${i}.webp`, crop(c, '600x750')]), ['/demo/poster.webp', crop('672x840+316+0', '832x1040!')]])

const browser = await chromium.launch()
async function open(phone) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 400, height: 820 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36' }
    : { viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1.5 })
  await context.route('**/*', (route) => {
    const at = new URL(route.request().url())
    if (at.host === 'jcs.localhost') return pictures[at.pathname] ? route.fulfill({ body: pictures[at.pathname], headers: { 'content-type': 'image/webp', 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404 })
    const path = join(UI, at.pathname === '/' ? 'index.html' : at.pathname)
    return at.host === 'app.localhost' && existsSync(path) ? route.fulfill({ body: readFileSync(path), headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } }) : route.abort()
  })
  await context.addInitScript({ path: join(import.meta.dirname, 'sample.js') })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => console.error('page :', e.message))
  await page.goto('http://app.localhost/')
  return page
}
const shots = {}
async function shot(page, name) {
  await page.waitForTimeout(700)
  const png = await page.screenshot()
  if (process.env.JCS_RAW) writeFileSync(join(process.env.JCS_RAW, `${name}.png`), png)
  shots[name] = uri(png, 'image/png')
}
const menu = (page, name) => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name, exact: true }).click()

const pc = await open(false)
await menu(pc, 'Discover')
await shot(pc, 'discover')
await menu(pc, 'Chats')
await pc.getByText('Wren', { exact: true }).first().click()
await shot(pc, 'chat')
await menu(pc, 'Characters')
await shot(pc, 'characters')
await pc.getByRole('radio', { name: 'Statistics' }).click()
await shot(pc, 'stats')
await pc.getByRole('radio', { name: 'Cards' }).click()
await pc.getByRole('button', { name: /Lighthouse Keeper/ }).first().click()
await shot(pc, 'editor')
await pc.getByRole('heading', { name: /Initial messages/ }).evaluate((el) => { el.style.scrollMarginTop = '28px'; el.scrollIntoView({ block: 'start' }) })
await pc.mouse.move(5, 5)
await shot(pc, 'messages')
await menu(pc, 'Studio')
await pc.getByRole('tab', { name: 'Lorebooks' }).click()
if (process.env.JCS_RAW) await shot(pc, 'studio')
await pc.getByText('Night bus lines').waitFor()
await pc.getByText('Saltmere coast').first().click()
await pc.waitForTimeout(500)
const test = pc.getByPlaceholder(/sentence|Write/i).last()
await test.fill('The storm followed me up to the lighthouse. Is that second cup for me?').catch(() => undefined)
await shot(pc, 'lorebook')
await menu(pc, 'Studio')
await pc.getByRole('tab', { name: 'PhotoCraft' }).click()
await pc.getByRole('button', { name: /Rooftop poster/ }).first().click()
await pc.waitForTimeout(900)
await pc.mouse.click(620, 640)
await pc.getByRole('button', { name: 'Signature', exact: true }).first().click()
await shot(pc, 'photocraft')
console.log('sans réponse :', [...await pc.evaluate(() => [...window.__missing])].join(' '))

const phone = await open(true)
await menu(phone, 'Discover')
await shot(phone, 'phone-discover')
await menu(phone, 'Chats')
await phone.getByText('Wren', { exact: true }).first().click()
await shot(phone, 'phone-chat')
await phone.goto('http://app.localhost/')
await phone.waitForTimeout(400)
await menu(phone, 'Create')
await shot(phone, 'phone-create')
await phone.getByRole('tab', { name: 'PhotoCraft' }).click()
await phone.getByRole('button', { name: /Rooftop poster/ }).first().click()
await phone.waitForTimeout(700)
await shot(phone, 'phone-photocraft')

// ───────────── Mise en page, dans le style de l'app ─────────────
const wall = uri(readFileSync(WALL), 'image/webp'), icon = uri(readFileSync(join(ROOT, 'src-tauri/icons/icon.png')), 'image/png')
const font = uri(readFileSync(join(ROOT, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')), 'font/woff2')
const CSS = `@font-face{font-family:Inter;src:url(${font});font-weight:100 900}*{box-sizing:border-box;margin:0}body{font-family:Inter;color:#fff;background:transparent}
.board{position:relative;overflow:hidden;border-radius:28px;background:url(${wall}) center 62%/cover}.board::before{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,12,22,.15),rgba(11,12,22,.5))}
.pc{position:absolute;border-radius:16px;border:1px solid rgba(255,255,255,.28);box-shadow:0 30px 80px rgba(5,5,18,.75);display:block}.tel{position:absolute;border-radius:34px;border:7px solid #0b0c16;outline:1px solid rgba(255,255,255,.3);box-shadow:0 26px 70px rgba(5,5,18,.8);display:block}`
async function board(name, width, height, html, style = '') {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1.5 })
  await page.setContent(`<style>${CSS}</style><div class="board" style="width:${width}px;height:${height}px;${style}">${html}</div>`)
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]))
  const png = await page.screenshot({ omitBackground: true })
  execFileSync('magick', ['png:-', '-quality', '88', join(OUT, `${name}.webp`)], { input: png })
  await page.close()
}
const pcAt = (name, x, y, w) => `<img class="pc" src="${shots[name]}" style="left:${x}px;top:${y}px;width:${w}px">`
const telAt = (name, x, y, w) => `<img class="tel" src="${shots[name]}" style="left:${x}px;top:${y}px;width:${w}px">`
await board('banner', 1280, 640, `
  <div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(11,12,22,.86),rgba(11,12,22,.55) 42%,rgba(11,12,22,0) 75%)"></div>
  <div style="position:absolute;left:64px;top:150px;width:470px"><img src="${icon}" width="84" style="display:block;margin-bottom:26px"><div style="font-size:78px;font-weight:800;letter-spacing:-3px;line-height:1">Evanitor</div>
  <div style="font-size:23px;line-height:1.45;margin-top:20px;color:#e9e5f0">Write, test, publish and follow your Janitor&nbsp;AI characters. In one app.</div>
  <div style="display:flex;gap:10px;margin-top:30px;font-size:15px;font-weight:600">${['Windows', 'Android', 'Linux'].map((t) => `<span style="padding:9px 18px;border-radius:99px;background:rgba(18,20,31,.72);border:1px solid rgba(255,255,255,.2)">${t}</span>`).join('')}</div></div>
  ${pcAt('discover', 540, 104, 660)}${telAt('phone-chat', 1036, 196, 190)}`, 'background-position:center 40%;')
for (const name of ['chat', 'editor', 'messages', 'lorebook', 'photocraft', 'stats']) await board(name, 1280, 800, pcAt(name, 70, 60, 1140))
await board('phone', 1280, 660, ['phone-discover', 'phone-chat', 'phone-create', 'phone-photocraft'].map((n, i) => telAt(n, 72 + i * 292, i % 2 ? 62 : 38, 260)).join(''))

await browser.close()
