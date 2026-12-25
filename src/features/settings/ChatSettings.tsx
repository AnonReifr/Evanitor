import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ImagePlus, Loader2, RotateCcw, X } from 'lucide-react'
import type { ChatModel, ChatModels, ChatPrompt, ChatSettings, PromptSlot } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, offerUndo, queryClient } from '@/lib/state'
import { favouriteModel, favouritePersona, setFavouriteModel, setFavouritePersona, useConnected } from '@/lib/browse'
import { BACKGROUND_DEFAULTS, FONTS, TEXT_DEFAULTS, textLook, type TextKey } from '@/features/chats/chatLook'
import { cn } from '@/lib/utils'
import { ActionButton, Choice, Kept, Panel, Range, SettingGroup, SettingRow, SettingSwitch } from '@/components/common'
import { ColourField, NumberField } from '@/components/Pickers'
import { RichText } from '@/components/RichText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

type Patch = Partial<ChatSettings>
const adopt = (next: ChatModels | null | undefined): void => { if (next) queryClient.setQueryData(['chatModels'], next) }

/** Les réglages affichés partout, la conversation ouverte comprise. */
const show = (patch: Patch): void => {
  queryClient.setQueryData<ChatModels>(['chatModels'], (now) => now && { ...now, settings: { ...now.settings, ...patch } })
}
/** Ce que je change se voit tout de suite, même dans la conversation derrière, puis part en une seule fois quand je m'arrête. */
export function useChatSettings(): (patch: Patch) => void {
  const waiting = useRef<Patch>({})
  /** Ce qu'il y avait avant : Janitor peut refuser. */
  const before = useRef<Patch>({})
  const timer = useRef(0)
  const flush = useRef(async (): Promise<void> => {
    window.clearTimeout(timer.current)
    const patch = waiting.current, old = before.current
    if (!Object.keys(patch).length) return
    waiting.current = {}
    before.current = {}
    const next = await attempt(() => api.chats.configure(patch), 'Saved for every chat.')
    adopt(next)
    if (!next) show(old)
    // Un réglage encore bougé pendant l'envoi garde sa nouvelle valeur.
    show(waiting.current)
    if (!next) before.current = { ...before.current, ...old }
  })
  useEffect(() => {
    const send = flush.current
    return () => void send()
  }, [])
  return (patch) => {
    const now = queryClient.getQueryData<ChatModels>(['chatModels'])?.settings
    if (now) before.current = { ...Object.fromEntries(Object.keys(patch).map((key) => [key, now[key as keyof ChatSettings]])), ...before.current }
    waiting.current = { ...waiting.current, ...patch }
    show(patch)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush.current(), 600)
  }
}

/** Un curseur sur toute la largeur ; sa valeur, au bout de la ligne du nom, se tape aussi. */
function Level({ id, label, hint, value, fallback, min, max, step, unit, onChange }: {
  id: string; label: string; hint?: string; value: number | null; fallback: number; min: number; max: number; step: number; unit?: string; onChange(n: number): void
}): ReactNode {
  return (
    <SettingRow stack label={label} hint={hint} htmlFor={id} aside={
      <span className="flex shrink-0 items-baseline gap-1 text-sm text-muted-foreground">
        <NumberField aria-label={`${label}, exact value`} className="h-8 w-20 px-2 text-center small:text-sm" min={min} max={max} value={value} placeholder={String(fallback)} onChange={(n) => { if (n !== null) onChange(n) }} />{unit}
      </span>
    }>
      <Range id={id} min={min} max={max} step={step} value={value ?? fallback} onChange={onChange} />
    </SettingRow>
  )
}

