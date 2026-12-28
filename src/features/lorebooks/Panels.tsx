import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, BookMarked, ChevronDown, Download, FileInput, Loader2 } from 'lucide-react'
import { newId } from '@rules/id'
import { append, entryNote, parseEntries, readJson, readText, sameEntries, view, type Import } from '@rules/lorebook'
import type { JsonFault, LorebookSettings, LoreEntry, ScriptRef, TextFile } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, offerUndo, queryClient, refresh, showError, useBots, useMedia, type LorePanel } from '@/lib/state'
import { teamOf } from '@/lib/team'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ActionButton, Choice, Field } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { themeColour, THEMES } from './menu'
import { useDraft, type Draft } from './useDraft'
import { CopyButton } from '@/components/Morph'

/** Un texte JSON qui ne se lit pas : il reste à l'écran, et Publish attend qu'il soit réparé. */
export interface Broken { text: string; fault: JsonFault }
/** Ce que le JSON tapé devient. broken : null quand il se lit. */
export interface JsonState { broken: Broken | null; setBroken(broken: Broken | null): void }

const TITLES: Record<LorePanel, string> = { settings: 'Settings', characters: 'Characters', import: 'Import JSON', text: 'Upload text', json: 'JSON view' }
/** Panneau à droite sur ordinateur, plein écran sur téléphone (styles .side). */
function Side({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose(): void; children: ReactNode }): ReactNode {
  return (
    <Dialog open onOpenChange={(on) => { if (!on) onClose() }}>
      <DialogContent aria-describedby={undefined} className={cn('side', wide && 'is-wide')} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle className="shrink-0 border-b border-edge px-5 py-4 text-lg">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}
const Body = ({ children }: { children: ReactNode }): ReactNode => <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">{children}</div>

export function LorePanels({ draft, panel, file, json, onClose }: { draft: Draft; panel: LorePanel; file?: TextFile | null; json: JsonState; onClose(): void }): ReactNode {
  return (
    <Side title={TITLES[panel]} wide={panel === 'json'} onClose={onClose}>
      {!draft.doc ? <Body><Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" aria-label="Loading" /></Body>
        : panel === 'settings' ? <SettingsPanel draft={draft} />
        : panel === 'characters' ? <CharactersPanel draft={draft} />
        : panel === 'json' ? <JsonPanel draft={draft} json={json} />
        : <ImportPanel key={file?.name} draft={draft} kind={panel} file={file ?? null} onDone={onClose} />}
    </Side>
  )
}
/** Settings et Characters s'ouvrent par-dessus la liste, sans quitter My Lorebooks. */
export function PanelOver({ id, panel, onClose }: { id: string; panel: 'settings' | 'characters'; onClose(): void }): ReactNode {
  const draft = useDraft(id)
  useEffect(() => { if (draft.failed) onClose() }, [draft.failed, onClose])
  return <LorePanels draft={draft} panel={panel} json={{ broken: null, setBroken: () => undefined }} onClose={onClose} />
}

// ───────────── Settings ─────────────
function SettingsPanel({ draft }: { draft: Draft }): ReactNode {
  const doc = draft.doc!
  const [picking, setPicking] = useState(false)
  const set = (patch: Partial<LorebookSettings>): void => void draft.settings(patch)
  const online = doc.janitorId !== null
  return (
    <Body>
      <p className="mb-5 rounded-[14px] border border-edge-strong px-4 py-2.5 text-sm text-heading">{online ? 'Goes live immediately: these settings have no draft.' : 'Sent with your first Publish.'}</p>
      <div className="grid gap-6">
        <Field label="Name" htmlFor="ls-name"><Text id="ls-name" max={100} value={doc.title} needed={online} onSave={(title) => set({ title })} /></Field>
        <Field label="Description" htmlFor="ls-about"><Text id="ls-about" max={500} area value={doc.description} onSave={(description) => set({ description })} /></Field>
        <Field label="Theme">
          <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-2">
            {Object.keys(THEMES).map((t) => <button key={t} type="button" role="radio" aria-checked={doc.theme === t} aria-label={t} title={t} onClick={() => set({ theme: t })} className="lore-swatch" style={{ background: themeColour(t) }} />)}
          </div>
        </Field>
        <Field label="Image">
          <div className="flex items-center gap-3">
            <Cover src={doc.imageUrl} className="size-20" />
            <Button variant="secondary" aria-expanded={picking} onClick={() => setPicking(!picking)}>{doc.imageUrl ? 'Change' : 'Choose'}</Button>
            {doc.imageUrl && <Button variant="ghost" onClick={() => set({ imageUrl: '' })}>Remove</Button>}
          </div>
          {picking && <Pictures onPick={(imageUrl) => { setPicking(false); set({ imageUrl }) }} />}
        </Field>
        <Field label="Message Depth" htmlFor="ls-depth" hint="How many of the last messages are read for the keys.">
          <Choice<string> id="ls-depth" label="Message Depth" className="w-28" value={String(doc.depth)} onChange={(d) => set({ depth: Number(d) })} options={[...new Set([...Array.from({ length: 10 }, (_, i) => i + 1), doc.depth])].map((n) => [String(n), String(n)] as const)} />
        </Field>
        {online && <Cloning id={doc.id} />}
      </div>
    </Body>
  )
}
/** Une case qui s'enregistre quand je la quitte. */
function Text({ id, value, max, area, needed, onSave }: { id: string; value: string; max: number; area?: boolean; needed?: boolean; onSave(value: string): void }): ReactNode {
  const [text, setText] = useState(value)
  const [from, setFrom] = useState(value)
  // Undo, ou une réponse de Janitor : la case suit.
  if (from !== value) { setFrom(value); setText(value) }
  const props = {
    id, value: text, maxLength: Math.max(max, value.length),
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: () => { if (needed && !text.trim()) setText(value); else if (text !== value) onSave(text) }
  }
  // Fermer le panneau au clavier ne quitte pas la case : elle s'enregistre quand même.
  const last = useRef({ text, value, needed, onSave })
  useEffect(() => { last.current = { text, value, needed, onSave } })
  useEffect(() => () => { const l = last.current; if (l.text !== l.value && !(l.needed && !l.text.trim())) l.onSave(l.text) }, [])
  return <>{area ? <Textarea rows={3} {...props} /> : <Input {...props} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />}<p className="mt-1 text-right text-xs text-faint tabular-nums">{text.length}/{max}</p></>
}
export function Cover({ src, className }: { src: string; className?: string }): ReactNode {
  const [bad, setBad] = useState('')
  return src.startsWith('http') && bad !== src
    ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(src)} className={cn('shrink-0 rounded-[12px] bg-well object-cover', className)} />
    : <span className={cn('grid shrink-0 place-items-center rounded-[12px] bg-well text-faint', className)}><BookMarked className="size-5" /></span>
}
function Pictures({ onPick }: { onPick(url: string): void }): ReactNode {
  const media = useMedia()
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(60)
  const q = search.trim().toLowerCase()
  const files = (media.data ?? []).flatMap((f) => f.files.map((x) => ({ url: x.url, name: `${f.name} ${x.name}` }))).filter((f) => !q || f.name.toLowerCase().includes(q))
  return (
    <div className="mt-3 rounded-[18px] border border-edge p-3">
      <Input type="search" aria-label="Search the Media Library" placeholder="Search the Media Library" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="mt-3 grid max-h-72 grid-cols-4 gap-2 overflow-y-auto">
        {files.slice(0, shown).map((f) => <button key={f.url} type="button" aria-label={`Use ${f.name}`} title={f.name} onClick={() => onPick(f.url)} className="aspect-square overflow-hidden rounded-[10px] border border-edge hover:border-heading"><img src={f.url} alt="" loading="lazy" decoding="async" className="size-full object-cover" /></button>)}
      </div>
      {files.length > shown && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShown(shown + 60)}>Show more</Button>}
      {files.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{media.isSuccess ? 'No image in your Media Library.' : 'Reading your Media Library…'}</p>}
    </div>
  )
}
/** Le seul réglage qui demande : une copie déjà faite ne se reprend pas. */
function Cloning({ id }: { id: string }): ReactNode {
  const known = useQuery({ queryKey: ['lorebookCloning', id], queryFn: () => api.lorebooks.cloning(id), staleTime: 0 })
  const [asking, setAsking] = useState(false)
  const send = async (on: boolean): Promise<void> => {
    setAsking(false)
    const before = known.data ?? null
    queryClient.setQueryData(['lorebookCloning', id], on)
    if ((await attempt(() => api.lorebooks.setCloning(id, on).then(() => true))) === undefined) queryClient.setQueryData(['lorebookCloning', id], before)
  }
  const unknown = known.isError || known.data === null
  return (
    <div>
      <div className="flex min-h-9 items-center justify-between gap-4">
        <span className="text-sm font-medium">Allow cloning</span>
        <Switch aria-label="Allow cloning" checked={known.data === true || asking} disabled={known.isPending || unknown} onCheckedChange={(on) => { if (on) setAsking(true); else { setAsking(false); if (known.data) void send(false) } }} />
      </div>
      <p className="text-sm text-muted-foreground">{unknown ? 'Janitor didn’t say how this is set. Change it on the Script page.' : 'Other creators can copy this lorebook to their account.'}</p>
      {asking && (
        <div role="alert" ref={(box) => box?.scrollIntoView({ block: 'nearest' })} className="mt-3 rounded-[14px] border border-edge-strong p-4">
          <p className="text-sm text-heading">Let others copy it? You can switch this off later, but copies already made can’t be taken back.</p>
          <div className="mt-3 flex gap-2"><ActionButton size="sm" action={() => send(true)}>Allow cloning</ActionButton><Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button></div>
        </div>
      )}
    </div>
  )
}

