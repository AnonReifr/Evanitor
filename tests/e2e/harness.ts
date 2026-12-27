/**
 * Lance le vrai moteur Rust (cargo feature « e2e ») contre un faux Janitor local ; partagé par toutes les suites.
 * L'interface construite tourne dans un navigateur d'essai, reliée à ce moteur. Rien n'atteint le vrai site.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import type { AddressInfo } from 'node:net'
import type { Bot, Lorebook } from '../../src/shared/types'
import { FakeJanitor } from './fakeJanitor'

export const ROOT = resolve(import.meta.dirname, '../..')
const BIN = process.env.JCS_E2E_BIN ?? join(ROOT, 'src-tauri/target/debug/janitor-creator-studio')
/** JCS_E2E_PAL=windows : l'ami utilise la version Windows, sous Wine (WINEPREFIX jetable), sans sa fenêtre : Wine n'a pas WebView2. */
export const WINDOWS_PAL = process.env.JCS_E2E_PAL === 'windows'
const EXE = join(ROOT, 'src-tauri/target/x86_64-pc-windows-gnu/debug/janitor-creator-studio.exe')
/** Le même fichier, écrit comme l'app de l'ami le lit. */
export const palPath = (path: string): string => (WINDOWS_PAL ? `Z:${path.replaceAll('/', '\\')}` : path)
/** JCS_UI : une autre fabrication de l'interface, pour en essayer une pendant qu'une suite se sert de dist-ui. */
const UI = process.env.JCS_UI ?? join(ROOT, 'dist-ui')
/** La même politique que dans l'app. */
const CSP = (JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) as { app: { security: { csp: string } } }).app.security.csp
export const work = mkdtempSync(join(tmpdir(), 'jcs-e2e-'))
export const data = join(work, 'data')
export let fake: FakeJanitor
export let page: Page
let engine: ChildProcess | undefined
let browser: Browser | undefined
let port = 0
/** Messages du moteur, montrés quand un essai échoue. */
let output = ''

/** Demande quelque chose à la porte d'essai d'un moteur. */
async function askAt<T>(at: number, op: string, body: object = {}): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${at}/${op}`, { method: 'POST', body: JSON.stringify(body) })
  const out = await res.json() as { value: T } | { error: string }
  if ('error' in out) throw new Error(`${op} : ${out.error}`)
  return out.value
}
export const ask = <T = unknown>(op: string, body: object = {}): Promise<T> => askAt(port, op, body)
export type Envelope = { ok: true; value: never } | { ok: false; error: { code: string; message: string } }
export const raw = (ns: string, method: string, ...args: unknown[]): Promise<Envelope> => ask('bridge', { ns, method, args })
export async function call<T = unknown>(ns: string, method: string, ...args: unknown[]): Promise<T> {
  const res = await raw(ns, method, ...args)
  if (!res.ok) throw new Error(`${ns}.${method} → ${res.error.code} ${res.error.message}`)
  return res.value
}
export async function refusal(ns: string, method: string, ...args: unknown[]): Promise<string> {
  const res = await raw(ns, method, ...args)
  if (res.ok) throw new Error(`${ns}.${method} aurait dû être refusé`)
  return res.error.code
}
export const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
export async function until(test: () => boolean | Promise<boolean>, label: string, ms = 15_000): Promise<void> {
  for (const limit = Date.now() + ms; Date.now() < limit; await wait(100)) if (await test()) return
  throw new Error(`Délai dépassé : ${label}`)
}
export const freePort = (): Promise<number> => new Promise((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address() as AddressInfo
    server.close(() => done(free))
  })
})

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm' }
/** Le même essai vu d'un téléphone : petit écran tactile, nom honnête d'une vue web Android. */
const PHONE = Boolean(process.env.JCS_PHONE)
const DEVICE = PHONE
  ? { viewport: { width: 412, height: 820 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36' }
  : { viewport: { width: 1520, height: 840 } }
/** Ouvre l'interface dans son navigateur d'essai, reliée au moteur de ce port. */
async function openInterface(port: number): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP * 127.0.0.1:${fake.port}`, '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] })
  const context = await browser.newContext({ ...DEVICE, ignoreHTTPSErrors: true, reducedMotion: 'no-preference' })
  await context.route('http://app.localhost/**', (route) => {
    const path = join(UI, new URL(route.request().url()).pathname.replace(/^\/$/, '/index.html'))
    if (!path.startsWith(UI) || !existsSync(path)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(path), headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-security-policy': CSP } })
  })
  await context.route('http://jcs.localhost/**', async (route) => {
    const at = new URL(route.request().url())
    if (at.pathname.startsWith('/link/')) {
      await emit(page, 'frameLink', decodeURIComponent(at.href.slice('http://jcs.localhost/link/'.length)))
      // Navigation refusée : le cadre reste où il est.
      return route.fulfill({ status: 204 })
    }
    // L'app peut se fermer pendant qu'une image charge.
    const res = await fetch(`http://127.0.0.1:${port}${at.pathname}${at.search}`).catch(() => null)
    if (!res) return route.abort().catch(() => undefined)
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) })
  })
  await context.exposeFunction('__invoke', (ns: string, method: string, args: unknown[]) => askAt(port, 'bridge', { ns, method, args }))
  await context.addInitScript(() => {
    const g = window as never as { __invoke(...a: unknown[]): Promise<never>; __emit(name: string, payload: unknown): void; bridge: unknown }
    const listeners = new Map<string, Set<(p: unknown) => void>>()
    g.__emit = (name, payload) => listeners.get(name)?.forEach((f) => f(payload))
    g.bridge = {
      invoke: (ns: string, method: string, args: unknown[]) => g.__invoke(ns, method, args),
      on: (name: string, fn: (p: unknown) => void) => {
        const set = listeners.get(name) ?? new Set()
        listeners.set(name, set.add(fn))
        return () => set.delete(fn)
      }
    }
  })
  const page = await context.newPage()
  await page.goto('http://app.localhost/')
  void pump(port, page)
  return { browser, page }
}
const emit = (page: Page, name: string, payload: unknown): Promise<void> =>
  page.evaluate(([n, p]) => (window as never as { __emit?(n: unknown, p: unknown): void }).__emit?.(n, p), [name, payload] as const).catch(() => undefined)