// ───────────── Prompt global ─────────────
const NEW = 'new'
/** quiet : la ligne qui l'ouvre porte déjà son nom. */
export function GlobalPrompt({ data, slot, quiet }: { data: ChatModels; slot: PromptSlot; quiet?: boolean }): ReactNode {
  const current = data.prompts[slot]
  const library = useQuery({ queryKey: ['chatPrompts'], queryFn: () => api.chats.prompts(), enabled: data.library, staleTime: 60_000 })
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ name: '', content: '' })
  /** Prompt en cours de modification : un nouveau reçoit son id après son premier envoi. */
  const target = useRef<string | null>(null)
  const saved = useRef({ name: '', content: '' })
  const queue = useRef(Promise.resolve())
  /** Change à chaque choix : la réponse d'un prompt quitté entre-temps ne touche plus à l'écran. */
  const turn = useRef(0)
  const { id = null, name = '', content = '' } = current ?? {}
  useEffect(() => {
    if (adding) return
    target.current = id
    saved.current = { name, content }
    setDraft({ name, content })
  }, [adding, id, name, content, slot])
  const list = [...(current?.id && !library.data?.some((p) => p.id === current.id) ? [current] : []), ...(library.data ?? [])]
  const choose = (value: string): void => {
    turn.current++
    if (value === NEW) {
      target.current = null
      saved.current = { name: '', content: '' }
      setDraft({ name: '', content: '' })
      return setAdding(true)
    }
    setAdding(false)
    if (value !== (id ?? '')) void attempt(() => api.chats.choosePrompt(slot, value || null), 'Saved for every chat.').then(adopt)
  }
  const save = (next: { name: string; content: string }): void => {
    // Une bibliothèque n'accepte pas de prompt vide : « None » sert à ne rien envoyer.
    if (data.library && !next.content.trim()) return
    const mine = turn.current
    let sent: ChatPrompt = { id: target.current, ...next }
    queue.current = queue.current.then(async () => {
      if (mine === turn.current && next.name === saved.current.name && next.content === saved.current.content) return
      if (mine === turn.current) sent = { ...sent, id: target.current }
      const answer = await attempt(() => api.chats.savePrompt(slot, sent), 'Saved for every chat.')
      if (!answer) return
      adopt(answer)
      if (mine === turn.current) {
        saved.current = next
        target.current = answer.prompts[slot]?.id ?? null
        setAdding(false)
      }
      if (data.library) await queryClient.invalidateQueries({ queryKey: ['chatPrompts'] })
    })
  }
  const writing = !data.library || adding || Boolean(current)
  return (
      <SettingRow stack quiet={quiet} label="Global prompt" htmlFor={data.library ? 'chat-prompt' : 'chat-prompt-text'} hint={`Sent with every message to ${slot === 'janitor' ? 'Janitor’s model' : slot === 'proxy' ? 'your proxies' : 'your API'}.`}>
        {data.library && <Choice list id="chat-prompt" label="Global prompt" className="w-full" value={adding ? NEW : id ?? ''} onChange={choose} options={[['', 'None'], ...list.map((p) => [p.id ?? '', p.name || 'Untitled'] as const), [NEW, 'New prompt…']]} />}
        {writing && (
          <div className={cn('grid gap-2', data.library && 'mt-2')}>
            {data.library && <Input aria-label="Prompt name" value={draft.name} placeholder="Name, for example: Slow burn" onChange={(e) => setDraft({ ...draft, name: e.target.value })} onBlur={() => save(draft)} />}
            <Textarea id="chat-prompt-text" aria-label="Prompt text" rows={5} className="max-h-80" value={draft.content} placeholder="How every character should write" onChange={(e) => setDraft({ ...draft, content: e.target.value })} onBlur={() => save(draft)} />
          </div>
        )}
      </SettingRow>
  )
}

export function Prefill({ settings, change }: { settings: ChatSettings; change(patch: Patch): void }): ReactNode {
  const [text, setText] = useState(settings.prefill)
  useEffect(() => { setText(settings.prefill) }, [settings.prefill])
  return (
    <div>
      <SettingSwitch label="Prefill" hint="The first words of every reply. The model carries on from there." checked={settings.prefillOn} onChange={(prefillOn) => change({ prefillOn })} />
      {settings.prefillOn && (
        <div className="pb-3.5">
          <Textarea aria-label="Prefill text" rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== settings.prefill) change({ prefill: text }) }} />
          <p className="mt-1 text-right text-xs text-faint tabular-nums">{text.length}/500</p>
        </div>
      )}
    </div>
  )
}

