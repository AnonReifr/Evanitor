/**
 * Chat natif, partie pure : le corps de la demande de réponse tel que le site de Janitor l'envoie,
 * et la lecture du texte qui arrive au fil de l'eau.
 */
import { toText } from './endpoints'

export type Json = Record<string, unknown>
export const object = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : [])

/** Message tel que Janitor le range. */
export interface RawMessage {
  id: number
  chat_id: unknown
  character_id?: string | null
  is_bot: boolean
  is_main: boolean
  message: string
  created_at: string
  metadata?: Json | null
}
const personaOf = (m: RawMessage): string | null => toText(m.metadata?.persona_id) || null

/** Les variantes d'une réponse se suivent : un tour = mes messages un par un, ou toutes les variantes du bot. */
export function turns<M extends { isBot: boolean; isMain: boolean }>(messages: M[]): M[][] {
  const out: M[][] = []
  for (const m of messages) {
    const last = out.at(-1)
    // Deux réponses gardées à la suite sont deux tours ; une réponse et ses variantes, un seul.
    if (m.isBot && last?.[0]?.isBot && !(m.isMain && last.some((x) => x.isMain))) last.push(m)
    else out.push([m])
  }
  return out
}

export const fillNames = (text: string, user: string, char: string): string =>
  text.replace(/\{\{user\}\}/gi, () => user).replace(/\{\{char\}\}/gi, () => char)

// ───────────── Modèle ─────────────
/** Le modèle maison de Janitor, toujours proposé en plus des proxys du compte. */
const JANITOR_MODEL = 'janitor'
const CURRENT_MODEL = 'current'
const proxies = (config: Json): Json[] => list(config.proxyConfigurations).filter((p) => toText(p.id))
const usesProxy = (config: Json): boolean => config.api === 'openai' && config.open_ai_mode === 'proxy'
export function activeModel(config: Json): string {
  if (!config.api || config.api === 'janitor') return JANITOR_MODEL
  if (usesProxy(config) && proxies(config).some((p) => p.id === config.selectedProxyConfigId)) return toText(config.selectedProxyConfigId)
  return CURRENT_MODEL
}
/** Réglages du compte, avec le modèle choisi dans l'app. Un modèle disparu retombe sur celui du compte. */
export function withModel(config: Json, model: string | null): Json {
  const chosen = proxies(config).find((p) => p.id === (model ?? config.selectedProxyConfigId))
  if (model === JANITOR_MODEL) return { ...config, api: 'janitor' }
  if (!chosen || (model === null && !usesProxy(config))) return config
  return {
    ...config, api: 'openai', open_ai_mode: 'proxy', selectedProxyConfigId: chosen.id,
    reverseProxyKey: chosen.apiKey, open_ai_reverse_proxy: chosen.apiUrl, openAiModel: chosen.model, open_ai_jailbreak_prompt: chosen.jailbreakPrompt ?? '',
    proxy_reasoning: chosen.reasoning
  }
}

// ───────────── Demande de réponse ─────────────
/** Un résumé écrit la mémoire du chat : entière, ou la suite de celle qui existe. */
type GenerateMode = 'NEW' | 'ALTERNATIVE' | 'CONTINUE' | 'SUMMARY_FULL' | 'SUMMARY_LAST'
/** Un tour par côté : deux messages de suite du même côté sont réunis. */
export function mergeSides(messages: RawMessage[]): RawMessage[] {
  const out: RawMessage[] = []
  for (const m of messages) {
    const last = out.at(-1)
    if (last && last.is_bot === m.is_bot) last.message += `\n\n${m.message}`
    else out.push({ ...m })
  }
  return out
}
/** Garde la fin de la conversation, dans la limite de taille du site. */
export function trimHistory(messages: RawMessage[], limit: number): RawMessage[] {
  const out: RawMessage[] = []
  let size = 0
  for (const m of [...messages].reverse()) {
    size += m.message.length
    if (size > limit) break
    out.unshift(m)
  }
  return out
}
/** Un résumé part du début : ce que la limite permet, un message au moins, et la réponse au dernier des miens. */
export function trimSummary(messages: RawMessage[], limit: number): RawMessage[] {
  let size = 0
  const over = messages.findIndex((m) => (size += m.message.length) > limit)
  if (over < 0) return messages
  const kept = Math.max(1, over)
  return messages.slice(0, messages[kept - 1]?.is_bot ? kept : kept + 1)
}
export const historyLimit = (config: Json, premium: boolean): number =>
  4 * (config.api === 'openai' || config.api === 'claude' || premium ? 1_000_000 : 20_000)

