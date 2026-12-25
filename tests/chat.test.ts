import { describe, expect, it } from 'vitest'
import { activeModel, fillNames, generateBody, mergeSides, ReplyReader, turns, trimHistory, withModel, type RawMessage } from '@rules/chat'

const m = (id: number, is_bot: boolean, message: string, extra: Partial<RawMessage> = {}): RawMessage => ({ id, chat_id: '1', is_bot, is_main: true, message, created_at: '', metadata: null, ...extra })
const config = {
  api: 'openai', open_ai_mode: 'proxy', selectedProxyConfigId: 'a', text_streaming: true,
  proxyConfigurations: [{ id: 'a', apiKey: 'ka', apiUrl: 'https://a/v1', model: 'ma', jailbreakPrompt: 'ja' }, { id: 'b', apiKey: 'kb', apiUrl: 'https://b/v1', model: 'mb' }]
}
const input = { chat: { id: '1', character_id: 'c', user_id: 'u', summary: 'mem', summary_chat_id: null }, profile: { id: 'u', name: 'Hu', user_name: 'hu', profile: 'Me' }, personas: [{ id: 'p', name: 'Robin', appearance: 'Tall' }], personaId: null, config: withModel(config, null) }

describe('chat : demande de réponse', () => {
  it('choisit le modèle du compte, ou celui choisi dans l’app', () => {
    expect(activeModel(config)).toBe('a')
    expect(activeModel({})).toBe('janitor')
    expect(withModel(config, null)).toMatchObject({ reverseProxyKey: 'ka', open_ai_reverse_proxy: 'https://a/v1', openAiModel: 'ma', open_ai_jailbreak_prompt: 'ja' })
    expect(withModel(config, 'b')).toMatchObject({ reverseProxyKey: 'kb', openAiModel: 'mb', open_ai_jailbreak_prompt: '' })
    expect(withModel(config, 'janitor').api).toBe('janitor')
    expect(withModel({ api: 'janitor', proxyConfigurations: config.proxyConfigurations }, 'b')).toMatchObject({ api: 'openai', open_ai_mode: 'proxy', reverseProxyKey: 'kb' })
  })
  it('n’envoie pas la liste de mes proxys, seulement celui qui sert', () => {
    const text = JSON.stringify(generateBody({ ...input, mode: 'NEW', messages: [m(1, true, 'Hi {{user}}'), m(2, false, 'Yo')] }))
    expect(text).toContain('"reverseProxyKey":"ka"')
    expect(text).not.toContain('kb')
  })
  it('garde les variantes choisies, réunit les messages du même côté et remplace mon nom au début', () => {
    const body = generateBody({ ...input, mode: 'NEW', messages: [m(1, true, 'Hi {{user}}'), m(2, false, 'A'), m(3, false, 'B'), m(4, true, 'old', { is_main: false }), m(5, true, 'new'), m(6, false, 'C')] })
    expect((body.chatMessages as { message: string }[]).map((x) => x.message)).toEqual(['Hi Hu', 'A\n\nB', 'new', 'C'])
    expect(body).toMatchObject({ generateMode: 'NEW', chat: { summary: 'mem' }, profile: { user_appearance: 'Me' } })
  })
  it('régénérer s’arrête à mon dernier message, continuer garde la réponse', () => {
    const messages = [m(1, true, 'Hi'), m(2, false, 'A'), m(3, true, 'R')]
    expect((generateBody({ ...input, mode: 'ALTERNATIVE', messages }).chatMessages as unknown[]).length).toBe(2)
    expect((generateBody({ ...input, mode: 'CONTINUE', messages }).chatMessages as unknown[]).length).toBe(3)
  })
  it('une persona remplace mon profil', () => {
    const messages = [m(1, true, '{{User}}?'), m(2, false, 'A', { metadata: { persona_id: 'p', persona_name: 'Robin' } })]
    const body = generateBody({ ...input, personaId: 'p', mode: 'NEW', messages })
    expect(body).toMatchObject({ personas: [{ id: 'p', name: 'Robin' }], profiles: [{ id: 'p', type: 'persona', appearance: 'Tall' }], chatMessages: [{ message: 'Robin?' }, { persona_id: 'p' }] })
    expect((body.profile as { user_appearance?: string }).user_appearance).toBeUndefined()
  })
  it('garde la fin d’une longue conversation', () => {
    expect(trimHistory([m(1, true, 'aaaa'), m(2, false, 'bb'), m(3, true, 'cc')], 5).map((x) => x.id)).toEqual([2, 3])
    const original = [m(1, false, 'a'), m(2, false, 'b')]
    mergeSides(original)
    expect(original[0]!.message).toBe('a')
  })
})

describe('chat : affichage', () => {
  it('réunit les variantes d’une réponse, pas mes messages', () => {
    const list = [[1, true, true], [2, false, true], [3, false, true], [4, true, false], [5, true, true]].map(([id, isBot, isMain]) => ({ id, isBot, isMain })) as { id: number; isBot: boolean; isMain: boolean }[]
    expect(turns(list).map((t) => t.map((x) => x.id))).toEqual([[1], [2], [3], [4, 5]])
  })
  it('remplace les noms sans interpréter les « $ »', () => {
    expect(fillNames('{{char}} & {{USER}}', '$&', 'Mira')).toBe('Mira & $&')
  })
  it('lit un flux coupé n’importe où et sépare la réflexion', () => {
    const r = new ReplyReader()
    const flow = `: ping\n\ndata: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'hm' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: '<think>x</think>\n"Hé' } }] })}\r\n\r\ndata: ${JSON.stringify({ choices: [{ delta: { content: ' oui"' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]`
    for (const c of flow) r.push(c)
    r.end()
    expect(r.state()).toEqual({ text: '"Hé oui"', thinking: 'hmx', finish: 'stop', error: null })
  })
  it('lit une réponse d’un bloc, une erreur, et le texte brut de Janitor', () => {
    const whole = new ReplyReader()
    whole.push(JSON.stringify({ choices: [{ message: { content: 'Hi' }, finish_reason: 'length' }] }))
    whole.end()
    expect(whole.state()).toMatchObject({ text: 'Hi', finish: 'length' })
    const bad = new ReplyReader()
    bad.push('data: {"error":{"message":"no credit"}}\n')
    expect(bad.state().error).toBe('no credit')
    const plain = new ReplyReader(true)
    plain.push('data: is ')
    plain.push('text')
    expect(plain.state().text).toBe('data: is text')
  })
})