/** Porte les événements du moteur jusqu'à l'interface. */
async function pump(port: number, page: Page): Promise<void> {
  for (let after = 0; ;) {
    const list = await askAt<[string, unknown][]>(port, 'events', { after }).catch(() => null)
    if (!list) return
    after += list.length
    for (const [name, payload] of list) await emit(page, name, payload)
  }
}

/** Session D-Bus à part, sans aucun service : ni le vrai trousseau, ni le bureau, ni mes réglages (Compatibility mode) ne comptent. */
function session(port: number, command = 'exec "$0" "$@"', name = 'session'): string[] {
  const home = join(work, name)
  mkdirSync(join(home, 'run'), { recursive: true, mode: 0o700 })
  const config = join(home, 'bus.conf')
  writeFileSync(config, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:path=${home}/run/bus-${port}</listen><auth>EXTERNAL</auth><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`)
  return ['env', `XDG_DATA_HOME=${home}/data`, `XDG_CONFIG_HOME=${home}/config`, `XDG_RUNTIME_DIR=${home}/run`, 'XDG_CURRENT_DESKTOP=niri', 'dbus-run-session', `--config-file=${config}`, '--', 'sh', '-c', command]
}
/** Trousseau jetable. */
const UNLOCK = 'printf test | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; exec "$0" "$@"'

/** Mesures de vitesse : la fenêtre s'ouvre sur mon écran, pas sur un écran virtuel. */
const ON_SCREEN = Boolean(process.env.JCS_REAL_SCREEN)
/** L'app Windows est un seul fichier : copiée sans rien autour, elle doit s'ouvrir, et peut se remplacer. */
export const alone = (name: string): string => {
  const to = join(work, `exe-${name}`, 'Janitor.exe')
  if (!existsSync(to)) {
    mkdirSync(dirname(to), { recursive: true })
    // Sans ses symboles, il passe d'un gigaoctet à une centaine de Mo.
    const light = `${EXE}.light`
    if (!existsSync(light) || statSync(light).mtimeMs < statSync(EXE).mtimeMs) execFileSync('x86_64-w64-mingw32-strip', ['-o', light, EXE])
    copyFileSync(light, to)
  }
  return to
}
/** Réglages de plus pour les moteurs lancés ensuite. */
export const settings: Record<string, string> = {}
async function run(dir: string, keyring: boolean, real: boolean, name?: string, windows = false): Promise<{ engine: ChildProcess; port: number }> {
  const port = await freePort()
  const env: Record<string, string> = { ...process.env as Record<string, string>, ...(ON_SCREEN ? { WAYLAND_DISPLAY: join(process.env.XDG_RUNTIME_DIR!, process.env.WAYLAND_DISPLAY!) } : { GDK_BACKEND: 'x11' }), JCS_DATA_DIR: windows ? palPath(dir) : dir, JCS_E2E_PORT: String(port), JCS_FAKE_PORT: String(fake.port),
    // Un relais qui ne répond pas : un bot partagé par un essai n'appelle personne.
    ...(process.env.JCS_PUBLIC_RELAY ? {} : { JCS_RELAY: 'http://127.0.0.1:9' }), ...settings, ...(real ? { JCS_E2E_UI: '1' } : {}), ...(windows ? { JCS_E2E_NO_WINDOW: '1', WINEDEBUG: '-all', WINEDLLOVERRIDES: 'mscoree,mshtml=' } : {}) }
  if (!ON_SCREEN) delete env.WAYLAND_DISPLAY
  const [cmd, ...args] = [...session(port, keyring ? UNLOCK : undefined, name), ...(windows ? ['wine', alone(name!)] : [BIN])]
  // L'AppImage tourne depuis un dossier en lecture seule : un chemin relatif oublié échoue ici aussi.
  const locked = join(work, 'locked')
  if (!existsSync(locked)) mkdirSync(locked, { mode: 0o555 })
  const engine = spawn(cmd!, args, { env, cwd: locked, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [engine.stdout!, engine.stderr!]) stream.on('data', (d: Buffer) => { output = (output + d.toString()).slice(-6000) })
  await until(() => askAt(port, 'window').then(() => true, () => false), `moteur Rust démarré\n${output}`, windows ? 60_000 : 20_000)
  return { engine, port }
}
export async function launch(dir: string, keyring = false, real = false): Promise<void> {
  ({ engine, port } = await run(dir, keyring, real))
  if (!real) ({ browser, page } = await openInterface(port))
}
/** Une deuxième app, sur un autre ordinateur : ses données, son trousseau et son écran à elle. */
export interface Second { page: Page; dir: string; call<T = unknown>(ns: string, method: string, ...args: unknown[]): Promise<T>; ask<T = unknown>(op: string, body?: object): Promise<T>; quit(): Promise<void>; /** La rouvre avec ses données. */ again(): Promise<void> }
export async function second(name: string): Promise<Second> {
  const dir = join(work, name)
  mkdirSync(dir, { recursive: true })
  const open = async (): Promise<{ engine: ChildProcess; port: number; browser: Browser; page: Page }> => {
    const { engine, port } = await run(dir, !WINDOWS_PAL, false, `session-${name}`, WINDOWS_PAL)
    return { engine, port, ...await openInterface(port) }
  }
  let { engine, port, browser, page } = await open()
  return {
    get page() { return page }, dir, again: async () => { ({ engine, port, browser, page } = await open()) }, ask: (op, body) => askAt(port, op, body),
    call: async <T>(ns: string, method: string, ...args: unknown[]) => {
      const res = await askAt<Envelope>(port, 'bridge', { ns, method, args })
      if (!res.ok) throw new Error(`${ns}.${method} → ${res.error.code} ${res.error.message}`)
      return res.value as T
    },
    quit: async () => {
      await browser.close().catch(() => undefined)
      const gone = new Promise((done) => engine.once('exit', done))
      await askAt(port, 'quit').catch(() => undefined)
      await Promise.race([gone, wait(4000)])
      engine.kill('SIGKILL')
    }
  }
}
/** Ferme l'app comme si je quittais. */
export async function quit(): Promise<void> {
  const old = engine
  engine = undefined
  await browser?.close().catch(() => undefined)
  if (!old || old.exitCode !== null) return
  const gone = new Promise((done) => old.once('exit', done))
  await fetch(`http://127.0.0.1:${port}/quit`, { method: 'POST', body: '{}' }).catch(() => undefined)
  await Promise.race([gone, wait(4000)])
  old.kill('SIGKILL')
}
interface JanitorWindow { url: string; visible: boolean; size: number[] }
export const janitorWindow = (): Promise<JanitorWindow | null> => ask('window')
export const janitorVisible = async (): Promise<boolean> => (await janitorWindow())?.visible ?? false
export const janitorUrl = async (): Promise<string> => (await janitorWindow())?.url ?? ''
/** Exécute une fonction dans la vraie page de la fenêtre Janitor. */
export const inJanitor = <T, A = undefined>(fn: (arg: A) => T, arg?: A): Promise<T> => ask('page', { js: `return await (${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})` })
export const appPid = (): number => engine!.pid!
export const hideJanitor = (): Promise<void> => ask('hide')
export const pick = (paths: string[]): Promise<void> => ask('pick', { paths })
export const clipboard = (): Promise<string> => ask('clipboard')
/** L'IA distante : gardés en mémoire, rien ne part. */

export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
}
/** Fichiers écrits par l'app contenant ce texte. */
export const leaks = (dir: string, text: string): string[] => filesUnder(dir).filter((f) => readFileSync(f).includes(text))
export const zipList = (path: string): string => execFileSync('python3', ['-I', '-m', 'zipfile', '-l', path], { encoding: 'utf8' })
export const bots = (): Promise<Bot[]> => call<Bot[]>('bots', 'list')
/** Écritures parties vers l'API de Janitor. */
export const writes = (): typeof fake.hits => fake.api().filter((h) => h.method !== 'GET' && h.path !== '/api/preferences')
/** Le formulaire de Janitor est affiché et l'app attend mon clic. */
export async function formReady(name: string): Promise<void> {
  await until(() => inJanitor((n) => document.querySelector<HTMLInputElement>('input[name="name"]')?.value === n && (document.querySelector('[id^="is_nsfw-"]:checked') !== null), name).catch(() => false), 'formulaire rempli', 30_000)
  await wait(1500)
}
/** Le clic que je fais à la main dans la fenêtre Janitor. */
export const clickSave = (): Promise<void> => inJanitor(() => document.getElementById('save')!.click())
export const idle = async (): Promise<void> => {
  await wait(1500)
  await until(async () => (await call<unknown[]>('janitor', 'queue')).length === 0, 'file vide', 30_000)
}
export const byTitle = async (title: string): Promise<Bot> => (await bots()).find((b) => b.title === title)!