// ───────────── Characters ─────────────
const MOST = 64
function CharactersPanel({ draft }: { draft: Draft }): ReactNode {
  const doc = draft.doc!
  const online = doc.janitorId !== null
  const bots = (useBots().data ?? []).filter((b) => b.janitorId)
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const waiting = useRef<{ timer: number; list: string[]; before: string[] } | null>(null)
  const latest = useRef(draft)
  useEffect(() => { latest.current = draft })
  /** Envoie la liste telle qu'elle est cochée. Un refus la remet comme sur Janitor. */
  const send = async (): Promise<boolean> => {
    const job = waiting.current
    if (!job) return true
    waiting.current = null
    window.clearTimeout(job.timer)
    setSending(true)
    try {
      await api.lorebooks.characters(doc.id, job.list)
      refresh('lorebooks')
      return true
    } catch (error) {
      showError(error)
      if (!waiting.current) latest.current.setCharacters(job.before)
      return false
    } finally {
      setSending(false)
    }
  }
  const sendRef = useRef(send)
  useEffect(() => { sendRef.current = send })
  useEffect(() => () => void sendRef.current(), [])
  const toggle = (uuid: string, on: boolean): void => {
    const list = on ? [...doc.characters, uuid] : doc.characters.filter((c) => c !== uuid)
    const before = waiting.current?.before ?? doc.characters
    window.clearTimeout(waiting.current?.timer)
    waiting.current = { list, before, timer: window.setTimeout(() => void send(), 700) }
    draft.setCharacters(list)
    if (!on && open === uuid) setOpen(null)
  }
  // L'ordre d'ouverture ne bouge pas pendant que je coche.
  const [first] = useState(() => new Set(doc.characters))
  const q = search.trim().toLowerCase()
  const rows = bots.filter((b) => !q || `${b.title} ${b.chatName}`.toLowerCase().includes(q)).sort((a, b) => Number(first.has(b.janitorId!)) - Number(first.has(a.janitorId!)))
  const others = doc.characters.filter((c) => !bots.some((b) => b.janitorId === c)).length
  return (
    <>
      <div className="shrink-0 border-b border-edge px-5 py-3">
        <Input type="search" aria-label="Search my characters" placeholder="Search my characters" value={search} onChange={(e) => setSearch(e.target.value)} />
        <p role="status" className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">{sending && <Loader2 className="size-3.5 animate-spin" />}{doc.characters.length} linked{others > 0 && `, including ${others} not in your list here`}. {online ? 'Goes live immediately.' : 'Sent with your first Publish.'}</p>
      </div>
      <Body>
        <ul className="grid gap-1">
          {rows.map((b) => {
            const uuid = b.janitorId!
            const on = doc.characters.includes(uuid)
            const name = b.title || b.chatName || 'Untitled'
            return (
              <li key={uuid} className="rounded-[14px] hover:bg-hover">
                <div className="flex items-center gap-3 px-2">
                  <label className="flex min-h-13 min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <Checkbox checked={on} disabled={!on && doc.characters.length >= MOST} onCheckedChange={(v) => toggle(uuid, v === true)} aria-label={name} />
                    {b.avatarImage ?? b.avatarUrl ? <img src={(b.avatarImage ?? b.avatarUrl)!} alt="" loading="lazy" className="size-9 shrink-0 rounded-[10px] object-cover object-top" /> : <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-well font-bold text-faint">{name.charAt(0)}</span>}
                    <span className="truncate text-sm font-medium text-heading">{name}</span>
                  </label>
                  {on && online && <Button size="sm" variant="ghost" className="text-muted-foreground" aria-expanded={open === uuid} aria-label={`Order of the lorebooks of ${name}`} onClick={() => void (async () => { if (open === uuid) return setOpen(null); if (await send()) setOpen(uuid) })()}>Order<ChevronDown className={cn('transition-transform', open === uuid && 'rotate-180')} /></Button>}
                </div>
                {open === uuid && <Order characterId={uuid} />}
              </li>
            )
          })}
        </ul>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{bots.length ? 'No character matches.' : 'Your characters on Janitor show up here once the app has read them.'}</p>}
        {doc.characters.length >= MOST && <p className="mt-3 text-sm text-link">Janitor links {MOST} characters at most.</p>}
      </Body>
    </>
  )
}
function Order({ characterId }: { characterId: string }): ReactNode {
  const key = ['lorebookOrder', characterId]
  const list = useQuery({ queryKey: key, queryFn: () => api.lorebooks.order(characterId), staleTime: 0 })
  const put = async (next: ScriptRef[], before: ScriptRef[], undo = false): Promise<void> => {
    queryClient.setQueryData(key, next)
    const done = await attempt(() => api.lorebooks.setOrder(characterId, next.map((s) => s.id)).then(() => true))
    if (!done) queryClient.setQueryData(key, before)
    else if (!undo) offerUndo('Order changed on Janitor.', () => put(before, next, true))
  }
  if (!list.data) return <p className="px-3 pb-3 text-sm text-muted-foreground">{list.isError ? list.error.message : 'Reading the order…'}</p>
  const rows = list.data
  const move = (at: number, by: number): void => {
    const next = rows.toSpliced(at, 1).toSpliced(at + by, 0, rows[at]!)
    void put(next, rows)
  }
  return (
    <ol className="grid gap-1 px-2 pb-2">
      {rows.map((s, i) => (
        <li key={s.id} className="flex items-center gap-1 rounded-[10px] bg-tint/5 pr-1 pl-3 text-sm">
          <span className="w-5 text-faint tabular-nums">{i + 1}</span><span className="min-w-0 flex-1 truncate text-heading">{s.name || 'Untitled'}</span>
          <Button variant="ghost" size="icon-sm" disabled={i === 0} aria-label={`Move ${s.name} up`} onClick={() => move(i, -1)}><ArrowUp /></Button>
          <Button variant="ghost" size="icon-sm" disabled={i === rows.length - 1} aria-label={`Move ${s.name} down`} onClick={() => move(i, 1)}><ArrowDown /></Button>
        </li>
      ))}
      {rows.length === 0 && <li className="px-1 text-sm text-muted-foreground">Janitor lists no lorebook for this character yet.</li>}
    </ol>
  )
}

