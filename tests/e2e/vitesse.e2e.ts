/**
 * Ouverture et défilement, dans la vraie fenêtre. Les chiffres ne valent que sur un vrai écran, avec la version optimisée :
 * JCS_REAL_SCREEN=1 JCS_E2E_BIN=…/release/janitor-creator-studio npx vitest run -c tests/e2e/vitest.config.ts tests/e2e/vitesse.e2e.ts
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appPid, ask, call, data, fake, launch, pick, quit, ROOT, signIn, start, stop, until, wait, work } from './harness'

const inside = <T>(js: string): Promise<T> => ask('main', { js })
const ready = (js: string): Promise<boolean> => Promise.race([inside<boolean>(js).catch(() => false), wait(700).then(() => false)])
let folder = ''

beforeAll(async () => {
  // Les 200 bots sont longs à fabriquer : JCS_SPEED_DATA les garde d'une mesure à l'autre.
  const kept = process.env.JCS_SPEED_DATA
  if (kept && existsSync(kept)) cpSync(kept, data, { recursive: true })
  await start(true, true)
  folder = await call<{ userData: string }>('app', 'info').then((i) => i.userData)
  await signIn()
  // 200 bots, avec 12 images différentes de la taille d'un vrai avatar.
  const images = Array.from({ length: 12 }, (_, i) => join(work, `carte-${i}.png`))
  images.forEach((to, i) => execFileSync('magick', ['-size', '800x1000', `plasma:hsl(${i * 30},60%,40%)-hsl(${i * 30 + 60},60%,20%)`, join(ROOT, 'src-tauri/icons/icon.png'), '-gravity', 'center', '-composite', to]))
  const have = await call<unknown[]>('bots', 'list')
  for (let i = 0; i < 200 && have.length < 100; i++) {
    const bot = await call<{ id: string }>('bots', 'create', `Speed test bot number ${i}`)
    await pick([images[i % 12]!])
    await call('images', 'import', bot.id, 'avatar')
  }
  // Une carte sur quatre porte une guirlande animée, les autres un thème différent : le pire cas de Discover.
  const tags = ['Christmas', '2025', 'Halloween', 'Reddit', 'Christmas', 'Holidays2025', 'SpringFever', 'TheValentine']
  for (const [i, bot] of (await call<{ id: string }[]>('bots', 'list')).entries()) await call('bots', 'update', bot.id, { tags: [tags[i % 8]!] })
  if (kept && !existsSync(kept)) { await quit(); cpSync(folder, kept, { recursive: true }); await launch(folder, true, true) }
}, 240_000)
afterAll(stop)

/** Temps de processeur des pages WebKit de l'app d'essai, en millisecondes. */
const cpu = (): number => {
  const all = execFileSync('ps', ['-eo', 'pid,ppid,cputimes,comm'], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).map(([pid, ppid, , comm]) => ({ pid: Number(pid), ppid: Number(ppid), comm: comm ?? '' }))
  const mine = new Set([appPid()])
  for (let i = 0; i < 6; i++) for (const p of all) if (mine.has(p.ppid)) mine.add(p.pid)
  return [...mine].reduce((sum, pid) => {
    try {
      const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')
      return sum + (Number(f[11]) + Number(f[12])) * 10
    } catch {
      return sum
    }
  }, 0)
}
/** Images affichées pendant que la souris traverse la fenêtre dans tous les sens. */
async function mouse(name: string): Promise<number> {
  await inside('window.__t = []; window.__on = true; const s = (n) => { window.__t.push(n); if (window.__on) requestAnimationFrame(s) }; requestAnimationFrame(s)')
  const before = cpu()
  await ask('sweep', { ms: 4000 })
  const used = cpu() - before
  const r = await inside<{ fps: number; worst: number }>('window.__on = false; const g = window.__t.slice(1).map((t, i) => t - window.__t[i]); return { fps: g.length / g.reduce((a, b) => a + b, 0) * 1000, worst: Math.max(...g) }')
  console.log(`Souris rapide, ${name} : ${r.fps.toFixed(1)} images/s, la plus lente ${r.worst.toFixed(0)} ms, processeur ${(used / 40).toFixed(0)} % d’un cœur`)
  return r.fps
}

