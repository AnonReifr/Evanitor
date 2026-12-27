/** Faux Janitor en HTTPS local. L'app testée y est redirigée : aucune requête n'atteint le vrai site. */
import { crc32, deflateSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

export const TOKEN = 'Bearer jeton-de-test-tres-secret-0123456789'
export const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '66666666-6666-4666-8666-666666666666'] as const
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

export interface Hit { at: number; method: string; host: string; path: string; auth: string | undefined; body: string }
export interface Character {
  id: string; name: string; chat_name: string; description: string; tags: { id: number; name: string; slug: string }[]; custom_tags: string[]
  personality: string; scenario: string; first_message: string; first_messages: string[]; is_nsfw: boolean; allow_proxy: boolean; showdefinition: boolean; example_dialogs: string; is_public: boolean; stats: { chat: number; message: number }
  total_tokens: number; avatar: string; created_at: string; updated_at: string; first_published_at: string; creator_id: string
}
const USER = '55555555-5555-4555-8555-555555555555'
export const STRANGER = '77777777-7777-4777-8777-777777777777'
/** Tags officiels : un emoji dans le nom, comme sur le site. */
const TAGS = [{ id: 1, name: '👨‍🦰 Male', slug: 'male' }, { id: 2, name: '👩‍🦰 Female', slug: 'female' }, { id: 3, name: '💔 Angst', slug: 'angst' }]
const character = (i: number, name: string, isPublic: boolean): Character => ({
  id: ids[i]!, name, chat_name: name.split(' ')[0]!, description: '<p><img src="https://ella.janitorai.com/media-approved/old.webp"></p><p>Old bio</p>',
  // Comme le vrai site : les tags officiels portent un emoji, l'avatar n'est qu'un nom de fichier.
  tags: [TAGS[1]!], custom_tags: ['roommate'], is_nsfw: true, allow_proxy: false, showdefinition: false,
  personality: 'A 24 year old accountant.', scenario: '', first_message: '*She looks up.* "Hi."', first_messages: ['*She looks up.* "Hi."', '*She is late.* "Sorry."'], example_dialogs: '', is_public: isPublic,
  stats: { chat: 1000 * (i + 1), message: 20_000 }, total_tokens: 1500, avatar: `avatar${i}.webp`, created_at: `2026-0${i + 3}-01T10:00:00.123456+00:00`, updated_at: '2026-11-02T10:00:00+00:00', first_published_at: '2026-11-01T10:00:00Z', creator_id: USER
})
/** La liste My Characters ne contient pas la définition. */
const card = ({ personality: _p, scenario: _s, first_message: _f, first_messages: _g, example_dialogs: _e, chat_name: _c, ...rest }: Character): Partial<Character> => rest
const TRENDING = { id: ids[2], name: 'The Trending Girl', creator_id: '77777777-7777-4777-8777-777777777777', creator_name: 'Stranger_dev', stats: { chat: 50_000, message: 1 }, tags: [{ id: 2, name: '👩‍🦰 Female', slug: 'female' }], custom_tags: ['angst'], avatar: 't.webp', description: '<p>hi</p>' }

