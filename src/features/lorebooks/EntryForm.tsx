import { useState, type ReactNode } from 'react'
import { ChevronDown, CircleHelp, X } from 'lucide-react'
import { changedOptions, isRegex, keysPatch, lateValue, LOGIC, matcher, openRegex, placeName, secondaryPatch, splitKeys, view, withoutRepeats, type Late, type LateField } from '@rules/lorebook'
import type { LoreEntry } from '@shared/types'
import { formatNumber } from '@/lib/format'
import { useTokens } from '@/lib/tokens'
import { cn } from '@/lib/utils'
import { Choice } from '@/components/common'
import { NumberField } from '@/components/Pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

/** Un nom, son petit « ? » qui montre l'aide dessous, et la commande. */
function Item({ label, help, htmlFor, inline, children }: { label: string; help?: string; htmlFor?: string; inline?: boolean; children: ReactNode }): ReactNode {
  const [shown, setShown] = useState(false)
  return (
    <div>
      <div className={cn('flex min-h-9 items-center gap-1.5', !inline && 'mb-1')}>
        <label htmlFor={htmlFor} className="text-sm font-medium text-heading">{label}</label>
        {help && <Button variant="ghost" size="icon-xs" className="text-faint" aria-label={`About ${label}`} aria-expanded={shown} onClick={() => setShown(!shown)}><CircleHelp /></Button>}
        {inline && <div className="ml-auto flex min-w-0 items-center">{children}</div>}
      </div>
      {help && shown && <p className="mb-2 text-sm text-muted-foreground">{help}</p>}
      {!inline && children}
    </div>
  )
}
function Toggle({ label, help, checked, onChange }: { label: string; help?: string; checked: boolean; onChange(on: boolean): void }): ReactNode {
  return <Item label={label} help={help} inline><Switch checked={checked} onCheckedChange={onChange} aria-label={label} /></Item>
}
function Num({ label, help, value, min, max, unit, placeholder, disabled, onChange }: { label: string; help?: string; value: number | ''; min: number; max: number; unit?: string; placeholder?: string; disabled?: boolean; onChange(value: number | null): void }): ReactNode {
  const id = `lore-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <Item label={label} help={help} htmlFor={id} inline>
      <NumberField id={id} whole min={min} max={max} value={value === '' ? null : value} placeholder={placeholder} disabled={disabled} className={cn('h-8', placeholder ? 'w-56 placeholder:text-sm' : 'w-24')} onChange={onChange} />
      {unit && <span className="ml-2 text-sm text-faint">{unit}</span>}
    </Item>
  )
}

/** Mots en pastilles : virgule ou Entrée pour ajouter, × ou Retour arrière pour retirer. */
function Chips({ id, label, values, onChange, placeholder, regex = false }: { id: string; label: string; values: string[]; onChange(values: string[]): void; placeholder: string; regex?: boolean }): ReactNode {
  const [typing, setTyping] = useState('')
  const add = (raw: string): void => {
    const found = regex ? splitKeys(raw) : raw.split(/[,\n]/).map((k) => k.trim()).filter(Boolean)
    if (found.length) onChange([...values, ...found.filter((k, i) => !values.includes(k) && found.indexOf(k) === i)])
    setTyping('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-[18px] border border-input bg-card p-2 focus-within:border-edge-strong" onClick={(e) => { if (e.target === e.currentTarget) document.getElementById(id)?.focus() }}>
      {values.map((k, i) => (
        <span key={`${i}-${k}`} className={cn('lore-chip', regex && isRegex(k) && 'font-mono text-[12.5px]', regex && matcher(k, true, false) === null && 'is-wrong')}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{k}</span>
          <button type="button" aria-label={`Remove ${k}`} onClick={() => onChange(values.filter((_, at) => at !== i))}><X /></button>
        </span>
      ))}
      <input id={id} aria-label={label} value={typing} placeholder={values.length ? 'Add…' : placeholder} autoCapitalize="none" className="h-8 min-w-28 flex-1 bg-transparent px-2 text-sm text-heading outline-none placeholder:text-faint"
        onChange={(e) => {
          const next = e.target.value
          // Une virgule ajoute le mot, sauf au milieu d'une expression /…/.
          if (/[,\n]/.test(next) && !(regex && openRegex(next))) add(next)
          else setTyping(next)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(typing) }
          else if (e.key === 'Backspace' && !typing && values.length) onChange(values.slice(0, -1))
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text')
          if (/[,\n]/.test(pasted)) { e.preventDefault(); add(typing + pasted) }
        }}
        onBlur={() => { if (typing.trim()) add(typing) }} />
    </div>
  )
}
/** Zone de texte qui grandit avec ce qu'elle contient, sans jamais défiler dedans. */
function Grow({ id, label, value, onChange, rows, mono, placeholder, readOnly }: { id: string; label: string; value: string; onChange(v: string): void; rows: number; mono?: boolean; readOnly?: boolean; placeholder?: string }): ReactNode {
  return (
    <div className={cn('lore-grow', mono && 'font-mono text-[13px]')} data-text={`${value}\n`}>
      <textarea id={id} aria-label={label} readOnly={readOnly} rows={rows} value={value} placeholder={placeholder} spellCheck={!mono} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

const UNKNOWN = 'Janitor only writes this setting once an entry uses it, so the app doesn’t know its name yet. Set it once on any entry of the Script page, then open that lorebook here: it works from then on.'
/** Une place dans le prompt : seulement les valeurs déjà vues chez Janitor. « Default » enlève le champ. */
function Place({ label, late, names, entry, onChange }: { label: string; late: LateField | undefined; names: string[]; entry: LoreEntry; onChange(patch: Partial<LoreEntry>): void }): ReactNode {
  const now = lateValue(entry, late)
  const seen = (late?.values ?? []).map((v) => [String(v), placeName(v)] as const)
  const base = names[0]!
  const options = [...(seen.some(([, n]) => n === base) ? [] : [['', base] as const]), ...seen]
  const missing = names.slice(1).filter((n) => !seen.some(([, s]) => s === n))
  return (
    <Item label={label} help={late ? (missing.length ? `${missing.join(', ')}: use ${missing.length > 1 ? 'them' : 'it'} once on the Script page and ${missing.length > 1 ? 'they show' : 'it shows'} up here.` : 'Where the content goes in the prompt.') : UNKNOWN} inline>
      <Choice<string> label={label} className="w-52" disabled={!late} value={now || (options.find(([, n]) => n === base)?.[0] ?? '')} options={options}
        onChange={(v) => onChange({ [late!.field]: v === '' ? undefined : late!.values.find((x) => String(x) === v) })} />
    </Item>
  )
}
function Group({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return <section><h3 className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">{title}</h3><div className="grid gap-2">{children}</div></section>
}

/** Une entrée : quatre choses visibles, le reste replié. */
export function EntryForm({ entry, depth, late, guest = '', onChange }: { entry: LoreEntry; depth: number; late: Late; /** Le propriétaire, si ce lorebook est à un ami : lui seul écrit du code. */ guest?: string; onChange(patch: Partial<LoreEntry>): void }): ReactNode {
  const v = view(entry)
  const [more, setMore] = useState(false)
  const tokens = useTokens(v.content)
  const changed = changedOptions(entry, late)
  const clean = withoutRepeats(v.keys, v.sensitive)
  const extra = v.keys.length - clean.length
  const wrong = [...v.keys, ...v.secondary].filter((k) => matcher(k, true, false) === null)
  return (
    <div className="grid gap-5">
      <Item label="Name" htmlFor="lore-name"><Input id="lore-name" value={v.name} placeholder={v.name ? undefined : v.label} onChange={(e) => onChange({ name: e.target.value })} /></Item>
      <Toggle label="Always on" help="The content is in every message, whatever is said." checked={v.always} onChange={(constant) => onChange({ constant })} />
      {!v.always && (
        <Item label="Keys" htmlFor={`keys-${entry.id}`} help="The entry activates when one of these words shows up in the chat. Between slashes, a key is a RegEx: /gun(s)?/i">
          <Chips id={`keys-${entry.id}`} label="Keys" regex values={v.keys} placeholder="hangar, mech, /gun(s)?/i" onChange={(k) => onChange(keysPatch(entry, k))} />
          {extra > 0 && <p className="mt-1.5 flex items-center gap-2 text-sm text-muted-foreground">{extra === 1 ? 'One key is repeated.' : `${extra} keys are repeated.`}<Button size="sm" variant="link" className="h-7 px-1" onClick={() => onChange(keysPatch(entry, clean))}>Clean</Button></p>}
          {wrong.length > 0 && <p className="mt-1.5 text-sm text-link">{wrong[0]} isn’t a valid RegEx: it never matches.</p>}
        </Item>
      )}
      <div>
        <div className="mb-1 flex min-h-9 items-center justify-between gap-3">
          <label htmlFor={`content-${entry.id}`} className="text-sm font-medium text-heading">Content</label>
          <span className="text-xs text-faint tabular-nums">{formatNumber(v.content.length)} characters, about {tokens === null ? '…' : formatNumber(tokens)} tokens</span>
        </div>
        <Grow id={`content-${entry.id}`} label="Content" rows={9} value={v.content} placeholder="What the AI should know when this comes up." onChange={(content) => onChange({ content })} />
      </div>

      <div className="rounded-[18px] border border-edge">
        <button type="button" aria-expanded={more} onClick={(e) => { setMore(!more); if (!more) { const at = e.currentTarget; window.setTimeout(() => at.scrollIntoView({ block: 'start' })) } }} className="flex w-full scroll-mt-3 items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-heading">
          <ChevronDown className={cn('size-4 transition-transform', more && 'rotate-180')} />More options{changed > 0 && <span className="font-normal text-link">· {changed} changed</span>}
        </button>
        {more && (
          <div className="grid gap-7 px-4 pt-1 pb-5">
            <Group title="When it activates">
              <Toggle label="Match whole words" help="“cat” doesn’t activate on “category”." checked={v.whole} onChange={(matchWholeWords) => onChange({ matchWholeWords })} />
              <Toggle label="Case sensitive" help="“Rose” the pilot, not “rose” the flower." checked={v.sensitive} onChange={(on) => onChange({ case_sensitive: on })} />
              <Item label="Secondary keys" htmlFor="lore-secondary" help="An extra condition, checked once a key was found.">
                <Chips id="lore-secondary" label="Secondary keys" regex values={v.secondary} placeholder="None" onChange={(k) => onChange(secondaryPatch(k))} />
                {v.secondary.length > 0 && <Choice<string> label="Secondary keys rule" className="mt-2 w-full max-w-80" value={String(v.logic)} onChange={(l) => onChange({ selectiveLogic: Number(l) })} options={LOGIC.map(([l, name]) => [String(l), `Only if ${name}`] as const)} />}
              </Item>
              <Num label="Probability" help="Rolled again on each message." value={v.chance} min={0} max={100} unit="%" onChange={(n) => onChange({ probability: n ?? 0 })} />
              <Num label="Min messages" help="The chat needs this many messages first." value={v.from} min={0} max={9999} onChange={(n) => onChange({ minMessages: n ?? 0 })} />
              <Num label="Depth" help={late.depth ? 'How many of the last messages are read for the keys.' : UNKNOWN} disabled={!late.depth} value={late.depth && lateValue(entry, late.depth) !== '' ? Number(lateValue(entry, late.depth)) : ''} min={1} max={10}
                placeholder={`Uses lorebook default (${depth})`} onChange={(n) => onChange({ [late.depth!.field]: n ?? undefined })} />
              <Item label="Mode" help={guest ? `Advanced runs code on Janitor: only @${guest} can change it.` : 'Advanced runs your own code on Janitor to decide. This app can’t run it: test it on the site.'} inline>
                <Choice<string> label="Mode" disabled={guest !== ''} className="w-52" value={v.advanced ? 'advanced' : 'standard'} onChange={(activationMode) => onChange({ activationMode })} options={[['standard', 'Standard'], ['advanced', 'Advanced (Script)']]} />
              </Item>
              {v.advanced && <Grow id="lore-code" label="Activation script" mono readOnly={guest !== ''} rows={6} value={v.code} placeholder="return true" onChange={(activationScript) => onChange({ activationScript })} />}
            </Group>
            <Group title="Where it goes">
              <Place label="Placement" late={late.placement} names={['Default', 'Personality', 'Scenario', 'Example Dialogs']} entry={entry} onChange={onChange} />
              <Place label="Position" late={late.position} names={['After', 'Before']} entry={entry} onChange={onChange} />
            </Group>
            <Group title="Groups">
              <Item label="Group labels" htmlFor="lore-groups" help="Entries with the same label compete: only one activates per message. Separate labels with commas." inline>
                <Input id="lore-groups" className="h-8 w-52" value={typeof entry.inclusionGroupRaw === 'string' ? entry.inclusionGroupRaw : ''} placeholder="None" onChange={(e) => onChange({ inclusionGroupRaw: e.target.value })} />
              </Item>
              <Num label="Group weight" help="Its share of the draw inside the group." value={v.weight} min={0} max={10_000} onChange={(n) => onChange({ groupWeight: n ?? 0 })} />
              <Toggle label="Use insertion order" help="No draw: the entry nearest the top wins the group." checked={v.byOrder} onChange={(prioritizeInclusion) => onChange({ prioritizeInclusion })} />
              <Toggle label="Key match priority" help="The entry with the most keys found wins the group." checked={v.byMatches} onChange={(keyMatchPriority) => onChange({ keyMatchPriority })} />
            </Group>
            <Group title="Notes">
              <Item label="Tags" htmlFor="lore-tags" help="To sort your entries. They filter the list on the left."><Chips id="lore-tags" label="Tags" values={v.tags} placeholder="world, people" onChange={(tags) => onChange({ tags })} /></Item>
              <Item label="Comment" htmlFor="lore-comment" help="For you only: never sent to the AI."><Grow id="lore-comment" label="Comment" rows={2} value={v.comment} onChange={(comment) => onChange({ comment })} /></Item>
            </Group>
          </div>
        )}
      </div>
    </div>
  )
}
