/** La vraie interface, dans la vraie fenêtre de l'app (WebKitGTK), contre le faux Janitor. */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { copyFileSync, writeFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Bot, BotImage } from '../../src/shared/types'
import { ask, byTitle, call, clipboard, fake, janitorUrl, pick, ROOT, signIn, start, stop, until, wait, work } from './harness'

const SHOTS = process.env.JCS_SHOTS
/** Exécute une fonction dans la page de l'interface. */
const inside = <T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> => ask('main', { js: `return await (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})` })
const shot = (name: string): void => { if (SHOTS) execFileSync('import', ['-window', 'root', join(SHOTS, `${name}.png`)]) }
const text = (): Promise<string> => inside(() => document.body.innerText)
const saw = (what: string | RegExp, ms?: number): Promise<void> => until(async () => { const t = await text(); return typeof what === 'string' ? t.includes(what) : what.test(t) }, String(what), ms)
/** Clique un élément par son nom, comme le ferait la souris. */
async function press(name: string, role = 'button'): Promise<void> {
  await until(() => inside(([n, r]) => {
    const roles: Record<string, string> = { button: 'button, [role=button]', tab: '[role=tab]', menuitem: '[role=menuitem]', link: '[role=link]' }
    const named = (el: Element): string => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()
    const all = [...document.querySelectorAll<HTMLElement>(roles[r!]!)].filter((el) => el.getClientRects().length > 0)
    const hit = all.find((el) => named(el) === n) ?? all.find((el) => named(el).startsWith(n!))
    if (!hit) return false
    const box = hit.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
    hit.dispatchEvent(new PointerEvent('pointerdown', at))
    hit.dispatchEvent(new MouseEvent('mousedown', at))
    hit.focus()
    hit.dispatchEvent(new PointerEvent('pointerup', at))
    hit.dispatchEvent(new MouseEvent('mouseup', at))
    hit.click()
    return true
  }, [name, role] as const), `${role} « ${name} »`)
}
const type = (selector: string, value: string): Promise<void> => inside(([s, v]) => {
  const field = document.querySelector<HTMLTextAreaElement>(s!)!
  field.focus()
  field.value = v!
  field.dispatchEvent(new Event('input', { bubbles: true }))
}, [selector, value] as const)

beforeAll(async () => {
  await start(true, true)
  await until(() => Promise.race([inside(() => document.querySelector('button') !== null).catch(() => false), wait(1500).then(() => false)]), 'interface affichée')
  await inside(() => {
    const page = document.documentElement
    page.dataset.problems = '[]'
    document.addEventListener('securitypolicyviolation', (e) => { page.dataset.problems = JSON.stringify([...JSON.parse(page.dataset.problems!), `${e.violatedDirective} ${e.blockedURI}`]) })
  })
  await signIn()
}, 120_000)
afterAll(stop)

