import { describe, expect, it } from 'vitest'
import type { DiscoveryRecord } from '@shared/types'
import { opportunity, tagWarning } from '@rules/analysis'
import { analyticsValues, autoMappings, cleanTag, extract, fillUrl, janitorImage, readPath, suggestEndpoints } from '@rules/endpoints'
import { prepareWorkflow } from '@rules/images'
import { picturesIn } from '../src/lib/format'
import { composePersonality, emptySections, splitPersonality } from '@rules/sheet'

describe('analyse automatique', () => {
  const id = '0b5f7a52-1111-4222-8333-444455556666'
  const mine = JSON.stringify({ data: [{ id, name: 'Bully', total_chat: 10 }] })
  const record = (patch: Partial<DiscoveryRecord>): DiscoveryRecord =>
    ({ id: Math.random().toString(), at: '', method: 'GET', url: 'https://janitorai.com/api/characters/mine?page=1', status: 200, requestBody: '', sample: mine, context: 'myCharacters', ...patch })
  it('retient une lecture vue sur la bonne page, avec une réponse complète', () => {
    const [found] = autoMappings([record({})])
    expect(found?.op).toBe('myCharacters')
    expect(found?.config).toMatchObject({ url: 'https://janitorai.com/api/characters/mine?page={page}', root: 'data', fields: { id: 'id', title: 'name', chats: 'total_chat' } })
  })
  it('ignore la même requête vue sur une autre page', () => {
    expect(autoMappings([record({ context: 'home' })]).map((s) => s.op)).not.toContain('myCharacters')
  })
  it('ignore une réponse vide, incomplète ou en erreur, et toute écriture', () => {
    expect(autoMappings([record({ sample: '{"data":[]}' })])).toEqual([])
    expect(autoMappings([record({ sample: JSON.stringify({ data: [{ name: 'sans id' }] }) })])).toEqual([])
    expect(autoMappings([record({ status: 404 })])).toEqual([])
    expect(autoMappings([record({ method: 'PATCH', url: `https://janitorai.com/mb/characters/${id}`, sample: '', requestBody: '{"description":"x"}', context: 'bot' })])).toEqual([])
  })
  it('reconnaît les lorebooks', () => {
    const sample = JSON.stringify({ data: [{ id: 'lb1', name: 'Harbour', entries: [{ key: 'a' }], characters: [{ id, name: 'Bully' }] }] })
    const [found] = autoMappings([record({ url: 'https://janitorai.com/api/lorebooks/mine?page=1', sample, context: 'lorebooks' })])
    expect(found).toMatchObject({ op: 'myLorebooks', config: { fields: { id: 'id', name: 'name', entries: 'entries', characters: 'characters[].name' } } })
  })
})

