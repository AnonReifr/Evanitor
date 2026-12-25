import { memo, useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, RefreshCw, X } from 'lucide-react'
import type { TagStat } from '@shared/types'
import { MAX_TAGS } from '@rules/sheet'
import { opportunity, tagWarning } from '@rules/analysis'
import { api } from '@/platform/api'
import { attempt, refresh, useBot, useBotPart, useEditor, useOfficialTags, useSettings, useTags } from '@/lib/state'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ActionButton, AddChoice, Hint, Panel } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const MIN_LEN = 3
const MAX_LEN = 21

const num = (v: string): number | null => (/^\d+$/.test(v.trim()) ? Number(v) : null)
/** Deux nombres recopiés de la recherche Janitor, enregistrés quand on quitte le champ. */
function ManualStat({ tag, stat }: { tag: string; stat?: TagStat }): ReactNode {
  const [total, setTotal] = useState(stat?.total?.toString() ?? '')
  const [top, setTop] = useState(stat?.topChats?.toString() ?? '')
  const save = (): void => {
    if (num(total) === (stat?.total ?? null) && num(top) === (stat?.topChats ?? null)) return
    void attempt(() => api.tags.saveManual(tag, num(total), num(top))).then(() => refresh('tags'))
  }
  const input = (label: string, value: string, set: (v: string) => void): ReactNode =>
    <Input className="ml-auto h-8 w-28 text-right tabular-nums" inputMode="numeric" aria-label={`${label}, ${tag}`} placeholder="–" value={value} onChange={(e) => set(e.target.value)} onBlur={save} />
  return <><td className="py-1.5 pl-2">{input('Bots', total, setTotal)}</td><td className="py-1.5 pl-2" title={stat?.topTitle}>{input('Chats of the first bot', top, setTop)}</td></>
}

function usePresets(): string[] {
  const official = useOfficialTags().data
  const settings = useSettings().data
  return useMemo(() => (official?.length ? official : settings?.presetTags ?? []), [official, settings])
}
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Tags en pilules : Entrée ajoute, 3 à 21 caractères, 10 au plus (officiels et personnalisés ensemble). */
export const TagPicker = memo(function TagPicker(): ReactNode {
  const bot = useBotPart((b) => ({ tags: b.tags, customTags: b.customTags }))
  const patch = useEditor((s) => s.patch)
  const [query, setQuery] = useState('')
  const chosen = [...bot.tags, ...bot.customTags]
  const full = chosen.length >= MAX_TAGS
  const presets = usePresets()
  const value = query.trim()
  const q = value.toLowerCase()
  const options = presets.filter((t) => !bot.tags.includes(t) && t.toLowerCase().includes(q))
  const exact = presets.find((t) => t.toLowerCase() === q)
  const tooShort = value.length > 0 && value.length < MIN_LEN
  const problem = full ? `${MAX_TAGS} tags at most.` : tooShort ? `At least ${MIN_LEN} characters.` : chosen.some((t) => t.toLowerCase() === q) ? 'Already added.' : null

  const add = (tag: string, custom: boolean): void => {
    if (tag.length < MIN_LEN || tag.length > MAX_LEN || chosen.some((t) => t.toLowerCase() === tag.toLowerCase())) return
    if (bot.tags.length + bot.customTags.length >= MAX_TAGS) return
    patch(custom ? { customTags: [...bot.customTags, tag] } : { tags: [...bot.tags, tag] })
    setQuery('')
  }
  const remove = (tag: string): void => patch({ tags: bot.tags.filter((t) => t !== tag), customTags: bot.customTags.filter((t) => t !== tag) })
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor="tag-input" className="text-sm font-medium text-white">Tags</label>
        <span className={cn('text-xs tabular-nums', full ? 'text-link' : 'text-faint')}>{chosen.length}/{MAX_TAGS}</span>
      </div>
      <div className="glass-2 mt-2 flex min-h-12 flex-wrap items-center gap-1.5 rounded-[22px] p-2">
        {chosen.map((tag) => {
          const warning = tagWarning(tag)
          const chip = (
            <span key={tag} className={cn('inline-flex h-8 items-center gap-1 rounded-full border py-1 pr-1 pl-3 text-sm',
              bot.customTags.includes(tag) ? 'border-dashed border-edge-strong text-white' : 'border-edge bg-white/10 text-white', warning && 'text-link')}>
              {tag}
              <button type="button" className="grid size-6 place-items-center rounded-full hover:bg-hover" aria-label={`Remove ${tag}`} onClick={() => remove(tag)}><X className="size-3.5" /></button>
            </span>
          )
          return warning ? <Hint key={tag} text={warning}>{chip}</Hint> : chip
        })}
        <input id="tag-input" value={query} maxLength={MAX_LEN} disabled={full}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (value && !problem) add(exact ?? value, !exact)
            } else if (e.key === 'Backspace' && !query && chosen.length) remove(chosen[chosen.length - 1])
          }}
          placeholder={full ? 'Tag limit reached' : 'Type a tag, press Enter'}
          className="h-8 min-w-40 flex-1 bg-transparent px-2 text-sm text-white outline-none placeholder:text-faint" />
      </div>
      <p className="mt-1.5 text-xs text-faint" aria-live="polite">
        {problem ?? (value ? (exact ? `Enter adds the official tag “${exact}”.` : `Enter adds “${value}” as a custom tag.`) : `${MIN_LEN} to ${MAX_LEN} characters. Dashed tags are custom.`)}
      </p>
      {!full && q && options.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{options.slice(0, 18).map((t) => <button key={t} type="button" className="h-8 rounded-full border border-edge px-3 text-sm text-muted-foreground hover:border-edge-strong hover:text-white" onClick={() => add(t, false)}>{t}</button>)}</div>}
      <AddChoice label="Add one of Janitor’s tags" className="mt-2" disabled={full} options={presets.filter((t) => !bot.tags.includes(t)).map((t) => [t, t] as const)} onPick={(t) => add(t, false)} />
    </div>
  )
})