export const MAX_WORDS = 10
export function ForbiddenWords({ words, quiet, change }: { words: string[]; quiet?: boolean; change(patch: Patch): void }): ReactNode {
  const [text, setText] = useState('')
  const full = words.length >= MAX_WORDS
  const add = (): void => {
    const word = text.trim()
    setText('')
    if (word && !words.some((w) => w.toLowerCase() === word.toLowerCase())) change({ forbidden: [...words, word] })
  }
  const remove = (word: string): void => {
    change({ forbidden: words.filter((w) => w !== word) })
    offerUndo(`“${word}” removed.`, () => change({ forbidden: words }))
  }
  return (
    <SettingRow stack quiet={quiet} label="Forbidden words" htmlFor="chat-forbidden" hint="Words the model must not use." aside={<span className={cn('text-xs tabular-nums', full ? 'text-link' : 'text-faint')}>{words.length}/{MAX_WORDS}</span>}>
      <div className="glass-2 flex min-h-12 flex-wrap items-center gap-1.5 rounded-[22px] p-2">
        {words.map((word) => (
          <span key={word} className="inline-flex min-h-8 items-center gap-1 rounded-full border border-edge bg-white/10 pr-1 pl-3 text-sm text-white">
            {word}
            <button type="button" className="grid size-6 place-items-center rounded-full hover:bg-hover" aria-label={`Remove ${word}`} onClick={() => remove(word)}><X className="size-3.5" /></button>
          </span>
        ))}
        <input id="chat-forbidden" value={text} maxLength={50} disabled={full} enterKeyHint="done" placeholder={full ? 'Word limit reached' : 'Type a word, press Enter'} onChange={(e) => setText(e.target.value)} onBlur={add}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} className="h-8 min-w-40 flex-1 bg-transparent px-2 text-sm text-white outline-none placeholder:text-faint" />
      </div>
    </SettingRow>
  )
}

// ───────────── Apparence ─────────────
function Colour({ name, label, value, fallback, text: same, onChange }: { name: string; label: string; value: string | null; fallback: string; text: string; onChange(colour: string): void }): ReactNode {
  const stored = value ?? fallback
  const [text, setText] = useState(stored)
  useEffect(() => { setText(stored) }, [stored])
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 text-sm text-white">{label}</span>
      <Input aria-label={`${label} colour code`} className="h-9 min-w-0 flex-1 font-mono text-[13px]" value={text} maxLength={9} placeholder="Same as text" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={() => {
          const next = text.trim() && !text.trim().startsWith('#') ? `#${text.trim()}` : text.trim()
          // Le texte, l'italique et l'édition ont toujours une couleur ; les autres peuvent suivre celle du texte.
          if (next ? /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(next) : fallback === '') return next !== stored ? onChange(next) : setText(stored)
          setText(stored)
        }} />
      <ColourField id={`colour-${name}`} label={label} className="order-first" value={(stored || same).slice(0, 7).toLowerCase()} onChange={onChange} />
    </div>
  )
}
const SAMPLE = 'This is regular text.\n*This is italic text.*\n**This is bold text.**\n`This is code`\n"This is dialogue"'
const COLOURS: [Extract<TextKey, `${string}Color`>, string][] = [['textColor', 'Text'], ['italicColor', 'Italic'], ['editColor', 'Edit'], ['boldColor', 'Bold'], ['codeColor', 'Code'], ['dialogueColor', 'Dialogue']]