// ───────────── Import ─────────────
/** Un fichier déposé ou choisi, sans l'interpréter. */
export async function readFile(file: File): Promise<TextFile> {
  if (file.size > 10 * 1024 * 1024) throw new Error('This file is over 10 MB.')
  return { name: file.name, text: (await file.text()).replace(/^\uFEFF/, '') }
}
function read(file: TextFile): { found: Import } | { error: string; line?: string } {
  try {
    return { found: /\.(txt|md|markdown)$/i.test(file.name) ? readText(file.text, file.name, newId) : readJson(file.text, newId) }
  } catch (error) {
    return { error: error instanceof SyntaxError ? 'This file isn’t valid JSON.' : error instanceof Error ? error.message : String(error) }
  }
}
function ImportPanel({ draft, kind, file, onDone }: { draft: Draft; kind: 'import' | 'text'; file: TextFile | null; onDone(): void }): ReactNode {
  const [picked, setPicked] = useState<{ file: TextFile; result: ReturnType<typeof read> } | null>(() => file && { file, result: read(file) })
  const [fault, setFault] = useState<JsonFault | null>(null)
  const take = (next: TextFile): void => {
    setFault(null)
    setPicked({ file: next, result: read(next) })
  }
  const choose = async (): Promise<void> => {
    const next = await attempt(() => api.lorebooks.pick(kind === 'text' ? 'text' : 'json'))
    if (next) take(next)
  }
  // Le menu a déjà dit quoi faire : la fenêtre de choix s'ouvre toute seule.
  const asked = useRef(false)
  const start = useRef(choose)
  useEffect(() => { if (!asked.current && !file) { asked.current = true; void start.current() } }, [file])
  const result = picked?.result
  const found = result && 'found' in result ? result.found : null
  const failed = result && 'error' in result && picked ? picked.file.text : null
  useEffect(() => {
    if (failed === null || kind === 'text') return
    let on = true
    void api.lorebooks.check(failed).then((f) => { if (on) setFault(f) }, () => undefined)
    return () => { on = false }
  }, [failed, kind])
  const add = async (): Promise<void> => {
    if (!found) return
    const doc = draft.now()!
    const before = doc.entries
    draft.edit((entries) => append(entries, found.entries, newId))
    const after = draft.now()!.entries
    if (teamOf(doc.id)?.role !== 'friend' && !doc.title.trim() && found.title) await draft.settings({ title: found.title.slice(0, 100), ...(doc.description ? {} : { description: found.description.slice(0, 500) }) })
    offerUndo(`${found.entries.length} ${found.entries.length === 1 ? 'entry' : 'entries'} added.`, () => draft.undo(before, after))
    onDone()
  }
  const [over, setOver] = useState(false)
  return (
    <>
      <Body>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void attempt(() => readFile(f)).then((t) => t && take(t)) }}
          className={cn('rounded-[18px] border border-dashed border-edge-strong px-5 py-6 text-center', over && 'border-heading bg-hover')}>
          {picked && <p className="mb-3 truncate text-sm font-semibold text-heading">{picked.file.name}</p>}
          <ActionButton variant="secondary" action={choose}><FileInput />{picked ? 'Choose another file' : 'Choose a file'}</ActionButton>
          <p className="mt-3 text-sm text-muted-foreground">{kind === 'text' ? 'A .txt or .md file. Each Markdown heading makes an entry; a “Keys: …” line gives its keys.' : 'A lorebook from Janitor, SillyTavern or Chub.'}</p>
        </div>
        {result && 'error' in result && <p role="alert" className="mt-4 text-sm text-link">{result.error}{fault && !fault.message.startsWith('Expected a list') && ` Line ${fault.line}: ${fault.message}.`}</p>}
        {found && (
          <>
            <p className="mt-5 mb-2 text-sm text-muted-foreground">{formatNumber(found.entries.length)} {found.entries.length === 1 ? 'entry' : 'entries'} to add, below yours. Yours stay as they are.{found.converted && kind !== 'text' && ' Converted to Janitor’s format.'}</p>
            <ul className="grid gap-1.5">
              {found.entries.slice(0, 200).map((e) => <Preview key={e.id} entry={e} />)}
              {found.entries.length > 200 && <li className="px-1 text-sm text-faint">And {formatNumber(found.entries.length - 200)} more.</li>}
            </ul>
          </>
        )}
      </Body>
      {found && <div className="flex shrink-0 justify-end border-t border-edge px-5 py-3"><ActionButton action={add}>Add {formatNumber(found.entries.length)} {found.entries.length === 1 ? 'entry' : 'entries'}</ActionButton></div>}
    </>
  )
}
function Preview({ entry }: { entry: LoreEntry }): ReactNode {
  const v = view(entry)
  return (
    <li className="rounded-[12px] bg-tint/5 px-3 py-2">
      <p className="truncate text-sm font-semibold text-heading">{v.label}{!v.on && <span className="font-normal text-faint"> (inactive)</span>}</p>
      <p className="truncate text-xs text-faint">{v.always ? 'Always on' : v.keys.join(', ') || entryNote(entry)}</p>
      <p className="line-clamp-2 text-sm text-muted-foreground">{v.content}</p>
    </li>
  )
}

