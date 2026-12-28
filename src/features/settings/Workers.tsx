import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, RefreshCw, ScanSearch, X } from 'lucide-react'
import { api } from '@/platform/api'
import { attempt, goBack, useUi } from '@/lib/state'
import { formatDateTime } from '@/lib/format'
import { ActionButton, Page, Panel } from '@/components/common'
import { Button } from '@/components/ui/button'

/** Ce qui tourne vers Janitor : la file d'attente, l'analyse du compte et le journal. */
export function Workers(): ReactNode {
  const queue = useUi((s) => s.queue)
  const setup = useUi((s) => s.setup)
  const connected = useUi((s) => s.auth.status === 'connected')
  return (
    <Page jp="作業" title="Workers" back={goBack} intro="Every request to Janitor goes through one queue: one at a time, at most one per second. Everything stops if Janitor asks for a check." actions={
      <ActionButton disabled={!connected || setup.running} action={() => attempt(() => api.sync.all(), 'Everything is up to date.')}><RefreshCw />Sync everything</ActionButton>
    }>
      <div className="grid gap-5 min-[1100px]:grid-cols-2">
        <Panel title={`Queue · ${queue.length}`} actions={queue.length > 0 && <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.janitor.cancelQueue(), 'Queue cleared.')}><X />Clear the queue</Button>}>
          {queue.length === 0 ? <p className="text-muted-foreground">Idle. Nothing is waiting.</p> : (
            <ol className="space-y-1">
              {queue.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-3 rounded-[12px] px-3 py-2 text-sm hover:bg-hover">
                  <span className="flex min-w-0 items-center gap-2">{q.state === 'running' && <Loader2 className="size-4 animate-spin text-link" />}<span className="truncate">{q.label}</span></span>
                  <span className="shrink-0 font-mono text-xs text-faint">{q.method} · {q.state === 'running' ? 'running' : 'waiting'}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title="Account analysis" actions={
          <ActionButton size="sm" variant="secondary" disabled={!connected || setup.running} action={() => attempt(() => api.setup.run(), (s) => s.message)}><ScanSearch />Analyse my account</ActionButton>
        }>
          {setup.running
            ? <p role="status" className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-link" />{setup.step}</p>
            : <p className="text-muted-foreground">{setup.message || (setup.lastRun ? `Last run ${formatDateTime(setup.lastRun)}.` : 'Never run. It starts by itself once you sign in.')}</p>}
        </Panel>
      </div>
      <Journal />
    </Page>
  )
}

const shown = (text: string | null): string => (text === null ? 'Unknown' : text === '' ? 'Empty' : text)
/** Tout ce que l'app a envoyé à Janitor, avec l'ancienne et la nouvelle valeur. */
function Journal(): ReactNode {
  const log = useQuery({ queryKey: ['log'], queryFn: () => api.log.list(), staleTime: 0 }).data ?? []
  return (
    <Panel className="mt-5" title="Journal">
      {log.length === 0 && <p className="text-muted-foreground">Nothing sent yet. This journal stays on your computer.</p>}
      <ul className="divide-y divide-edge">
        {log.map((e) => (
          <li key={e.id}>
            <details className="group">
              <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-sm hover:text-heading [&::-webkit-details-marker]:hidden">
                <span className="text-faint tabular-nums">{formatDateTime(e.at)}</span><span className="text-heading">{e.action}</span><span className="text-muted-foreground">{e.field}{e.botTitle && `, ${e.botTitle}`}</span>
                <span className={e.ok ? 'ml-auto text-faint' : 'ml-auto text-link'}>{e.ok ? 'Sent' : `Failed. ${e.detail}`}</span>
              </summary>
              <div className="grid gap-3 pb-4 sm:grid-cols-2">
                {[['Before', e.before], ['After', e.after]].map(([label, value]) => <div key={label}><h3 className="mb-1 text-sm">{label}</h3><pre className="max-h-64 overflow-auto rounded-[12px] bg-well p-3 text-xs break-words whitespace-pre-wrap">{shown(value ?? null)}</pre></div>)}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
