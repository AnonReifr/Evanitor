/** Les premiers messages : un onglet chacun, comme sur Janitor. Le premier est celui qui s'ouvre par défaut. */
import { memo, useLayoutEffect, useRef, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { newId } from '@rules/id'
import type { FirstMessage } from '@shared/types'
import { formatNumber } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { offerUndo, useBotPart, useEditor } from '@/lib/state'
import { useTokens } from '@/lib/tokens'
import { turned, turnTo } from '@/lib/turn'
import { cn } from '@/lib/utils'
import { Choice } from '@/components/common'
import { CopyButton, Pill } from '@/components/Morph'
import { PicturesOf, RichText } from '@/components/RichText'
import { Writers } from '@/components/Together'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/** Le nombre de premiers messages que Janitor accepte. */
const MOST = 10
/** L'onglet ouvert, et si son texte se lit au lieu de s'écrire. */
export interface Shown { id: string | null; preview: boolean }

const store = (list: FirstMessage[]): void => useEditor.getState().setMessages(list.map((m, position) => ({ ...m, position, isSelected: position === 0 })))
const edit = (id: string, content: string): void => useEditor.getState().setMessages(useEditor.getState().messages.map((m) => (m.id === id ? { ...m, content } : m)))

/** Ceux qui ne sont pas ouverts restent montés : on y retrouve son curseur et son Ctrl+Z. */
function Page({ message, at, open, preview, name }: { message: FirstMessage; at: number; open: boolean; preview: boolean; name: string }): ReactNode {
  const id = `msg-${message.id}`, text = message.content
  return (
    <div role="tabpanel" aria-label={`Text of message ${at + 1}`} hidden={!open} data-open={open || undefined}>
      <Textarea id={id} aria-label={`Message ${at + 1}`} value={text} onChange={(e) => edit(message.id, e.target.value)}
        placeholder={'*She looks up from the counter.*\n\n"You’re late, {{user}}."'} className={cn('min-h-72 max-h-[70vh] leading-relaxed small:max-h-none', preview && 'hidden')} />
      {open && (preview
        ? <div role="region" aria-label="Preview of the message" className="chat-text min-h-72 rounded-[18px] border border-edge px-4 py-2.5 leading-relaxed break-words">{text.trim() ? <RichText text={text.replaceAll('{{char}}', name)} /> : <span className="text-faint">Nothing written yet.</span>}</div>
        : <PicturesOf text={text} />)}
    </div>
  )
}

export const Messages = memo(function Messages({ shown, show }: { shown: Shown; show(shown: Shown): void }): ReactNode {
  const bot = useBotPart((b) => ({ id: b.id, name: b.chatName.trim() || b.title.trim() || '{{char}}' }))
  const messages = useEditor((s) => s.messages)
  const at = Math.max(0, messages.findIndex((m) => m.id === shown.id)), open = messages[at]
  const tokens = useTokens(open?.content ?? ''), small = useSmall()
  const bar = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), fresh = useRef<string | null>(null)
  useLayoutEffect(() => void turned('messages', body.current?.querySelectorAll('[data-open]') ?? []), [open?.id])
  useLayoutEffect(() => {
    const line = bar.current, tab = line?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (line && tab) line.scrollLeft = tab.offsetLeft - (line.clientWidth - tab.offsetWidth) / 2
    // Un message ajouté s'écrit tout de suite.
    if (open && fresh.current === open.id) { fresh.current = null; document.getElementById(`msg-${open.id}`)?.focus() }
  }, [open?.id, at, small]) // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (n: number): void => {
    turnTo('messages', at, n)
    show({ ...shown, id: messages[n]!.id })
  }
  const add = (): void => {
    const id = newId()
    fresh.current = id
    turnTo('messages', at, messages.length)
    store([...messages, { id, botId: bot.id, position: messages.length, cardTitle: '', content: '', isCustom: false, isSelected: false }])
    show({ id, preview: false })
  }
  const move = (by: number): void => {
    if (!open) return
    store(messages.toSpliced(at, 1).toSpliced(at + by, 0, open))
    show({ ...shown, id: open.id })
  }
  const remove = (): void => {
    if (!open) return
    store(messages.toSpliced(at, 1))
    show({ ...shown, id: (messages[at + 1] ?? messages[at - 1])?.id ?? null })
    offerUndo(`Message ${at + 1} deleted.`, () => {
      if (useEditor.getState().bot?.id !== bot.id) return
      store(useEditor.getState().messages.toSpliced(at, 0, open))
      show({ ...shown, id: open.id })
    })
  }
  return (
    <section id="messages">
      <h2 className="mb-1 text-sm font-medium text-heading">Initial messages<span className="text-link"> *</span> <span className="font-normal text-muted-foreground tabular-nums">({messages.length}/{MOST})</span></h2>
      <div className="flex items-end border-b border-edge">
        <div ref={bar} role="tablist" aria-label="Initial messages" className="phone-tabs message-tabs">
          {messages.map((m, i) => (
            <button key={m.id} type="button" role="tab" aria-selected={i === at} onClick={() => choose(i)}>
              {i === at && <Pill bar="messages" on={m.id} stretch={false} className="phone-line" />}
              <span className="block truncate">{m.content.trim().slice(0, 60) || 'New message'}</span>
              <Writers field={`msg-${m.id}`} bare />
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon" className="mb-1 ml-1 shrink-0" aria-label="Add a message" title={messages.length < MOST ? 'Add a message' : `Janitor takes ${MOST} messages at most`} disabled={messages.length >= MOST} onClick={add}><Plus /></Button>
      </div>
      <div className="my-2.5 flex items-center gap-3">
        <Choice label="Show the message as" value={shown.preview ? 'preview' : 'write'} onChange={(as) => show({ id: open?.id ?? null, preview: as === 'preview' })} options={[['write', 'Write'], ['preview', 'Preview']]} />
        <span className="ml-auto text-right text-xs text-muted-foreground small:hidden">Markdown: *italic*, **bold**, `code`</span>
      </div>
      <div ref={body}>{messages.map((m, i) => <Page key={m.id} message={m} at={i} open={i === at} preview={shown.preview} name={bot.name} />)}</div>
      {open && (
        <div className="mt-2 flex items-center gap-1.5 small:gap-2.5">
          <span className="mr-auto text-xs text-muted-foreground tabular-nums">{tokens === null ? '…' : formatNumber(tokens)} tokens{at === 0 && ' · Opens by default'}</span>
          {open.content.trim() !== '' && <CopyButton variant="ghost" size="icon-sm" className="small:size-10" title="Copy" aria-label={`Copy: Message ${at + 1}`} text={open.content} />}
          {messages.length > 1 && <>
            <Button variant="secondary" size="icon-sm" className="small:size-10" aria-label={`Move message ${at + 1} earlier`} title="Move earlier" disabled={at === 0} onClick={() => move(-1)}><ArrowUp /></Button>
            <Button variant="secondary" size="icon-sm" className="small:size-10" aria-label={`Move message ${at + 1} later`} title="Move later" disabled={at === messages.length - 1} onClick={() => move(1)}><ArrowDown /></Button>
            <Button variant="secondary" size="sm" className="ml-1 text-destructive small:h-10 small:px-4" aria-label={`Delete message ${at + 1}`} onClick={remove}>Delete</Button>
          </>}
        </div>
      )}
    </section>
  )
})
