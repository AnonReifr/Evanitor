import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, FlaskConical, GitMerge, Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { newId } from '@rules/id'
import { append, lorebookProblem, move, newEntry, tryMessages, view } from '@rules/lorebook'
import type { LorebookVersion, LoreEntry, TextFile } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, go, offerUndo, useUi, type LorePanel } from '@/lib/state'
import { formatDate } from '@/lib/format'
import { tellPlace, useTeam } from '@/lib/team'
import { Together, Writers } from '@/components/Together'
import { cn } from '@/lib/utils'
import { ActionButton, keepTyping, More } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { EntryForm } from './EntryForm'
import { EntryList, entryPlace } from './EntryList'
import { loreMenu } from './menu'
import { LorePanels, readFile, type Broken } from './Panels'
import { TestPanel } from './TestPanel'
import { useNarrow } from '@/lib/screen'
import { dropped, useDraft, useLate, type Draft } from './useDraft'

/** Dernière entrée modifiée de chaque lorebook : elle est ouverte en arrivant. */
const LAST = 'jcs.lore.last'
const lastOf = (id: string): string | undefined => (JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string>)[id]
function remember(id: string, entry: string): void {
  const all = JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string>
  if (all[id] === entry) return
  delete all[id]
  localStorage.setItem(LAST, JSON.stringify(Object.fromEntries([...Object.entries(all).slice(-60), [id, entry]])))
}
const TEST = 'jcs.lore.test'
const home = (): void => go({ name: 'studio', tab: 'lorebooks' })
const focusOn = (id: string): void => void window.setTimeout(() => document.getElementById(id)?.focus(), 40)

