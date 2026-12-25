import { useMemo, useState, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Bot, StatRange, StatValues } from '@shared/types'
import { DIMENSION_LABEL, latest, whatWorks, type Dimension } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, go, useBots, useLive, useStats, useUi } from '@/lib/state'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { TimeChart, SERIES } from './Charts'
import { ActionButton, Choice, Empty, Panel } from '@/components/common'
import { Checkbox } from '@/components/ui/checkbox'

export const METRICS: { key: keyof StatValues; label: string; format(v: number): string }[] = [
  { key: 'messageCount', label: 'Messages', format: (v) => formatNumber(Math.round(v)) },
  { key: 'chats', label: 'Chats', format: (v) => formatNumber(Math.round(v)) },
  { key: 'newChats', label: 'New chats (Analytics)', format: (v) => formatNumber(Math.round(v)) },
  { key: 'pageViews', label: 'Page views', format: (v) => formatNumber(Math.round(v)) },
  { key: 'chatRate', label: 'Chat rate', format: (v) => `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} %` },
  { key: 'messagesPerChatter', label: 'Messages per chatter', format: (v) => v.toLocaleString('en-US', { maximumFractionDigits: 1 }) },
  { key: 'sessionSeconds', label: 'Session length', format: (v) => `${Math.round(v / 60)} min` },
  { key: 'favorites', label: 'Favorites', format: (v) => formatNumber(Math.round(v)) },
  { key: 'quickSkips', label: 'Quick skips', format: (v) => `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} %` }
]
const DIMENSIONS: Dimension[] = ['tags', 'attitude', 'avatarStyle', 'images', 'tokens']

/** Les compteurs d'un bot sont relus plus souvent que ses relevés : pour « All time », la fiche a le chiffre le plus frais. */
export const current = (bot: Pick<Bot, 'chats' | 'messageCount'>, last: StatValues | null | undefined, key: keyof StatValues): number | null | undefined =>
  key === 'chats' || key === 'messageCount' ? bot[key] ?? last?.[key] : last?.[key]

export default function Stats(): ReactNode {
  const bots = useBots()
  const stats = useStats()
  const [range, setRange] = useState<StatRange>('all')
  const [picked, setPicked] = useState<string[] | null>(null)
  const [metric, setMetric] = useState<keyof StatValues>('chats')
  const [dimension, setDimension] = useState<Dimension>('tags')
  const reading = useUi((s) => s.auth.status !== 'connected' || s.auth.blocked !== null || s.setup.running)
  // Les relevés de plus d'une heure se refont seuls à l'ouverture.
  useLive(() => api.sync.stats(range, true).catch(() => undefined), 3_600_000, !reading)
  const list = useMemo(() => (bots.data ?? []).filter((b) => b.chats !== null || stats.data?.some((s) => s.botId === b.id)).sort((a, b) => (b.chats ?? 0) - (a.chats ?? 0)), [bots.data, stats.data])
  const chosen = picked ?? list.slice(0, 3).map((b) => b.id)
  const spec = METRICS.find((m) => m.key === metric)!
  const series = chosen.flatMap((id) => {
    const bot = list.find((b) => b.id === id)
    if (!bot) return []
    const points = (stats.data ?? []).filter((s) => s.botId === id && s.range === range && s[metric] !== null).map((s) => ({ t: Date.parse(s.takenAt), v: s[metric]! }))
    return [{ id, name: bot.title || bot.chatName, points }]
  })
  const rows = whatWorks(bots.data ?? [], dimension)
  const top = Math.max(1, ...rows.map((r) => r.medianChats))
  const toggle = (id: string): void => setPicked(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id].slice(-3))

  if (bots.isSuccess && list.length === 0) {
    return <Empty title="No data yet">The numbers show up once your characters are synced. You can also type them in: a character’s card, then Tools, Statistics.</Empty>
  }
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-muted-foreground">“Messages” is the number on Janitor’s cards. Analytics “new chats” only count the web.</p>
        <Choice label="Period" value={range} onChange={setRange} options={[['all', 'All time'], ['7d', '7 days']]} />
        <ActionButton variant="secondary" action={() => attempt(() => api.sync.stats(range), (n) => `${n} reading(s) added.`)}><RefreshCw />Read the numbers</ActionButton>
      </div>
      <Panel title={spec.label} actions={
        <Choice label="Metric shown" value={metric} onChange={setMetric} options={METRICS.map((m) => [m.key, m.label] as const)} />
      }>
        {series.some((s) => s.points.length > 0) ? <TimeChart series={series} format={spec.format} /> : <p className="py-16 text-center text-muted-foreground">No reading for this metric. Tick a bot in the table, or sync Analytics.</p>}
      </Panel>

      <Panel className="mt-6" title="Compare bots" actions={<span className="text-sm text-muted-foreground">Three lines at most</span>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="w-10 py-2" /><th className="py-2 pr-4 font-medium">Bot</th>{METRICS.map((m) => <th key={m.key} className="px-2 py-2 text-right font-medium">{m.label}</th>)}</tr></thead>
            <tbody>
              {list.map((b) => {
                const s = latest(stats.data ?? [], b.id, range)
                const at = chosen.indexOf(b.id)
                return (
                  <tr key={b.id} className="border-t border-edge">
                    <td className="py-2"><Checkbox checked={at !== -1} onCheckedChange={() => toggle(b.id)} aria-label={`Show ${b.title}`} /></td>
                    <td className="max-w-72 py-2 pr-4">
                      <button type="button" className="flex max-w-full items-center gap-2 text-left hover:text-link" onClick={() => go({ name: 'bot', id: b.id, tool: 'stats' })}>
                        {at !== -1 && <span className="h-0.5 w-4 shrink-0" style={{ background: SERIES[at] }} />}<span className="truncate">{b.title}</span>
                      </button>
                    </td>
                    {METRICS.map((m) => {
                      const v = current(b, s, m.key)
                      return <td key={m.key} className="px-2 py-2 text-right tabular-nums">{v === null || v === undefined ? '–' : m.format(v)}</td>
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="mt-6" title="What works" actions={
        <Choice label="Compare by" value={dimension} onChange={setDimension} options={DIMENSIONS.map((d) => [d, DIMENSION_LABEL[d]] as const)} />
      }>
        {rows.length === 0 ? <p className="text-muted-foreground">No data yet. {dimension === 'attitude' || dimension === 'avatarStyle' ? 'Fill in this field on your published bots.' : 'Sync the definition of your published bots.'}</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1.5 font-medium">{DIMENSION_LABEL[dimension]}</th><th className="w-1/2 py-1.5 font-medium">Median chats</th><th className="py-1.5 text-right font-medium">Bots</th></tr></thead>
            <tbody>
              {rows.slice(0, 14).map((r) => (
                <tr key={r.value} className="border-t">
                  <td className="py-2 pr-4">{r.value}</td>
                  <td className="py-2"><div className="flex items-center gap-2"><div className="h-3.5 rounded-r-[4px]" style={{ width: `${(r.medianChats / top) * 78}%`, minWidth: 2, background: 'var(--series-1)' }} /><span className="tabular-nums">{formatNumber(r.medianChats)}</span></div></td>
                  <td className={cn('py-2 text-right tabular-nums', r.bots < 3 && 'text-muted-foreground')}>{r.bots}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-sm text-muted-foreground">A value carried by one or two bots is a hint, not a rule.</p>
      </Panel>
    </div>
  )
}