it('s’ouvre en moins de 2 secondes, avec 200 bots', async () => {
  await quit()
  const from = Date.now()
  await launch(folder, true, true)
  await until(() => ready('return document.querySelector("nav button") !== null'), 'menu affiché')
  const opened = Date.now() - from
  console.log(`Ouverture jusqu’au menu, trousseau d’essai compris : ${opened} ms`)
  expect(opened).toBeLessThan(process.env.JCS_REAL_SCREEN ? 2000 : 10_000)
})
it('fait défiler 200 cartes sans à-coup', async () => {
  await until(() => ready('const b = [...document.querySelectorAll("nav button")].find((x) => x.textContent.includes("Characters")); b?.click(); return Boolean(b)'), 'Characters')
  await until(() => ready('return document.querySelectorAll("main h3").length >= 200'), '200 cartes')
  // JCS_CSS essaie un style, pour trouver ce qui coûte cher.
  if (process.env.JCS_CSS) await inside(`document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(process.env.JCS_CSS)} }))`)
  await wait(1500)
  const run = await inside<{ frames: number; ms: number; worst: number; late: number; height: number }>(`
    const card = document.querySelector('main h3')
    let box = card
    while (box && !(box.scrollHeight > box.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
    const times = []
    await new Promise((done) => {
      const began = performance.now()
      const step = (now) => {
        times.push(now)
        const t = (now - began) / 6000
        box.scrollTop = (t < 0.5 ? t * 2 : 2 - t * 2) * (box.scrollHeight - box.clientHeight)
        if (t < 1) requestAnimationFrame(step); else done()
      }
      requestAnimationFrame(step)
    })
    const gaps = times.slice(1).map((t, i) => t - times[i])
    return { frames: gaps.length, ms: times.at(-1) - times[0], worst: Math.max(...gaps), late: gaps.filter((g) => g > 34).length, height: box.scrollHeight }`)
  const fps = run.frames / run.ms * 1000
  console.log(`Défilement : ${fps.toFixed(1)} images/s, la plus lente ${run.worst.toFixed(0)} ms, ${run.late} au-delà de 34 ms, hauteur ${run.height} px`)
  expect(fps).toBeGreaterThan(process.env.JCS_REAL_SCREEN ? 55 : 5)
})
it('reste fluide quand la souris bouge vite', async () => {
  expect(await mouse('200 cartes')).toBeGreaterThan(process.env.JCS_REAL_SCREEN ? 50 : 5)
})
it('la page d’un bot s’ouvre et se referme tout de suite, avec 200 cartes dans Discover', async () => {
  fake.everywhere = true
  fake.catalog = Array.from({ length: 200 }, (_, n) => ({ name: `Harbour bot ${n}`, avatar: `d-${n % 3 ? '400x600' : '900x600'}-${n % 12}.png`, custom_tags: [n % 4 ? 'oc' : 'christmas'], tags: [], description: '<p>She runs the night desk.</p>' }))
  await inside('[...document.querySelectorAll("nav button")].find((x) => x.textContent.includes("Discover")).click()')
  await until(() => ready('return document.querySelectorAll("main .bot-img").length >= 200 && [...document.querySelectorAll("main .bot-img")].slice(0, 6).every((i) => i.complete && i.naturalWidth > 0)'), '200 cartes et leurs images', 60_000)
  await wait(1500)
  const r = await inside<{ shown: number[]; worst: number }>(`
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), shown = [], gaps = []
    const record = async (act) => {
      const times = [], began = performance.now()
      act()
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame)
      shown.push(Math.round(performance.now() - began))
      while (performance.now() - began < 400) times.push(await new Promise(requestAnimationFrame))
      gaps.push(...times.slice(1).map((t, i) => t - times[i]))
      await sleep(250)
    }
    for (let i = 0; i < 4; i++) {
      await record(() => document.querySelectorAll('main .bot-open')[i].click())
      await record(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
    }
    return { shown, worst: Math.max(...gaps) }`)
  console.log(`Discover → page → retour : à l’écran en ${r.shown.join(', ')} ms, image la plus lente ensuite ${r.worst.toFixed(0)} ms`)
  if (process.env.JCS_REAL_SCREEN) expect(Math.max(...r.shown)).toBeLessThan(150)
})
it('la pilule glisse d’un onglet et d’un écran à l’autre, avec 200 cartes', async () => {
  const r = await inside<{ way: string; fps: number; worst: number; seen: number; done: number }[]>(`
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), out = []
    const find = (where, name) => [...document.querySelectorAll(where)].find((b) => b.textContent.includes(name))
    const go = async (where, name) => {
      const times = [], xs = [], began = performance.now()
      find(where, name).click()
      while (performance.now() - began < 500) {
        times.push(await new Promise(requestAnimationFrame))
        const b = find(where, name), p = b && b.querySelector('[aria-hidden].absolute.inset-0')
        if (p) { const a = p.getBoundingClientRect(), c = b.getBoundingClientRect(); xs.push([times.at(-1) - began, Math.abs(a.x - c.x) + Math.abs(a.y - c.y)]) }
      }
      const gaps = times.slice(1).map((t, i) => t - times[i])
      out.push({ way: name, fps: gaps.length / gaps.reduce((a, b) => a + b, 0) * 1000, worst: Math.max(...gaps), seen: xs.filter(([, d]) => d > 2).length, done: Math.round((xs.find(([, d], i) => d < 1 && xs.slice(i).every(([, e]) => e < 1)) ?? [-1])[0]) })
      await sleep(500)
    }
    for (let i = 0; i < 2; i++) {
      for (const name of ['Creators', 'Explore', 'Liked', 'Explore']) await go('main [role=tab]', name)
      for (const name of ['Chats', 'Discover', 'Characters', 'Discover']) await go('nav button', name)
    }
    return out`)
  for (const t of r) console.log(`Pilule → ${t.way} : ${t.fps.toFixed(1)} images/s, la plus lente ${t.worst.toFixed(0)} ms, ${t.seen} images en chemin, arrivée à ${t.done} ms`)
  expect(r.every((t) => t.done >= 0), 'elle arrive toujours').toBe(true)
  if (process.env.JCS_REAL_SCREEN) expect(r.reduce((a, t) => a + t.fps, 0) / r.length).toBeGreaterThan(45)
})
it('ouvre un bot sans geler', async () => {
  const long = 'She keeps the lighthouse alone, counts the ships, and writes every name in a salt-stained book. '.repeat(60)
  await inside('[...document.querySelectorAll("nav button")].find((x) => x.textContent.includes("Characters")).click()')
  await until(() => ready('return [...document.querySelectorAll("main h3")].some((h) => h.textContent.endsWith("Speed test bot number 7"))'), 'mes cartes')
  const bot = (await call<{ id: string; title: string }[]>('bots', 'list')).find((b) => b.title.endsWith('number 7'))!
  await call('bots', 'update', bot.id, { personalityRaw: long + long, scenario: long, exampleDialogs: long, bio: { theme: 'grimoire', accent: null, blocks: [], manualHtml: `<p><img src="https://ella.janitorai.com/a.webp"></p><p>${long}</p>` } })
  const [first] = await call<{ id: string }[]>('messages', 'list', bot.id)
  await call('messages', 'save', [0, 1, 2, 3].map((n) => ({ ...first, id: `${first!.id}-${n}`, position: n, content: long, isSelected: n === 0 })))
  await wait(800)
  const open = await inside<{ shown: number; settled: number; freeze: number }>(`
    const card = [...document.querySelectorAll('main h3')].find((h) => h.textContent.endsWith('number 7')).closest('article').querySelector('.bot-open')
    const began = performance.now(); let last = began, freeze = 0, shown = 0, quiet = began
    card.click()
    while (performance.now() - quiet < 700) {
      await new Promise((r) => setTimeout(r, 0))
      const now = performance.now()
      if (now - last > freeze) freeze = now - last
      if (now - last > 30) quiet = now
      last = now
      if (!shown && document.getElementById('title')) shown = now - began
    }
    return { shown, settled: quiet - began, freeze }`)
  console.log(`Ouverture d’un bot : visible en ${open.shown.toFixed(0)} ms, calme après ${open.settled.toFixed(0)} ms, plus long gel ${open.freeze.toFixed(0)} ms`)
  expect(open.shown).toBeGreaterThan(0)
  const typed = await inside<number>(`
    const box = document.getElementById('scenario'), set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    const began = performance.now()
    for (let i = 0; i < 20; i++) { set.call(box, box.value + 'a'); box.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) }
    return (performance.now() - began) / 20`)
  console.log(`Une lettre tapée : ${typed.toFixed(1)} ms`)
  await mouse('page d’un bot')
  expect(open.freeze).toBeLessThan(process.env.JCS_REAL_SCREEN ? 250 : 5000)
})