describe('la vraie fenêtre', () => {
  it('ouvre chaque écran', async () => {
    for (const [entry, tabs] of [['Discover', ['Liked', 'Explore']], ['Chats', ['Personas', 'Chats']], ['Characters', []], ['Studio', ['Gallery', 'PhotoCraft', 'Create', 'Lorebooks']]] as const) {
      await press(entry)
      for (const tab of tabs) {
        await press(tab, 'tab')
        await wait(500)
        shot(`w-${entry}-${tab}`)
        expect((await text()).length, `${entry} > ${tab}`).toBeGreaterThan(60)
        expect(await text()).not.toMatch(/something went wrong|unexpected error/i)
      }
    }
    for (const item of ['Notifications', 'Replies', 'Advanced']) {
      await press('Settings')
      await press(item)
      await wait(400)
      shot(`w-${item}`)
    }
  })
  it('affiche les images des bots', async () => {
    await press('Characters')
    await until(() => inside(() => {
      const all = [...document.querySelectorAll('main img')] as HTMLImageElement[]
      return all.length > 0 && all.every((i) => i.complete && i.naturalWidth > 0)
    }), 'images chargées')
    expect(await inside(() => [...document.querySelectorAll('main img')].some((i) => (i as HTMLImageElement).src.startsWith('jcs://')))).toBe(true)
  })
  it('discute avec un bot : la réponse arrive mot à mot', async () => {
    await press('Chats')
    await press('Chats', 'tab')
    await press('The Trending Girl')
    await until(() => inside(() => document.querySelector('textarea') !== null), 'case d’écriture')
    fake.replies = ['*She waves from the window.* "You came back."']
    fake.pace = 60
    await type('textarea', 'Hello from the real window')
    await press('Send')
    await saw('You came back.', 20_000)
    fake.pace = 5
    await wait(500)
    shot('w-chat')
    expect(await text()).toContain('Hello from the real window')
  })
  it('affiche la fiche d’un bot, sa bio et la page de son créateur', async () => {
    await press('Discover')
    await press('Explore', 'tab')
    await press('The Trending Girl')
    await press('Start RP Chat')
    await press('Discover')
    fake.decor = { style: { custom_style: '.pp-page-background{background:#204060}' } }
    await press('@Stranger_dev', 'link')
    await until(() => inside(() => document.querySelector('iframe') !== null), 'page perso affichée', 20_000)
    await wait(1500)
    shot('w-creator')
    expect(await text(), 'le chat lancé avant de partir ne me ramène pas').toContain('@Stranger_dev')
  })
  it('écrit la bio dans son cadre : gras, titre, couleur, collage, frappe', async () => {
    const bot = await call<Bot>('bots', 'create', 'Window bio')
    const bio = async (): Promise<string> => (await call<Bot>('bots', 'get', bot.id)).bio.manualHtml ?? ''
    await call('bots', 'update', bot.id, { bio: { ...bot.bio, manualHtml: '<p>She keeps the light alone.</p>' } })
    await press('Characters')
    await press('Window bio')
    await until(() => inside(() => document.querySelector<HTMLIFrameElement>('iframe#bio')?.contentDocument?.getElementById('bio')?.textContent?.includes('light') ?? false), 'bio affichée')
    const mark = (word: string): Promise<void> => inside((w) => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe#bio')!.contentDocument!, texts = doc.createTreeWalker(doc.getElementById('bio')!, 4)
      doc.getElementById('bio')!.focus()
      while (texts.nextNode()) {
        const node = texts.currentNode as Text, at = node.data.indexOf(w)
        if (at >= 0) { doc.getSelection()!.setBaseAndExtent(node, at, node, at + w.length); return }
      }
      throw new Error(w)
    }, word)
    const becomes = (test: RegExp): Promise<void> => until(async () => test.test(await bio()), String(test)).catch(async (e: Error) => { shot('w-bio-echec'); throw new Error(`${e.message}\n${await bio()}`) })
    await mark('keeps')
    await press('Bold')
    await becomes(/<b>keeps<\/b>/)
    await until(() => inside(() => document.querySelector('[aria-label="Bold"]')!.getAttribute('aria-pressed') === 'true'), 'bouton allumé')
    await mark('light')
    await press('Text colour')
    await press('Text colour #ff8a7a')
    await becomes(/color: rgb\(255, 138, 122\);?">light</)
    await mark('light')
    await press('Text colour')
    await press('No colour')
    await becomes(/the light alone/)
    await mark('alone')
    await press('Align centre')
    await becomes(/text-align: center/)
    await inside(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe#bio')!.contentDocument!, data = new DataTransfer()
      data.setData('text/plain', '<h3>Rules</h3><p>Be kind.</p>')
      doc.getSelection()!.collapseToEnd()
      doc.getElementById('bio')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await becomes(/<h3[^>]*>Rules<\/h3>/)
    // Ce que fait une vraie touche : le cadre l'entend et la fiche s'enregistre.
    await mark('kind')
    await inside(() => { document.querySelector<HTMLIFrameElement>('iframe#bio')!.contentDocument!.execCommand('insertText', false, 'brave') })
    await becomes(/Be brave\./)
    shot('w-bio')
    await press('Show the HTML')
    expect(await inside(() => document.querySelector<HTMLTextAreaElement>('textarea#bio')!.value)).toBe(await bio())
    await press('Show the HTML')
    await until(() => inside(() => document.querySelector<HTMLIFrameElement>('iframe#bio')?.contentDocument?.getElementById('bio')?.textContent?.includes('brave') ?? false), 'bio de retour')
    await call('bots', 'remove', bot.id)
  }, 60_000)
  it('teste un lorebook dans un fil isolé', async () => {
    await press('Studio')
    await press('Lorebooks', 'tab')
    await press('Open Harbour lore')
    await until(() => inside(() => document.querySelector('textarea[aria-label="Message"], input[aria-label="Message"]') !== null), 'chat de test', 20_000)
    await wait(500)
    shot('w-lorebook')
  })
  it('importe une image, la convertit en WebP et l’affiche en miniature', async () => {
    const bot = await byTitle('Your Bully Needs A Favour')
    const from = join(work, 'grande.png')
    copyFileSync(join(ROOT, 'src-tauri/icons/icon.png'), from)
    await pick([from, from, from])
    expect(await call('images', 'import', bot.id, 'gallery')).toBe(3)
    await press('Characters')
    await press('Actions for Your Bully')
    await wait(300)
    shot('w-card-menu')
    await press('Strip Maker', 'menuitem')
    await saw(/Saved in the gallery/, 20_000).catch(async (e: Error) => { shot('w-strip-echec'); throw new Error(`${e.message}\n${(await text()).slice(0, 900)}`) })
    await wait(300)
    shot('w-strip')
    const strips = (await call<{ slot: string; file: string }[]>('images', 'list', bot.id)).filter((i) => i.slot === 'gallery')
    expect(strips.length).toBe(4)
    expect(strips.every((i) => i.file.endsWith('.webp'))).toBe(true)
  })
  it('PhotoCraft dessine, efface et enregistre dans WebKit', async () => {
    const bot = await byTitle('Your Bully Needs A Favour'), before = (await call<BotImage[]>('images', 'list', bot.id)).length
    await pick([join(work, 'grande.png')])
    await press('Studio')
    await press('PhotoCraft', 'tab')
    await press('Edit an image')
    await press('From my files')
    const seen = (x: number, y: number): Promise<number[] | null> => inside(([u, v]) => {
      const c = document.querySelector<HTMLCanvasElement>('.craft-room canvas')
      return c && c.width ? [...c.getContext('2d')!.getImageData(Math.floor(c.width * u!), Math.floor(c.height * v!), 1, 1).data] : null
    }, [x, y] as const)
    await until(async () => (await seen(0.5, 0.2))?.[3] === 255, 'image dessinée', 20_000)
    await press('Erase')
    // Un doigt simulé n'est pas capturable : le reste du geste est le vrai.
    await inside(() => {
      const c = document.querySelector<HTMLCanvasElement>('.craft-room canvas')!, on = c.parentElement!, box = c.getBoundingClientRect()
      on.setPointerCapture = () => undefined
      const send = (type: string, x: number): void => void c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, pointerType: 'mouse', clientX: box.x + box.width * x, clientY: box.y + box.height * 0.2 }))
      send('pointerdown', 0.4)
      for (let i = 1; i <= 8; i++) send('pointermove', 0.4 + i * 0.025)
      send('pointerup', 0.6)
    })
    await until(async () => (await seen(0.5, 0.2))?.[3] === 0, 'zone effacée')
    await inside(() => { (document.activeElement as HTMLElement | null)?.blur(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    await press('Text')
    await wait(1800)
    shot('w-photocraft')
    await press('Save to character')
    await saw('Saved with this character’s images.')
    expect((await call<BotImage[]>('images', 'list', bot.id)).length).toBe(before + 1)
    await press('Back to PhotoCraft')
    await until(() => inside(() => { const i = document.querySelector<HTMLImageElement>('[aria-label="Your designs"] img'); return Boolean(i?.complete && i.naturalWidth) }), 'aperçu affiché')
    shot('w-photocraft-liste')
  }, 60_000)
  it('garde la main sur une image agrandie 4×', async () => {
    // Une vraie image agrandie à la place : JCS_BIG=chemin.
    const big = join(work, 'huge.png')
    if (process.env.JCS_BIG) copyFileSync(process.env.JCS_BIG, big)
    else writeFileSync(big, Buffer.from(await inside(async () => {
      const c = document.createElement('canvas'), pen = c.getContext('2d')!
      c.width = 3328
      c.height = 4864
      for (let i = 0; i < 400; i++) { pen.fillStyle = `hsl(${i * 7} 60% 50%)`; pen.fillRect((i % 20) * 167, Math.floor(i / 20) * 244, 167, 244) }
      return c.toDataURL('image/png').split(',')[1]!
    }), 'base64'))
    await pick([big])
    await press('Studio')
    await press('PhotoCraft', 'tab')
    const from = Date.now()
    await press('Edit an image')
    await press('From my files')
    await until(() => inside(() => { const c = document.querySelector<HTMLCanvasElement>('.craft-room canvas'); return Boolean(c?.width && c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data[3]) }), 'grande image dessinée', 30_000)
    const opened = Date.now() - from
    await press('Erase')
    const [paint, settle] = await inside(async () => {
      const c = document.querySelector<HTMLCanvasElement>('.craft-room canvas')!, on = c.parentElement!, box = c.getBoundingClientRect()
      on.setPointerCapture = () => undefined
      const send = (type: string, x: number): void => void c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, pointerType: 'mouse', clientX: box.x + box.width * x, clientY: box.y + box.height * 0.2 }))
      const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))
      const t0 = performance.now()
      send('pointerdown', 0.4)
      for (let i = 1; i <= 10; i++) { send('pointermove', 0.4 + i * 0.02); await frame() }
      const t1 = performance.now()
      send('pointerup', 0.6)
      await frame()
      await frame()
      return [(t1 - t0) / 10, performance.now() - t1]
    })
    if (SHOTS) writeFileSync(join(SHOTS, 'grande.txt'), `ouverte en ${opened} ms, ${Math.round(paint)} ms par image au pinceau, ${Math.round(settle)} ms au lâcher\n`)
    shot('w-photocraft-grande')
    expect(paint).toBeLessThan(400)
    await press('Back to PhotoCraft')
  }, 90_000)
  it('copie du texte', async () => {
    await call('app', 'copy', 'copié par l’app')
    expect(await clipboard()).toBe('copié par l’app')
  })
  it('ouvre la vraie page Janitor dans l’app, à sa place', async () => {
    await inside(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await press('Chats')
    await press('Chats', 'tab')
    await press('The Trending Girl')
    await press('Chat actions')
    // L'écran glisse encore quand la page s'ouvre : elle se pose là où il s'arrête.
    await inside(() => { document.querySelector('[data-screen]')!.animate([{ transform: 'translateY(16px)' }, { transform: 'none' }], 900) })
    await press('Open on Janitor')
    await until(async () => (await call<{ url: string }>('play', 'state')).url.includes('janitorai.com'), 'page affichée')
    await wait(1200)
    shot('w-embed')
    const place = await inside(() => { const r = document.querySelector('[aria-label="Janitor page"]')!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) })
    expect(await ask('embed')).toEqual(place)
    expect(await janitorUrl()).toContain('janitorai.com')
  })
  it('n’a rien chargé d’interdit', async () => {
    expect(await inside(() => JSON.parse(document.documentElement.dataset.problems!) as string[])).toEqual([])
  })
})
