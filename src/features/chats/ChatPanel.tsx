import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Copy, Loader2, Minus, Plus, Sparkles, Square, X } from 'lucide-react'
import type { ChatDetail, ChatLive, ChatModel, ChatModels, ChatOptions } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, offerUndo, queryClient } from '@/lib/state'
import { useEscape } from '@/lib/escape'
import { formatNumber } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { useTokens } from '@/lib/tokens'
import { cn } from '@/lib/utils'
import { SettingGroup, TabBar } from '@/components/common'
import { Sheet } from '@/components/Sheet'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ForbiddenWords, Generation, GlobalPrompt, Look, MAX_WORDS, Prefill, useChatSettings } from '@/features/settings/ChatSettings'

export type PanelTab = 'settings' | 'memory' | 'look'
const TABS = [['settings', 'Settings'], ['memory', 'Memory'], ['look', 'Customize']] as const

/** Une consigne : sa valeur se lit d'un coup d'œil, le reste s'ouvre dessous. */
function Fold({ label, value, open, onToggle, children }: { label: string; value: string; open: boolean; onToggle(): void; children: ReactNode }): ReactNode {
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-12 w-full items-center gap-3 text-left text-sm">
        <span className="shrink-0 font-medium text-white">{label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{value}</span>
        <ChevronRight className={cn('size-4 shrink-0 text-faint transition-transform', open && 'rotate-90')} />
      </button>
      {open && children}
    </div>
  )
}
function Settings({ data, model, change }: { data: ChatModels; model: ChatModel; change: ReturnType<typeof useChatSettings> }): ReactNode {
  const [open, setOpen] = useState('')
  const fold = (name: string): { open: boolean; onToggle(): void } => ({ open: open === name, onToggle: () => setOpen(open === name ? '' : name) })
  const { settings } = data, prompt = data.prompts[model.prompt]
  return (
    <>
      <SettingGroup title="Instructions">
        <Fold label="Global prompt" value={prompt?.name || (prompt?.content ? 'On' : 'None')} {...fold('prompt')}><GlobalPrompt quiet key={model.prompt} data={data} slot={model.prompt} /></Fold>
        <Fold label="Prefill" value={settings.prefillOn ? 'On' : 'Off'} {...fold('prefill')}><Prefill settings={settings} change={change} /></Fold>
        <Fold label="Forbidden words" value={`${settings.forbidden.length}/${MAX_WORDS}`} {...fold('words')}><ForbiddenWords quiet words={settings.forbidden} change={change} /></Fold>
      </SettingGroup>
      <Generation settings={settings} change={change} own={model.prompt === 'janitor'} />
      <p className="px-1 text-xs text-faint">These settings are shared by all your chats, on Janitor too.</p>
    </>
  )
}

/** Ce que le personnage n'oublie jamais : je l'écris, ou le modèle du chat le résume. */
function Memory({ chat, live, busy, modelName, options }: Pick<PanelProps, 'chat' | 'live' | 'busy' | 'modelName' | 'options'>): ReactNode {
  const [text, setText] = useState(chat.memory)
  const writing = live?.summary ?? false
  const shown = writing ? live!.text : text
  /** Ce que Janitor a, ou va avoir : quitter la case puis fermer n'envoie qu'une fois. */
  const saved = useRef(chat.memory)
  const typed = useRef(chat.memory)
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => { setText(chat.memory); saved.current = typed.current = chat.memory }, [chat.memory])
  const put = (next: ChatDetail | undefined): void => { if (next) queryClient.setQueryData(['chat', chat.id], next) }
  const save = useRef((): Promise<unknown> => {
    const next = typed.current, old = saved.current
    if (next === old) return saving.current
    saved.current = next
    saving.current = attempt(() => api.chats.memory(chat.id, next), 'Memory saved on Janitor.').then((done) => { if (done) put(done); else saved.current = old })
    return saving.current
  })
  useEffect(() => { const last = save.current; return () => void last() }, [])
  const waiting = chat.messages.filter((m) => m.isMain && (!shown.trim() || writing || m.id > (chat.memoryUntil ?? 0)))
  const left = useTokens(waiting.map((m) => m.text).join('\n'))
  const size = useTokens(shown)
  const summarize = async (): Promise<void> => {
    await save.current()
    const old = queryClient.getQueryData<ChatDetail>(['chat', chat.id]) ?? chat
    const next = await attempt(() => api.chats.summarize(chat.id, options()))
    put(next)
    if (next) offerUndo('Memory updated and saved on Janitor.', async () => put(await attempt(() => api.chats.memory(chat.id, old.memory, old.memoryUntil ?? 0))))
  }
  return (
    <section className="grid gap-3">
      <div>
        <label htmlFor="chat-memory" className="text-base font-semibold text-white">Summary of this chat</label>
        <p className="mt-1 text-sm text-muted-foreground">The character reads it before every reply, as long-term memory. What you write is saved by itself.</p>
      </div>
      <p className="text-sm text-foreground tabular-nums" role="status">
        {writing ? `${modelName} is writing the summary…` : waiting.length === 0 ? 'Every message is in the summary.' : `You have ~${formatNumber(waiting.length)} ${waiting.length === 1 ? 'message' : 'messages'} (${left === null ? '…' : formatNumber(left)} tokens) to be summarized.`}
      </p>
      <Textarea id="chat-memory" rows={11} readOnly={writing} value={shown} onChange={(e) => { typed.current = e.target.value; setText(e.target.value) }} onBlur={() => { if (!writing) void save.current() }} placeholder="Enter your chat summary here…" className="max-h-[46vh] min-h-40" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-faint tabular-nums">≈{size === null ? '…' : formatNumber(size)} tokens</span>
        <Button variant="ghost" size="sm" disabled={!shown.trim()} onClick={() => void copyText(shown)}><Copy />Copy</Button>
      </div>
      {writing
        ? <Button variant="secondary" className="w-full" onClick={() => void api.chats.stop(chat.id)}><Square className="fill-current" />Stop</Button>
        : <Button variant="secondary" className="w-full" disabled={busy || waiting.length === 0} onClick={() => void summarize()}><Sparkles />Auto summary (as far as possible)</Button>}
      <p className="text-xs text-faint">Written by {modelName}, the model of this chat. If you don’t like it, Undo brings your text back.</p>
    </section>
  )
}

