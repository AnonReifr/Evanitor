import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Bell, ChevronRight, Cloud, Cpu, DatabaseBackup, Heart, Image, Info, LogOut, MessageCircle, Palette, ScrollText, Search, SlidersHorizontal, Trash2, Upload, UserRound, Wrench, type LucideIcon } from 'lucide-react'
import type { Settings, StudioSite } from '@shared/types'
import { SITES } from '@rules/create'
import { DEFAULT_NEGATIVE, SLOT_SPECS } from '@rules/images'
import { SLOTS } from '@shared/types'
import { api } from '@/platform/api'
import { attempt, copyText, go, goBack, installUpdate, patchSettings, queryClient, refresh, removeLater, useHidden, useSettings, useUi, useUpdate } from '@/lib/state'
import { byPage, heard, HERE, useFlows, useLiveState } from '@/features/images/store'
import { MOBILE, WINDOWS } from '@/platform'
import { ActionButton, Page, SettingGroup, SettingRow, SettingSwitch } from '@/components/common'
import { Credentials, GoogleHint } from '@/components/Credentials'
import { dayOf } from '@/lib/format'
import { RichText } from '@/components/RichText'
import { useSmall } from '@/lib/screen'
import { ChatSettingsPanel, type ChatSection } from './ChatSettings'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/** Champ lié à un paramètre, enregistré quand on le quitte. */
function Bound({ settings, name, label, hint, rows, placeholder }: { settings: Settings; name: keyof Settings; label: string; hint?: ReactNode; rows?: number; placeholder?: string }): ReactNode {
  const stored = String(settings[name] ?? '')
  const [value, setValue] = useState(stored)
  useEffect(() => { setValue(stored) }, [stored])
  const props = {
    id: `set-${name}`, value, placeholder,
    onChange: (e: { target: { value: string } }) => setValue(e.target.value),
    onBlur: () => {
      if (value !== stored) void patchSettings({ [name]: value })
    }
  }
  return <SettingRow stack={Boolean(rows)} label={label} htmlFor={props.id} hint={hint}>{rows ? <Textarea rows={rows} {...props} className="font-mono text-[13px]" /> : <Input {...props} />}</SettingRow>
}

function Account({ settings }: { settings: Settings }): ReactNode {
  const auth = useUi((s) => s.auth)
  const connected = auth.status === 'connected'
  return (
    <>
      <SettingGroup>
        <SettingRow label="Janitor session" hint={connected ? `Signed in${auth.username ? ` as ${auth.username}` : ''}.` : 'You’re not signed in.'}>
          <div className="sm:text-right">{connected ? <ActionButton size="sm" variant="secondary" action={() => attempt(() => api.auth.logout(), 'Signed out.')}><LogOut />Log out</ActionButton> : <ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>}</div>
        </SettingRow>
        {!connected && MOBILE && <div className="pb-4"><GoogleHint /></div>}
        <Bound settings={settings} name="manualUsername" label="Display name" hint="Used until your profile has been read." />
      </SettingGroup>
      <SettingGroup title="Saved sign-in"><div className="py-4"><Credentials /></div></SettingGroup>
      <details className="group">
        <summary className="cursor-pointer px-1 text-sm text-muted-foreground hover:text-white">Page addresses, only if Janitor moves its pages</summary>
        <div className="mt-3"><SettingGroup hint={<>{'{param}'} becomes the UUID or the tag.</>}>
          {(Object.entries({ home: 'Home', login: 'Sign in', myCharacters: 'My Characters', create: 'Create character', media: 'Media Library', bot: 'Bot page', search: 'Tag search', lorebooks: 'Scripts & Lorebooks' }) as [keyof Settings['pages'], string][]).map(([key, label]) => (
            <PageUrl key={key} settings={settings} name={key} label={label} />
          ))}
        </SettingGroup></div>
      </details>
    </>
  )
}
function PageUrl({ settings, name, label }: { settings: Settings; name: keyof Settings['pages']; label: string }): ReactNode {
  const [value, setValue] = useState(settings.pages[name])
  return <SettingRow label={label} htmlFor={`page-${name}`}><Input id={`page-${name}`} value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => value !== settings.pages[name] && void patchSettings({ pages: { ...settings.pages, [name]: value } })} /></SettingRow>
}