/** real : l'interface s'affiche dans la vraie fenêtre de l'app, sans navigateur d'essai. */
export async function start(keyring = false, real = false): Promise<void> {
  if (!existsSync(BIN) || !existsSync(join(UI, 'index.html'))) throw new Error('Lance d’abord « npm run test:e2e:build ».')
  mkdirSync(data, { recursive: true })
  fake = await FakeJanitor.start(work)
  await launch(data, keyring, real)
}
export async function stop(): Promise<void> {
  await quit()
  fake?.stop()
  if (process.env.JCS_KEEP) console.log(work, output)
  else rmSync(work, { recursive: true, force: true })
}
/** Choisit dans un menu de l'app : une liste qui s'ouvre, ou des boutons côte à côte. Une valeur, un nom affiché ou un rang. */
export async function choose(at: Locator, wanted: string | { label: string } | { index: number }): Promise<void> {
  const among = (list: Locator, role: 'option' | 'radio'): Locator =>
    typeof wanted === 'string' ? list.locator(`[role="${role}"][data-value=${JSON.stringify(wanted)}]`) : 'index' in wanted ? list.getByRole(role).nth(wanted.index) : list.getByRole(role, { name: wanted.label, exact: true })
  await at.waitFor()
  if (await at.getAttribute('role') === 'radiogroup') return among(at, 'radio').click()
  await at.click()
  const list = at.page().getByRole('listbox').last()
  await among(list, 'option').click()
  await list.waitFor({ state: 'detached' })
}

