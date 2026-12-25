/**
 * Ouverture et défilement, dans la vraie fenêtre. Les chiffres ne valent que sur un vrai écran, avec la version optimisée :
 * JCS_REAL_SCREEN=1 JCS_E2E_BIN=…/release/janitor-creator-studio npx vitest run -c tests/e2e/vitest.config.ts tests/e2e/vitesse.e2e.ts
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appPid, ask, call, data, launch, pick, quit, ROOT, signIn, start, stop, until, wait, work } from './harness'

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
it('ouvre un bot sans geler', async () => {
  const long = 'She keeps the lighthouse alone, counts the ships, and writes every name in a salt-stained book. '.repeat(60)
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
