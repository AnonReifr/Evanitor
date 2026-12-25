import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2, UserRound } from 'lucide-react'
import type { Persona, PersonaInput } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, refresh, removeLater, useHidden, useMedia, useUi } from '@/lib/state'
import { ActionButton, Choice, Empty, Field, More, Page } from '@/components/common'
import { PlusButton } from '@/components/PhoneHead'
import { Sheet } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/** Nom, image et description. L'image vient de ma Media Library. */
function Fields({ id, value, onChange, onDone }: { id: string; value: PersonaInput & { avatarUrl?: string | null }; onChange(next: PersonaInput): void; onDone?(next: PersonaInput): void }): ReactNode {
  const files = (useMedia().data ?? []).flatMap((f) => f.files.map((x) => [x.url, f.name && f.janitorId ? `${f.name} / ${x.name}` : x.name] as const))
  const shown = /^https:/.test(value.avatar) ? value.avatar : value.avatar ? value.avatarUrl ?? null : null
  const known = !value.avatar || files.some(([url]) => url === value.avatar)
  const { name, appearance, avatar } = value
  return (
    <div className="flex gap-4 small:gap-3">
      <div className="size-24 shrink-0 overflow-hidden small:size-14 rounded-full border-2 border-edge-strong bg-well">
        {shown ? <img src={shown} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center"><UserRound className="size-8 text-faint" /></span>}
      </div>
      <div className="grid min-w-0 flex-1 gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1 small:min-w-full"><Field label="Name" htmlFor={`${id}-name`}><Input id={`${id}-name`} value={name} onChange={(e) => onChange({ name: e.target.value, appearance, avatar })} onBlur={() => onDone?.({ name, appearance, avatar })} /></Field></div>
          <Choice list label={`Picture of ${name || 'the persona'}`} className="max-w-64 small:w-full small:max-w-none" value={avatar} options={[['', 'No picture'], ...(known ? [] : [[avatar, 'Current picture'] as const]), ...files]}
            onChange={(next) => { onChange({ name, appearance, avatar: next }); onDone?.({ name, appearance, avatar: next }) }} />
        </div>
        <Field label="Who you are" htmlFor={`${id}-look`}>
          <Textarea id={`${id}-look`} rows={3} value={appearance} placeholder="Looks, job, temper: what the character should know about you." onChange={(e) => onChange({ name, appearance: e.target.value, avatar })} onBlur={() => onDone?.({ name, appearance, avatar })} />
        </Field>
      </div>
    </div>
  )
}

function Card({ persona }: { persona: Persona }): ReactNode {
  const [draft, setDraft] = useState<PersonaInput>(persona)
  const saved = useRef<PersonaInput>(persona)
  const save = async (next: PersonaInput): Promise<void> => {
    const old = saved.current
    if (next.name === old.name && next.appearance === old.appearance && next.avatar === old.avatar) return
    if (!next.name.trim()) return setDraft({ ...next, name: old.name })
    saved.current = next
    const done = await attempt(async () => { await api.personas.update(persona.id, next); return true }, `“${next.name}” saved on Janitor.`)
    if (!done) saved.current = old
  }
  const small = useSmall()
  const remove = (): void => removeLater([persona.id], `“${persona.name}” deleted.`, async () => { await api.personas.remove(persona.id); refresh('personas') })
  return (
    <li className="glass-2 relative rounded-[22px] p-5 pr-14 small:p-3.5">
      <Fields id={persona.id} value={{ ...draft, avatarUrl: persona.avatarUrl }} onChange={setDraft} onDone={(next) => void save(next)} />
      {small ? <More plain className="absolute top-1 right-1" label={`Actions for ${persona.name}`} items={[{ label: 'Delete', icon: Trash2, danger: true, run: remove }]} />
        : <Button variant="ghost" size="icon-sm" className="absolute top-3 right-3 hover:text-destructive" aria-label={`Delete ${persona.name}`} onClick={remove}><Trash2 /></Button>}
    </li>
  )
}

const BLANK: PersonaInput = { name: '', appearance: '', avatar: '' }
export function Personas({ tabs }: { tabs: ReactNode }): ReactNode {
  const connected = useUi((s) => s.auth.status === 'connected')
  const personas = useQuery({ queryKey: ['personas'], queryFn: () => api.personas.list(), enabled: connected })
  const hidden = useHidden()
  const [draft, setDraft] = useState<PersonaInput>(BLANK)
  const [making, setMaking] = useState(false)
  const small = useSmall()
  // La liste est relue à chaque ouverture : elle a pu changer sur le site.
  useEffect(() => { if (connected) refresh('personas') }, [connected])
  const create = async (): Promise<void> => {
    if (!draft.name.trim()) {
      document.getElementById('new-persona-name')?.focus()
      return
    }
    const made = await attempt(() => api.personas.create(draft), (p) => `Persona “${p.name}” created on Janitor.`)
    if (!made) return
    setDraft(BLANK)
    setMaking(false)
    refresh('personas')
  }
  const list = (personas.data ?? []).filter((p) => !hidden.has(p.id))
  const blank = <><Fields id="new-persona" value={draft} onChange={setDraft} /><div className="mt-4 flex justify-end"><ActionButton action={create}><Plus />Create Persona</ActionButton></div></>
  return (
    <Page jp="仮面" title="Personas" tabs={tabs} tools={{ main: connected && <PlusButton label="New persona" items={[{ label: 'New persona', icon: Plus, run: () => setMaking(true) }]} /> }} intro="Who you are in your chats. Changes are saved on Janitor as you go.">
      {!connected ? <Empty title="Sign in to see your personas" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} /> : (
        <div className="grid max-w-4xl gap-4">
          {small ? <Sheet heading open={making} onClose={() => setMaking(false)} title="New persona"><div className="px-3 pb-2">{blank}</div></Sheet>
            : <section className="glass-2 rounded-[22px] p-5" aria-label="New persona">{blank}</section>}
          {personas.isError && <Empty title="Your personas couldn’t be read">{personas.error.message}</Empty>}
          <ul className="grid gap-4">{list.map((p) => <Card key={p.id} persona={p} />)}</ul>
          {personas.isSuccess && list.length === 0 && <p className="text-muted-foreground">No persona on your account yet.</p>}
        </div>
      )}
    </Page>
  )
}
