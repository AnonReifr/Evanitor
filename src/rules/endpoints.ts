import type { DiscoveryRecord, EndpointConfig, EndpointSuggestion, OpId, StatValues } from '@shared/types'

export interface OpSpec {
  label: string
  hint: string
  params: string[]
  /** Champs attendus ; « * » = indispensable. */
  fields: Record<string, string>
  list: boolean
}

const CHARACTER_FIELDS = {
  title: 'Title', chatName: 'Chat name', bio: 'Bio (HTML)', tags: 'Official tags', customTags: 'Custom tags',
  personality: 'Personality', scenario: 'Scenario', initialMessage: 'First message', greetings: 'All initial messages', nsfw: 'Limitless (boolean)',
  exampleDialogs: 'Example dialogs', visibility: 'Public (boolean)', showDefinition: 'Show definition',
  allowProxy: 'Proxy allowed'
}

export const OP_SPECS: Record<OpId, OpSpec> = {
  profile: {
    label: 'My profile', hint: 'Open your profile page.', params: [], list: false,
    fields: { username: 'Username *', avatar: 'Avatar', id: 'Account ID' }
  },
  myCharacters: {
    label: 'My bots (My Characters)', hint: 'Open My Characters and change page.',
    params: ['page'], list: true,
    fields: {
      id: 'UUID *', title: 'Title *', chats: 'Chat counter', avatar: 'Avatar', tags: 'Official tags',
      customTags: 'Custom tags', tokens: 'Tokens', isPublic: 'Public', publishedAt: 'Publication date', bio: 'Bio (HTML)',
      creatorId: 'Creator ID', total: 'Total', nsfw: 'Limitless (boolean)'
    }
  },
  getCharacter: {
    label: 'Read a bot', hint: 'Open one of your bots for editing.', params: ['id'], list: false,
    fields: { ...CHARACTER_FIELDS, bio: 'Bio (HTML) *', tokens: 'Tokens', avatar: 'Avatar' }
  },
  analytics: {
    label: 'A bot’s Analytics', hint: 'Open a bot’s Analytics tab, in 7d then all.',
    params: ['id', 'range'], list: false,
    fields: {
      newChats: 'New chats', pageViews: 'Page views', chatRate: 'Chat rate',
      messagesPerChatter: 'Messages per chatter', sessionSeconds: 'Session length (s)',
      favorites: 'Favorites', quickSkips: 'Quick skips',
      // Compteurs bruts de Janitor : les taux s'en déduisent comme sur le site.
      uniqueViewers: 'Unique viewers', uniqueChatters: 'Unique chatters', messages: 'Messages',
      impressions: 'Impressions', chatSessions: 'Chat sessions', chatMs: 'Chat time (ms)'
    }
  },
  trending: {
    label: 'Trending', hint: 'Show Trending 24h then Weekly on the home page.',
    params: ['range'], list: true,
    fields: {
      id: 'UUID', title: 'Title *', tags: 'Tags', customTags: 'Custom tags', tokens: 'Tokens',
      chats: 'Chats', avatar: 'Avatar', bio: 'Bio (HTML)', creator: 'Creator'
    }
  },
  searchTag: {
    label: 'Tag search', hint: 'Run a search with a custom tag.',
    params: ['tag'], list: true,
    fields: { total: 'Total bots *', title: 'Title', chats: 'Chats *' }
  },
  myLorebooks: {
    label: 'My lorebooks', hint: 'Open your lorebook list.', params: ['page'], list: true,
    fields: { id: 'ID *', name: 'Name *', entries: 'Entries', characters: 'Linked bots', updatedAt: 'Updated' }
  }
}

/**
 * Champs que le site renvoie toujours sous ce nom, ajoutés aux lectures reconnues par une version
 * plus ancienne de l'app. Un champ absent de la réponse reste simplement vide.
 */