/** Aperçu : le fond, puis le texte tel qu'il sera dans une conversation. here : la conversation est à l'écran, elle le montre déjà. */
export function Look({ data, settings, change, here = false }: Part & { here?: boolean }): ReactNode {
  const url = settings.background ? data.backgroundUrl : null
  const opacity = settings.backgroundOpacity ?? BACKGROUND_DEFAULTS.backgroundOpacity
  const blur = settings.backgroundBlur ?? BACKGROUND_DEFAULTS.backgroundBlur
  const font = settings.fontFamily ?? TEXT_DEFAULTS.fontFamily
  const pick = async (): Promise<void> => { adopt(await attempt(() => api.chats.pickBackground())) }
  const remove = (): void => {
    const before = settings.background ?? ''
    change({ background: '' })
    offerUndo('Background removed.', () => change({ background: before }))
  }
  const reset = (): void => {
    const before = Object.fromEntries((Object.keys(TEXT_DEFAULTS) as TextKey[]).map((key) => [key, settings[key] ?? TEXT_DEFAULTS[key]])) as Patch
    change({ ...TEXT_DEFAULTS })
    offerUndo('Text settings reset.', () => change(before))
  }
  return (
    <>
      {!here && <div className="relative isolate mb-8 overflow-hidden rounded-[22px] border border-edge p-5" style={textLook(settings)} aria-label="Preview" role="group">
        <div aria-hidden className="absolute inset-0 -z-20 bg-[rgba(11,12,22,.88)]" />
        {url && <img src={url} alt="Background of your chats" className="absolute inset-0 -z-10 size-full object-cover" style={{ opacity: opacity / 100, filter: blur ? `blur(${blur}px)` : undefined }} />}
        <div className="chat-text msg-text"><RichText text={SAMPLE} /></div>
        <p className="chat-text mt-4 rounded-[14px] bg-white/[.04] px-4 py-2"><i className="not-italic" style={{ color: 'var(--chat-edit)' }}>A message being edited</i></p>
      </div>}
      <SettingGroup title="Background">
        <SettingRow label="Image" hint={url ? undefined : 'Shown behind every chat.'}>
          <div className="flex justify-end gap-2">
            {url && <Button size="sm" variant="ghost" onClick={remove}><X />Remove the background</Button>}
            <ActionButton size="sm" variant="secondary" action={pick}><ImagePlus />{url ? 'Change' : 'Choose an image'}</ActionButton>
          </div>
        </SettingRow>
        {url && <Level id="chat-opacity" label="Background opacity" unit="%" value={settings.backgroundOpacity} fallback={BACKGROUND_DEFAULTS.backgroundOpacity} min={0} max={100} step={1} onChange={(backgroundOpacity) => change({ backgroundOpacity })} />}
        {url && <Level id="chat-blur" label="Background blur" unit="%" value={settings.backgroundBlur} fallback={BACKGROUND_DEFAULTS.backgroundBlur} min={0} max={100} step={1} onChange={(backgroundBlur) => change({ backgroundBlur })} />}
      </SettingGroup>
      <SettingGroup title="Text" action={<Button size="sm" variant="ghost" onClick={reset}><RotateCcw />Reset text settings</Button>}>
        <SettingRow label="Font family" htmlFor="chat-font"><Choice id="chat-font" label="Font family" className="w-full" value={font} onChange={(fontFamily) => change({ fontFamily })} options={FONTS.some(([v]) => v === font) ? FONTS : [[font, font], ...FONTS]} /></SettingRow>
        <Level id="chat-font-size" label="Font size" unit="px" value={settings.fontSize} fallback={TEXT_DEFAULTS.fontSize} min={8} max={24} step={1} onChange={(fontSize) => change({ fontSize })} />
        <SettingRow stack label="Colours" hint="Empty means the same colour as the text.">
          <div className="grid gap-x-8 gap-y-2.5 @lg:grid-cols-2">
            {COLOURS.map(([key, label]) => <Colour key={key} name={key} label={label} value={settings[key]} fallback={TEXT_DEFAULTS[key]} text={settings.textColor || TEXT_DEFAULTS.textColor} onChange={(colour) => change({ [key]: colour })} />)}
          </div>
        </SettingRow>
      </SettingGroup>
      <SettingGroup title="While chatting">
        <SettingSwitch label="Enable autoscroll" hint="The chat follows a reply while it’s being written." checked={settings.autoscroll} onChange={(autoscroll) => change({ autoscroll })} />
        <SettingSwitch label="Text streaming" hint="Replies appear bit by bit. Off, they appear all at once." checked={settings.streaming} onChange={(streaming) => change({ streaming })} />
        <SettingSwitch label="Colorful message editing" hint="Colours formatting, dialogue and code while you edit a message." checked={settings.colorfulEditing} onChange={(colorfulEditing) => change({ colorfulEditing })} />
      </SettingGroup>
    </>
  )
}