describe('formes réelles de Janitor', () => {
  const id = 'aaaaaaaa-1111-4222-8333-444444444444'
  const record = (patch: Partial<DiscoveryRecord>): DiscoveryRecord =>
    ({ id: Math.random().toString(), at: '', method: 'GET', url: '', status: 200, requestBody: '', sample: '', context: '', ...patch })
  it('My Characters : avatar nu, bio, tags à emoji', () => {
    const sample = JSON.stringify({
      data: [{
        id, name: 'The Lighthouse Keeper Lies', avatar: 'aBcd-123E456f-GhijKLM.webp', description: '<p>Wren</p>', custom_tags: ['lighthouse'],
        creator_id: 'bbbbbbbb-1111-4222-8333-444444444444', is_public: true, stats: { chat: 1200, message: 34000 },
        tags: [{ id: 1, name: '👩‍🦰 Female', slug: 'female' }], total_tokens: 1840, first_published_at: '2026-11-01T10:00:00'
      }], page: 1, size: 34, total: 56
    })
    const [found] = autoMappings([record({ url: 'https://janitorai.com/hampter/characters/v2/mine?page=1&language=en&sort=latest', sample, context: 'myCharacters' })])
    expect(found?.config).toMatchObject({ root: 'data', fields: { id: 'id', bio: 'description', chats: 'stats.chat', avatar: 'avatar', tags: 'tags[].name' } })
    const [item] = extract(found!.config, JSON.parse(sample))
    expect(janitorImage(item!.avatar, 'bot')).toBe('https://ella.janitorai.com/bot-avatars/aBcd-123E456f-GhijKLM.webp?width=400')
    expect((item!.tags as string[]).map(cleanTag)).toEqual(['Female'])
  })
  it('images : URL complète gardée, rien hors de Janitor', () => {
    expect(janitorImage('https://ella.janitorai.com/media-approved/x.webp', 'bot')).toBe('https://ella.janitorai.com/media-approved/x.webp')
    expect(janitorImage('https://evil.test/x.webp', 'bot')).toBeNull()
    expect(janitorImage('../x.webp', 'bot')).toBeNull()
    expect(janitorImage('a.png', 'profile')).toBe('https://ella.janitorai.com/avatars/a.png?width=200')
    expect(cleanTag('🎬 Movies & TV')).toBe('Movies & TV')
  })
  it('Analytics : totaux de la période, pas ceux de comparaison', () => {
    const totals = { views: 400, uniqueViewers: 300, impressions: 5000, chats: 60, uniqueChatters: 50, messages: 1500, favorites: 9, quickSkips: 250, chatSessions: 80, chatMs: 48_000_000 }
    const sample = JSON.stringify({ range: { from: '2026-11-21', to: '2026-12-21' }, previousTotals: { ...totals, views: 1 }, totals, dailyEngagement: [{ date: 'x', views: 3 }] })
    const [found] = autoMappings([record({ url: `https://janitorai.com/hampter/characters/${id}/analytics?timeRange=30d`, sample, context: 'analytics' })])
    expect(found?.config.url).toBe('https://janitorai.com/hampter/characters/{id}/analytics?timeRange={range}')
    expect(found?.config.values).toEqual({ '7d': '7d', all: 'all' })
    expect(found?.config.fields).toMatchObject({ pageViews: 'totals.views', newChats: 'totals.chats' })
    const [item] = extract(found!.config, JSON.parse(sample))
    expect(analyticsValues(item!)).toEqual({ newChats: 60, pageViews: 400, chatRate: 15, messagesPerChatter: 30, sessionSeconds: 600, favorites: 9, quickSkips: 5 })
  })
  it('Trending : les deux onglets donnent les deux périodes', () => {
    const sample = JSON.stringify({ data: [{ id, name: 'Hit', stats: { chat: 9 } }], total: 10 })
    const [found] = autoMappings([
      record({ url: 'https://janitorai.com/hampter/characters?page=1&sort=trending24&mode=all', sample, context: 'trending' }),
      record({ url: 'https://janitorai.com/hampter/characters?page=1&sort=trending&mode=all', sample, context: 'trending' })
    ])
    expect(found?.op).toBe('trending')
    expect(found?.config.values).toEqual({ '24h': 'trending24', weekly: 'trending' })
  })
  it('recherche : un drapeau vrai/faux n’est pas le tag', () => {
    const sample = JSON.stringify({ data: [{ id, name: 'A', stats: { chat: 5 }, custom_tags: ['lighthouse'] }], total: 12 })
    const [found] = autoMappings([record({ url: 'https://janitorai.com/hampter/characters?page=1&include_top_custom_tags=false&custom_tags%5B%5D=lighthouse', sample, context: 'search' })])
    expect(found?.config.url).toBe('https://janitorai.com/hampter/characters?page=1&include_top_custom_tags=false&custom_tags%5B%5D={tag}')
  })
  it('fiche d’un bot : définition complète', () => {
    const sample = JSON.stringify({ id, name: 'Lighthouse', chat_name: 'Wren', description: '<p>bio</p>', personality: 'P', scenario: '', first_message: 'Hi {{user}}', example_dialogs: '', is_public: true })
    const [found] = autoMappings([record({ url: `https://janitorai.com/hampter/characters/${id}`, sample, context: 'bot' })])
    expect(found?.config).toMatchObject({ url: 'https://janitorai.com/hampter/characters/{id}', fields: { chatName: 'chat_name', personality: 'personality', initialMessage: 'first_message', bio: 'description' } })
  })
})