export const KNOWN_FIELDS: Partial<Record<OpId, Record<string, string>>> = {
  profile: { id: 'id' },
  myCharacters: { creatorId: 'creator_id', total: '$.total', nsfw: 'is_nsfw', createdAt: 'created_at', updatedAt: 'updated_at' },
  getCharacter: { greetings: 'first_messages', nsfw: 'is_nsfw' },
  myLorebooks: { characterIds: 'characters[].id', theme: 'theme', imageUrl: 'image_url', messages: 'message_count', kind: 'type' }
}

function emptyEndpoint(op: OpId): EndpointConfig {
  return { op, method: 'GET', url: '', body: '', root: '', fields: {}, values: {}, validated: false }
}

/**
 * « $.a.b » part de la racine, « a.b » de l'objet courant, « tags[].name » parcourt une liste.
 * Un chemin qui contient des accolades compose un texte : « https://exemple/{avatar} ».
 */
export function readPath(value: unknown, path: string | undefined, rootValue: unknown = value): unknown {
  if (!path) return undefined
  if (path.includes('{')) {
    let empty = false
    const text = path.replace(/\{([^{}]+)\}/g, (_, inner: string) => {
      const part = toText(readPath(value, inner, rootValue))
      if (!part) empty = true
      return part
    })
    return empty ? undefined : text
  }
  let current: unknown = value
  let rest = path
  if (path === '$') return rootValue
  if (path.startsWith('$.')) {
    current = rootValue
    rest = path.slice(2)
  }
  const step = (from: unknown, parts: string[]): unknown => {
    if (parts.length === 0) return from
    if (from === null || typeof from !== 'object') return undefined
    const [head, ...tail] = parts
    if (head!.endsWith('[]')) {
      const key = head!.slice(0, -2)
      const list = key ? (from as Record<string, unknown>)[key] : from
      return Array.isArray(list) ? list.map((item) => step(item, tail)) : undefined
    }
    if (!Object.hasOwn(from, head!)) return undefined
    return step((from as Record<string, unknown>)[head!], tail)
  }
  return step(current, rest.split('.'))
}

export function fillUrl(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = params[key]
    if (value === undefined) throw new Error(`Parameter {${key}} is missing from the URL.`)
    return encodeURIComponent(value)
  })
}

export function fillBody(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : JSON.stringify(value).slice(1, -1)
  })
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Noms de clés probables, du plus au moins spécifique. Comparés sans casse ni séparateurs. */
export const ALIASES: Record<string, string[]> = {
  id: ['id', 'uuid', 'characterid'],
  title: ['name', 'title', 'charactername'],
  chatName: ['chatname'],
  bio: ['description', 'bio'],
  tags: ['tags', 'tagids'],
  customTags: ['customtags'],
  personality: ['personality', 'definition'],
  scenario: ['scenario'],
  initialMessage: ['firstmessage', 'initialmessage', 'greeting'],
  greetings: ['firstmessages'],
  nsfw: ['isnsfw'],
  creatorId: ['creatorid'],
  exampleDialogs: ['exampledialogs', 'exampledialogue', 'exampledialogues'],
  visibility: ['ispublic', 'public'],
  isPublic: ['ispublic', 'public'],
  showDefinition: ['showdefinition'],
  allowProxy: ['allowproxy', 'proxyallowed'],
  tokens: ['totaltokens', 'tokencount', 'tokens', 'token'],
  avatar: ['avatarurl', 'avatar', 'image'],
  chats: ['chatcount', 'totalchat', 'totalchats', 'chats', 'chat'],
  publishedAt: ['firstpublishedat', 'publishedat', 'createdat'],
  username: ['username', 'displayname', 'name'],
  total: ['total', 'totalcount', 'count'],
  name: ['name', 'filename', 'title', 'alt'],
  url: ['url', 'src', 'publicurl', 'imageurl'],
  newChats: ['newchats', 'newchat', 'chats'],
  pageViews: ['pageviews', 'views'],
  uniqueViewers: ['uniqueviewers'],
  uniqueChatters: ['uniquechatters'],
  messages: ['messages', 'messagecount'],
  impressions: ['impressions'],
  chatSessions: ['chatsessions'],
  chatMs: ['chatms'],
  createdAt: ['createdat', 'uploadedat'],
  chatRate: ['chatrate', 'conversionrate'],
  messagesPerChatter: ['messagesperchatter', 'msgsperchatter', 'avgmessagesperchatter'],
  sessionSeconds: ['avgchatsession', 'avgsession', 'sessionduration', 'avgsessionduration'],
  favorites: ['favorites', 'favourites', 'favoritecount'],
  quickSkips: ['quickskips', 'quickskiprate'],
  entries: ['entries', 'entrycount', 'entriescount', 'numentries'],
  characters: ['characters', 'characterids', 'linkedcharacters', 'bots'],
  updatedAt: ['updatedat', 'modifiedat', 'lastupdated'],
  creator: ['creatorname', 'creatorusername', 'authorname']
}
const normalize = (key: string): string => key.toLowerCase().replace(/[^a-z]/g, '')