// ───────────── JSON ─────────────
const LINE = 20
const asJson = (entries: LoreEntry[]): string => JSON.stringify(entries, null, 2)
function JsonPanel({ draft, json }: { draft: Draft; json: JsonState }): ReactNode {
  const [text, setText] = useState(() => json.broken?.text ?? asJson(draft.now()!.entries))
  const [before] = useState(() => draft.now()!.entries)
  const area = useRef<HTMLTextAreaElement>(null)
  const gutter = useRef<HTMLPreElement>(null)
  const fault = json.broken?.fault ?? null
  const lines = text.split('\n').length
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines])
  const latest = useRef({ text, draft, json, applied: text })
  useEffect(() => { Object.assign(latest.current, { text, draft, json }) })
  /** Un texte qui se lit devient le brouillon ; sinon Rust dit à quelle ligne il casse. */
  const apply = useRef(async (): Promise<void> => {
    const now = latest.current
    if (now.text === now.applied) return
    const typed = (now.applied = now.text)
    const entries = parseEntries(typed, newId)
    if (entries) {
      now.json.setBroken(null)
      now.draft.edit(() => entries)
      return
    }
    const found = await api.lorebooks.check(typed).catch(() => null)
    if (now.applied === typed) now.json.setBroken({ text: typed, fault: found ?? { line: 1, column: 1, message: 'This isn’t a list of entries' } })
  })
  useEffect(() => {
    const timer = window.setTimeout(() => void apply.current(), 300)
    return () => window.clearTimeout(timer)
  }, [text])
  useEffect(() => {
    const [run, now] = [apply.current, latest.current]
    return () => {
      void run()
      const after = now.draft.now()?.entries ?? before
      if (!sameEntries(after, before)) offerUndo('JSON applied to your draft.', () => { now.json.setBroken(null); now.draft.undo(before, after) })
    }
  }, [before])
  const show = (): void => {
    const at = area.current
    if (!at || !fault) return
    const start = text.split('\n').slice(0, fault.line - 1).reduce((n, l) => n + l.length + 1, 0)
    at.focus()
    at.setSelectionRange(start + Math.max(0, fault.column - 1), start + Math.max(0, fault.column - 1))
    at.scrollTop = Math.max(0, (fault.line - 4) * LINE)
    at.scrollLeft = 0
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 py-3">
        <p role="status" className={cn('mr-auto min-w-0 text-sm', fault ? 'text-link' : 'text-muted-foreground')}>{fault ? <button type="button" className="text-left underline-offset-4 hover:underline" onClick={show}>Line {fault.line}: {fault.message}. Publish waits for it.</button> : 'Exactly what Janitor stores. Changes go to your draft.'}</p>
        {fault && <Button size="sm" variant="ghost" onClick={() => { const good = asJson(draft.now()!.entries); latest.current.applied = good; setText(good); json.setBroken(null) }}>Discard</Button>}
        <CopyButton size="sm" className="px-2.5" variant="secondary" text={text}>Copy</CopyButton>
        <ActionButton size="sm" variant="secondary" disabled={fault !== null} action={async () => { await apply.current(); if (await draft.flush()) await attempt(() => api.lorebooks.export(draft.id), (path) => `Saved: ${path}`) }}><Download />Download</ActionButton>
      </div>
      <div className="lore-json" style={{ lineHeight: `${LINE}px` }}>
        <pre ref={gutter} aria-hidden>{numbers}{fault && <i style={{ top: (fault.line - 1) * LINE }} />}</pre>
        <textarea ref={area} aria-label="Entries as JSON" aria-invalid={fault !== null} spellCheck={false} wrap="off" value={text} onChange={(e) => setText(e.target.value)} onScroll={(e) => { gutter.current!.scrollTop = e.currentTarget.scrollTop }} />
      </div>
    </div>
  )
}