/** La page d'un lorebook : ses entrées, celle qui est ouverte, et le test. */
export default function Editor({ id, entry, panel: wanted }: { id: string; entry?: string; panel?: LorePanel }): ReactNode {
  const draft = useDraft(id)
  const { doc, failed, edit, now } = draft
  const late = useLate((s) => s.late)
  const narrow = useNarrow()
  const [chosen, setChosen] = useState<string | null>(entry ?? null)
  const [panel, setPanel] = useState<LorePanel | null>(wanted ?? null)
  const [file, setFile] = useState<TextFile | null>(() => dropped.file)
  const [broken, setBroken] = useState<Broken | null>(null)
  const [testing, setTesting] = useState(() => !narrow && localStorage.getItem(TEST) !== '0' && innerWidth >= 1200)
  const [messages, setMessages] = useState<string[]>([])
  const [clash, setClash] = useState(false)
  useEffect(() => { dropped.file = null }, [])
  useEffect(() => { if (failed) home() }, [failed])

  // Un lorebook neuf : le curseur attend dans le nom.
  const ready = doc !== null
  const blank = useRef(false)
  useEffect(() => {
    if (!ready || blank.current) return
    blank.current = true
    if (!now()!.title && !wanted) focusOn('lb-title')
  }, [ready, now, wanted])

  const entries = doc?.entries
  const verdicts = useMemo(() => (doc && testing && messages.length ? new Map(tryMessages(doc, messages, late).map((v) => [v.id, v])) : null), [doc, testing, messages, late])
  const open = narrow ? entry : chosen
  const shown = entries?.find((e) => e.id === open) ?? (narrow ? undefined : entries?.find((e) => e.id === lastOf(id)) ?? entries?.[0])

  // À plusieurs : les autres voient sur quelle entrée je suis.
  const team = useTeam(doc?.id), guest = team?.role === 'friend' ? team.owner || 'the owner' : '', onEntry = shown?.id
  const shareId = team?.id
  useEffect(() => {
    if (!shareId) return
    tellPlace(shareId, onEntry ? entryPlace(onEntry) : null)
    return () => tellPlace(shareId, null)
  }, [shareId, onEntry])

  const openEntry = useCallback((entryId: string): void => {
    setChosen(entryId)
    if (narrow) { setTesting(false); go({ name: 'lorebook', id, entry: entryId }) }
  }, [id, narrow])
  const change = useCallback((entryId: string, patch: Partial<LoreEntry>): void => {
    remember(id, entryId)
    edit((all) => all.map((e) => {
      if (e.id !== entryId) return e
      const next: LoreEntry = { ...e, ...patch }
      // Un réglage facultatif remis à « Default » disparaît, comme avant qu'il serve.
      for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k]
      return next
    }))
  }, [id, edit])
  const moveEntry = useCallback((from: number, to: number): void => edit((all) => move(all, from, to)), [edit])
  const removeEntry = useCallback((entryId: string): void => {
    const at = now()!.entries.findIndex((e) => e.id === entryId)
    const gone = now()!.entries[at]
    if (!gone) return
    edit((all) => all.filter((e) => e.id !== entryId))
    offerUndo(`“${view(gone).label}” deleted.`, () => edit((all) => all.toSpliced(at, 0, gone)))
    const here = useUi.getState().view
    if (here.name === 'lorebook' && here.entry === entryId) useUi.getState().back()
  }, [edit, now])
  if (!doc || !entries) return <div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>

  const add = (): void => {
    const made = newEntry(newId())
    edit((all) => append(all, [made], newId))
    openEntry(made.id)
    focusOn('lore-name')
  }
  const showTest = (on: boolean): void => {
    setTesting(on)
    if (innerWidth >= 1200) localStorage.setItem(TEST, on ? '1' : '0')
  }
  const publish = async (): Promise<void> => {
    if (broken) {
      setPanel('json')
      toast.warning(`Line ${broken.fault.line} of the JSON doesn’t read. Fix it first, or discard it.`)
      return
    }
    // Le nom que je viens de taper s'enregistre d'abord.
    if (!(await draft.flush())) return
    const problem = lorebookProblem(now()!)
    if (problem) {
      focusOn(problem.field)
      toast.warning(problem.message)
      return
    }
    const sent = await draft.publish()
    if (sent === 'done') toast.success('Published on Janitor.')
    else if (sent === 'conflict') setClash(true)
  }
  const drop = (e: React.DragEvent): void => {
    const next = e.dataTransfer.files[0]
    if (!next) return
    e.preventDefault()
    void attempt(() => readFile(next)).then((text) => {
      if (!text) return
      setFile(text)
      setPanel(/\.(txt|md|markdown)$/i.test(text.name) ? 'text' : 'import')
    })
  }
  const at = shown ? entries.indexOf(shown) : -1
  const full = narrow && shown !== undefined
  const status = <Status draft={draft} broken={broken} short={narrow} onJson={() => setPanel('json')} onClash={() => setClash(true)} />
  const tools = (
    <>
      <Together kind="lorebook" id={doc.id} around={draft.switching} short={narrow} />
      <Button variant={narrow ? 'ghost' : 'secondary'} size={narrow ? 'icon' : 'default'} aria-label="Test" aria-pressed={testing} className={cn(testing && !narrow && 'bg-tint/15 text-heading')} onClick={() => showTest(!testing)}><FlaskConical />{!narrow && 'Test'}</Button>
      <More plain={narrow} label="Lorebook actions" items={loreMenu({ id: doc.id, janitorId: doc.janitorId, name: doc.title }, (p) => { setFile(null); setPanel(p) }, home)} />
    </>
  )
  return (
    <div className="relative flex h-full min-h-0 flex-col" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={drop}>
      {!full && (
        <header className="shrink-0 border-b border-edge px-3 py-2 max-[899px]:px-2 max-[899px]:py-0">
          <div className="flex items-center gap-2 max-[899px]:h-14 max-[899px]:gap-1">
            <Button variant="ghost" size="icon" aria-label="Back to My Lorebooks" onClick={home}><ArrowLeft /></Button>
            {/* Sur téléphone, l'état tient sous le nom : une seule ligne en haut. */}
            <div className={narrow ? 'lore-named' : 'contents'}>
              <Title key={doc.title} value={doc.title} online={doc.janitorId !== null} fixed={guest !== ''} onSave={(title) => void draft.settings({ title })} />
              {status}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2 max-[899px]:gap-1">
              {tools}
              {!guest && <ActionButton variant={draft.dirty || broken ? 'default' : 'secondary'} disabled={!draft.dirty && !broken} action={publish}>Publish</ActionButton>}
            </div>
          </div>
        </header>
      )}
      <div className="lore-zones" data-test={testing || undefined}>
        <div className={cn('min-h-0', full && 'hidden')}>
          <EntryList team={team?.id} entries={entries} open={shown?.id ?? null} verdicts={verdicts} onOpen={openEntry} onAdd={add} onToggle={(e, on) => change(e, { enabled: on })} onMove={moveEntry} onRemove={removeEntry} />
        </div>
        {(!narrow || full) && (
          <section aria-label="Entry" className="lore-open">
            {full && shown && (
              <div className="flex shrink-0 items-center gap-2 border-b border-edge px-2 py-1">
                <Button variant="ghost" size="icon" aria-label="Back to the entries" onClick={() => { if (!useUi.getState().back()) go({ name: 'lorebook', id }) }}><ArrowLeft /></Button>
                <p className="mr-auto min-w-0 truncate text-sm font-semibold text-heading">{view(shown).label}</p>
                {team && <Writers bare of={team.id} field={entryPlace(shown.id)} />}
                <Switch checked={view(shown).on} onCheckedChange={(on) => change(shown.id, { enabled: on })} aria-label="Active" />
                <More plain label="Entry actions" items={[
                  { label: 'Move up', icon: ArrowUp, disabled: at === 0, run: () => moveEntry(at, at - 1) },
                  { label: 'Move down', icon: ArrowDown, disabled: at === entries.length - 1, run: () => moveEntry(at, at + 1) },
                  { label: 'Delete', icon: Trash2, danger: true, run: () => removeEntry(shown.id) }
                ]} />
              </div>
            )}
            <div key={shown?.id} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 max-[899px]:px-4">
              {shown ? <div className="mx-auto max-w-[760px]"><EntryForm entry={shown} depth={doc.depth} late={late} guest={guest} onChange={(patch) => change(shown.id, patch)} /></div>
                : <p className="grid h-full place-items-center text-center text-sm text-muted-foreground">“+ Entry” adds the first one. You can also drop a file here.</p>}
            </div>
          </section>
        )}
        <TestZone open={testing} onClose={() => showTest(false)}>
          <TestPanel doc={doc} late={late} verdicts={verdicts} onText={setMessages} onOpen={openEntry} onClose={() => showTest(false)} />
        </TestZone>
      </div>
      {panel && <LorePanels draft={draft} panel={panel} file={file} json={{ broken, setBroken }} onClose={() => { setPanel(null); setFile(null) }} />}
      <Clash open={clash} onClose={() => setClash(false)} draft={draft} />
    </div>
  )
}

