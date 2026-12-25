import { type ReactNode } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { compact } from '@rules/analysis'

/** Trois séries au plus : au-delà, les couleurs ne se distinguent plus de façon sûre. */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']
export interface Serie {
  id: string
  name: string
  points: { t: number; v: number }[]
}
const day = (t: number): string => new Date(t).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
const hour = (t: number): string => new Date(t).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

export function TimeChart({ series, format = compact, relative = false }: { series: Serie[]; format?(v: number): string; relative?: boolean }): ReactNode {
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b)
  const rows = times.map((t) => ({ t, ...Object.fromEntries(series.map((s) => [s.id, s.points.find((p) => p.t === t)?.v])) }))
  // Sur moins de deux jours, la date seule se répéterait sous chaque graduation : on ajoute l'heure.
  const short = times.length > 0 && times[times.length - 1]! - times[0]! < 2 * 86_400_000
  const label = relative ? (t: number): string => `Day ${Math.round(t)}` : short ? hour : day
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={rows} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={label} tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }} axisLine={{ stroke: 'var(--border)' }} tickLine={false} minTickGap={60} />
        <YAxis tickFormatter={(v: number) => format(v)} tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }} axisLine={false} tickLine={false} width={56} />
        <Tooltip
          cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1 }}
          contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--foreground)' }}
          itemStyle={{ color: 'var(--foreground)' }}
          labelFormatter={(t) => label(Number(t))}
          formatter={(v) => format(Number(v))}
        />
        {series.length > 1 && <Legend iconType="plainline" formatter={(name: string) => <span style={{ color: 'var(--foreground)' }}>{name}</span>} />}
        {series.map((s, i) => (
          <Line key={s.id} dataKey={s.id} name={s.name} stroke={SERIES[i]} strokeWidth={2} dot={s.points.length < 3 ? { r: 4, fill: SERIES[i], strokeWidth: 0 } : false} activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }} connectNulls isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )
}
