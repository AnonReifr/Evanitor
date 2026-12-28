import { useState, type ReactNode } from 'react'
import { ChevronDown, MessageCircle } from 'lucide-react'
import { activate, view, type Late, type Verdict } from '@rules/lorebook'
import type { LorebookDoc } from '@shared/types'
import { startChat, useConnected } from '@/lib/browse'
import { useBots } from '@/lib/state'
import { formatNumber } from '@/lib/format'
import { useCounter } from '@/lib/tokens'
import { cn } from '@/lib/utils'
import { ActionButton, Choice } from '@/components/common'
import { TestChat } from '@/components/TestChat'

/** Ce que la phrase réveille, pourquoi, et combien de tokens cela ajoute. */
function Insight({ doc, verdicts, onOpen }: { doc: LorebookDoc; verdicts: Map<string, Verdict>; onOpen(id: string): void }): ReactNode {
  const [asking, setAsking] = useState(false)
  const count = useCounter(true)
  const rows = doc.entries.map((e) => ({ e, v: verdicts.get(e.id) })).filter((r): r is { e: typeof r.e; v: Verdict } => r.v !== undefined)
  const lit = rows.filter((r) => r.v.state !== 'off')
  const off = rows.filter((r) => r.v.state === 'off')
  const cost = (state: Verdict['state']): number => lit.filter((r) => r.v.state === state).reduce((sum, r) => sum + count(view(r.e).content), 0)
  const [sure, maybe] = [cost('on'), cost('maybe')]
  const line = ({ e, v }: (typeof rows)[number]): ReactNode => (
    <li key={e.id}>
      <button type="button" onClick={() => onOpen(e.id)} className="block w-full rounded-[10px] px-2 py-1.5 text-left text-sm hover:bg-hover">
        <span className={cn('font-semibold', v.state === 'off' ? 'text-muted-foreground' : 'text-heading')}>{view(e).label}</span>
        {v.state === 'maybe' && <span className="text-link"> may activate</span>}
        <span className="text-faint"> · {v.why}</span>
      </button>
    </li>
  )
  return (
    <div className="max-h-[42%] shrink-0 overflow-y-auto border-t border-edge px-2 py-2.5" aria-label="Activated entries" role="region">
      <p className="flex items-baseline justify-between gap-3 px-2 pb-1 text-sm" role="status">
        <span className="font-semibold text-heading">{lit.length === 0 ? 'No entry activates' : `${lit.length} ${lit.length === 1 ? 'entry activates' : 'entries activate'}`}</span>
        <span className="text-faint tabular-nums">about +{formatNumber(sure)}{maybe > 0 && ` to ${formatNumber(sure + maybe)}`} tokens</span>
      </p>
      <ul>{lit.map(line)}</ul>
      {off.length > 0 && (
        <>
          <button type="button" aria-expanded={asking} onClick={() => setAsking(!asking)} className="flex items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-sm text-link hover:underline"><ChevronDown className={cn('size-3.5 transition-transform', asking && 'rotate-180')} />{lit.length ? `Why not the other ${off.length === 1 ? 'one' : off.length}?` : 'Why not?'}</button>
          {asking && <ul>{off.map(line)}</ul>}
        </>
      )}
    </div>
  )
}

/** Essai du lorebook : la frappe suffit pour voir ce qui se réveille. Pour des réponses, une vraie conversation avec le modèle de Janitor. */
export function TestPanel({ doc, late, verdicts, onText, onOpen, onClose }: {
  doc: LorebookDoc; late: Late; verdicts: Map<string, Verdict> | null; onText(messages: string[]): void; onOpen(id: string): void; onClose(): void
}): ReactNode {
  const connected = useConnected()
  // Seuls les personnages reliés lisent ce lorebook sur Janitor.
  const linked = (useBots().data ?? []).filter((b) => b.janitorId && doc.characters.includes(b.janitorId))
  const [picked, setPicked] = useState('')
  const partner = linked.find((b) => b.id === picked) ?? linked[0]
  const nameOf = (b: (typeof linked)[number]): string => b.chatName || b.title || 'Untitled'
  return (
    <TestChat onText={onText} onClose={onClose}
      react={(messages) => activate(doc, messages, Math.random, late).map((e) => ({ name: view(e).label, text: view(e).content }))}
      insight={verdicts && <Insight doc={doc} verdicts={verdicts} onOpen={onOpen} />}
      controls={partner && <>
        {linked.length > 1 && <Choice<string> list label="Character to chat with" className="max-w-44" value={partner.id} onChange={setPicked} options={linked.map((b) => [b.id, nameOf(b)] as const)} />}
        <ActionButton variant="ghost" disabled={!connected} title={doc.dirty ? 'Janitor uses the published version: publish your changes first to see them there.' : 'Opens a real chat, answered by Janitor’s model.'} action={() => startChat(partner.janitorId!, 'janitor')}><MessageCircle />Chat with {nameOf(partner)}</ActionButton>
      </>} />
  )
}