interface PanelProps {
  tab: PanelTab; onTab(tab: PanelTab): void; onClose(): void; folded: boolean; onFold(folded: boolean): void
  chat: ChatDetail; live: ChatLive | null; model: ChatModel | undefined; modelName: string; options(): ChatOptions
  /** Une réponse arrive : le résumé attend son tour. */
  busy: boolean
}
/** Réglages, mémoire et apparence à côté du chat : ce que je change s'y voit tout de suite. */
export function ChatPanel({ tab, onTab, onClose, folded, onFold, chat, live, model, modelName, options, busy }: PanelProps): ReactNode {
  const models = useQuery({ queryKey: ['chatModels'], queryFn: () => api.chats.models(), staleTime: 60_000 })
  const change = useChatSettings()
  const small = useSmall()
  useEscape(onClose, !small)
  const data = models.data
  const body = tab === 'memory' ? <Memory chat={chat} live={live} busy={busy} modelName={modelName} options={options} />
    : data && model ? tab === 'settings' ? <Settings data={data} model={model} change={change} /> : <Look here data={data} settings={data.settings} change={change} />
      : models.isError ? <div className="grid justify-items-start gap-3 text-sm"><p>{models.error.message}</p><Button variant="secondary" size="sm" onClick={() => void models.refetch()}>Try again</Button></div>
        : <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" aria-label="Reading your chat settings" />
  if (small) return <Sheet open onClose={onClose} title="Chat panel" className="chat-sheet" aside={<div className="shrink-0"><TabBar value={tab} onChange={onTab} tabs={TABS} /></div>}><div className="px-2 pt-4 pb-2">{body}</div></Sheet>
  return (
    <aside role="dialog" data-state="open" aria-label="Chat panel" className="chat-side" data-folded={folded || undefined}>
      <header className="flex shrink-0 items-center gap-1 p-2">
        <Button size="icon-sm" variant="ghost" aria-label="Close the panel" title="Close" onClick={onClose}><X /></Button>
        <Button size="icon-sm" variant="ghost" aria-label={folded ? 'Unfold the panel' : 'Fold the panel'} title={folded ? 'Unfold' : 'Fold'} aria-expanded={!folded} onClick={() => onFold(!folded)}>{folded ? <Plus /> : <Minus />}</Button>
        <div role="tablist" className="ml-auto flex gap-0.5">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { onTab(id); onFold(false) }} className={cn('h-8 rounded-full px-3.5 text-sm font-semibold', tab === id ? 'bg-white text-ink' : 'text-muted-foreground hover:bg-hover hover:text-white')}>{label}</button>
          ))}
        </div>
      </header>
      {!folded && <div className="min-h-0 flex-1 overflow-y-auto border-t border-edge p-4">{body}</div>}
    </aside>
  )
}