const CONFIG_KEYS = [
  'allow_mobile_nsfw', 'api', 'bad_words', 'claude_jailbreak_prompt', 'claudeApiKey', 'claudeModel', 'generation_settings', 'llm_prompt', 'open_ai_jailbreak_prompt',
  'open_ai_mode', 'open_ai_reverse_proxy', 'openAIKey', 'openAiModel', 'proxy_global_prompt', 'reverseProxyKey', 'text_streaming'
]
export interface GenerateInput {
  mode: GenerateMode
  chat: Json
  messages: RawMessage[]
  profile: Json
  personas: Json[]
  personaId: string | null
  /** Déjà passé par withModel. */
  config: Json
}
export function generateBody({ mode, chat, messages, profile, personas, personaId, config }: GenerateInput): Json {
  const summary = mode.startsWith('SUMMARY')
  const after = mode === 'SUMMARY_LAST' ? Number(chat.summary_chat_id ?? 0) : 0
  const kept = messages.filter((m) => m.is_main && (!after || m.id > after))
  if (summary && kept.length === 0) throw new Error('Nothing new to summarize yet.')
  const lastMine = kept.findLastIndex((m) => !m.is_bot)
  const premium = Array.isArray(profile.entitlements) && profile.entitlements.includes('premium_chat')
  const limit = historyLimit(config, premium)
  const merged = summary ? kept : mergeSides(mode === 'ALTERNATIVE' ? kept.slice(0, lastMine + 1) : kept)
  const history = summary ? trimSummary(merged, limit) : trimHistory(merged, limit)
  if (history.length === 0) throw new Error('The last message is too long for Janitor. Shorten it and try again.')
  const persona = personas.find((p) => p.id === personaId)
  const userName = toText(persona?.name) || toText(profile.name) || toText(profile.user_name) || '{{user}}'
  const cut = Math.floor(0.7 * limit)
  const used = new Map(history.filter((m) => !m.is_bot && personaOf(m)).map((m) => [personaOf(m)!, toText(m.metadata?.persona_name)]))
  const asProfile = used.size === 0 || history.some((m) => !m.is_bot && !personaOf(m))
  const reasoning = object(config.proxy_reasoning)
  return {
    chat: {
      character_id: chat.character_id, ...(chat.conversation_locale === undefined ? {} : { conversation_locale: chat.conversation_locale }), id: chat.id,
      persona_id: personaId ?? chat.persona_id ?? undefined, summary: toText(chat.summary).slice(0, cut), summary_chat_id: chat.summary_chat_id ?? undefined, user_id: chat.user_id
    },
    chatMessages: history.map((m, i) => ({
      character_id: m.is_bot ? chat.character_id : undefined, chat_id: m.chat_id, created_at: m.created_at, id: m.id, is_bot: m.is_bot, is_main: m.is_main,
      message: i === 0 ? m.message.replace(/\{\{user\}\}/gi, () => userName) : m.message, persona_id: m.is_bot ? undefined : personaOf(m) ?? undefined
    })),
    clientPlatform: 'web',
    forcedPromptGenerationCacheRefetch: { character: false, chat: false, profile: false, script: false },
    generateMode: mode, generateType: 'CHAT',
    personas: persona ? [{ appearance: persona.appearance, id: persona.id, name: persona.name, pronouns: persona.pronouns ?? undefined, user_id: profile.id }] : undefined,
    profile: { id: profile.id, name: profile.name, user_appearance: persona ? undefined : profile.profile || undefined, user_name: profile.user_name || undefined },
    profiles: [
      ...(asProfile ? [{ appearance: profile.profile || undefined, id: profile.id, name: profile.name, type: 'profile', user_name: profile.user_name || undefined }] : []),
      ...[...used].map(([id, name]) => {
        const known = personas.find((p) => p.id === id)
        return known
          ? { appearance: known.appearance || undefined, id, name: known.name, pronouns: known.pronouns ?? undefined, type: 'persona' }
          : { id, name: name || 'Unknown persona', type: 'persona' }
      })
    ],
    userConfig: {
      ...Object.fromEntries(CONFIG_KEYS.filter((k) => config[k] !== undefined).map((k) => [k, config[k]])),
      ...(toText(reasoning.protocol) ? { proxy_reasoning: reasoning } : {}),
      api: config.api ?? 'janitor', llm_prompt: toText(config.llm_prompt).slice(0, cut), janitor_router_enabled: false
    },
    ...(!summary && history.length < merged.length ? { historyTrimmed: true } : {}),
    ...(summary ? { reportSummaryCoverage: true } : {})
  }
}

// ───────────── Texte au fil de l'eau ─────────────
export interface StreamState { text: string; thinking: string; finish: string | null; error: string | null }
/** Accumule un flux SSE au format OpenAI, ou le texte brut du modèle de Janitor. */
export class ReplyReader {
  private buffer = ''
  private content = ''
  private reasoning = ''
  finish: string | null = null
  error: string | null = null
  constructor(private readonly plain = false) {}

  push(chunk: string): void {
    if (this.plain) {
      this.content += chunk
      return
    }
    this.buffer += chunk
    const lines = this.buffer.split(/\r?\n/)
    this.buffer = lines.pop() ?? ''
    for (const line of lines) this.line(line)
  }
  /** Fin du flux : la dernière ligne n'a pas toujours de retour. Un proxy sans streaming répond en un seul JSON. */
  end(): void {
    if (this.buffer.trim()) this.line(this.buffer)
    this.buffer = ''
  }
  private line(line: string): void {
    const data = line.startsWith('data:') ? line.slice(5).trim() : line.trim().startsWith('{') ? line.trim() : ''
    if (!data || data === '[DONE]') return
    let json: Json
    try {
      json = object(JSON.parse(data))
    } catch {
      return
    }
    if (json.error) this.error = toText(object(json.error).message) || toText(json.error) || 'Unknown error'
    const choice = list(json.choices)[0]
    if (!choice) return
    const part = object(choice.delta ?? choice.message)
    this.content += toText(part.content)
    this.reasoning += toText(part.reasoning_content) || toText(part.reasoning)
    if (toText(choice.finish_reason)) this.finish = toText(choice.finish_reason)
  }
  /** La réflexion du modèle est montrée à part et n'est jamais enregistrée dans le chat. */
  state(): StreamState {
    let thinking = this.reasoning
    const text = this.content.replace(/<think>([\s\S]*?)(<\/think>|$)/g, (_, inner: string) => {
      thinking += inner
      return ''
    })
    return { text: text.replace(/^\s+/, ''), thinking: thinking.trim(), finish: this.finish, error: this.error }
  }
}