const MODES = { text: 'Text2Img', image: 'Img2Img', edit: 'Edit', video: 'Video' }
/** Un autre appareil du réseau, jamais Internet : l'app n'ouvre que l'adresse de ce réseau. */
function Sharing(): ReactNode {
  const q = useQuery({ queryKey: ['comfySharing'], queryFn: () => api.studio.sharing() }), s = q.data
  if (!s) return null
  const change = async (on: boolean): Promise<void> => { const next = await attempt(() => api.studio.share(on)); if (next) queryClient.setQueryData(['comfySharing'], next) }
  return (
    <SettingGroup title="Use it from my phone" hint="Only on your own Wi-Fi. ComfyUI has no password: anyone who can reach its address can use it.">
      <SettingSwitch label="Let my home network reach ComfyUI" hint={s.on && !s.own ? 'On from the next time the app starts ComfyUI. Close the one that is open now.' : 'Works when the app starts ComfyUI. Off, only this computer can reach it.'} checked={s.on} onChange={(on) => void change(on)} />
      {s.on && s.url && <SettingRow stack label="Address for the phone" hint="On the phone: Settings, ComfyUI, Address."><Copyable text={s.url} /></SettingRow>}
      {s.on && s.network && <SettingRow stack label="Keep it at home" hint="If your firewall is ufw, this lets in your network and nothing else. Never forward this port on your router: that would put ComfyUI on the Internet."><Copyable text={`sudo ufw allow from ${s.network} to any port ${s.port} proto tcp`} /></SettingRow>}
      {s.on && !s.url && <SettingRow label="No home network found" hint="Connect this computer to your Wi-Fi or router." ><span /></SettingRow>}
    </SettingGroup>
  )
}
const Copyable = ({ text }: { text: string }): ReactNode => (
  <div className="flex items-center gap-2"><code className="min-w-0 flex-1 rounded-[12px] bg-well px-3 py-2.5 text-[13px] break-all text-white select-text">{text}</code><Button variant="secondary" size="sm" onClick={() => void copyText(text)}>Copy</Button></div>
)
function Workflows(): ReactNode {
  const flows = useFlows(), hidden = useHidden()
  const add = async (): Promise<void> => { if (await attempt(() => api.studio.importFlow().then((f) => { if (f) toast.success(`“${f.name}” is in Studio.`); return f }))) refresh('studioFlows', 'studioCatalog') }
  return (
    <SettingRow stack label="Workflows" hint="In ComfyUI: Workflow menu > Export (API). The app finds the prompt, the model, the LoRAs and the sizes by itself.">
      <ul aria-label="Workflows" className="mb-2 grid gap-1">
        {flows.filter((f) => f.engine === 'comfy' && !hidden.has(f.id)).map((f) => (
          <li key={f.id} className="flex h-11 items-center gap-3 rounded-[12px] bg-white/5 pr-1.5 pl-3.5 text-sm"><span className="min-w-0 flex-1 truncate text-white">{f.name}</span><span className="text-faint">{MODES[f.mode]}</span>
            {f.mine ? <Button size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => removeLater([f.id], `“${f.name}” removed.`, async () => { await api.studio.removeFlow(f.id); refresh('studioFlows') })}><Trash2 /></Button> : <span className="w-8" />}
          </li>
        ))}
      </ul>
      <Button id="workflow" type="button" variant="secondary" onClick={() => void add()}><Upload />Import workflow</Button>
    </SettingRow>
  )
}
/** PixAI sans clé : mon compte, sur sa vraie page. */
function PixaiAccount(): ReactNode {
  const state = useLiveState((s) => s.state), hidden = useHidden(), there = state.online.pixai.account && !hidden.has('pixaiSession')
  useEffect(() => { void api.studio.state().then(heard) }, [])
  if (!byPage(state, 'pixai')) return null
  return (
    <SettingRow label="PixAI account" hint={there ? 'Remembered on this computer, encrypted. Generate opens PixAI’s page.' : 'Not signed in. No key needed, and it uses your own credits.'}>
      <div className="flex gap-2 sm:justify-end">
        {there ? <Button size="sm" variant="ghost" onClick={() => removeLater(['pixaiSession'], 'Signed out of PixAI.', () => api.studio.signOut())}>Sign out</Button> : <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.signIn('pixai'))}>Sign in</Button>}
      </div>
    </SettingRow>
  )
}
/** La clé n'est jamais montrée : elle entre par le presse-papiers et reste dans le coffre du système. */
function SiteKey({ site }: { site: StudioSite }): ReactNode {
  const { name, secret, cost } = SITES[site]
  const status = useQuery({ queryKey: ['secrets'], queryFn: () => api.settings.secretStatus() }).data?.[secret] ?? 'absent', hidden = useHidden()
  const there = status !== 'absent' && !hidden.has(secret)
  return (
    <SettingRow label={`${name} key`} hint={{ absent: site === 'tensor' ? 'Not connected. Uses your Tensor.Art account and its credits.' : HERE ? 'Not set. Optional: PixAI gives keys to paying members only.' : 'Not set. Create → Images, Add key, explains how to get one.', chiffré: `Saved, encrypted. ${cost}`, session: `Kept until you quit. ${cost}` }[there ? status : 'absent']}>
        <div className="flex gap-2 sm:justify-end">
          {!there && HERE && site === 'tensor' && <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.signIn(site))}>Sign in</Button>}
          <ActionButton size="sm" variant="secondary" action={async () => { await attempt(() => api.studio.pasteKey(site), `Your ${name} key works.`); refresh('secrets') }}>Paste key</ActionButton>
          {there && <Button size="sm" variant="ghost" onClick={() => removeLater([secret], `${name} key removed.`, async () => { await api.studio.removeKey(site); refresh('secrets') })}>Remove</Button>}
        </div>
    </SettingRow>
  )
}
function Comfy({ settings }: { settings: Settings }): ReactNode {
  return (
    <>
      <SettingGroup>
        <Bound settings={settings} name="comfyUrl" label="Address" hint={MOBILE ? 'Your computer’s address on your Wi-Fi. It is written on the computer: Settings, ComfyUI.' : undefined} />
        <SettingRow label="Connection" hint={MOBILE ? undefined : WINDOWS ? 'Open ComfyUI yourself first. The usual address is http://127.0.0.1:8188.' : 'If ComfyUI is installed on this computer, the app starts it by itself and closes it when you quit.'}><div className="sm:text-right"><ActionButton size="sm" variant="secondary" action={() => attempt(() => api.comfy.ping(), (v) => `ComfyUI ${v} is answering.`)}>Test the connection</ActionButton></div></SettingRow>
        <Workflows />
        <Bound settings={settings} name="comfyNegative" label="Negative prompt" hint="For the face, eyes and hands fixes of PhotoCraft." rows={2} placeholder={DEFAULT_NEGATIVE} />
      </SettingGroup>
      {!MOBILE && !WINDOWS && <Sharing />}
      <SettingGroup title="Image prompts" hint={<>For the images made from a character. {'{look}'} becomes the character’s look and {'{hint}'} the scene you describe. Empty means the built-in prompt.</>}>
        {SLOTS.filter((s) => s !== 'perso').map((slot) => <SlotPrompt key={slot} settings={settings} slot={slot} />)}
      </SettingGroup>
    </>
  )
}
function SlotPrompt({ settings, slot }: { settings: Settings; slot: keyof typeof SLOT_SPECS }): ReactNode {
  const stored = settings.slotPrompts[slot] ?? ''
  const [value, setValue] = useState(stored)
  return <SettingRow stack label={SLOT_SPECS[slot].label} htmlFor={`slot-${slot}`}><Textarea id={`slot-${slot}`} rows={2} value={value} placeholder={SLOT_SPECS[slot].prompt} onChange={(e) => setValue(e.target.value)} onBlur={() => value !== stored && void patchSettings({ slotPrompts: { ...settings.slotPrompts, [slot]: value } })} /></SettingRow>
}