/** Outil « Tag numbers » : quels tags ont peu de bots et un premier très joué. */
export function TagNumbers(): ReactNode {
  const bot = useBot()
  const patch = useEditor((s) => s.patch)
  const presets = usePresets()
  const stats = useTags().data ?? []
  const chosen = [...bot.tags, ...bot.customTags]
  const rows = [...chosen, ...stats.map((s) => s.tag).filter((t) => !chosen.some((c) => same(c, t)))]
  const add = (tag: string): void => {
    const official = presets.find((p) => same(p, tag))
    patch(official ? { tags: [...bot.tags, official] } : { customTags: [...bot.customTags, tag] })
  }
  return (
    <Panel title="Tag numbers" actions={<ActionButton size="sm" variant="secondary" action={async () => {
      for (const tag of rows.slice(0, 20)) if (!(await attempt(() => api.sync.tag(tag, false)))) break
      refresh('tags')
    }}><RefreshCw />Read the tags</ActionButton>}>
      <p className="mb-2 max-w-[64ch] text-sm text-muted-foreground">Opportunity is high when the first bot is played a lot and few bots carry the tag. Numbers are kept 24 h. You can also type them in.</p>
      <table className="w-full text-sm">
        <thead className="text-left text-faint"><tr>{['Tag', 'Bots', 'Chats of the first', 'Opportunity', ''].map((h, i) => <th key={i} className={cn('py-1.5 font-medium', i > 0 && i < 4 && 'text-right')}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((tag) => {
            const s = stats.find((x) => same(x.tag, tag))
            const warning = tagWarning(tag)
            return (
              <tr key={tag} className="border-t border-edge">
                <td className="py-1.5">{tag}{warning && <span className="block text-xs text-link">{warning}</span>}</td>
                <ManualStat key={s?.fetchedAt ?? ''} tag={tag} stat={s} />
                <td className="py-1.5 text-right font-medium tabular-nums" title={s ? `Read ${formatDate(s.fetchedAt)}` : undefined}>{(s && opportunity(s)) ?? '–'}</td>
                <td className="py-1.5 text-right whitespace-nowrap">
                  <Button size="icon-sm" variant="ghost" aria-label={`Search ${tag} on Janitor`} title="Search on Janitor" onClick={() => void attempt(() => api.janitor.openPage('search', tag))}><ExternalLink /></Button>
                  {!chosen.some((c) => same(c, tag)) && <Button size="sm" variant="ghost" disabled={chosen.length >= MAX_TAGS} onClick={() => add(tag)}>Add</Button>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Panel>
  )
}
