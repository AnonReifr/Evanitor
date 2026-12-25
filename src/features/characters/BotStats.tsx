import { useMemo, useState, type ReactNode } from 'react'
import type { StatRange, StatValues } from '@shared/types'
import { diagnose, latest } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, useBot, useBots, useStats, useTrending } from '@/lib/state'
import { formatDateTime } from '@/lib/format'
import { current, METRICS } from './Stats'
import { TimeChart } from './Charts'
import { ActionButton, Choice, Issue, Panel } from '@/components/common'
import { Input } from '@/components/ui/input'

function Manual({ range }: { range: StatRange }): ReactNode {
  const bot = useBot()
  const [values, setValues] = useState<Record<string, string>>({})
  const parsed = Object.fromEntries(METRICS.map((m) => {
    const raw = (values[m.key] ?? '').replace(/\s/g, '').replace(',', '.')
    const n = raw === '' ? null : Number(raw)
    return [m.key, n === null || Number.isNaN(n) || n < 0 ? null : m.key === 'sessionSeconds' ? n * 60 : n]
  })) as unknown as StatValues
  return (
    <Panel title="Enter a reading">
      <div className="grid grid-cols-2 gap-3">
        {METRICS.map((m) => <label key={m.key} className="grid gap-1 text-sm">{m.label}{m.key === 'sessionSeconds' ? ' (min)' : ['chatRate', 'quickSkips'].includes(m.key) ? ' (%)' : ''}<Input inputMode="decimal" value={values[m.key] ?? ''} onChange={(e) => setValues({ ...values, [m.key]: e.target.value })} /></label>)}
      </div>
      <ActionButton className="mt-4" variant="secondary" disabled={Object.values(parsed).every((v) => v === null)} action={async () => {
        await attempt(() => api.stats.saveManual(bot.id, range, parsed), 'Reading saved.')
        setValues({})
      }}>Save the {range === '7d' ? '7-day' : 'all-time'} reading</ActionButton>
    </Panel>
  )
}

export function BotStats(): ReactNode {
  const bot = useBot()
  const bots = useBots()
  const stats = useStats()
  const trending = useTrending()
  const [range, setRange] = useState<StatRange>('all')
  const last = latest(stats.data ?? [], bot.id, range)
  const findings = useMemo(() => diagnose(bot, bots.data ?? [], stats.data ?? [], trending.data ?? []), [bot, bots.data, stats.data, trending.data])
  const points = (stats.data ?? []).filter((s) => s.botId === bot.id && s.range === range && s.chats !== null).map((s) => ({ t: Date.parse(s.takenAt), v: s.chats! }))
  const shown = (m: (typeof METRICS)[number]): string => {
    const v = current(bot, last, m.key)
    return v === null || v === undefined ? '–' : m.format(v)
  }
  return (
    <div>
      <div className="grid gap-5">
        <Panel title="Chats" actions={
          <>
            <Choice label="Period of the statistics" value={range} onChange={setRange} options={[['all', 'All time'], ['7d', '7 days']]} />
            <ActionButton size="sm" variant="secondary" disabled={!bot.janitorId} action={() => attempt(() => api.sync.stats(range), (n) => `${n} reading(s) added.`)}>Sync</ActionButton>
          </>
        }>
          {points.length > 0 ? <TimeChart series={[{ id: bot.id, name: 'Chats', points }]} /> : <p className="py-12 text-center text-muted-foreground">No reading yet. Sync Analytics or enter numbers.</p>}
          {last && (
            <>
              <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 sm:grid-cols-4">
                {METRICS.map((m) => <div key={m.key}><dt className="text-sm text-muted-foreground">{m.label}</dt><dd className="text-lg font-semibold">{shown(m)}</dd></div>)}
              </dl>
              <p className="mt-3 text-sm text-muted-foreground">Reading from {formatDateTime(last.takenAt)}{last.source === 'manuel' ? ', entered by hand' : ''}.</p>
            </>
          )}
        </Panel>
        <div className="grid items-start gap-5">
          <Panel title="Why this bot flopped (or didn’t)">
            <ul>{findings.map((f) => <Issue key={f.title} level={f.severity === 'problem' ? 'error' : f.severity === 'good' ? 'ok' : 'warning'} detail={f.detail}>{f.title}</Issue>)}</ul>
            {findings.length === 0 && <p className="text-muted-foreground">Nothing unusual in the available data.</p>}
          </Panel>
          <Manual key={range} range={range} />
        </div>
      </div>
    </div>
  )
}