function leaves(value: unknown, prefix = '', depth = 0): { path: string; value: unknown }[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || depth > 3) return []
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return [{ path, value: child }, ...leaves(child, path, depth + 1)]
  })
}

function findList(value: unknown, prefix = '', depth = 0): { path: string; items: unknown[] } | null {
  if (Array.isArray(value)) {
    return value.length > 0 && typeof value[0] === 'object' ? { path: prefix || '$', items: value } : null
  }
  if (value === null || typeof value !== 'object' || depth > 3) return null
  let best: { path: string; items: unknown[] } | null = null
  for (const [key, child] of Object.entries(value)) {
    const found = findList(child, prefix ? `${prefix}.${key}` : key, depth + 1)
    if (found && (!best || found.items.length > best.items.length)) best = found
  }
  return best
}

function matchFields(op: OpId, item: unknown, rootValue: unknown): Record<string, string> {
  const fields: Record<string, string> = {}
  const local = leaves(item)
  const global = leaves(rootValue)
  for (const field of Object.keys(OP_SPECS[op].fields)) {
    for (const alias of ALIASES[field] ?? []) {
      // Le chemin le plus court gagne (« id » plutôt que « creator.id »), et jamais une période de comparaison.
      const find = (list: typeof local): (typeof local)[number] | undefined =>
        list.filter((l) => normalize(l.path.split('.').at(-1)!) === alias)
          .sort((a, b) => Number(/previous|prior|compar/i.test(a.path)) - Number(/previous|prior|compar/i.test(b.path)) ||
            a.path.split('.').length - b.path.split('.').length)[0]
      const hit = field === 'total' ? undefined : find(local)
      const outer = hit ? undefined : field === 'total' ? find(global) : undefined
      const chosen = hit ?? outer
      if (!chosen) continue
      let path = chosen.path
      if (Array.isArray(chosen.value) && chosen.value[0] && typeof chosen.value[0] === 'object' && 'name' in chosen.value[0]) {
        path += '[].name'
      }
      fields[field] = outer ? `$.${path}` : path
      break
    }
  }
  return fields
}

function templateUrl(op: OpId, raw: string): { url: string; values: Record<string, string> } {
  const values: Record<string, string> = {}
  const url = new URL(raw)
  const spec = OP_SPECS[op]
  let text = url.pathname
  if (spec.params.includes('id')) text = text.replace(UUID, '{id}')
  const query: string[] = []
  for (const [key, value] of url.searchParams) {
    const k = normalize(key)
    let out = encodeURIComponent(value)
    if (spec.params.includes('page') && k === 'page') out = '{page}'
    else if (spec.params.includes('tag') && /tag|search/.test(k) && value && !/^(true|false|\d+)$/.test(value)) out = '{tag}'
    else if (spec.params.includes('id') && UUID.test(value)) out = '{id}'
    else if (spec.params.includes('range') && (op === 'trending' && url.searchParams.has('special_mode') ? k === 'specialmode' : /range|period|sort|window|days|time/.test(k))) {
      out = '{range}'
      if (op === 'analytics' && /^(\d+d|all)$/.test(value)) {
        // Valeurs de période du site lui-même : 7d, 30d, 90d, all.
        values['7d'] = '7d'
        values.all = 'all'
      } else {
        const guess = op === 'trending' ? (/24|day/.test(value) ? '24h' : 'weekly') : /7|week/.test(value) ? '7d' : 'all'
        values[guess] = value
      }
    }
    query.push(`${encodeURIComponent(key)}=${out}`)
  }
  return { url: url.origin + text + (query.length ? '?' + query.join('&') : ''), values }
}