/** own : le modèle de Janitor, qui a ses propres valeurs de départ. */
export function Generation({ settings, change, own }: Omit<Part, 'data'> & { own: boolean }): ReactNode {
  const reset = (): void => {
    const next: Patch = own ? { temperature: 1.1, maxTokens: 0 } : { temperature: 1, maxTokens: 0, context: 50_000 }
    const before = Object.fromEntries(Object.keys(next).map((key) => [key, settings[key as 'temperature'] ?? next[key as 'temperature']])) as Patch
    change(next)
    offerUndo('Generation settings reset.', () => change(before))
  }
  return (
    <>
      <SettingGroup title="Generation" action={<Button size="sm" variant="ghost" onClick={reset}><RotateCcw />Reset to defaults</Button>}>
        <Level id="chat-temperature" label="Temperature" hint="Lower is more focused, higher is more creative." value={settings.temperature} fallback={own ? 1.1 : 1} min={0} max={2} step={0.05} onChange={(temperature) => change({ temperature })} />
        <Level id="chat-tokens" label="Max tokens" hint="Longest reply. 0 lets the model choose." value={settings.maxTokens} fallback={0} min={0} max={5000} step={50} onChange={(maxTokens) => change({ maxTokens })} />
        <Level id="chat-context" label="Context size" hint="How much of the chat the AI rereads. Lower it if replies fail." value={settings.context} fallback={50_000} min={0} max={128_000} step={256} onChange={(context) => change({ context })} />
      </SettingGroup>
      <SettingGroup title="Advanced">
        <Level id="chat-top-k" label="Top K" value={settings.topK} fallback={0} min={0} max={100} step={1} onChange={(topK) => change({ topK })} />
        <Level id="chat-top-p" label="Top P" value={settings.topP} fallback={0} min={0} max={1} step={0.01} onChange={(topP) => change({ topP })} />
        <Level id="chat-repetition" label="Repetition penalty" value={settings.repetitionPenalty} fallback={0} min={0} max={2} step={0.01} onChange={(repetitionPenalty) => change({ repetitionPenalty })} />
        <Level id="chat-frequency" label="Frequency penalty" value={settings.frequencyPenalty} fallback={0} min={-2} max={2} step={0.01} onChange={(frequencyPenalty) => change({ frequencyPenalty })} />
      </SettingGroup>
    </>
  )
}

function Replies({ data, settings, change, chosen, onModel }: Part & { chosen: ChatModel; onModel(id: string): void }): ReactNode {
  const personas = useQuery({ queryKey: ['personas'], queryFn: () => api.personas.list() })
  const [persona, setPersona] = useState(favouritePersona() ?? '')
  return (
    <>
      <SettingGroup>
        <SettingRow kept="app" label="Model" hint="Janitor’s model, or a proxy from your Janitor account." htmlFor="chat-model"><Choice list id="chat-model" label="Model" className="w-full" value={chosen.id} onChange={onModel} options={data.models.map((m) => [m.id, m.label] as const)} /></SettingRow>
        <SettingRow kept="app" label="Persona" hint="Used when you start a chat." htmlFor="chat-persona"><Choice list id="chat-persona" label="Persona" className="w-full" value={persona} onChange={(id) => { setPersona(id); setFavouritePersona(id || null) }} options={[['', data.userName || 'My profile'], ...(personas.data ?? []).map((p) => [p.id, p.name] as const)]} /></SettingRow>
      </SettingGroup>
      <Generation settings={settings} change={change} own={chosen.prompt === 'janitor'} />
    </>
  )
}

export type ChatSection = 'chat' | 'prompt' | 'look'
interface Part { data: ChatModels; settings: ChatSettings; change(patch: Patch): void }
/** Les réglages du chat gardés par Janitor : le site reprend les mêmes. Seuls la persona et le modèle sont propres à l'app. */
export function ChatSettingsPanel({ section }: { section: ChatSection }): ReactNode {
  const connected = useConnected()
  const query = useQuery({ queryKey: ['chatModels'], queryFn: () => api.chats.models(), enabled: connected, staleTime: 60_000 })
  const [model, setModel] = useState(favouriteModel)
  const data = query.data
  const change = useChatSettings()
  if (!connected) return <Panel title="Chat"><p className="mb-4">Sign in to change how your characters answer.</p><ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton></Panel>
  if (query.isError && !data) return <Panel title="Chat"><p className="mb-4">{query.error.message}</p><Button variant="secondary" onClick={() => void query.refetch()}>Try again</Button></Panel>
  if (!data) return <Panel title="Chat"><Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Reading your chat settings" /></Panel>
  const chosen = data.models.find((m) => m.id === model) ?? data.models.find((m) => m.id === data.active) ?? data.models[0]!
  const settings = data.settings
  const part: Part = { data, settings, change }
  if (section === 'look') return <Kept value="janitor"><Look {...part} /></Kept>
  if (section === 'prompt') return (
    <Kept value="janitor"><SettingGroup>
      <GlobalPrompt key={chosen.prompt} data={data} slot={chosen.prompt} />
      <Prefill settings={settings} change={change} />
      <ForbiddenWords words={settings.forbidden} change={change} />
    </SettingGroup></Kept>
  )
  return <Kept value="janitor"><Replies {...part} chosen={chosen} onModel={(id) => { setModel(id); setFavouriteModel(id) }} /></Kept>
}
