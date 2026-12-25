import { memo, startTransition, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Copy, ImagePlus, MessageCircle, Plus, Trash2, Wrench, X } from 'lucide-react'
import { toast } from 'sonner'
import { calm } from '@/lib/screen'
import { newId } from '@rules/id'
import { SECTION_KEYS, type BotImage, type FirstMessage, type PersonalitySections, type SectionKey } from '@shared/types'
import { parseTrack } from '@rules/music'
import { composePersonality, lintSheet, SECTION_SPECS, splitPersonality } from '@rules/sheet'
import { api, onEvent } from '@/platform/api'
import { attempt, BOT_TOOLS, copyText, go, goBack, offerUndo, patchSettings, refresh, restoreVersion, sendWrite, switchTeam, useBot, useBotPart, useBots, useEditor, useImages, useLorebooks, useSettings, useUi, type BotTool } from '@/lib/state'
import { formatDateTime, formatNumber, plainText } from '@/lib/format'
import { startChat, useConnected } from '@/lib/browse'
import { useTokens } from '@/lib/tokens'
import { useTeam } from '@/lib/team'
import { cn } from '@/lib/utils'
import { ActionButton, AddChoice, Choice } from '@/components/common'
import { PhoneHead } from '@/components/PhoneHead'
import { Sheet, SheetField, SheetItem } from '@/components/Sheet'
import { useSmall } from '@/lib/screen'
import { BotCard } from '@/components/BotCard'
import { MusicPlayer } from '@/components/MusicPlayer'
import { Comments } from '@/components/Comments'
import { TextField } from './TextField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { BioField } from './Bio'
import { localUrl, thumb } from '@/platform'
import { BotStats } from './BotStats'
import { Export, Planning } from './Export'
import { Images } from './Images'
import { TagNumbers, TagPicker } from './TagPicker'
import { Together } from '@/components/Together'
import { TOOL_LABEL } from './tools'

function Block({ id, title, required, children }: { id?: string; title: string; required?: boolean; children: ReactNode }): ReactNode {
  return (
    <section id={id}>
      <h2 className="mb-2 text-sm font-medium text-white">{title}{required && <span className="text-link"> *</span>}</h2>
      {children}
    </section>
  )
}

/** L'image du bot : celle de Janitor, ou une nouvelle choisie sur l'ordinateur. */
function BotImageField({ avatars, current }: { avatars: BotImage[]; current: string | null }): ReactNode {
  const bot = useBot()
  const pick = (image: BotImage): Promise<unknown> => attempt(async () => {
    await api.images.update(image.id, { chosen: true, qcStatus: 'ok' })
    refresh('images', 'bots')
  })
  const add = async (): Promise<void> => {
    const known = new Set(avatars.map((i) => i.id))
    if (!(await attempt(() => api.images.import(bot.id, 'avatar')))) return
    // La dernière image ajoutée devient l'avatar, comme sur le formulaire de Janitor.
    const added = (await attempt(() => api.images.list(bot.id)))?.filter((i) => i.slot === 'avatar' && !known.has(i.id)).at(-1)
    if (added) await pick(added)
  }
  return (
    <Block id="bot-image" title="Bot image" required>
      <div className="flex gap-4">
        <div className="h-44 w-36 shrink-0 small:h-32 small:w-26 overflow-hidden rounded-[16px] bg-well">
          {current ? <img src={current} alt="Bot avatar" className="size-full object-cover" /> : <span className="grid size-full place-items-center px-3 text-center text-sm text-faint">No image yet</span>}
        </div>
        <div className="min-w-0 flex-1">
          <ActionButton variant="secondary" action={add}><ImagePlus />{current ? 'Change the image' : 'Choose an image'}</ActionButton>
          <p className="mt-2 text-sm text-muted-foreground">Keep it SFW: Janitor checks it even on Limitless bots.</p>
          {avatars.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Imported avatars">
              {avatars.map((i) => <button key={i.id} type="button" aria-pressed={i.chosen} aria-label={`Use ${i.file}`} onClick={() => void pick(i)} className={cn('h-16 w-13 shrink-0 overflow-hidden rounded-[10px]', i.chosen ? 'ring-2 ring-primary' : 'opacity-60 hover:opacity-100')}><img src={thumb(i.src, 160)} alt="" className="size-full object-cover" /></button>)}
            </div>
          )}
        </div>
      </div>
    </Block>
  )
}