export const URL_HINTS: Record<OpId, RegExp> = {
  profile: /profile|user|\/me\b|mine/i,
  // « /mine » seulement : la liste publique du site a la même forme et ne doit jamais passer pour la mienne.
  myCharacters: /characters?\/([\w-]+\/)*mine\b/i,
  getCharacter: /character/i,
  analytics: /analytic|stat|insight/i,
  trending: /trend/i,
  searchTag: /tag|search/i,
  myLorebooks: /lore|script|world/i
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Propose un mapping par opération à partir des requêtes enregistrées. Rien n'est validé ici. */
export function suggestEndpoints(records: DiscoveryRecord[]): EndpointSuggestion[] {
  const best = new Map<OpId, EndpointSuggestion>()
  for (const record of records) {
    if (record.method !== 'GET') continue
    const payload = parse(record.sample)
    for (const [op, spec] of Object.entries(OP_SPECS) as [OpId, OpSpec][]) {
      if (!URL_HINTS[op].test(record.url)) continue
      if (op === 'trending' && !URL_HINTS.trending.test(record.url)) continue
      const list = spec.list ? findList(payload) : null
      if (spec.list && !list) continue
      const { url, values } = templateUrl(op, record.url)
      if (spec.params.includes('id') && !url.includes('{id}')) continue
      if (op === 'searchTag' && !url.includes('{tag}')) continue
      if (op === 'myCharacters' && url.includes('{tag}')) continue
      const root = list ? list.path : ''
      const item = list ? list.items[0] : payload
      const fields = matchFields(op, item, payload)
      const required = Object.entries(spec.fields).filter(([, label]) => label.endsWith('*')).map(([key]) => key)
      const missing = required.filter((key) => !fields[key]).length
      const strong = URL_HINTS[op].test(new URL(record.url).pathname) ? 2 : 0
      const score = Object.keys(fields).length + strong - missing * 4
      if (score <= 0) continue
      const config: EndpointConfig = {
        ...emptyEndpoint(op), method: record.method, url, root, fields, values
      }
      const previous = best.get(op)
      if (previous) config.values = { ...previous.config.values, ...values }
      if (!previous || score > previous.score) best.set(op, { op, recordId: record.id, config, score })
      else previous.config.values = { ...values, ...previous.config.values }
    }
  }
  return [...best.values()]
}

/** Étapes de l'analyse automatique et lectures attendues à chacune. */
export const STEP_OPS: Record<string, OpId[]> = {
  home: ['profile'],
  trending: ['trending'],
  myCharacters: ['myCharacters', 'profile'],
  bot: ['getCharacter'],
  analytics: ['analytics'],
  search: ['searchTag'],
  lorebooks: ['myLorebooks']
}

/**
 * Correspondances sûres à partir des requêtes vues pendant l'analyse automatique.
 * Une lecture n'est retenue que si elle vient de la bonne page et si sa vraie réponse
 * contient chaque champ indispensable.
 */
export function autoMappings(records: DiscoveryRecord[]): EndpointSuggestion[] {
  const best = new Map<OpId, EndpointSuggestion>()
  for (const [step, ops] of Object.entries(STEP_OPS)) {
    const seen = records.filter((r) => r.context === step && r.method === 'GET' && r.sample && (r.status === null || r.status < 300))
    for (const suggestion of suggestEndpoints(seen)) {
      if (!ops.includes(suggestion.op)) continue
      if (!complete(suggestion, parse(seen.find((r) => r.id === suggestion.recordId)!.sample))) continue
      const previous = best.get(suggestion.op)
      if (!previous || suggestion.score > previous.score) best.set(suggestion.op, suggestion)
    }
  }
  return [...best.values()]
}
const filled = (value: unknown): boolean => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
function complete(suggestion: EndpointSuggestion, sample: unknown): boolean {
  const [first] = extract(suggestion.config, sample)
  if (!first) return false
  const required = Object.entries(OP_SPECS[suggestion.op].fields).filter(([, label]) => label.endsWith('*')).map(([key]) => key)
  // Sans champ indispensable (Analytics), il faut au moins deux nombres lus.
  if (required.length === 0) return Object.values(first).filter((v) => toNumber(v) !== null).length >= 2
  return required.every((key) => filled(first[key]))
}

/** Éléments d'une réponse selon root, chacun lu avec les chemins de champs. */
export function extract(config: EndpointConfig, response: unknown): Record<string, unknown>[] {
  const target = config.root ? readPath(response, config.root) : response
  const items = Array.isArray(target) ? target : target === undefined ? [] : [target]
  return items.map((item) =>
    Object.fromEntries(
      Object.entries(config.fields).filter(([, path]) => path).map(([key, path]) => [key, readPath(item, path, response)])
    )
  )
}

export const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Number(value.replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}
export const toText = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

/**
 * Janitor renvoie souvent un simple nom de fichier pour les avatars (« abc.webp »).
 * Le site les sert alors depuis ella.janitorai.com/bot-avatars/ (bots) ou /avatars/ (profils).
 */
export function janitorImage(value: unknown, kind: 'bot' | 'profile'): string | null {
  const text = toText(value).trim()
  if (!text) return null
  if (/^https:\/\//.test(text)) {
    try {
      const host = new URL(text).hostname
      return host === 'janitorai.com' || host.endsWith('.janitorai.com') ? text : null
    } catch {
      return null
    }
  }
  if (!/^[\w-]+\.(webp|png|jpe?g|gif|avif)$/i.test(text)) return null
  return kind === 'bot' ? `https://ella.janitorai.com/bot-avatars/${text}?width=400` : `https://ella.janitorai.com/avatars/${text}?width=200`
}

/** « 👩‍🦰 Female » → « Female » : le site préfixe ses tags d'un emoji. */
export const cleanTag = (name: string): string => name.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim()

const ratio = (a: number | null, b: number | null): number | null => (a !== null && b !== null && b > 0 ? a / b : null)
/** Valeurs affichées, calculées comme sur la page Analytics du site quand Janitor ne donne que les compteurs. */
export function analyticsValues(item: Record<string, unknown>): Omit<StatValues, 'chats' | 'messageCount'> {
  const num = (key: string): number | null => toNumber(item[key])
  const percent = (value: number | null): number | null => (value === null ? null : Math.round(value * 1000) / 10)
  const skips = num('quickSkips')
  const session = ratio(num('chatMs'), num('chatSessions'))
  const depth = ratio(num('messages'), num('uniqueChatters'))
  return {
    newChats: num('newChats'),
    pageViews: num('pageViews'),
    chatRate: num('chatRate') ?? percent(ratio(num('newChats'), num('pageViews'))),
    messagesPerChatter: num('messagesPerChatter') ?? (depth === null ? null : Math.round(depth * 10) / 10),
    sessionSeconds: num('sessionSeconds') ?? (session === null ? null : Math.round(session / 1000)),
    favorites: num('favorites'),
    // Compteur brut + impressions : taux de quick skip, comme sur le site.
    quickSkips: num('impressions') !== null && skips !== null ? percent(ratio(skips, num('impressions'))) : skips
  }
}