describe('mapping des endpoints', () => {
  const id = '0b5f7a52-1111-4222-8333-444455556666'
  const record = (patch: Partial<DiscoveryRecord>): DiscoveryRecord =>
    ({ id: 'r', at: '', method: 'GET', url: '', status: 200, requestBody: '', sample: '', context: '', ...patch })
  it('lit et écrit des chemins', () => {
    const data = { a: { b: [{ name: 'x' }, { name: 'y' }] }, total: 3 }
    expect(readPath(data, 'a.b[].name')).toEqual(['x', 'y'])
    expect(readPath(data.a, '$.total', data)).toBe(3)
    expect(readPath(data, 'constructor')).toBeUndefined()
    expect(readPath({ avatar: 'x.webp' }, 'https://e.test/{avatar}')).toBe('https://e.test/x.webp')
    expect(readPath({}, 'https://e.test/{avatar}')).toBeUndefined()
  })
  it('encode les paramètres d’URL', () => {
    expect(fillUrl('https://x/{tag}?p={page}', { tag: 'a&b c', page: '1' })).toBe('https://x/a%26b%20c?p=1')
    expect(() => fillUrl('https://x/{id}', {})).toThrow(/id/)
  })
  it('déduit une recherche par tag, sans la valider', () => {
    const [s] = suggestEndpoints([record({
      url: 'https://janitorai.com/api/search/characters?custom_tags=tsundere&page=1',
      sample: JSON.stringify({ total: 42, items: [{ id, name: 'A', stats: { chat_count: 900 } }] })
    })]).filter((x) => x.op === 'searchTag')
    expect(s?.config.url).toBe('https://janitorai.com/api/search/characters?custom_tags={tag}&page=1')
    expect(s?.config.validated).toBe(false)
    expect(extract(s!.config, { total: 7, items: [{ name: 'B', stats: { chat_count: 5 } }] })).toEqual([{ total: 7, title: 'B', chats: 5 }])
  })
  it('la liste publique du site ne passe jamais pour la mienne', () => {
    const sample = JSON.stringify({ data: [{ id, name: 'A stranger’s bot', stats: { chat: 9 } }], total: 4_000_000 })
    const url = 'https://janitorai.com/hampter/characters?page=1&sort=popular&mode=all'
    expect(suggestEndpoints([record({ url, sample })]).map((x) => x.op)).not.toContain('myCharacters')
    expect(autoMappings([record({ url, sample, context: 'myCharacters' })]).map((x) => x.op)).not.toContain('myCharacters')
  })
  it('Trending avec « special_mode » : c’est lui qui porte la période', () => {
    const sample = JSON.stringify({ data: [{ id, name: 'Hit', stats: { chat: 9 } }], total: 10 })
    const [found] = autoMappings(['trending24', 'trending'].map((mode) =>
      record({ url: `https://janitorai.com/hampter/characters?page=1&sort=latest&special_mode=${mode}`, sample, context: 'trending' })))
    expect(found?.config.url).toContain('sort=latest&special_mode={range}')
    expect(found?.config.values).toEqual({ '24h': 'trending24', weekly: 'trending' })
  })
})

