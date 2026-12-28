import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { onBack } from '@/platform'
import { api, onEvent } from '@/platform/api'
import { attempt, chatOpen, closeChat, craftOpen, go, hearDoc, onUpdate, pushNotice, refresh, reloadEditor, saveNow, useEditor, useUi, type View } from '@/lib/state'
import { useSmall } from '@/lib/screen'
import { useTeams } from '@/lib/team'
import { useDiscord } from '@/lib/doing'
import { joinFriend } from '@/components/Together'
import { Palette } from './Palette'
import { Backdrop } from './Backdrop'
import { BlockedBanner, Rail } from './Rail'
import { TabBar } from '@/components/common'
import { SignIn } from '@/features/images/SignIn'
import { Bots } from '@/features/characters/Bots'
import { BotPage } from '@/features/discover/BotPage'
import { CreatorPage, Following } from '@/features/discover/Creators'
import { Discover } from '@/features/discover/Discover'
import { Lorebooks } from '@/features/lorebooks/Lorebooks'
import { Notifications } from '@/features/notifications/Notifications'
import { Personas } from '@/features/chats/Personas'
import { SettingsScreen } from '@/features/settings/Settings'
import { Welcome, WELCOME_KEY } from './Welcome'
import { Layers } from './Layers'
import { Workers } from '@/features/settings/Workers'

const BotWorkspace = lazy(() => import('@/features/characters/BotWorkspace'))
const LorebookEditor = lazy(() => import('@/features/lorebooks/Editor'))
const Studio = lazy(() => import('@/features/images/Studio'))
const PhotoCraft = lazy(() => import('@/features/photocraft/PhotoCraft'))
const Media = lazy(() => import('@/features/gallery/Media'))
const Play = lazy(() => import('@/features/discover/Play'))
const Chats = lazy(() => import('@/features/chats/Chats'))