/** Image PNG, point par point. */
const paint = (w: number, h: number, at: (x: number, y: number) => number[]): Buffer => {
  const chunk = (type: string, body: Buffer): Buffer => {
    const named = Buffer.concat([Buffer.from(type, 'latin1'), body])
    const size = Buffer.alloc(4), sum = Buffer.alloc(4)
    size.writeUInt32BE(body.length)
    sum.writeUInt32BE(crc32(named))
    return Buffer.concat([size, named, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  const pixels = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.from([0, ...Array.from({ length: w }, (_, x) => at(x, y)).flat()])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}
/** Portrait 2:3 au bord rouge : on voit tout de suite s'il est coupé. */
const PORTRAIT = paint(200, 300, (x, y) => (x < 8 || y < 8 || x >= 192 || y >= 292 ? [230, 40, 60] : [60, 90 + Math.round((y / 300) * 120), 160]))
/** « d-400x600-3.png » : un visage rond au tiers haut, sur un dégradé, dans les proportions demandées. */
const drawn = new Map<string, Buffer>()
const drawing = (name: string): Buffer | null => {
  const [, w, h, tone] = (/d-(\d+)x(\d+)-(\d+)/.exec(name) ?? []).map(Number)
  if (!w || !h) return null
  const color = (shift: number): number => 70 + Math.round(60 * Math.sin((tone ?? 0) * 1.7 + shift))
  if (!drawn.has(name)) drawn.set(name, paint(w, h, (x, y) => {
    const r = Math.hypot(x - w / 2, y - h * 0.32) / Math.min(w, h)
    if (r < 0.16) return Math.hypot(Math.abs(x - w / 2) - 0.055 * Math.min(w, h), y - h * 0.31) < 0.018 * Math.min(w, h) ? [40, 30, 40] : [240, 205, 185]
    if (r < 0.2) return [60, 35, 45]
    return [color(0) + Math.round((y / h) * 60), color(2) + Math.round((x / w) * 40), color(4) + 40]
  }))
  return drawn.get(name)!
}

const page = (body: string, script = ''): string => `<!doctype html><meta charset="utf-8"><title>Faux Janitor</title><body>${body}<script>${script}</script>`
export const FOLDER = '44444444-4444-4444-8444-444444444444'
export const SUBFOLDER = '88888888-8888-4888-8888-888888888888'
/** Stockage aux adresses signées : un autre site que Janitor, comme en vrai. */
const STORAGE = 'uploads.example-storage.test'
const HEADERS = `const h = { authorization: ${JSON.stringify(TOKEN)}, 'x-app-version': '9.9.9' };`
/** Ce que ferait la vraie page : elle charge ses données avec le jeton de session. */
const loads = (...urls: string[]): string => `${HEADERS}
for (const u of ${JSON.stringify(urls)}) fetch(u, { headers: h })`
/** L'accueil fait aussi un appel sensible et un POST avec un email. */
const HOME_SCRIPT = loads('/hampter/characters?page=1&language=en&sort=popular&mode=all&include_top_custom_tags=false', '/api/auth/token?refresh=1') + `
fetch('/api/preferences', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'moi@exemple.test', theme: 'dark' }) })`
/** Page d'un bot, rendue côté serveur : le panneau Analytics est replié, il se charge quand on le déplie. */
const BOT_PAGE = (id: string): string => page(`<h1>Bot</h1>
<form onsubmit="event.preventDefault(); fetch('/api/submitted', { method: 'POST' })"><button type="submit" aria-expanded="false">Analytics report</button></form>
<button type="button" id="an" aria-expanded="false">Analytics <span>Beta</span></button>`, loads(`/hampter/characters/${id}/similar?limit=2&offset=0`, `/hampter/script/character/${id}/cloneable`) + `
document.getElementById('an').onclick = (e) => {
  e.currentTarget.setAttribute('aria-expanded', 'true')
  fetch('/hampter/characters/${id}/analytics?timeRange=30d', { headers: h })
}`)
const LOGIN = page(`<form onsubmit="event.preventDefault(); fetch('/api/submitted', { method: 'POST' })">
<input type="email" name="email"><input type="password" name="password"><button>Log in</button></form>`)
/**
 * Page Create / Edit : comme le vrai site, elle rouvre le brouillon gardé dans localStorage, sous les mêmes noms de champs,
 * et n'enregistre que si on clique sur son bouton.
 */
const FORM = (id: string | null, online: Character | null): string => page(`<form>
<input name="name"><input name="chat_name"><textarea name="personality"></textarea><textarea name="scenario"></textarea>
<div id="messages"></div><textarea name="example_dialogs"></textarea>
<input type="radio" name="is_nsfw" id="is_nsfw-limited" value="limited"><input type="radio" name="is_nsfw" id="is_nsfw-limitless" value="limitless">
<button id="save">${id ? 'Update' : 'Create'} Character</button></form>`, `${HEADERS}
const online = ${JSON.stringify(online).replace(/</g, '\\u003c')}
const start = () => {
  const store = JSON.parse(localStorage.getItem('stores') || '{}')['characters-draft']
  const draft = store && store.characters && store.characters[${JSON.stringify(id ?? 'new-character')}]
  const v = { first_messages: [''], ...(online || {}), ...(draft || {}) }
  const form = document.querySelector('form')
  v.first_messages.forEach((m, i) => { const t = document.createElement('textarea'); t.name = 'first_messages.' + i; t.value = m; document.getElementById('messages').append(t) })
  for (const k of ['name', 'chat_name', 'personality', 'scenario', 'example_dialogs']) form.elements[k].value = v[k] || ''
  // Bizarrerie du vrai site : un brouillon Limited se rouvre en Limitless.
  document.getElementById('is_nsfw-limitless').checked = true
  form.onsubmit = async (e) => {
    e.preventDefault()
    const text = (k) => form.elements[k].value
    const body = { avatar: v.avatar, description: v.description, tag_ids: v.tag_ids, custom_tags: v.custom_tags, name: text('name'), chat_name: text('chat_name'), personality: text('personality'),
      scenario: text('scenario'), example_dialogs: text('example_dialogs'), first_messages: v.first_messages.map((_, i) => text('first_messages.' + i)), is_nsfw: document.getElementById('is_nsfw-limitless').checked, turnstileToken: 'x' }
    const res = await fetch('/hampter/characters${id ? `/${id}` : ''}', { method: '${id ? 'PATCH' : 'POST'}', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const made = await res.json()
    if (res.ok) location.href = '/characters/' + (made.id || ${JSON.stringify(id)})
  }
}
setTimeout(start, 300)`)
const TOTALS = { views: 1200, uniqueViewers: 900, impressions: 20_000, chats: 300, uniqueChatters: 250, messages: 5000, botReplies: 5000, favorites: 40, quickSkips: 2000, chatSessions: 400, chatMs: 240_000_000 }

/** Proxy enregistré dans les réglages du compte : sa clé ne doit jamais finir dans un fichier de l'app. */
export const PROXY_KEY = 'sk-cle-de-proxy-de-test-0123456789'
const PROXY = 'proxy.example.test'
/** Définition que son créateur cache : elle passe par l'app pour aller au proxy, et nulle part ailleurs. */
export const HIDDEN = 'HIDDEN-DEFINITION-OF-A-STRANGER'
const CONFIG = {
  api: 'openai', open_ai_mode: 'proxy', selectedProxyConfigId: 'px-1', text_streaming: true, llm_prompt: '', generation_settings: { temperature: 0.9 },
  proxyConfigurations: [{ id: 'px-1', name: 'My Mimo', apiUrl: `https://${PROXY}/v1/chat/completions`, apiKey: PROXY_KEY, model: 'mimo-test', jailbreakPrompt: 'Stay in character.' }]
}
interface FakeMessage { id: number; chat_id: string; character_id?: string; is_bot: boolean; is_main: boolean; message: string; created_at: string; metadata?: Record<string, unknown> }
interface FakeChat { id: string; character_id: string; persona_id: string | null; summary: string; summary_chat_id: number | null; user_id: string; updated_at: string; messages: FakeMessage[] }
interface FakeReview { id: string; character_id: string; user_id: string; content: string; is_like: boolean; like_count: number; is_liked_by_user: boolean; is_pinned?: boolean; created_at: string; replies: { id: string; review_id: string; user_id: string; content: string; created_at: string }[] }
const NAMES: Record<string, string> = { [USER]: 'Anon_test', [STRANGER]: 'Stranger_dev' }
const author = (id: string): object => ({ user_id: id, user_profiles: { user_name: NAMES[id], avatar: null } })

const CONFLICT = {}
interface Script { id: string; name: string; title: string; type: string; description: string; settings: string; theme: string; characters: { id: string; name: string }[]; updated_at: string; draft_hash: string; script: string; image_url?: string; message_count?: number; cloneable?: boolean; versions: { version_number: number; created_at: string; content: string; is_published?: boolean }[] }

export class FakeJanitor {
  /** D'autres sites, par nom : la même porte les sert tous. */
  sites: Record<string, (method: string, path: string, body: string) => [number, string, string] | { image: string }> = {}
  hits: Hit[] = []
  /** Accueil dont une image n'arrive jamais : la page répond, mais ne finit pas de charger. */
  endless = false
  /** Adresses qui répondent avec du retard, en millisecondes. */
  slow: { on: RegExp; ms: number } | null = null
  /** Plus aucune réponse, comme sans réseau. */
  down = false
  /** Script ajouté à l'accueil : ce que le site range dans ses cookies. */
  onHome = ''
  /** Taille d'en-têtes au-delà de laquelle le site refuse, comme le vrai (16 Ko). */
  headerLimit = 16_384
  /** Adresses où cette limite s'applique. */
  limited = /^\/(hampter|generateAlpha)/
  /** Cookies reçus avec les appels d'API, dans l'ordre. */
  cookies: string[] = []
  refused = 0
  characters: Character[] = [character(0, 'Your Bully Needs A Favour', true), character(1, 'The Lighthouse Keeper Lies', false)]
  /** Réponse forcée pour les prochains appels d'API. */
  force: { status: number; html?: boolean } | null = null
  /** Un bot d'un autre créateur glissé dans la liste : il ne doit jamais entrer dans My Characters. */
  /** Bots rendus par « Newest », pour les essais des cartes. */
  catalog: Record<string, unknown>[] = []
  /** Ces mêmes bots dans toutes les listes, sans avoir à choisir « Newest ». */
  everywhere = false
  stranger: Character = { ...character(2, 'Not My Bot At All', true), creator_id: STRANGER }
  folders: { id: string; name: string; parent_id: string | null }[] = [{ id: FOLDER, name: 'Lighthouse', parent_id: null }, { id: SUBFOLDER, name: 'Storm', parent_id: FOLDER }]
  files: { id: string; name: string; url: string; folder_id: string | null }[] = [
    { id: 'f0', name: 'profile_bg.webp', url: 'https://ella.janitorai.com/media-approved/BG.webp', folder_id: null },
    { id: 'f1', name: 'top-1.png', url: 'https://ella.janitorai.com/media-approved/T0P.webp', folder_id: FOLDER }
  ]
  /** Fichiers déposés aux adresses signées, avec leur en-tête d'autorisation (il doit être vide). */
  stored: { path: string; auth: string | undefined; bytes: Buffer }[] = []
  private next = 1
  /** Créateurs que le site propose, et combien par page. */
  creators: Record<string, unknown>[] = [{ id: STRANGER, user_name: NAMES[STRANGER], avatar: null, followers_count: 12, character_count: 1, is_verified: false, character_avatar_previews: [{ id: ids[2], name: TRENDING.name, avatar: 't.webp', message_count: 880_400, public_chat_count: 50_000 }] }]
  creatorSize = 20
  /** Jusqu'où va le prochain résumé selon le site. Absent : tout ce qui a été envoyé ; null : le site ne le dit pas. */
  covered: number | null | undefined = undefined
  /** Créateurs suivis et bots favoris. */
  followed = new Set<string>()
  favorites = new Set<string>()
  chats: FakeChat[] = [this.newChat('1', [[true, '*She waves at {{user}}.* "Hi, I\'m {{char}}."'], [false, 'Hello!'], [true, '"Nice to meet you."']])]
  /** Décoration du profil de l'autre créateur, comme il l'écrirait sur Janitor. */
  decor: { about_me?: string; style?: Record<string, unknown> } = {}
  /** Prochaines réponses du modèle, temps entre deux mots, et refus forcé de generateAlpha. */
  replies: string[] = []
  pace = 5
  nickname = 'Mira'
  /** Le premier de Trending à cet instant : le classement du site bouge sans cesse. */
  rising: string | null = null
  refuse: { status: number; body: unknown } | null = null
  config: Record<string, unknown> & { generation_settings: Record<string, unknown> } = structuredClone(CONFIG)
  /** Compte dont Janitor a déplacé les réglages du modèle : le site n'écoute plus ceux du profil. */
  table: { config: Record<string, unknown> & { generation_settings: Record<string, unknown> }; slots: Record<string, string | null>; prompts: { id: string; name: string; content: string; kind: string }[] } | null = null
  reviews: FakeReview[] = [{ id: 'rv-1', character_id: ids[2], user_id: STRANGER, content: 'Loved **every** minute.', is_like: true, like_count: 3, is_liked_by_user: false, created_at: '2026-12-10T10:00:00Z', replies: [{ id: 'rc-1', review_id: 'rv-1', user_id: STRANGER, content: 'Same here.', created_at: '2026-12-11T10:00:00Z' }] }]
  notices = [{ id: 'n-1', subject: '@Stranger_dev published a bot', body: 'Not My Bot At All', createdAt: '2026-12-20T10:00:00Z', isRead: false, redirect: { url: `/characters/${ids[2]}` }, workflow: 'new-character', data: {} }]
  personas: Record<string, unknown>[] = [{ id: 'p-robin', name: 'Robin', appearance: 'Tall, freckles.', avatar: null, pronouns: null, groupId: null }]
  /** Lorebooks, avec le contenu et les versions publiées. */
  scripts: Script[] = [{
    id: 'lb-harbour', name: 'Harbour lore', title: 'Harbour lore', type: 'lorebook', description: '', settings: '{"depth":3}', theme: 'purple', characters: [{ id: ids[1], name: 'The Lighthouse Keeper Lies' }], updated_at: '2026-12-01T10:00:00Z', draft_hash: 'h1',
    script: JSON.stringify(['harbour', 'storm', 'keeper'].map((k, n) => ({ id: `e${n}`, key: [k], content: `About the ${k}.`, enabled: true, priority: 5, probability: 100, minMessages: 0, category: 'general' }))),
    versions: [{ version_number: 1, created_at: '2026-11-20T10:00:00Z', content: JSON.stringify([{ id: 'old', key: ['harbour'], content: 'The first harbour.', enabled: true }]) }]
  }]
  /** Ordre des lorebooks de chaque personnage. */
  order: Record<string, string[]> = {}
  /** Chemin d'API qui répond 500. */
  broken: string | null = null
  private modelSettings(method: string, path: string, body: string): unknown {
    const table = this.table!
    const sent = (method === 'GET' ? {} : JSON.parse(Buffer.from(body, 'latin1').toString('utf8'))) as Record<string, unknown>
    if (path.startsWith('/hampter/prompt-library')) {
      if (method === 'GET') return { prompts: table.prompts }
      const id = path.split('/')[3]
      if (method === 'POST') {
        table.prompts.unshift({ id: `pr-${this.next++}`, ...sent } as (typeof table.prompts)[number])
        return table.prompts[0]
      }
      return Object.assign(table.prompts.find((p) => p.id === id)!, sent)
    }
    for (const [key, value] of Object.entries(sent)) {
      if (key.endsWith('_prompt_id')) table.slots[key.slice(0, -3)] = value as string | null
      else if (key === 'generation_settings') Object.assign(table.config.generation_settings, value)
      else table.config[key] = value
    }
    const used = Object.fromEntries(['janitor_prompt', 'proxy_global_prompt', 'openai_prompt', 'claude_prompt'].map((slot) => [slot, table.prompts.find((p) => p.id === table.slots[slot]) ?? null]))
    return { materialized: true, settings: { selected_proxy_config_id: null, ...used }, proxy_configs: [], prompts: table.prompts, legacy_config: { ...table.config, proxy_global_prompt: used.proxy_global_prompt?.content ?? '' } }
  }
  private constructor(private readonly server: Server, readonly port: number) {}

  static async start(dir: string): Promise<FakeJanitor> {
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=janitorai.com', '-keyout', key, '-out', cert], { stdio: 'ignore' })
    let self!: FakeJanitor
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert), maxHeaderSize: 262_144 }, (req, res) => {
      if (self.down) return void req.socket.destroy()
      if (/^\/(hampter|generateAlpha)/.test(req.url!)) {
        self.cookies.push(req.headers.cookie ?? '')
        if (self.limited.test(req.url!) && req.rawHeaders.join('').length > self.headerLimit) {
          self.refused++
          return void res.writeHead(431, { 'content-type': 'application/json' }).end(JSON.stringify({ statusCode: 431, error: 'Request Header Fields Too Large', message: 'Exceeded maximum allowed HTTP header size' }))
        }
      }
      if (req.url === '/jamais.png') return
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const [status, type, body, more] = self.answer(req.method!, req.headers.host ?? '', req.url!, req.headers.authorization, Buffer.concat(chunks).toString('latin1'))
        res.writeHead(status, { 'content-type': type, ...more })
        if (type !== 'text/event-stream') return void (self.slow?.on.test(req.url!) ? setTimeout(() => res.end(body), self.slow.ms) : res.end(body))
        // Comme un vrai modèle : la réponse arrive morceau par morceau.
        const parts = String(body).split(/(?<=\n\n)/)
        const next = (): void => {
          const part = parts.shift()
          if (part === undefined || res.destroyed) return void res.end()
          res.write(part)
          setTimeout(next, self.pace)
        }
        next()
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    self = new FakeJanitor(server, (server.address() as AddressInfo).port)
    return self
  }
  stop(): void {
    this.server.closeAllConnections()
    this.server.close()
  }
  api(): Hit[] {
    return this.hits.filter((h) => /^\/(api|mb|hampter)\//.test(h.path))
  }

  private newChat(id: string, turns: [boolean, string][]): FakeChat {
    return {
      id, character_id: ids[2], persona_id: null, summary: '', summary_chat_id: null, user_id: USER, updated_at: '2026-12-20T10:00:00Z',
      messages: turns.map(([is_bot, message], n) => ({ id: Number(id) * 100 + n, chat_id: id, is_bot, is_main: true, message, created_at: `2026-12-20T10:00:0${n}Z` }))
    }
  }
  private stream(): string {
    const words = (this.replies.shift() ?? '*She smiles.* "Hello again."').split(/(?<= )/)
    return [...words.map((content) => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n'
  }
  /** Chats, avis, abonnements, favoris, profils et notifications. null = autre chose. */
  private social(method: string, path: string, query: URLSearchParams, body: string): unknown {
    const sent = (): Record<string, never> => JSON.parse(Buffer.from(body, 'latin1').toString('utf8') || '{}') as Record<string, never>
    const girl = { ...this.stranger, name: TRENDING.name, chat_name: this.nickname, avatar: TRENDING.avatar }
    if (path === '/hampter/chats/character-chats') {
      const mine = this.chats.filter((c) => c.character_id === ids[2])
      const found = mine.length > 0 && TRENDING.name.toLowerCase().includes((query.get('search') ?? '').toLowerCase())
      return { characters: found ? [{ character_id: ids[2], name: TRENDING.name, avatar: 't.webp', chat_count: mine.length }] : [], hasMore: false, totalCharacters: 1, totalChats: mine.length }
    }
    if (/^\/hampter\/chats\/character\/[^/]+\/chats$/.test(path)) return { chats: this.chats.map(({ messages, ...c }) => ({ ...c, message_count: messages.length })) }
    if (path === '/hampter/chats' && method === 'POST') {
      const made = this.newChat(String(++this.next + 10), [[true, girl.first_messages[0]!]])
      Object.assign(made, { character_id: sent().character_id, persona_id: sent().persona_id ?? null, updated_at: new Date().toISOString() })
      this.chats.push(made)
      return { id: made.id }
    }
    const [, chatId, messages, messageId] = /^\/hampter\/chats\/(\d+)(\/messages)?(?:\/(\d+))?$/.exec(path) ?? []
    const chat = this.chats.find((c) => c.id === chatId)
    if (chat) {
      const { messages: list, ...rest } = chat
      if (!messages && method === 'GET') return { chat: rest, character: girl, chatMessages: [...list].reverse() }
      if (!messages && method === 'PATCH') return Object.assign(chat, sent())
      if (!messages) { this.chats = this.chats.filter((c) => c !== chat); return { success: true } }
      if (method === 'POST') { const made = { ...sent(), id: Number(chat.id) * 100 + 50 + this.next++ } as unknown as FakeMessage; list.push(made); return [made] }
      if (method === 'DELETE') { const gone = sent().message_ids as number[]; chat.messages = list.filter((m) => !gone.includes(m.id)); return { success: true } }
      Object.assign(list.find((m) => m.id === Number(messageId))!, sent())
      return { success: true }
    }
    if (path === '/hampter/following/v2/myfollowing') return [...this.followed].map((id) => ({ user_id: id, user_name: NAMES[id] ?? this.creators.find((c) => c.id === id)?.user_name, avatar: null, followers_count: 12 }))
    if (path === '/hampter/following/follow') { this.followed.add(sent().userId); return { user_id: sent().userId } }
    if (path === '/hampter/following/unfollow') { this.followed.delete(sent().userId); return { ok: true } }
    if (path === '/hampter/favorites/favorite') { this.favorites.add(sent().characterId); return { ok: true } }
    if (path === '/hampter/favorites/unfavorite') { this.favorites.delete(sent().characterId); return { ok: true } }
    if (path === '/hampter/profiles/search') {
      const found = this.creators.filter((c) => String(c.user_name).toLowerCase().includes((query.get('search') ?? '').toLowerCase())), page = Number(query.get('page'))
      return { data: found.slice((page - 1) * this.creatorSize, page * this.creatorSize), page, total: found.length, size: this.creatorSize }
    }
    if (path === `/hampter/profiles/${STRANGER}`) return { id: STRANGER, user_name: NAMES[STRANGER], avatar: null, followers_count: 12, created_at: '2025-03-01T00:00:00Z', about_me: '<p>I write slow burns.</p>', ...this.decor }
    if (path === `/hampter/characters/${ids[2]}` && method === 'GET') return { ...girl, creator_name: NAMES[STRANGER], description: '<p onclick="alert(1)">A slow burn.</p><script>window.hacked = 1</script>' }
    if (path === '/hampter/reviews' && method === 'POST') {
      const made = { ...sent(), id: `rv-${++this.next}`, user_id: USER, like_count: 0, is_liked_by_user: false, created_at: new Date().toISOString(), replies: [] } as unknown as FakeReview
      this.reviews.push(made)
      return made
    }
    if (path === '/hampter/reviews/comment') {
      const made = { ...sent(), id: `rc-${++this.next}`, user_id: USER, created_at: new Date().toISOString() } as unknown as FakeReview['replies'][number]
      this.reviews.find((r) => r.id === made.review_id)!.replies.push(made)
      return made
    }
    const comments = /^\/hampter\/reviews\/comments\/(.+)$/.exec(path)
    if (comments) return this.reviews.find((r) => r.id === comments[1])!.replies.map((r) => ({ ...r, ...author(r.user_id) }))
    const like = /^\/hampter\/reviews\/like\/review\/(.+)$/.exec(path)
    if (like) { const r = this.reviews.find((x) => x.id === like[1])!; r.is_liked_by_user = !r.is_liked_by_user; r.like_count += r.is_liked_by_user ? 1 : -1; return 'Liked :D' }
    const pin = /^\/hampter\/reviews\/([^/]+)\/pin$/.exec(path)
    if (pin) { this.reviews.find((r) => r.id === pin[1])!.is_pinned = method === 'POST'; return { ok: true } }
    const gif = /^\/hampter\/reviews\/gifs\/item\/(gif|sticker)\/([\w-]+)$/.exec(path)
    if (gif) {
      const [, contentType, slug] = gif, [w, h] = contentType === 'sticker' ? [200, 200] : [320, 180]
      const at = (tone: number): string => `https://static.klipy.com/ii/${slug}/d-${w}x${h}-${tone}.png`
      return { slug, contentType, title: `The ${slug}`, animatedUrl: at(3), previewUrl: at(3), stillUrl: at(1), width: w, height: h }
    }
    const one = /^\/hampter\/reviews\/([^/]+)$/.exec(path)
    if (one && method === 'DELETE') { this.reviews = this.reviews.filter((r) => r.id !== one[1]); return { ok: true } }
    if (one) return this.reviews.filter((r) => r.character_id === one[1]).map(({ replies, ...r }) => ({ ...r, ...author(r.user_id), comment_count: replies.length }))
    if (path.startsWith('/notifs/')) {
      if (method === 'GET') return { hasMore: false, notifications: this.notices }
      for (const n of this.notices) if (path.includes('read-all') || path.includes(n.id)) n.isRead = true
      return { ok: true }
    }
    return null
  }

  /** Media Library, avec les routes que le site utilise. null = autre chose. */
  private media(method: string, path: string, query: URLSearchParams, body: string): unknown {
    const [, kind, id, action] = /^\/hampter\/media\/(folders|files)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path) ?? []
    if (!kind) return null
    const sent = (): Record<string, never> => JSON.parse(Buffer.from(body, 'latin1').toString('utf8')) as Record<string, never>
    const within = query.get('folder_id')
    const at = '2026-12-01T10:00:00Z'
    if (kind === 'folders') {
      if (method === 'GET') return { data: this.folders.filter((f) => f.parent_id === within).map((f) => ({ ...f, created_at: at, creator: { id: USER, user_name: 'Anon_test' } })) }
      if (method === 'POST') {
        const made = { id: `99999999-9999-4999-8999-${String(this.next++).padStart(12, '0')}`, name: sent().name, parent_id: sent().parent_id }
        this.folders.push(made)
        return made
      }
      if (method === 'PATCH') return Object.assign(this.folders.find((f) => f.id === id)!, sent())
      const gone = sent().folders_ids as string[]
      this.folders = this.folders.filter((f) => !gone.includes(f.id))
      return { not_deleted: [] }
    }
    if (method === 'GET' && !id) {
      const files = this.files.filter((f) => f.folder_id === within)
      return { data: query.get('page') === '1' ? files.map((f) => ({ ...f, created_at: at })) : [], size: 25, total: files.length }
    }
    if (method === 'POST' && !id) {
      const made = { id: `up${this.next++}`, name: sent().name, folder_id: sent().folder_id, url: '' }
      this.files.push(made)
      return { id: made.id, url: `https://${STORAGE}/media/${made.id}?sig=secret-signature` }
    }
    const file = this.files.find((f) => f.id === id)!
    if (action === 'upload-complete') return { ok: true }
    if (action === 'moderation-status') {
      if (file.name.startsWith('refused')) return { status: 'rejected', details: { reason: 'test reason' } }
      file.url = `https://ella.janitorai.com/media-approved/${file.id}.webp`
      return { status: 'approved', url: file.url }
    }
    if (method === 'PATCH') return Object.assign(file, sent())
    const gone = sent().file_ids as string[]
    this.files = this.files.filter((f) => !gone.includes(f.id))
    return { not_deleted: [] }
  }

  /** Personas et lorebooks, avec les routes que le site utilise. null = autre chose. */
  private library(method: string, path: string, body: string): unknown {
    const sent = (): Record<string, never> => JSON.parse(Buffer.from(body, 'latin1').toString('utf8')) as Record<string, never>
    const persona = /^\/hampter\/personas(?:\/([^/]+))?$/.exec(path)
    if (persona) {
      const [, id] = persona
      if (method === 'GET') return this.personas
      if (method === 'POST') { const made = { ...sent(), id: `p-${this.next++}` }; this.personas.push(made); return made }
      if (method === 'PATCH') return Object.assign(this.personas.find((p) => p.id === id)!, sent())
      this.personas = this.personas.filter((p) => p.id !== id)
      return { ok: true }
    }
    const [, id, part, extra] = /^\/hampter\/script(?:\/([^/]+))?(?:\/(versions|characters|character|clone-permission))?(?:\/([^/]+))?$/.exec(path) ?? []
    const ranked = /^\/hampter\/script\/character\/([^/]+)\/order$/.exec(path)
    if (ranked) { this.order[ranked[1]!] = sent().script_ids; return { ok: true } }
    if (!path.startsWith('/hampter/script') || id === 'mine' || (id === 'character')) return null
    if (method === 'POST' && !id) {
      const made = { characters: [], updated_at: '2026-12-02T10:00:00Z', draft_hash: 'h1', versions: [], ...sent(), name: sent().title, id: `lb-${this.next++}` } as unknown as Script
      this.scripts.push(made)
      return made
    }
    const book = this.scripts.find((x) => x.id === id)
    if (!book) return null
    const named = (c: string): { id: string; name: string } => ({ id: c, name: this.characters.find((x) => x.id === c)?.name ?? '' })
    if (part === 'clone-permission') { if (method === 'PATCH') Object.assign(book, sent()); return { cloneable: book.cloneable ?? false } }
    if (part === 'versions') return extra ? book.versions.find((v) => String(v.version_number) === extra) : book.versions
    if (part === 'characters') { book.characters = (sent().characterIds as string[]).map(named); return { ok: true } }
    if (part === 'character') {
      book.characters = book.characters.filter((c) => c.id !== extra)
      if (method === 'POST') book.characters.push(named(extra!))
      return { ok: true }
    }
    if (method === 'DELETE') { this.scripts = this.scripts.filter((x) => x !== book); return { ok: true } }
    if (method === 'PATCH') {
      const { base_draft_hash: from, draft: _d, ...rest } = sent() as Record<string, string>
      // Le site refuse d'écraser un brouillon qui a changé depuis.
      if (from && from !== book.draft_hash) return CONFLICT
      Object.assign(book, rest, rest.script ? { draft_hash: `h${this.next++}` } : { name: rest.title })
      if (rest.script) book.versions = [...book.versions.map((v) => ({ ...v, is_published: false })), { version_number: book.versions.length + 1, created_at: new Date().toISOString(), content: rest.script, is_published: true }]
    }
    return book
  }

  private answer(method: string, host: string, raw: string, auth: string | undefined, body: string): [number, string, string | Buffer, Record<string, string>?] {
    const url = new URL(raw, 'https://janitorai.com')
    const path = url.pathname
    const query = url.searchParams
    if (path === '/favicon.ico') return [404, 'text/plain', '']
    this.hits.push({ at: Date.now(), method, host, path: raw, auth, body })
    const json = (value: unknown, status = 200): [number, string, string] => [status, 'application/json', JSON.stringify(value)]
    if (host.startsWith(STORAGE)) {
      this.stored.push({ path, auth, bytes: Buffer.from(body, 'latin1') })
      return [200, 'text/plain', '']
    }
    const site = this.sites[host.split(':')[0]!]
    if (site) {
      const out = site(method, path, body)
      return 'image' in out ? [200, 'image/png', drawing(out.image) ?? PORTRAIT] : out
    }
    if (host.startsWith('ella.') && path === '/emojis/nothing.gif') return [404, 'text/plain', '']
    if (host.startsWith('static.klipy.com')) return [200, 'image/png', drawing(path) ?? PNG]
    if (host.startsWith('ella.')) return [200, 'image/png', path === '/bot-avatars/t.webp' || path.startsWith('/background-image/') ? PORTRAIT : drawing(path) ?? PNG]
    if (host.startsWith(PROXY)) return auth === `Bearer ${PROXY_KEY}` ? [200, 'text/event-stream', this.stream()] : json({ error: { message: 'bad key' } }, 401)
    if (path === '/generateAlpha') {
      if (auth !== TOKEN) return json({ message: 'non' }, 401)
      if (this.refuse) return json(this.refuse.body, this.refuse.status)
      const asked = JSON.parse(Buffer.from(body, 'latin1').toString('utf8')) as { generateMode: string; userConfig: Record<string, unknown>; chatMessages: { id: number; message: string }[] }
      const through = this.covered === undefined ? asked.chatMessages.at(-1)!.id : this.covered
      const head: Record<string, string> = asked.generateMode.startsWith('SUMMARY') && through !== null ? { 'x-summary-covered-through': String(through) } : {}
      if (asked.userConfig.api !== 'openai') return [200, 'text/event-stream', this.stream(), head]
      const [status, type, prompt] = json({ model: asked.userConfig.openAiModel, messages: [{ role: 'system', content: HIDDEN }, ...asked.chatMessages], debug: { x: 1 } })
      return [status, type, prompt, head]
    }
    if (/^\/(api|mb|hampter|notifs)\//.test(path)) {
      if (this.force) {
        return this.force.html
          ? [this.force.status, 'text/html', '<html><title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x.js"></script></html>']
          : json({ message: 'non' }, this.force.status)
      }
      if (path === '/hampter/profiles/mine' && method === 'PATCH') {
        const { config } = JSON.parse(Buffer.from(body, 'latin1').toString('utf8')) as { config: FakeJanitor['config'] }
        this.config = { ...this.config, ...config, generation_settings: { ...this.config.generation_settings, ...config.generation_settings } }
        return json({ id: USER })
      }
      if (path === '/hampter/profiles/mine') return json({ id: USER, user_name: 'Anon_test', avatar: 'me.webp', email: 'moi@exemple.test', entitlements: [], config: this.config })
      if (path === this.broken) return json({ message: 'Oops' }, 500)
      if (path === '/hampter/api-settings' || path.startsWith('/hampter/prompt-library')) {
        const answer = this.table && this.modelSettings(method, path, body)
        return answer ? json(answer) : json({ message: 'Not migrated' }, 404)
      }
      if (path.endsWith('/gifs/item/gif/deleted')) return json({ message: 'Not found' }, 404)
      const social = this.social(method, path, query, body)
      if (social) return json(social)
      if (path === '/hampter/characters/v2/mine') {
        // chat_count : un champ au nom tentant, qui n'est pas le compteur des cartes.
        const list = query.get('page') === '1' ? [...this.characters, this.stranger].map((c) => ({ ...card(c), chat_count: 3 })) : []
        return json({ data: list, page: Number(query.get('page')), size: 34, total: this.characters.length + 1 })
      }
      if (path === '/hampter/characters' && method === 'GET') {
        const tag = query.get('custom_tags[]')
        const sort = query.get('special_mode') ?? query.get('sort') ?? ''
        const listed = { ...TRENDING, creator_id: STRANGER, creator_name: NAMES[STRANGER], total_tokens: 1500 }
        if (query.get('favorites')) return json({ data: this.favorites.has(ids[2]) ? [listed] : [], page: 1, size: 34, total: this.favorites.size })
        if (query.get('following') || query.get('user_id[]')) return json({ data: [listed], page: 1, size: 34, total: 1 })
        if ((sort === 'latest' || this.everywhere) && this.catalog.length) return json({ data: this.catalog.map((b, i) => ({ ...listed, id: `77777777-7777-4777-8777-${String(i).padStart(12, '0')}`, ...b })), page: 1, size: 34, total: this.catalog.length })
        const search = query.get('search')
        if (search) return json({ data: /harbor/i.test(search) ? [{ ...listed, name: 'Harbor Nights' }] : [], page: 1, size: 34, total: /harbor/i.test(search) ? 1 : 0 })
        if (tag) return json({ data: tag === 'roommate' ? [{ ...TRENDING, stats: { chat: 9000, message: 1 }, custom_tags: ['roommate'] }] : [], page: 1, size: 34, total: 42 })
        return json({ data: sort.startsWith('trending') ? [...(this.rising ? [{ ...listed, id: '88888888-8888-4888-8888-888888888888', name: this.rising }] : []), TRENDING] : [TRENDING, card(this.characters[0]!)], page: 1, size: 34, total: 4_400_000 })
      }
      const analytics = /^\/hampter\/characters\/([0-9a-f-]{36})\/analytics$/.exec(path)
      if (analytics) {
        return json({ range: { from: '2026-11-21', to: '2026-12-21' }, previousTotals: { ...TOTALS, views: 1 }, totals: TOTALS, dailyEngagement: [{ date: '2026-12-20', views: 40 }] })
      }
      if (path.endsWith('/similar')) return json({ data: [] })
      if (path.endsWith('/cloneable')) return json({ scripts: [] })
      if (path === '/hampter/tags') return json(TAGS)
      if (path === '/hampter/events') return json([])
      const media = this.media(method, path, query, body)
      if (media) return json(media)
      if (path === '/hampter/script/mine') return json({ scripts: this.scripts.map(({ script, versions: _v, ...x }) => ({ ...x, entries: JSON.parse(script) as unknown })) })
      const known = this.library(method, path, body)
      if (known === CONFLICT) return json({ message: 'SCRIPT_DRAFT_CONFLICT' }, 409)
      if (known) return json(known)
      if (path === '/hampter/upload/uploadFile') return json({ url: `https://${STORAGE}/avatar?sig=secret-signature`, filename: `avatar-${this.next++}.webp` })
      const sent = (): Record<string, unknown> => JSON.parse(Buffer.from(body, 'latin1').toString('utf8')) as Record<string, unknown>
      const fields = ({ tag_ids, turnstileToken: _t, ...rest }: Record<string, unknown>): Partial<Character> =>
        ({ ...rest, ...(Array.isArray(tag_ids) ? { tags: TAGS.filter((t) => tag_ids.includes(t.id)) } : {}), ...(Array.isArray(rest.first_messages) ? { first_message: String(rest.first_messages[0]) } : {}) }) as Partial<Character>
      if (path === '/hampter/characters' && method === 'POST') {
        // Sans la vérification de sa page, Janitor refuse le contenu.
        if (!sent().turnstileToken) return json({ message: 'Turnstile' }, 400)
        const made = { ...character(3, '', false), ...fields(sent()) }
        this.characters.push(made)
        return json(made, 201)
      }
      const publish = /^\/hampter\/characters\/([0-9a-f-]{36})\/publish$/.exec(path)
      if (publish && method === 'POST') {
        this.characters.find((c) => c.id === publish[1])!.is_public = Boolean(sent().desired_new_public_state)
        return json({ ok: true })
      }
      const found = [...this.characters, this.stranger].find((c) => path.endsWith(c.id))
      if (found && method === 'DELETE') {
        this.characters = this.characters.filter((c) => c !== found)
        return json({ ok: true })
      }
      if (found && method === 'PATCH') {
        const patch = sent()
        const content = Object.keys(patch).some((k) => k !== 'allow_proxy' && k !== 'showdefinition')
        if (content && !patch.turnstileToken) return json({ message: 'Turnstile' }, 400)
        Object.assign(found, fields(patch))
        return json({ ok: true })
      }
      if (found && path.startsWith('/hampter/characters/')) {
        const rank = (id: string): number => { const at = (this.order[found.id] ?? []).indexOf(id); return at < 0 ? 99 : at }
        return json({ ...found, scripts: this.scripts.filter((s) => s.characters.some((c) => c.id === found.id)).sort((a, b) => rank(a.id) - rank(b.id)).map((s) => ({ id: s.id, title: s.title, type: s.type })) })
      }
      return json({ ok: true })
    }
    if (path === '/login') return [200, 'text/html', LOGIN]
    if (path.startsWith('/create')) return [200, 'text/html', FORM(null, null)]
    const edit = /^\/edit_character\/([0-9a-f-]{36})/.exec(path)
    if (edit) return [200, 'text/html', FORM(edit[1]!, this.characters.find((c) => c.id === edit[1]) ?? null)]
    const images = '<img alt="top-1.png" src="https://ella.janitorai.com/media-approved/T0P.webp"><img alt="logo" src="https://ella.janitorai.com/logo.png">'
    if (path === '/media-library') return [200, 'text/html', page(images, loads('/hampter/media/folders', '/hampter/media/files?page=1'))]
    if (path === '/my_characters') {
      return [200, 'text/html', page(this.characters.map((c) => `<a href="/characters/${c.id}_character-${c.name.toLowerCase().replace(/\W+/g, '-')}">${c.name}</a>`).join(''),
        loads(`/hampter/characters/v2/mine?page=1&language=en&privacyFilter=all&search=&sort=latest&user_id%5B%5D=${USER}`, '/hampter/events'))]
    }
    const bot = /^\/characters\/([0-9a-f-]{36})/.exec(path)
    if (bot) return [200, 'text/html', BOT_PAGE(bot[1]!)]
    // Recherche et Scripts : rendues côté serveur, sans lecture visible.
    if (path === '/search') return [200, 'text/html', page('<h1>Recherche</h1>', loads('/hampter/tags'))]
    if (path === '/my_chats') return [200, 'text/html', page('<h1>My chats</h1><a id="chat" href="/chats/1">The Trending Girl</a>')]
    if (path.startsWith('/chats/')) return [200, 'text/html', page('<h1>Conversation</h1>')]
    if (path === '/following') return [200, 'text/html', page('<h1>Following</h1>')]
    if (path.startsWith('/scripts')) return [200, 'text/html', page('<h1>Scripts</h1>')]
    const segment = query.get('segment')
    if (segment) return [200, 'text/html', page('<h1>Trending</h1>', loads(`/hampter/characters?page=1&language=en&sort=${segment}&mode=all`))]
    return [200, 'text/html', page(`<h1>Accueil</h1>${this.endless ? '<img src="/jamais.png">' : ''}`, `${this.onHome}\n${HOME_SCRIPT}`)]
  }
}
