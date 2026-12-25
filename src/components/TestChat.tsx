import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Copy, RotateCcw, SendHorizontal, Trash2, X } from 'lucide-react'
import { newId } from '@rules/id'
import { copyText } from '@/lib/state'
import { RichText } from './RichText'
import { Button } from './ui/button'

/** Ce que les entrées ont donné pour un message. */
export interface Fired { name: string; text: string }
interface Message { id: string; content: string; fired: Fired[] }

function Bubble({ m, onEdit, onDelete }: { m: Message; onEdit(text: string): void; onDelete(): void }): ReactNode {
  const [editing, setEditing] = useState(false)
  return (
    <article>
      <div className="mb-1 flex items-center gap-1">
        <p className="mr-auto text-sm font-semibold text-white">You</p>
        <Button size="icon-xs" variant="ghost" aria-label="Copy the message" onClick={() => void copyText(m.content)}><Copy /></Button>
        <Button size="icon-xs" variant="ghost" aria-label="Delete the message" onClick={onDelete}><Trash2 /></Button>
      </div>
      {editing
        ? <textarea autoFocus aria-label="Edit the message" defaultValue={m.content} rows={4} className="w-full rounded-[14px] border border-edge bg-card p-3 text-sm" onBlur={(e) => { onEdit(e.target.value); setEditing(false) }} />
        : <div title="Click to edit" onClick={() => setEditing(true)} className="cursor-text leading-relaxed"><RichText text={m.content} /></div>}
      <ul className="mt-2 grid gap-1.5" aria-label="Entries">
        {m.fired.length === 0 && <li className="text-sm text-faint">No entry activated.</li>}
        {m.fired.map((f, i) => <li key={i} className="rounded-[12px] bg-white/5 px-3 py-2 text-sm"><span className="font-semibold text-white">{f.name}</span> <span className="text-faint">activated</span><span className="block whitespace-pre-wrap text-muted-foreground">{f.text}</span></li>)}
      </ul>
    </article>
  )
}

/** Essai sans modèle : chaque message montre les entrées qu'il réveille. Pour des réponses, une vraie conversation s'ouvre sur Janitor. */
export function TestChat({ react, controls, onText, insight, onClose }: {
  controls?: ReactNode
  react(messages: string[]): Fired[]
  /** Tout ce qui est dans le chat, avec le message en cours d'écriture : l'essai suit la frappe. */
  onText?(messages: string[]): void
  /** Ce que ces messages réveillent, au-dessus de la case. */
  insight?: ReactNode
  onClose?(): void
}): ReactNode {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }) }, [messages.length])

  const said = useRef(onText)
  useEffect(() => { said.current = onText })
  useEffect(() => { said.current?.([...messages.map((m) => m.content), input].filter((t) => t.trim())) }, [messages, input])

  const send = (): void => {
    const text = input.trim()
    if (!text) return field.current?.focus()
    setMessages([...messages, { id: newId(), content: text, fired: react([...messages.map((m) => m.content), text]) }])
    setInput('')
  }
  return (
    <section aria-label="Test" className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-edge px-4 py-2.5">
        <h2 className="mr-auto text-base font-semibold text-white">Test</h2>
        {messages.length > 0 && <Button size="sm" variant="ghost" onClick={() => setMessages([])}><RotateCcw />Restart</Button>}
        {onClose && <Button size="icon-sm" variant="ghost" aria-label="Close the test" onClick={onClose}><X /></Button>}
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="grid gap-5">
          {messages.length === 0 && <p className="text-sm text-muted-foreground">Write a sentence: the entries it activates light up as you type. Send adds it to the test, like a message in a chat.</p>}
          {messages.map((m) => <Bubble key={m.id} m={m} onEdit={(content) => setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, content } : x)))} onDelete={() => setMessages((all) => all.filter((x) => x.id !== m.id))} />)}
        </div>
      </div>
      {insight}
      <form className="shrink-0 border-t border-edge p-3" onSubmit={(e) => { e.preventDefault(); send() }}>
        <textarea ref={field} value={input} onChange={(e) => setInput(e.target.value)} rows={2} aria-label="Message"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
          placeholder="Write as {{user}}…" className="block max-h-40 w-full resize-none bg-transparent px-2 py-1 text-sm text-white outline-none placeholder:text-faint" />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {controls}
          <Button type="submit" variant="secondary" className="ml-auto"><SendHorizontal />Send</Button>
        </div>
      </form>
    </section>
  )
}
/** Réglages rares du chat de test, repliés. */
export function Fold({ label, children, open }: { label: string; children: ReactNode; open?: boolean }): ReactNode {
  return (
    <details className="group glass-2 rounded-[18px]" open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-white [&::-webkit-details-marker]:hidden"><ChevronDown className="size-4 transition-transform group-open:rotate-180" />{label}</summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  )
}