describe('tags', () => {
  it('récompense un gros n°1 et peu de bots', () => {
    expect(opportunity({ total: 40, topChats: 500_000 })!).toBeGreaterThan(opportunity({ total: 90_000, topChats: 500_000 })!)
    expect(opportunity({ total: 40, topChats: 500_000 })!).toBeGreaterThan(opportunity({ total: 40, topChats: 300 })!)
    expect(opportunity({ total: null, topChats: 1 })).toBeNull()
  })
  it('prévient sur OC, Comedy et les événements passés', () => {
    const may = new Date('2026-05-10')
    expect(tagWarning('OC', may)).toBeTruthy()
    expect(tagWarning('comedy', may)).toBeTruthy()
    expect(tagWarning('Halloween', may)).toBeTruthy()
    expect(tagWarning('Christmas', new Date('2026-12-21'))).toBeNull()
    expect(tagWarning('SummerJam 2025', may)).toBeTruthy()
    expect(tagWarning('tsundere', may)).toBeNull()
  })
})

describe('personality', () => {
  it('compose les balises et termine par la mention 18+', () => {
    const sections = { ...emptySections(), identity: 'Age: 22', story: 'S' }
    const text = composePersonality({ sections, personalityRaw: null, chatName: 'Roxane', title: '' })
    expect(text).toMatch(/^<Roxane>\nAge: 22\n<\/Roxane>\n\n<STORY>\nS\n<\/STORY>/)
    expect(text.endsWith('All characters are 18+')).toBe(true)
    const again = splitPersonality(text)
    expect([again.identity, again.story]).toEqual(['Age: 22', 'S'])
  })
  it('n’ajoute pas deux fois la mention', () => {
    const raw = 'x\nAll characters are 18+.'
    expect(composePersonality({ sections: emptySections(), personalityRaw: raw, chatName: '', title: '' })).toBe(raw)
  })
})

describe('workflow ComfyUI', () => {
  const input = { prompt: 'P', negative: 'N', width: 10, height: 20, seed: 5 }
  it('remplace les marqueurs', () => {
    const w = prepareWorkflow('{"1":{"class_type":"X","inputs":{"text":"best, %PROMPT%","seed":"%SEED%"}}}', input)
    expect(w['1']!.inputs).toEqual({ text: 'best, P', seed: 5 })
  })
  it('suit les liens du sampler sans marqueur', () => {
    const w = prepareWorkflow(JSON.stringify({
      1: { class_type: 'CLIPTextEncode', inputs: { text: 'a' } }, 2: { class_type: 'CLIPTextEncode', inputs: { text: 'b' } },
      3: { class_type: 'KSampler', inputs: { seed: 0, positive: ['1', 0], negative: ['2', 0], latent_image: ['4', 0] } },
      4: { class_type: 'EmptyLatentImage', inputs: { width: 1, height: 1 } }
    }), input)
    expect([w['1']!.inputs.text, w['2']!.inputs.text, w['3']!.inputs.seed, w['4']!.inputs.width]).toEqual(['P', 'N', 5, 10])
  })
  it('explique le mauvais format', () => {
    expect(() => prepareWorkflow('{"nodes":[]}', input)).toThrow(/API/)
  })
})

describe('images écrites dans un texte', () => {
  const found = (text: string): string[] => picturesIn(text).map((p) => p.src)
  it('reconnaît les formes qu’on croise', () => {
    expect(found('*Hi* ![](https://a.test/x.webp) and ![A cat](https://b.test/y_z(1).png?w=2 "title")')).toEqual(['https://a.test/x.webp', 'https://b.test/y_z(1).png?w=2'])
    expect(found('![]( https://a.test/x.webp ) ![](<https://a.test/z.webp>) ![](https://a.test/s.png =300x200)')).toEqual(['https://a.test/x.webp', 'https://a.test/z.webp', 'https://a.test/s.png'])
    expect(found('![](http://a.test/x.webp)')).toEqual(['https://a.test/x.webp'])
  })
  it('laisse le reste tranquille, et ne montre la même qu’une fois', () => {
    expect(found('![](javascript:alert(1)) [link](https://a.test) ![no](file:///x) !(https://a.test/x.png)')).toEqual([])
    expect(found('![](https://a.test/x.png)\n![](https://a.test/x.png)')).toHaveLength(1)
  })
})