const Rating = memo(function Rating(): ReactNode {
  const { nsfw } = useBotPart((b) => ({ nsfw: b.nsfw }))
  const patch = useEditor((s) => s.patch)
  const option = (value: boolean, title: string, sub: string): ReactNode => (
    <button type="button" role="radio" aria-checked={nsfw === value} onClick={() => patch({ nsfw: value })}
      className={cn('flex flex-1 items-center gap-3 rounded-[18px] border px-4 py-3 text-left', nsfw === value ? 'border-primary bg-primary/10' : 'glass-2 hover:border-edge-strong')}>
      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border-2', nsfw === value ? 'border-primary' : 'border-edge-strong')}>{nsfw === value && <span className="size-2.5 rounded-full bg-primary" />}</span>
      <span><span className="block font-semibold text-white">{title}</span><span className="text-sm text-faint">{sub}</span></span>
    </button>
  )
  return (
    <Block title="Content rating">
      <div role="radiogroup" aria-label="Content rating" className="flex gap-3 max-[900px]:flex-col">
        {option(false, 'Limited', 'SFW')}
        {option(true, 'Limitless', 'NSFW allowed')}
      </div>
    </Block>
  )
})

/** Un seul grand champ, comme sur Janitor, ou des sections toutes ouvertes. */
const Personality = memo(function Personality(): ReactNode {
  const bot = useBotPart((b) => ({ id: b.id, chatName: b.chatName, title: b.title, personalityRaw: b.personalityRaw, sections: b.sections }))
  const patch = useEditor((s) => s.patch)
  const single = bot.personalityRaw !== null
  const change = (mode: 'text' | 'sections'): void => {
    const before: { personalityRaw: string | null; sections: PersonalitySections } = { personalityRaw: bot.personalityRaw, sections: bot.sections }
    if (mode === 'text') patch({ personalityRaw: composePersonality(bot) })
    else patch({ ...(bot.personalityRaw?.trim() ? { sections: splitPersonality(bot.personalityRaw) } : {}), personalityRaw: null })
    if (bot.personalityRaw?.trim() || !single) offerUndo(mode === 'text' ? 'Sections joined into one text.' : 'Text split into sections.', () => { if (useEditor.getState().bot?.id === bot.id) useEditor.getState().patch(before) })
  }
  const text = single ? '' : composePersonality(bot)
  const tokens = useTokens(text)
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        {!single && <><h2 className="text-sm font-medium text-white">Personality <span className="text-link">*</span></h2>
          <span className="text-xs text-muted-foreground tabular-nums">{tokens === null ? '…' : formatNumber(tokens)} tokens</span>
          <Button variant="ghost" size="icon-sm" aria-label="Copy the personality" onClick={() => void copyText(text)}><Copy /></Button></>}
        <Choice label="Write the personality in" className="ml-auto" value={single ? 'text' : 'sections'} onChange={change} options={[['text', 'One text'], ['sections', 'Sections']]} />
      </div>
      {single
        ? <TextField id="personality" label="Personality" required rows={14} value={bot.personalityRaw ?? ''} onChange={(personalityRaw) => patch({ personalityRaw })}
            placeholder="Who the character is: looks, temper, habits, story, how they talk." footer={<p className="mt-1.5 text-sm text-muted-foreground">“All characters are 18+” is added as the last line.</p>} />
        : (
          <div className="glass-2 grid gap-5 rounded-[18px] p-4">
            {SECTION_KEYS.map((key: SectionKey) => {
              const spec = SECTION_SPECS[key]
              const value = bot.sections[key]
              return <TextField key={key} id={`section-${key}`} label={spec.label} value={value} rows={Math.min(14, Math.max(2, value.split('\n').length + 1))} placeholder={spec.placeholder} onChange={(v) => patch({ sections: { ...bot.sections, [key]: v } })} />
            })}
          </div>
        )}
    </div>
  )
})

