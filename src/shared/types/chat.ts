/** Un bot avec qui j'ai déjà discuté. */
export interface ChatPartner { characterId: string; name: string; avatarUrl: string | null; count: number }
export interface ChatRow { id: string; label: string; updatedAt: string; messages: number | null }
export interface ChatMessage { id: number; isBot: boolean; isMain: boolean; text: string; at: string; personaId: string | null }
export interface ChatDetail {
  id: string
  characterId: string
  /** Titre de la fiche, et nom utilisé dans le chat. */
  title: string
  name: string
  avatarUrl: string | null
  greetings: string[]
  allowProxy: boolean
  personaId: string | null
  memory: string
  /** Dernier message compris dans la mémoire. null : aucun. */
  memoryUntil: number | null
  updatedAt: string
  /** Du plus ancien au plus récent ; les variantes d'une même réponse se suivent. */
  messages: ChatMessage[]
}
export interface ChatOptions { personaId: string | null; model: string | null }
export type ReplyMode = 'new' | 'again' | 'continue'
/** Réglage de modèle de mon compte Janitor. La clé d'un proxy ne sort jamais du process principal. */
export interface ChatModel { id: string; label: string; proxy: boolean; prompt: PromptSlot }
/** Janitor garde un prompt global par sorte de modèle. */
export type PromptSlot = 'janitor' | 'proxy' | 'openai' | 'claude'
/** id null : compte où Janitor garde un simple texte, sans bibliothèque. */
export interface ChatPrompt { id: string | null; name: string; content: string }
export interface ChatModels {
  active: string; models: ChatModel[]; userName: string; settings: ChatSettings
  prompts: Record<PromptSlot, ChatPrompt | null>
  /** Vrai quand mes prompts sont rangés dans une bibliothèque, avec un nom. */
  library: boolean
  backgroundUrl: string | null
}
/** Réglages communs à toutes les conversations, gardés par Janitor. null : jamais réglé. */
export interface ChatSettings {
  temperature: number | null; maxTokens: number | null; context: number | null
  topK: number | null; topP: number | null; repetitionPenalty: number | null; frequencyPenalty: number | null
  prefillOn: boolean; prefill: string; forbidden: string[]
  streaming: boolean; autoscroll: boolean; colorfulEditing: boolean
  /** Nom de fichier chez Janitor ; vide = pas d'image. */
  background: string | null; backgroundOpacity: number | null; backgroundBlur: number | null
  fontSize: number | null; fontFamily: string | null
  textColor: string | null; italicColor: string | null; editColor: string | null; boldColor: string | null; codeColor: string | null; dialogueColor: string | null
}
/** Réponse en train d'arriver, ou mémoire en train de s'écrire (summary). detail : la conversation vient de changer. */
export interface ChatLive { chatId: string; text: string; thinking: string; running: boolean; summary: boolean; detail?: ChatDetail }