/** Le nom, sur la ligne du haut. Il s'enregistre quand je le quitte. */
function Title({ value, online, fixed, onSave }: { value: string; online: boolean; fixed: boolean; onSave(title: string): void }): ReactNode {
  const [text, setText] = useState(value)
  return (
    <input id="lb-title" aria-label="Lorebook name" readOnly={fixed} value={text} maxLength={Math.max(100, value.length)} placeholder="Name your lorebook" size={Math.max(6, Math.min(38, text.length || 18))}
      className="lore-title" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={() => { if (online && !text.trim()) setText(value); else if (text !== value) onSave(text) }} />
  )
}

/** Où en est ce lorebook, et ses versions derrière. */
function Status({ draft, broken, short, onJson, onClash }: { draft: Draft; broken: Broken | null; short: boolean; onJson(): void; onClash(): void }): ReactNode {
  const doc = draft.doc!, team = useTeam(doc.id), guest = team?.role === 'friend' ? team.owner || 'the owner' : ''
  const list = useQuery({ queryKey: ['lorebookVersions', doc.id, doc.janitorId], queryFn: () => api.lorebooks.versions(doc.id), enabled: doc.janitorId !== null, staleTime: 60_000 })
  const versions = useMemo(() => [...(list.data ?? [])].sort((a, b) => Number(b.number) - Number(a.number)), [list.data])
  const days = useMemo(() => {
    const byDay = new Map<string, LorebookVersion[]>()
    for (const v of versions) {
      const day = v.at ? formatDate(v.at) : 'Earlier'
      byDay.set(day, [...(byDay.get(day) ?? []), v])
    }
    return byDay
  }, [versions])
  const live = versions.find((v) => v.published) ?? versions[0]
  const lost = draft.saving === 'Not saved' && <span className="shrink-0 text-sm text-link">Not saved here</span>
  if (broken) return <button type="button" role="status" className="h-8 rounded-full px-3 text-sm text-link hover:bg-hover" onClick={onJson}>JSON error, line {broken.fault.line}</button>
  if (guest) return <><span role="status" className="truncate px-3 text-sm text-faint">{short ? `@${guest}’s` : `Only @${guest} can publish`}</span>{lost}</>
  if (!doc.janitorId) return <><span role="status" className="px-3 text-sm text-faint">Draft · not on Janitor yet</span>{lost}</>
  const said = draft.moved ? `Draft · ${short ? 'newer on Janitor' : 'Janitor has newer changes'}` : draft.dirty ? `Draft · ${short ? 'not on Janitor' : 'unsaved changes on Janitor'}` : `Published${live ? ` v${live.number}` : ''}`
  const load = async (number: string): Promise<void> => {
    const old = await attempt(() => api.lorebooks.version(doc.id, number))
    if (!old) return
    const before = draft.now()!.entries
    draft.edit(() => old)
    const after = draft.now()!.entries
    offerUndo(`v${number} is back as a draft. Janitor changes only when you click Publish.`, () => draft.undo(before, after))
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="lore-status" aria-label={said} data-dirty={draft.dirty || draft.moved || undefined}>
          <span role="status" className="truncate">{short && said.startsWith('Published') ? said.replace('Published', 'Live') : said}</span><ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      {lost}
      <DropdownMenuContent align="start" className="max-h-[min(60vh,480px)] w-72 overflow-y-auto p-1.5" onCloseAutoFocus={keepTyping}>
        {draft.moved && <DropdownMenuItem onSelect={onClash}><GitMerge />Bring in Janitor’s changes</DropdownMenuItem>}
        {[...days].map(([day, some]) => (
          <div key={day} role="group" aria-label={day}>
            <DropdownMenuLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-faint">{day}</DropdownMenuLabel>
            {some.map((v) => (
              <DropdownMenuItem key={v.number} onSelect={() => void load(v.number)}>
                <span className="font-semibold text-heading">v{v.number}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{v.note}</span>
                <span className="shrink-0 text-xs text-faint">{v === live ? 'Published' : v.at ? new Date(v.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}</span>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
        {versions.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">{list.isPending ? 'Reading the versions…' : list.isError ? list.error.message : 'Janitor keeps no version yet. Each Publish adds one.'}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Le test : une colonne quand il y a la place, un panneau sinon. Il reste monté : la phrase tapée ne se perd pas. */
function TestZone({ open, onClose, children }: { open: boolean; onClose(): void; children: ReactNode }): ReactNode {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && innerWidth < 1200 && !document.querySelector('[data-state="open"]:is([data-slot="dialog-content"], [role="menu"])')) close.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <>
      {open && <div aria-hidden className="lore-scrim" onClick={onClose} />}
      <div role="dialog" aria-label="Test this lorebook" data-state={open ? 'open' : 'closed'} hidden={!open} className="lore-test">{children}</div>
    </>
  )
}

/** Le lorebook a bougé sur le site : rien n'est envoyé par-dessus. */
function Clash({ open, onClose, draft }: { open: boolean; onClose(): void; draft: Draft }): ReactNode {
  const take = async (both: boolean): Promise<void> => { if (await draft.take(both)) onClose() }
  return (
    <Dialog open={open} onOpenChange={(on) => { if (!on) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This lorebook changed on Janitor</DialogTitle>
          <DialogDescription>It was edited there since you opened it here. Nothing was sent, so nothing is lost on either side.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap justify-end gap-2">
          <ActionButton variant="secondary" action={() => take(false)}>Load Janitor’s version</ActionButton>
          <ActionButton action={() => take(true)}>Bring both together</ActionButton>
        </div>
      </DialogContent>
    </Dialog>
  )
}