/** La version, et la seule source des nouvelles : les Releases du dépôt GitHub. Rien ne s'installe sans mon clic. */
function About(): ReactNode {
  const state = useUpdate((s) => s.state), info = useInfo()
  if (!state) return null
  const { found, look, progress } = state
  const seen = look === 'off' ? 'This copy was built by hand: it doesn’t update itself.' : look === 'looking' ? 'Checking…' : look === 'failed' ? 'GitHub can’t be reached. The app works as usual; try again later.'
    : found ? `Version ${found.version} is available.` : state.checkedAt ? `Up to date. Checked ${dayOf(state.checkedAt)}.` : 'Checked once a day.'
  return (
    <>
      <SettingGroup>
        <SettingRow label={`Version ${state.version}`} hint={<span role="status">{seen}</span>}>
          {look !== 'off' && <div className="sm:text-right"><ActionButton size="sm" variant="secondary" disabled={look === 'looking' || progress !== null} action={() => attempt(() => api.update.check())}>Check for updates</ActionButton></div>}
        </SettingRow>
      </SettingGroup>
      {found && (
        <SettingGroup title={`New in ${found.version}`}>
          <div className="py-4">
            <div className="text-sm leading-relaxed text-foreground select-text">{found.notes ? <RichText text={found.notes} /> : 'No notes for this version.'}</div>
            <div className="mt-4 flex items-center gap-3">
              <ActionButton disabled={progress !== null} action={installUpdate}>{state.how === 'page' ? 'Download on GitHub' : progress === null ? 'Update' : `Downloading… ${progress}%`}</ActionButton>
              {progress !== null && <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress}%` }} /></span>}
            </div>
            <p className="mt-3 text-sm text-faint">{state.how === 'page' ? 'This copy was installed with the .deb package. Install the new one the same way.' : MOBILE ? 'Android’s installer opens. Your data stays.' : 'The app reopens by itself. Your data stays.'}</p>
          </div>
        </SettingGroup>
      )}
      <p className="px-1 text-sm text-faint">Updates come only from the app’s GitHub page. WebView {info.data?.engine}</p>
    </>
  )
}

const useInfo = () => useQuery({ queryKey: ['info'], queryFn: () => api.app.info() })
function General({ settings }: { settings: Settings }): ReactNode {
  const info = useInfo()
  const discord = useQuery({ queryKey: ['discord'], queryFn: () => api.discord.state(), refetchInterval: 3000 }).data
  const [tags, setTags] = useState(settings.presetTags.join(', '))
  return (
    <SettingGroup>
      <SettingSwitch label="Sync at launch" hint="Reads my bots and their stats when the app opens." checked={settings.autoSync} onChange={(autoSync) => void patchSettings({ autoSync })} />
      {discord?.ready && <SettingSwitch label="Show my activity on Discord" hint={`Your friends see what you do here, with the character’s name, and a button to the app’s GitHub page. ${settings.discordActivity && !discord.open ? 'Discord isn’t open.' : ''}`.trim()} checked={settings.discordActivity} onChange={(discordActivity) => void patchSettings({ discordActivity })} />}
      {info.data?.platform === 'linux' && <SettingSwitch label="Compatibility mode" hint="Only if the display glitches: scrolling is a little slower. Starts the next time the app opens." checked={info.data.compatibility} onChange={(on) => void attempt(async () => {
        await api.app.compatibility(on)
        await info.refetch()
      })} />}
      <Bound settings={settings} name="timezone" label="Time zone" hint="For new scripts, written like Europe/Paris." />
      <SettingRow stack label="Janitor’s official tags" htmlFor="preset-tags" hint="Comma-separated. Fix the list if Janitor adds or renames one.">
        <Textarea id="preset-tags" rows={4} value={tags} onChange={(e) => setTags(e.target.value)} onBlur={() => {
          const next = [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))]
          if (next.join() !== settings.presetTags.join()) void patchSettings({ presetTags: next })
        }} />
      </SettingRow>
    </SettingGroup>
  )
}
function Backup({ settings }: { settings: Settings }): ReactNode {
  const info = useInfo()
  return (
    <>
      <SettingGroup hint="A backup holds the database and every image, perso folders included: keep it to yourself. It contains no password or key.">
        <SettingRow label="Save a copy" hint="One ZIP with everything in it."><div className="sm:text-right"><ActionButton action={() => attempt(() => api.backup.create(), (p) => `Backup saved: ${p}`)}>Back up everything</ActionButton></div></SettingRow>
        <SettingRow label="Go back to a copy" hint="Replaces your data, then restarts the app. What you have now is kept in a “before-restore” folder."><div className="sm:text-right"><ActionButton variant="secondary" action={() => attempt(() => api.backup.restore())}>Restore a backup</ActionButton></div></SettingRow>
      </SettingGroup>
      {!MOBILE && (
        <SettingGroup title="Storage">
          <SettingRow stack label="Images" hint={<span className="break-all">{settings.storageDir}/bots</span>}>
            <div className="flex flex-wrap gap-2">
              <ActionButton size="sm" variant="secondary" action={async () => {
                const next = await attempt(() => api.settings.chooseStorageDir())
                if (next) queryClient.setQueryData(['settings'], next)
              }}>Change the image folder</ActionButton>
              <ActionButton size="sm" variant="secondary" action={() => attempt(() => api.app.openStorage(null))}>Open the folder</ActionButton>
            </div>
          </SettingRow>
          <SettingRow label="Database" hint={<span className="break-all">{info.data?.userData}/studio.db</span>} />
        </SettingGroup>
      )}
    </>
  )
}

const SECTIONS = [
  ['chat', 'Replies', MessageCircle], ['prompt', 'Instructions', ScrollText], ['look', 'Chat look', Palette],
  ['comfy', 'ComfyUI', Image], ['online', 'Online engines', Cloud],
  ['general', 'General', SlidersHorizontal], ['backup', 'Backup', DatabaseBackup], ['about', 'About and updates', Info],
  ['account', 'Janitor account', UserRound], ['advanced', 'Advanced', Wrench]
] as const
type SectionId = (typeof SECTIONS)[number][0]
const GROUPS: [string, SectionId[]][] = [['Chat', ['chat', 'prompt', 'look']], ['Images', ['comfy', 'online']], ['App', ['general', 'backup', 'about']], ['Account', ['account']], ['', ['advanced']]]
const isChat = (id: SectionId): id is ChatSection => id === 'chat' || id === 'prompt' || id === 'look'
const names = Object.fromEntries(SECTIONS.map(([id, label]) => [id, label])) as Record<SectionId, string>

/** Ce que vaut une section, en gris sur sa ligne. Rien n'est demandé à Janitor pour ça. */
function useValues(settings: Settings): Partial<Record<SectionId, string>> {
  const auth = useUi((s) => s.auth), version = useInfo().data?.version, update = useUpdate((s) => s.state)
  const secrets = useQuery({ queryKey: ['secrets'], queryFn: () => api.settings.secretStatus() }).data
  const keys = (Object.keys(SITES) as StudioSite[]).filter((site) => secrets && (secrets[SITES[site].secret] ?? 'absent') !== 'absent').map((site) => SITES[site].name)
  return {
    comfy: settings.comfyUrl.replace(/^https?:\/\//, ''), online: keys.join(', '), general: settings.autoSync ? '' : 'Sync off',
    about: update?.found ? `${update.found.version} available` : version, account: auth.status === 'connected' ? auth.username : 'Signed out'
  }
}

function Section({ id, settings }: { id: SectionId; settings: Settings }): ReactNode {
  if (isChat(id)) return <ChatSettingsPanel section={id} />
  switch (id) {
    case 'account': return <Account settings={settings} />
    case 'comfy': return <Comfy settings={settings} />
    case 'online': return <SettingGroup hint="Keys stay in your device’s vault. They are never shown."><PixaiAccount /><SiteKey site="pixai" /><SiteKey site="tensor" /></SettingGroup>
    case 'general': return <General settings={settings} />
    case 'backup': return <Backup settings={settings} />
    case 'about': return <About />
    case 'advanced': return <div className="glass-2 rounded-[18px] px-4"><Line icon={Cpu} label="Workers" onClick={() => go({ name: 'workers' })} /></div>
  }
}

/** Une ligne de la page Settings : icône, nom, valeur en gris, flèche. */
function Line({ icon: Icon, label, value, badge, current, onClick }: { icon: LucideIcon; label: string; value?: ReactNode; badge?: number; current?: boolean; onClick(): void }): ReactNode {
  return (
    <button type="button" data-bare aria-current={current ? 'page' : undefined} onClick={onClick} className="settings-line">
      <Icon aria-hidden className="size-[19px] shrink-0 stroke-[1.75]" />
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-sm text-faint">{value}</span>
      {badge ? <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-white tabular-nums" aria-label={`${badge} new`}>{badge}</span> : null}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-faint min-[900px]:hidden" />
    </button>
  )
}

/** Tout ce qui se règle, et ce qui vivait dans le menu de l'avatar. */
function Index({ settings, current }: { settings: Settings; current?: SectionId }): ReactNode {
  const auth = useUi((s) => s.auth), unread = useUi((s) => s.unread), values = useValues(settings)
  const connected = auth.status === 'connected'
  return (
    <nav aria-label="Settings sections">
      <div className="mb-4 flex items-center gap-3 px-1">
        {auth.avatarUrl ? <img src={auth.avatarUrl} alt="" className="size-14 rounded-full border-2 border-primary object-cover" /> : <span className="grid size-14 shrink-0 place-items-center rounded-full border-2 border-primary bg-card"><UserRound className="size-6" /></span>}
        <p className="min-w-0 flex-1 truncate text-lg font-bold text-white">{connected ? auth.username || 'Account' : 'Not signed in'}</p>
        {!connected && <ActionButton size="sm" action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>}
      </div>
      <div className="settings-group"><Line icon={Bell} label="Notifications" badge={unread} onClick={() => go({ name: 'notifications' })} /></div>
      {GROUPS.map(([title, ids]) => (
        <div key={title} role="group" aria-label={title || undefined}>
          {title && <p className="mb-1.5 px-3 text-xs font-semibold text-faint">{title}</p>}
          <div className="settings-group">
            {SECTIONS.filter(([id]) => ids.includes(id)).map(([id, label, Icon]) => <Line key={id} icon={Icon} label={label} value={values[id]} current={id === current} onClick={() => go({ name: 'settings', section: id })} />)}
            {title === 'Account' && <Line icon={Heart} label="Following" onClick={() => go({ name: 'following' })} />}
          </div>
        </div>
      ))}
    </nav>
  )
}

/** Sur téléphone, la liste puis une page par section ; sur ordinateur, la liste à gauche et les réglages à droite. */
export function SettingsScreen({ section }: { section?: string }): ReactNode {
  const settings = useSettings().data, small = useSmall()
  const asked = SECTIONS.find(([id]) => id === section)?.[0]
  if (!settings) return null
  const find = <Button variant="ghost" size="icon" aria-label="Search the app" title="Ctrl+K" onClick={() => useUi.getState().setPalette(true)}><Search /></Button>
  if (small) return asked
    ? <Page title={names[asked]} back={goBack} tools={{}}><Section key={asked} id={asked} settings={settings} /></Page>
    : <Page title="Settings" tools={{ extra: find }}><Index settings={settings} /></Page>
  const current = asked ?? 'chat'
  return (
    <Page compact jp="設定" title="Settings" tabs={find}>
      <div className="flex items-start gap-10 max-[899px]:gap-6">
        <div className="w-64 shrink-0 max-[899px]:w-56"><Index settings={settings} current={current} /></div>
        <div className="max-w-[760px] min-w-0 flex-1">
          <h2 className="mb-3 text-xl font-bold">{names[current]}</h2>
          <Section key={current} id={current} settings={settings} />
        </div>
      </div>
    </Page>
  )
}