/** Les choix d'un menu de l'app, dans l'ordre. */
export async function choices(at: Locator): Promise<string[]> {
  await at.waitFor()
  if (await at.getAttribute('role') === 'radiogroup') return at.getByRole('radio').allInnerTexts()
  await at.click()
  const list = at.page().getByRole('listbox').last()
  const names = await list.getByRole('option').allInnerTexts()
  await at.page().keyboard.press('Escape')
  await list.waitFor({ state: 'detached' })
  return names
}

/** Le choix en cours d'un menu de l'app. */
export async function chosen(at: Locator): Promise<string | null> {
  const row = await at.getAttribute('role') === 'radiogroup' ? at.locator('[aria-checked="true"]') : at
  return row.getAttribute('data-value')
}

/** Ce que fait la vraie connexion : un cookie de session apparaît, et l'app lit tout d'elle-même. */
export async function signIn(): Promise<void> {
  await ask('cookie', { header: 'session_token=cookie-de-session-de-test-0123456789; Domain=janitorai.com; Path=/; Secure; Max-Age=86400' })
  await until(async () => (await call<Lorebook[]>('lorebooks', 'list')).length === 1, 'lorebooks', 110_000)
  await until(async () => (await call<{ title: string }[]>('trending', 'list')).some((t) => t.title === 'The Trending Girl'), 'Trending', 60_000)
  await until(async () => (await call<unknown[]>('janitor', 'queue')).length === 0, 'file vide')
}