const store = (list: FirstMessage[]): void => useEditor.getState().setMessages(list.map((m, position) => ({ ...m, position, isSelected: position === 0 })))
/** Tous les messages l'un sous l'autre. Le premier est celui qui s'ouvre par défaut. */
const Messages = memo(function Messages(): ReactNode {
  const bot = useBotPart((b) => ({ id: b.id }))
  const messages = useEditor((s) => s.messages)
  const edit = (id: string, change: Partial<FirstMessage>): void => useEditor.getState().setMessages(messages.map((m) => (m.id === id ? { ...m, ...change } : m)))
  const move = (at: number, by: number): void => {
    const next = [...messages]
    const [item] = next.splice(at, 1)
    next.splice(at + by, 0, item!)
    store(next)
  }
  return (
    <Block id="messages" title="Initial messages" required>
      <ol className="grid gap-6">
        {messages.map((m, i) => (
          <li key={m.id}>
            <div className="mb-1 flex items-center gap-1">
              <span className="text-sm text-muted-foreground">{i === 0 ? 'Opens by default' : ''}</span>
              {messages.length > 1 && (
                <span className="ml-auto flex">
                  <Button variant="ghost" size="icon-xs" aria-label={`Move message ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon-xs" aria-label={`Move message ${i + 1} later`} disabled={i === messages.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button variant="ghost" size="icon-xs" aria-label={`Delete message ${i + 1}`} onClick={() => {
                    store(messages.filter((x) => x.id !== m.id))
                    offerUndo(`Message ${i + 1} deleted.`, () => { if (useEditor.getState().bot?.id === bot.id) store(useEditor.getState().messages.toSpliced(i, 0, m)) })
                  }}><Trash2 /></Button>
                </span>
              )}
            </div>
            <TextField id={`msg-${m.id}`} label={`Message ${i + 1}`} rows={i === 0 ? 10 : 6} value={m.content} onChange={(content) => edit(m.id, { content })} placeholder={'*She looks up from the counter.*\n\n"You’re late, {{user}}."'} />
          </li>
        ))}
      </ol>
      <Button variant="secondary" size="sm" className="mt-4" onClick={() => store([...messages, { id: newId(), botId: bot.id, position: messages.length, cardTitle: '', content: '', isCustom: false, isSelected: false }])}><Plus />Add a message</Button>
    </Block>
  )
})

const Music = memo(function Music(): ReactNode {
  const bot = useBotPart((b) => ({ music: b.music, customTags: b.customTags }))
  const patch = useEditor((s) => s.patch)
  const tracks = useSettings().data?.tracks ?? []
  const bots = useBots().data ?? []
  const [pasted, setPasted] = useState('')
  // Les pistes de mes autres bots sont proposées aussi.
  const options = new Map([...tracks.map((t) => [t.id, t.name] as const), ...[bot, ...bots].filter((b) => b.music && !tracks.some((t) => t.id === b.music)).map((b) => [b.music, `Track ${b.music}`] as const)])
  const paste = (text: string): void => {
    setPasted(text)
    const track = parseTrack(text)
    if (!track) return
    setPasted('')
    patch({ music: track.id })
    if (!options.has(track.id) || options.get(track.id) === `Track ${track.id}`) void patchSettings({ tracks: [...tracks.filter((t) => t.id !== track.id), track] })
  }
  return (
    <Block title="Music">
      <div className="flex flex-wrap gap-2">
        <Choice label="Music" className="max-w-full" value={bot.music} onChange={(music) => patch({ music })} options={[['', 'No music'], ...options]} />
        <Input className="h-9 min-w-60 flex-1" aria-label="Add a SoundCloud track" placeholder="Paste a SoundCloud Embed code to add a track" value={pasted} onChange={(e) => paste(e.target.value)} />
      </div>
      {pasted.trim() && <p className="mt-1.5 text-sm text-link">No track found in this text. On SoundCloud: Share, Embed, then copy the code.</p>}
      {bot.music && <div className="mt-3 max-w-xl"><MusicPlayer track={bot.music} /></div>}
      {bot.music && !bot.customTags.includes('musicmania2') && <p className="mt-1.5 text-sm text-muted-foreground">Janitor needs the custom tag “musicmania2” for music: it is added when you save and counts as one tag.</p>}
    </Block>
  )
})

const LinkedLorebooks = memo(function LinkedLorebooks(): ReactNode {
  const bot = useBotPart((b) => ({ lorebooks: b.lorebooks, janitorId: b.janitorId }))
  const patch = useEditor((s) => s.patch)
  const all = (useLorebooks().data ?? []).filter((l) => l.janitorId)
  const linked = bot.lorebooks ?? all.filter((l) => bot.janitorId && l.characters.includes(bot.janitorId)).map((l) => l.janitorId)
  const free = all.filter((l) => !linked.includes(l.janitorId))
  return (
    <Block title="Lorebooks">
      <div className="flex flex-wrap items-center gap-2">
        {linked.map((id) => {
          const name = all.find((l) => l.janitorId === id)?.name ?? 'Unknown lorebook'
          return <span key={id} className="inline-flex h-9 items-center gap-1 rounded-full border border-edge bg-white/10 pr-1 pl-4 text-sm text-white">{name}<button type="button" className="grid size-7 place-items-center rounded-full hover:bg-hover" aria-label={`Unlink ${name}`} onClick={() => patch({ lorebooks: linked.filter((x) => x !== id) })}><X className="size-3.5" /></button></span>
        })}
        {free.length > 0 && <AddChoice label="Add a lorebook" options={free.map((l) => [l.janitorId, l.name || 'Untitled'] as const)} onPick={(id) => patch({ lorebooks: [...linked, id] })} />}
        {all.length === 0 && <p className="text-sm text-muted-foreground">None on your account yet. Published lorebooks show up here.</p>}
      </div>
    </Block>
  )
})

/** Réglages que Janitor garde sur la page du bot. */
const Settings = memo(function Settings(): ReactNode {
  const bot = useBotPart((b) => ({ allowProxy: b.allowProxy, showDefinition: b.showDefinition }))
  const patch = useEditor((s) => s.patch)
  const row = 'flex items-center gap-4 px-4 py-3'
  return (
    <Block title="Settings">
      <div className="glass-2 divide-y divide-edge rounded-[18px]">
        <label className={row}><span className="flex-1">Allow proxies<span className="block text-sm text-faint">People can chat with their own model.</span></span><Switch checked={bot.allowProxy} onCheckedChange={(allowProxy) => patch({ allowProxy })} /></label>
        <label className={row}><span className="flex-1">Show definition<span className="block text-sm text-faint">Everyone can read the personality. Also allows proxies.</span></span><Switch checked={bot.showDefinition} onCheckedChange={(showDefinition) => patch({ showDefinition })} /></label>
      </div>
    </Block>
  )
})

const VersionChoice = memo(function VersionChoice(): ReactNode {
  const bot = useBotPart((b) => ({ id: b.id }))
  const versions = useQuery({ queryKey: ['versions', bot.id], queryFn: () => api.bots.versions(bot.id) }).data ?? []
  return <AddChoice label="Version" disabled={versions.length === 0} className="max-w-56 small:w-full small:max-w-none" onPick={(id) => void restoreVersion(id)}
    options={versions.map((v) => [v.id, `${formatDateTime(v.createdAt)} · ${v.note || (v.origin === 'remote' ? 'Read from Janitor' : 'Kept here')}`] as const)} />
})

/** Les commentaires reçus par ce bot. */
function BotComments(): ReactNode {
  const { janitorId } = useBotPart((b) => ({ janitorId: b.janitorId }))
  const connected = useConnected()
  if (!janitorId) return <p className="text-muted-foreground">Comments show up once the character is on Janitor.</p>
  if (!connected) return <p className="text-muted-foreground">Sign in to read the comments.</p>
  return <Comments characterId={janitorId} ready owner />
}

const TOOLS: Record<BotTool, () => ReactNode> = { images: Images, stats: BotStats, tags: TagNumbers, comments: BotComments, export: Export, planning: Planning }
const SAVING = { idle: 'Saved here', dirty: 'Edited', saving: 'Saving…', error: 'Not saved' }
/** Champ à montrer pour chaque nom rendu par lintSheet. */
const FIELD_ID: Record<string, string> = { 'Bot Image': 'bot-image', 'Character Name': 'title', 'Initial Message': 'messages', Tags: 'tag-input', Proxy: 'settings', Scenario: 'scenario', 'Example Dialogs': 'dialogs' }
/** Champ cité par un refus de l'envoi (« Bio: … ») : endroit de la page. */
const REFUSED_ID: Record<string, string> = { Title: 'title', Bio: 'bio-field', Tags: 'tag-input', Personality: 'personality', Scenario: 'scenario', 'Example dialogs': 'dialogs' }

function jumpTo(id: string): void {
  const at = document.getElementById(id)
  if (!at) return
  at.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' })
  const field = at.matches('input, textarea, select, button') ? at : at.querySelector<HTMLElement>('iframe') ?? at.querySelector<HTMLElement>('textarea, input, button')
  field?.focus({ preventScroll: true })
}

/** La fiche, sur une seule page et dans l'ordre du formulaire de Janitor. */
export function Character({ startTool }: { startTool?: BotTool }): ReactNode {
  const bot = useBot()
  const messages = useEditor((s) => s.messages)
  const saving = useEditor((s) => s.saving)
  const patch = useEditor((s) => s.patch)
  const username = useUi((s) => s.auth.username)
  // Le bot d'un ami : j'aide à l'écrire, lui seul le publie.
  const team = useTeam(bot.id)
  const guest = team?.role === 'friend' ? team.owner || 'the owner' : ''
  const images = useImages(bot.id)
  const cached = useBots().data?.find((b) => b.id === bot.id)?.avatarImage ?? null
  const deferred = useDeferredValue(bot)
  const [tool, setTool] = useState<BotTool | 'none'>(startTool ?? 'none')
  const avatars = (images.data ?? []).filter((i) => i.slot === 'avatar')
  const chosen = avatars.find((i) => i.chosen) ?? (bot.janitorId ? undefined : avatars[0])
  const avatar = chosen?.src ?? (cached && !cached.startsWith(localUrl('bots/')) ? cached : null) ?? bot.avatarUrl
  const personality = useMemo(() => composePersonality(deferred), [deferred])
  const permanent = useTokens(personality, deferred.scenario)
  const total = useTokens(personality, deferred.scenario, messages[0]?.content ?? '', deferred.exampleDialogs)
  // Le haut de la fiche s'affiche tout de suite ; la suite, hors de l'écran, juste après.
  const [whole, setWhole] = useState(false)
  useEffect(() => startTransition(() => setWhole(true)), [])
  const online = bot.janitorId !== null
  const about = useMemo(() => plainText(deferred.bio.manualHtml ?? ''), [deferred.bio.manualHtml]) || bot.concept?.pitch || ''

  /**
   * Premier champ à compléter, dans l'ordre de la page. Seul un champ que Janitor exige arrête l'envoi :
   * le style ne bloque jamais, et l'envoi contrôle lui-même le reste sur ce qui change.
   */
  const problem = (): { id: string; text: string } | null => {
    const found = lintSheet(bot, messages, avatar !== null).filter((i) => !online || i.code !== 'age').map((i) => ({ id: i.field === 'Personality' ? (bot.personalityRaw === null ? 'section-identity' : 'personality') : FIELD_ID[i.field] ?? 'title', text: i.message }))
    const place = (id: string): number => { const at = document.getElementById(id); return at ? at.getBoundingClientRect().top : Infinity }
    return found.sort((a, b) => place(a.id) - place(b.id))[0] ?? null
  }
  const save = async (): Promise<boolean> => {
    const missing = problem()
    if (missing) {
      jumpTo(missing.id)
      toast.warning(missing.text)
      return false
    }
    return sendWrite({ kind: 'save', botId: bot.id }, (message) => {
      const label = message.split(':')[0]!
      const nth = /^Initial messages?(?: (\d+))?$/.exec(label)
      const target = nth ? messages.filter((m) => m.content.trim())[Number(nth[1] ?? 1) - 1] : undefined
      jumpTo(nth ? (target ? `msg-${target.id}` : 'messages') : label === 'Personality' && bot.personalityRaw === null ? 'section-identity' : REFUSED_ID[label] ?? 'title')
    })
  }
  const connected = useConnected()
  /** Le modèle lit la fiche chez Janitor : un bot pas encore en ligne y est d'abord créé, en privé. */
  const test = async (): Promise<void> => {
    if (bot.janitorId) {
      toast.info('You’re testing the version saved on Janitor.', { description: 'Save first to test your latest changes.' })
      return startChat(bot.janitorId)
    }
    const { id, visibility } = bot, { visits } = useUi.getState()
    if (visibility !== 'private') patch({ visibility: 'private' })
    // La page de Janitor attend mon clic : la suite vient quand elle a fini, même si je suis ailleurs dans l'app.
    let off = (): void => undefined
    const written = new Promise<boolean>((done) => { off = onEvent('written', (w) => { if (w.botId === id) done(w.ok) }) })
    const made = await save() && await written
    off()
    const uuid = made && (await attempt(() => api.bots.get(id)))?.janitorId
    if (uuid) return startChat(uuid, undefined, visits)
    if (visibility === 'private') return
    if (useEditor.getState().bot?.id === id) useEditor.getState().patch({ visibility })
    else { await attempt(() => api.bots.update(id, { visibility })); refresh('bots') }
  }
  const trial = !guest && <ActionButton variant="secondary" size="sm" disabled={!connected} title={online ? 'Chat with this character' : 'Create it on Janitor as private, then chat with it'} action={test}><MessageCircle />Test</ActionButton>
  const Tool = tool === 'none' ? null : TOOLS[tool]
  const small = useSmall()
  const [picking, setPicking] = useState(false)
  const heavy = (permanent ?? 0) > 2500
  const seen = <Choice label="Visibility" value={bot.visibility} onChange={(visibility) => patch({ visibility })} options={[['public', 'Public'], ['private', 'Private']]} />
  // Sur téléphone, un outil est une page : le retour ramène à la fiche.
  if (small && Tool) {
    return (
      <div className="h-full overflow-y-auto">
        <PhoneHead title={TOOL_LABEL[tool as BotTool]} back={goBack} />
        <section aria-label={TOOL_LABEL[tool as BotTool]} className="px-4 pb-6"><Tool /></section>
      </div>
    )
  }
  return (
    <div className="relative flex h-full flex-col">
      {small && (
        <PhoneHead title={online ? 'Edit character' : 'Create Character'} back={goBack}
          extra={<Button variant="ghost" size="icon" aria-label="Tools" aria-haspopup="dialog" onClick={() => setPicking(true)}><Wrench /></Button>}
          main={!guest && <ActionButton action={save}>{online ? 'Save' : 'Publish'}</ActionButton>} />
      )}
      <Sheet heading open={picking} onClose={() => setPicking(false)} title="Tools">
        {BOT_TOOLS.map((t) => <SheetItem key={t} onClick={() => { setPicking(false); go({ name: 'bot', id: bot.id, tool: t }) }}>{TOOL_LABEL[t]}</SheetItem>)}
        <div className="mt-2"><SheetField label="Bring back a version"><VersionChoice /></SheetField></div>
      </Sheet>
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pt-7 pb-28 max-[900px]:px-4 max-[900px]:pb-40 small:pt-1 small:pb-8">
        <div className="mx-auto grid max-w-[1060px] grid-cols-[minmax(0,1fr)_230px] gap-10 max-[1100px]:gap-6 max-[899px]:block">
          <div className="grid min-w-0 gap-8 small:gap-6">
            {small ? <div className="flex min-w-0 flex-wrap items-center gap-2">
              <p className="mr-auto text-sm text-muted-foreground tabular-nums"><b className="text-white">{permanent === null ? '…' : formatNumber(permanent)}</b> tokens{heavy && <span className="text-link">, over 2,500</span>}<span role="status" className={cn('block', saving === 'error' ? 'text-link' : 'text-faint')}>{SAVING[saving]}</span></p>
              {guest ? <span className="text-sm text-muted-foreground">Only @{guest} can publish</span> : seen}
              {trial}
              <Together kind="bot" id={bot.id} around={switchTeam} follow />
            </div> : <header>
              <h1 className="page-title text-[40px]">{online ? 'Edit character' : 'Create Character'}</h1>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Choice label="Tools" showLabel value={tool} onChange={setTool} options={[['none', 'None'], ...BOT_TOOLS.map((t) => [t, TOOL_LABEL[t]] as const)]} />
                <VersionChoice />
                {trial}
                <Together kind="bot" id={bot.id} around={switchTeam} follow />
              </div>
            </header>}
            {Tool && <section aria-label={TOOL_LABEL[tool as BotTool]}><Tool /></section>}
            <BotImageField avatars={avatars} current={avatar} />
            <TextField id="title" label="Title" required single value={bot.title} onChange={(title) => patch({ title })} placeholder="The name on the card" />
            <TextField id="chatName" label="Chat name" optional single value={bot.chatName} onChange={(chatName) => patch({ chatName })} placeholder="The name used in the chat, if it’s different" />
            <TagPicker />
            <div id="bio-field"><BioField /></div>
            <Rating />
            {whole && <>
            <div className="border-t border-edge pt-7">
              <h2 className="text-2xl font-semibold text-white">Definition</h2>
              <p className="mt-1 text-sm text-muted-foreground">What the model reads to play the character.</p>
            </div>
            <Personality />
            <TextField id="scenario" label="Scenario" optional rows={4} value={bot.scenario} onChange={(scenario) => patch({ scenario })} placeholder="Where they are and what’s going on" />
            <Messages />
            <TextField id="dialogs" label="Example dialogs" optional rows={4} value={bot.exampleDialogs} onChange={(exampleDialogs) => patch({ exampleDialogs })} placeholder={'{{char}}: "…"'} />
            <Music />
            {!guest && <LinkedLorebooks />}
            <div id="settings"><Settings /></div>
            </>}
          </div>
          <aside aria-label="Preview" className="max-[899px]:hidden">
            <div className="sticky top-0">
              <p className="mb-2 text-sm font-medium text-muted-foreground">Preview</p>
              <BotCard title={bot.title} image={avatar} tokens={permanent} chats={bot.chats} messages={bot.messageCount} badge={guest ? null : bot.visibility === 'public' ? 'PUBLIC' : 'PRIVATE'} description={about} tags={[...bot.tags, ...bot.customTags]} music={bot.music} creator={guest || username || undefined} />
            </div>
          </aside>
        </div>
      </div>
      {!small && <footer className="glass-3 absolute right-6 bottom-5 flex items-center justify-end gap-3 rounded-[24px] py-2.5 pr-2.5 pl-5 max-[899px]:right-3 max-[899px]:left-3">
        <p className="text-sm text-muted-foreground tabular-nums"><b className="text-white">{permanent === null ? '…' : formatNumber(permanent)}</b> tokens{heavy && <span className="text-link">, over 2,500</span>}<span className="text-faint max-[899px]:hidden" title="With the first message and the example dialogs"> · {total === null ? '…' : formatNumber(total)} in total</span></p>
        <span role="status" className={cn('text-sm', saving === 'error' ? 'text-link' : 'text-faint')}>{SAVING[saving]}</span>
        {guest ? <span className="pr-3 text-sm text-muted-foreground">Only @{guest} can publish</span> : <>
        {seen}
        <ActionButton size="lg" action={save}>{online ? 'Save' : 'Publish'}</ActionButton>
        </>}
      </footer>}
    </div>
  )
}