/** Create demande ComfyUI, qui ne tourne que sur l'ordinateur. */
const STUDIO_TABS = ([['lorebooks', 'Lorebooks'], ['create', 'Create'], ['gallery', 'Gallery'], ['photocraft', 'PhotoCraft']] as const)
/** Sur téléphone, « Create » réunit tout ce que je fabrique. */
const CREATE_TABS = ([['bots', 'Characters'], ['lorebooks', 'Lorebooks'], ['create', 'Images'], ['gallery', 'Gallery'], ['photocraft', 'PhotoCraft']] as const)
const POPUP = '[data-state="open"]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]), .phone-find'
/** Bouton retour : ferme la fenêtre ouverte, puis la conversation, sinon revient à l'écran d'avant. */
function back(): boolean {
  if (!document.querySelector(POPUP)) {
    // Ce que je viens d'écrire s'enregistre en quittant sa case : partir compte aussi.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    if (!chatOpen(useUi.getState().view)) return useUi.getState().back()
    closeChat()
    return true
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  return true
}

function Screen({ view }: { view: View }): ReactNode {
  const visits = useUi((s) => s.visits)
  const small = useSmall()
  const making = (tab: 'bots' | (typeof STUDIO_TABS)[number][0]): ReactNode => (small
    ? <TabBar value={tab} onChange={(next) => go(next === 'bots' ? { name: 'bots' } : { name: 'studio', tab: next })} tabs={CREATE_TABS} />
    : tab === 'bots' ? undefined : <TabBar value={tab} onChange={(next) => go({ name: 'studio', tab: next })} tabs={STUDIO_TABS} />)
  switch (view.name) {
    case 'discover': case 'discoverBot': case 'creator': return (
      <Layers view={view} page={(top) => (top.name === 'discoverBot' ? <BotPage id={top.id} from={top.from} /> : <CreatorPage id={top.id} title={top.title} />)}
        grid={({ tab }) => <Discover tab={tab} tabs={<TabBar value={tab} onChange={(next) => go({ name: 'discover', tab: next })} tabs={[['explore', 'Explore'], ['creators', 'Creators'], ['saved', 'Liked']]} />} />} />
    )
    case 'chats': {
      const tabs = <TabBar value={view.tab} onChange={(tab) => go({ name: 'chats', tab })} tabs={[['chats', 'Chats'], ['personas', 'Personas']]} />
      return view.tab === 'personas' ? <Personas tabs={tabs} />
        : view.url ? <Play key={visits} page="chats" url={view.url} tabs={tabs} /> : <Chats characterId={view.characterId} chatId={view.chatId} startModel={view.model} tabs={tabs} />
    }
    case 'following': return <Following />
    case 'bots': return <Bots tabs={making('bots')} />
    case 'bot': return <BotWorkspace id={view.id} tool={view.tool} />
    case 'lorebook': return <LorebookEditor key={view.id} id={view.id} entry={view.entry} panel={view.panel} />
    case 'studio': {
      const tabs = making(view.tab)
      return view.tab === 'lorebooks' ? <Lorebooks tabs={tabs} folder={view.folder} /> : view.tab === 'gallery' ? <Media key={visits} tabs={tabs} /> : view.tab === 'photocraft' ? <PhotoCraft tabs={tabs} design={view.design} /> : <Studio tabs={tabs} />
    }
    case 'notifications': return <Notifications />
    case 'workers': return <Workers />
    case 'settings': return <SettingsScreen section={view.section} />
  }
}

export function App(): ReactNode {
  const view = useUi((s) => s.view)
  const auth = useUi((s) => s.auth)
  const [welcomed, setWelcomed] = useState(() => localStorage.getItem(WELCOME_KEY) === '1')
  const skip = (): void => {
    localStorage.setItem(WELCOME_KEY, '1')
    setWelcomed(true)
  }
  // Une fois connecté, on ne revient plus à l'accueil après une expiration.
  useEffect(() => {
    if (auth.status === 'connected') skip()
  }, [auth.status])

  // Une nouvelle version mène à Settings : elle attend que l'accueil soit passé, sinon son bouton n'ouvrirait rien.
  const inside = welcomed || auth.status === 'connected'
  useEffect(() => {
    if (!inside) return
    // Une annonce arrivée pendant ma question est plus fraîche que la réponse : celle-ci effacerait le bouton « Update ».
    let heard = false
    const off = onEvent('update', (state) => { heard = true; onUpdate(state) })
    void api.update.state().then((state) => { if (!heard) onUpdate(state) }, () => undefined)
    return off
  }, [inside])

  // Une invitation cliquée dans un navigateur ou dans Discord : j'entre tout de suite, même si l'app vient de s'ouvrir.
  useEffect(() => {
    const enter = async (): Promise<void> => {
      const code = await api.team.invited().catch(() => null)
      if (!code) return
      // Aider un ami ne demande pas de compte : l'accueil s'efface.
      skip()
      await joinFriend(code)
    }
    void enter()
    return onEvent('invited', () => void enter())
  }, [])
  // Derrière une autre app, un téléphone peut fermer celle-ci : ce que j'ai écrit part d'abord.
  useEffect(() => {
    const leave = (): void => {
      if (document.visibilityState !== 'hidden' || useTeams.getState().teams.length === 0) return
      void useEditor.getState().flush().then(() => new Promise((done) => setTimeout(done, 150))).then(() => api.team.post()).catch(() => undefined)
    }
    document.addEventListener('visibilitychange', leave)
    return () => document.removeEventListener('visibilitychange', leave)
  }, [])
  useDiscord()

  // Le clavier du téléphone rétrécit la page : la case où l'on écrit, et ses boutons, restent au-dessus.
  useEffect(() => {
    let was = window.innerHeight
    const follow = (): void => {
      const shorter = window.innerHeight < was, at = document.activeElement
      was = window.innerHeight
      // Le menu du bas s'efface aussi : la place finale n'est connue qu'à l'image suivante.
      if (shorter && at?.matches('textarea, input')) requestAnimationFrame(() => (at.closest('[data-writing]') ?? at).scrollIntoView({ block: 'center' }))
    }
    window.addEventListener('resize', follow)
    return () => window.removeEventListener('resize', follow)
  }, [])

  useEffect(() => {
    const off = [
      onEvent('auth', (next) => useUi.setState({ auth: next })),
      onEvent('queue', (queue) => useUi.setState({ queue })),
      onEvent('notice', ({ level, message }) => {
        pushNotice(level, message)
        toast[level](message, { duration: 8000 })
      }),
      onEvent('changed', (keys) => {
        // « cards » : les cartes seulement, la fiche ouverte suit par ailleurs.
        refresh(...keys.map((k) => (k === 'cards' ? 'bots' : k)))
        if (keys.includes('bots') || keys.includes('messages')) void reloadEditor()
      }),
      onEvent('setup', (setup) => useUi.setState({ setup })),
      onEvent('team', (teams) => useTeams.setState({ teams })),
      onEvent('teamDoc', (next) => void hearDoc(next))
    ]
    void api.team.list().then((teams) => useTeams.setState({ teams }), () => undefined)
    void attempt(() => api.auth.state()).then((state) => state && useUi.setState({ auth: state }))
    void attempt(() => api.janitor.queue()).then((queue) => queue && useUi.setState({ queue }))
    void attempt(() => api.setup.state()).then((setup) => setup && useUi.setState({ setup }))
    onBack(back)
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        useUi.getState().setPalette(!useUi.getState().palette)
      } else if (e.key.toLowerCase() === 'n' && !e.shiftKey) {
        e.preventDefault()
        useUi.getState().go({ name: 'studio', tab: 'create' })
        window.setTimeout(() => window.dispatchEvent(new Event('studio:new')), 50)
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveNow()
      }
    }
    const onBlur = (): void => void useEditor.getState().flush()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('beforeunload', onBlur)
    return () => {
      off.forEach((fn) => fn())
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('beforeunload', onBlur)
    }
  }, [])

  /** Chats n'a pas de cadre : ni sur ordinateur, ni sur téléphone une fois une conversation ouverte. */
  const small = useSmall()
  const chats = chatOpen(view) ? 'open' : view.name === 'chats' && view.tab === 'chats' && !view.url ? 'list' : undefined
  if (!inside) return <><Backdrop /><Welcome onSkip={skip} /></>

  return (
    <div className="relative h-full">
      <Backdrop />
      {(chats || small) && <div aria-hidden className="chat-veil" data-chat={chats} />}
      <Rail />
      <main data-chat={chats} data-full={(small && craftOpen(view)) || undefined} className="screen glass-1 absolute top-4 right-4 bottom-4 left-[124px] overflow-hidden rounded-(--radius-panel) max-[899px]:bottom-[100px] max-[899px]:left-4">
        <div data-screen className="flex h-full flex-col">
          <div className="shrink-0 px-6 pt-4 empty:hidden small:px-4"><BlockedBanner /></div>
          <div className="min-h-0 flex-1">
            <Suspense fallback={<div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>}>
              <Screen view={view} />
            </Suspense>
          </div>
        </div>
        <SignIn />
      </main>
      <Palette />
    </div>
  )
}
