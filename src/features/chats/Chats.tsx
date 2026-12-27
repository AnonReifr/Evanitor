import { useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowUp, Brain, ChevronDown, ChevronLeft, ChevronRight, Copy, ExternalLink, FastForward, Loader2, MessagesSquare, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw, Search, SlidersHorizontal, Square, Trash2 } from 'lucide-react'
import type { ChatDetail, ChatLive, ChatMessage, ChatOptions, ChatRow, ReplyMode } from '@shared/types'
import { fillNames, turns } from '@rules/chat'
import { api, ApiError, onEvent } from '@/platform/api'
import { useDoing } from '@/lib/doing'
import { attempt, closeChat, copyText, go, queryClient, refresh, removeLater, settleRemovals, showError, useHidden, useSettings, useUi } from '@/lib/state'
import { MOBILE } from '@/platform'
import { favouriteModel, favouritePersona, setFavouriteModel, setFavouritePersona, startChat, useConnected } from '@/lib/browse'
import { cn } from '@/lib/utils'
import { ActionButton, Empty, Hint, More } from '@/components/common'
import { AppSelect } from '@/components/AppSelect'
import { PhoneHead } from '@/components/PhoneHead'
import { shortDate } from '@/lib/format'
import { useSmall } from '@/lib/screen'
import { ChatEditor } from './ChatEditor'
import { RichText } from '@/components/RichText'
import { Sheet, SheetItem } from '@/components/Sheet'
import { BotName } from './BotPreview'
import { ChatPanel, type PanelTab } from './ChatPanel'
import { BACKGROUND_DEFAULTS, textLook } from './chatLook'
import { PictureWindow } from './PictureWindow'
import { Button } from '@/components/ui/button'
import { Swap } from '@/components/Morph'

/** Brouillon de chaque conversation, gardé même si Android ferme l'app. */
const draftKey = (chatId: string): string => `jcs.chat.draft.${chatId}`
const readDraft = (chatId: string): string => localStorage.getItem(draftKey(chatId)) ?? ''
const keepDraft = (chatId: string, text: string): void => (text ? localStorage.setItem(draftKey(chatId), text) : localStorage.removeItem(draftKey(chatId)))

/** alone : la seule conversation avec ce bot, qui quitte donc la liste. */
function deleteChat(characterId: string, chatId: string, alone: boolean): void {
  removeLater([`chat:${chatId}`, ...(alone ? [`partner:${characterId}`] : [])], 'Chat deleted.', async () => {
    await api.chats.remove(chatId)
    keepDraft(chatId, '')
    queryClient.removeQueries({ queryKey: ['chat', chatId] })
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['chatsWith', characterId] }), queryClient.invalidateQueries({ queryKey: ['chatPartners'] })])
  })
}

function Face({ src, name, className }: { src: string | null; name: string; className?: string }): ReactNode {
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-full bg-well font-bold text-white/40', className)}>
      {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover object-top" /> : name.charAt(0)}
    </span>
  )
}

// ───────────── Liste ─────────────
const HIDE_KEY = 'jcs.chats.hideList'
function Partners({ current, tabs, onHide }: { current: string | undefined; tabs: ReactNode; onHide?(): void }): ReactNode {
  const connected = useConnected()
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 500)
    return () => window.clearTimeout(timer)
  }, [query])
  const list = useInfiniteQuery({
    queryKey: ['chatPartners', search], enabled: connected, initialPageParam: 1, refetchOnMount: 'always',
    queryFn: ({ pageParam }) => api.chats.partners(pageParam, search), getNextPageParam: (last, all) => (last.more ? all.length + 1 : undefined)
  })
  const hidden = useHidden()
  const items = [...new Map((list.data?.pages ?? []).flatMap((p) => p.items).map((p) => [p.characterId, p])).values()].filter((p) => !hidden.has(`partner:${p.characterId}`))
  const small = useSmall()
  return (
    <div className="flex h-full flex-col">
      {small ? <>{tabs}<div data-slide><PhoneHead title="Chats" search={{ value: query, onChange: setQuery, label: 'Search your chats' }} /></div></> : <>
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">{tabs}{onHide && <Hint text="Hide your chats"><Button size="icon-sm" variant="ghost" aria-label="Hide your chats" className="max-[899px]:hidden" onClick={onHide}><PanelLeftClose /></Button></Hint>}</div>
      <label data-slide className="glass-2 mx-4 mb-3 flex h-10 items-center gap-2 rounded-full px-4 focus-within:border-edge-strong">
        <Search className="size-4 text-muted-foreground" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your chats" aria-label="Search your chats" className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-faint" />
      </label></>}
      <div data-slide className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {!connected && <Empty title="Sign in to chat" action={<ActionButton action={() => attempt(() => api.auth.openLogin())}>Sign in</ActionButton>} />}
        {list.isError && <Empty title="Your chats couldn’t be read">{list.error.message}</Empty>}
        {connected && list.isPending && Array.from({ length: 6 }, (_, i) => <div key={i} className="mx-2 mb-2 h-14 animate-pulse rounded-[14px] bg-white/5" />)}
        {list.isSuccess && items.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{search ? 'No chat matches.' : 'No chats yet. Open a bot in Discover and start one.'}</p>}
        <ul>
          {items.map((p) => (
            <li key={p.characterId} className="flex items-center">
              <button type="button" aria-current={current === p.characterId ? 'true' : undefined} onClick={() => go({ name: 'chats', tab: 'chats', characterId: p.characterId })}
                className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-[14px] px-3 py-2.5 text-left hover:bg-hover', current === p.characterId && 'bg-white/10')}>
                <Face src={p.avatarUrl} name={p.name} className="size-11" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-white">{p.name}</span>
                  <span className="block text-xs text-faint">{p.count === 1 ? '1 chat' : `${p.count} chats`}</span>
                </span>
              </button>
              <More plain label={`Actions for ${p.name}`} className="shrink-0 text-faint hover:text-white" items={[
                { label: 'New chat', icon: Plus, run: () => startChat(p.characterId) },
                // La ligne ouvre la conversation la plus récente : c'est aussi celle qui s'efface.
                { label: p.count > 1 ? 'Delete the latest chat' : 'Delete chat', icon: Trash2, danger: true, run: async () => {
                  const rows = (await attempt(() => api.chats.with(p.characterId)))?.filter((r) => !hidden.has(`chat:${r.id}`))
                  if (!rows?.[0]) return
                  deleteChat(p.characterId, rows[0].id, rows.length === 1)
                  if (current === p.characterId) closeChat()
                } }
              ]} />
            </li>
          ))}
        </ul>
        {list.hasNextPage && <div className="flex justify-center pt-2"><Button size="sm" variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage && <Loader2 className="animate-spin" />}Show more</Button></div>}
      </div>
    </div>
  )
}

// ───────────── Un message ─────────────
const TOOL = 'text-muted-foreground hover:text-white'
const HOLD_MS = 450
/** Appui long du doigt. Un glissement l'annule : la page défile. */
function useHold(run: () => void): Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onContextMenu'> {
  const hold = useRef({ timer: 0, x: 0, y: 0, touch: false })
  const stop = (): void => window.clearTimeout(hold.current.timer)
  useEffect(() => stop, [])
  return {
    onPointerDown: (e) => {
      stop()
      hold.current = { timer: 0, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' }
      if (hold.current.touch && !(e.target as Element).closest('button, textarea, summary')) hold.current.timer = window.setTimeout(run, HOLD_MS)
    },
    onPointerMove: (e) => { if (Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 10) stop() },
    onPointerUp: stop, onPointerCancel: stop,
    onContextMenu: (e) => { if (hold.current.touch && !(e.target as Element).closest('textarea')) e.preventDefault() }
  }
}
function Message({ message, chat, name, face, names, tools, live, thinking, colorful = false, onFace }: {
  message: Pick<ChatMessage, 'isBot' | 'text'> & { id?: number }; chat: ChatDetail; name: string; face: string | null; names: (text: string) => string; tools?: ReactNode; live?: boolean; thinking?: string; colorful?: boolean; onFace(): void
}): ReactNode {
  const [editing, setEditing] = useState<string | null>(null)
  const [held, setHeld] = useState(false)
  const { id, isBot, text } = message
  const known = !live && id !== undefined
  const hold = useHold(() => setHeld(true))
  const save = async (): Promise<void> => {
    const next = editing?.trim()
    setEditing(null)
    if (!next || id === undefined || next === text) return
    const done = await attempt(() => api.chats.edit(chat.id, id, next))
    if (done) queryClient.setQueryData(['chat', chat.id], done)
  }
  const actions = [
    { label: 'Copy', icon: Copy, run: () => copyText(names(text)) },
    { label: 'Edit', icon: Pencil, run: () => setEditing(text) },
    { label: 'Delete', icon: Trash2, danger: true, run: () => {
      const ids = turns(chat.messages).find((t) => t.some((m) => m.id === id))?.map((m) => m.id) ?? [id!]
      removeLater(ids.map((n) => `msg:${chat.id}:${n}`), 'Message deleted.', async () => { queryClient.setQueryData(['chat', chat.id], await api.chats.removeMessages(chat.id, ids)) })
    } }
  // Le menu se ferme d'abord : il ne reprend plus le curseur à la case qui s'ouvre.
  ].map((a) => ({ ...a, run: () => { setHeld(false); window.setTimeout(() => void a.run()) } }))
  return (
    <li className={cn('msg', !isBot && 'msg-mine')} data-message={id} {...(known && editing === null ? hold : {})}>
      <div className="msg-head">
        {isBot && face
          ? <button type="button" data-bare className="relative shrink-0 rounded-full after:absolute after:-inset-1" aria-label={`Show the picture of ${name}`} onClick={onFace}><Face src={face} name={name} className="size-9" /></button>
          : <Face src={face} name={name} className="size-9" />}
        <b className="min-w-0 flex-1 truncate text-[15px] font-semibold text-white">{name}</b>
        {known && editing === null && (
          <>
            {!MOBILE && <More plain label="Message actions" className="msg-tool msg-more hover:text-white" items={actions} />}
            <Button size="icon-sm" variant="ghost" className="msg-tool hover:text-white" aria-label="Edit" title="Edit" onClick={() => setEditing(text)}><Pencil /></Button>
          </>
        )}
      </div>
      <div className="chat-text msg-text">
        {thinking && <details className="mb-2 text-[13px] text-faint"><summary className="w-fit cursor-pointer">Thinking trace</summary><p className="mt-1 whitespace-pre-line">{thinking}</p></details>}
        {editing === null
          ? text ? <RichText text={names(text)} /> : <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Writing" />
          : <ChatEditor colorful={colorful} autoFocus value={editing} rows={Math.min(16, editing.split('\n').length + 3)} aria-label="Edit the message" onChange={(e) => setEditing(e.target.value)} onBlur={() => void save()}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setEditing(null) } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur() }} />}
      </div>
      {tools && <div className="msg-tools">{tools}</div>}
      {known && <Sheet open={held} onClose={() => setHeld(false)} title={`Message from ${name}`}>{actions.map((a) => <SheetItem key={a.label} icon={a.icon} danger={a.danger} onClick={a.run}>{a.label}</SheetItem>)}</Sheet>}
    </li>
  )
}

// ───────────── La conversation ─────────────
function ShowList({ onShow }: { onShow?(): void }): ReactNode {
  return onShow && <Hint text="Show your chats"><Button size="icon-sm" variant="ghost" aria-label="Show your chats" className="max-[899px]:hidden" onClick={onShow}><PanelLeftOpen /></Button></Hint>
}
function BackToList(): ReactNode {
  return <Button size="icon-sm" variant="ghost" aria-label="Back to your chats" className="min-[900px]:hidden" onClick={closeChat}><ArrowLeft /></Button>
}
/** En attendant la conversation, ou à sa place : le chemin du retour reste là. */
function Instead({ onShowList, children }: { onShowList?(): void; children: ReactNode }): ReactNode {
  return <div className="chat"><div className="chat-head"><BackToList /><ShowList onShow={onShowList} /></div><div className="grid min-h-0 content-center overflow-y-auto p-6">{children}</div></div>
}
const Waiting = (): ReactNode => <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" aria-label="Loading" />

/** Le « ⋯ » de l'en-tête : tout ce qui concerne la conversation entière. */
function ChatActions({ chat, rows, onSwitch, onPanel }: { chat: ChatDetail; rows: ChatRow[]; onSwitch(chatId: string): void; onPanel(tab: PanelTab): void }): ReactNode {
  const [part, setPart] = useState<'actions' | 'chats' | null>(null)
  const small = useSmall()
  const page = useSettings().data?.pages.chats ?? 'https://janitorai.com/my_chats'
  const close = (): void => setPart(null)
  const then = (run: () => unknown) => (): void => { close(); void run() }
  // Ce menu se ferme d'abord : il ne reprend pas la main au panneau qui s'ouvre.
  const panel = (tab: PanelTab): (() => void) => then(() => window.setTimeout(() => onPanel(tab)))
  const all = rows.some((r) => r.id === chat.id) ? rows : [{ id: chat.id, label: 'This chat', updatedAt: chat.updatedAt, messages: null }, ...rows]
  return (
    <>
      <Button size="icon-sm" variant="ghost" aria-label="Chat actions" aria-haspopup="dialog" onClick={() => setPart('actions')}><MoreHorizontal /></Button>
      <Sheet heading={small && part !== 'actions'} open={part !== null} onClose={close} title={part === 'chats' ? 'Conversations' : 'Chat actions'}>
        {part === 'actions' && (
          <>
            <SheetItem icon={Plus} onClick={then(() => startChat(chat.characterId))}>New chat</SheetItem>
            <SheetItem icon={MessagesSquare} note={all.length} onClick={() => setPart('chats')}>Conversations</SheetItem>
            <SheetItem icon={Brain} onClick={panel('memory')}>Memory</SheetItem>
            <SheetItem icon={SlidersHorizontal} onClick={panel('settings')}>Chat settings</SheetItem>
            <SheetItem icon={ExternalLink} onClick={then(() => go({ name: 'chats', tab: 'chats', url: `${new URL(page).origin}/chats/${encodeURIComponent(chat.id)}` }))}>Open on Janitor</SheetItem>
            <SheetItem icon={Trash2} danger onClick={then(() => { deleteChat(chat.characterId, chat.id, rows.length <= 1); closeChat() })}>Delete chat</SheetItem>
          </>
        )}
        {part === 'chats' && (
          <>
            {!small && <p className="px-3 py-2 text-sm font-semibold text-white">Conversations with {chat.name}</p>}
            {all.map((r) => (
              <SheetItem key={r.id} active={r.id === chat.id} note={shortDate(r.updatedAt)} onClick={then(() => { if (r.id !== chat.id) onSwitch(r.id) })}>
                {r.label || (r.messages === null ? 'Untitled chat' : r.messages === 1 ? '1 message' : `${r.messages} messages`)}
              </SheetItem>
            ))}
          </>
        )}
      </Sheet>
    </>
  )
}

/** Ce qui n'est pas passé : le message n'est pas parti (il est revenu dans la case), ou la réponse n'est pas venue. */
interface Failure { mode: ReplyMode | 'send'; message: string }
function Conversation({ chatId, startModel, onSwitch, onShowList }: { chatId: string; startModel?: string; onSwitch(chatId: string): void; onShowList?(): void }): ReactNode {
  const query = useQuery({ queryKey: ['chat', chatId], queryFn: () => api.chats.open(chatId), refetchOnMount: 'always' })
  const chat = query.data
  useDoing(chat?.name || chat?.title)
  const rows = useQuery({ queryKey: ['chatsWith', chat?.characterId], queryFn: () => api.chats.with(chat!.characterId), enabled: Boolean(chat?.characterId) }).data ?? []
  const personas = useQuery({ queryKey: ['personas'], queryFn: () => api.personas.list(), enabled: Boolean(chat) })
  const models = useQuery({ queryKey: ['chatModels'], queryFn: () => api.chats.models(), staleTime: 60_000, enabled: Boolean(chat) })
  const myFace = useUi((s) => s.auth.avatarUrl)
  const hidden = useHidden()
  const [live, setLive] = useState<ChatLive | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [draft, setDraft] = useState(() => readDraft(chatId))
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const [model, setModel] = useState(() => startModel ?? favouriteModel())
  const [failed, setFailed] = useState<Failure | null>(null)
  const [up, setUp] = useState(false)
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [folded, setFolded] = useState(false)
  const [picture, setPicture] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const here = useRef(true)

  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // Un message en route compte encore comme un brouillon, tant que Janitor ne l'a pas.
  useEffect(() => keepDraft(chatId, draft || sending || ''), [chatId, draft, sending])
  useEffect(() => onEvent('chat', (next) => {
    if (next.chatId !== chatId) return
    setLive(next.running ? next : null)
    if (next.detail) {
      queryClient.setQueryData(['chat', chatId], next.detail)
      setSending(null)
    }
  }), [chatId])

  const list = useMemo(() => turns((chat?.messages ?? []).filter((m) => !hidden.has(`msg:${chatId}:${m.id}`))), [chat, hidden, chatId])
  const settings = models.data?.settings
  const look = useMemo(() => textLook(settings), [settings])
  const follow = settings?.autoscroll !== false
  const far = (el: HTMLElement): boolean => el.scrollHeight - el.scrollTop - el.clientHeight > 80
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    // Sans suivi, l'écran montre mon message puis ne bouge plus pendant que la réponse s'écrit.
    if (!follow && live?.text) stick.current = false
    if (stick.current) el.scrollTop = el.scrollHeight
    setUp(far(el))
  }, [list, live, sending, follow, failed])
  // Le clavier s'ouvre, la case grandit : la place change et le dernier message reste visible.
  const ready = Boolean(chat)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const eye = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
      setUp(far(el))
    })
    eye.observe(el)
    return () => eye.disconnect()
  }, [ready])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    // Vide, une ligne : l'exemple en gris d'un nom très long ne compte pas.
    if (el.value) el.style.height = `${el.scrollHeight}px`
  }, [draft, ready])

  if (query.isError && !chat) return <Instead onShowList={onShowList}><Empty title="This chat couldn’t be opened" action={<Button variant="secondary" onClick={() => void query.refetch()}>Try again</Button>}>{query.error.message}</Empty></Instead>
  if (!chat) return <Instead onShowList={onShowList}><Waiting /></Instead>

  const known = models.data?.models ?? []
  const active = known.some((m) => m.id === model) ? model : models.data?.active ?? ''
  const mine = personas.data ?? []
  const wanted = picked === undefined ? chat.personaId ?? (chat.messages.some((m) => !m.isBot) ? null : favouritePersona()) : picked
  const persona = mine.find((p) => p.id === wanted)
  const options = (): ChatOptions => ({ personaId: persona?.id ?? (personas.isSuccess ? null : wanted), model: active || null })
  const me = persona?.name || models.data?.userName || 'You'
  const names = (text: string): string => fillNames(text, me, chat.name)
  const who = (m: ChatMessage): { name: string; face: string | null } => {
    if (m.isBot) return { name: chat.name, face: chat.avatarUrl }
    const as = mine.find((p) => p.id === m.personaId)
    return { name: as?.name ?? (m.personaId ? me : models.data?.userName || 'You'), face: as ? as.avatarUrl : myFace }
  }
  const update = (next: ChatDetail | undefined): void => { if (next) queryClient.setQueryData(['chat', chatId], next) }
  /** Le modèle écrit la mémoire : ce n'est pas une réponse, mais rien d'autre ne part en attendant. */
  const summing = live?.summary ?? false
  const busy = live !== null && !summing
  /** Le bouton d'envoi devient ■ tant qu'il y a quelque chose à arrêter. */
  const halt = summing ? 'Stop the summary' : busy ? 'Stop' : null
  const lastTurn = list.at(-1)
  const waiting = !busy && !summing && sending === null && lastTurn !== undefined && !lastTurn[0]!.isBot
  const proxyRefused = !chat.allowProxy && known.find((m) => m.id === active)?.proxy
  const modelName = known.find((m) => m.id === active)?.label ?? (models.isError ? 'Model unavailable' : 'Reading models…')

  const showPicture = (): void => setPicture(true)
  /** L'erreur s'affiche sous le message. Si je suis parti ailleurs, un avis me la donne. */
  const fail = (mode: Failure['mode'], error: unknown): void => {
    if (!here.current) return showError(error)
    if (error instanceof ApiError && error.code === 'CANCELLED') return
    stick.current = true
    setFailed({ mode, message: error instanceof Error ? error.message : String(error) })
  }
  const run = async (mode: ReplyMode): Promise<void> => {
    stick.current = true
    setFailed(null)
    try {
      await settleRemovals(`msg:${chatId}:`)
      update(await api.chats.reply(chatId, mode, options()))
    } catch (error) {
      fail(mode, error)
    }
  }
  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || busy || summing || sending !== null) return
    stick.current = true
    setFailed(null)
    setDraft('')
    setSending(text)
    const before = chat.messages.at(-1)?.id ?? 0
    const sent = (): void => { if (readDraft(chatId) === text) keepDraft(chatId, '') }
    try {
      await settleRemovals(`msg:${chatId}:`)
      update(await api.chats.send(chatId, text, options()))
      sent()
      refresh('chatPartners')
    } catch (error) {
      const now = await api.chats.open(chatId, false).catch(() => null)
      if (now) update(now)
      const saved = now?.messages.some((m) => !m.isBot && m.id > before) ?? false
      if (saved) sent()
      // Pas encore enregistré par Janitor : le texte revient dans la case, rien n'est perdu.
      else if (here.current) setDraft((d) => d || text)
      else if (!readDraft(chatId)) keepDraft(chatId, text)
      fail(saved ? 'new' : 'send', error)
    } finally {
      setSending(null)
    }
  }

  const blur = settings?.backgroundBlur ?? BACKGROUND_DEFAULTS.backgroundBlur
  const problem = !busy && !summing && sending === null && failed && (failed.mode !== 'send' || draft.trim()) ? failed : null
  return (
    <div className="chat" style={look} data-side={panel ? folded ? 'folded' : 'open' : undefined}>
      {settings?.background && models.data?.backgroundUrl && (
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          {/* Débord : le flou ne laisse pas de bord clair. */}
          <img src={models.data.backgroundUrl} alt="" data-chat-background className="absolute max-w-none object-cover" onError={(e) => { e.currentTarget.hidden = true }}
            style={{ inset: -2 * blur, width: `calc(100% + ${4 * blur}px)`, height: `calc(100% + ${4 * blur}px)`, opacity: (settings?.backgroundOpacity ?? BACKGROUND_DEFAULTS.backgroundOpacity) / 100, filter: blur ? `blur(${blur}px)` : undefined }} />
        </div>
      )}
      <header className="chat-head">
        <BackToList />
        <ShowList onShow={onShowList} />
        <div className="chat-who">
          <div className="chat-bot">
            <button type="button" data-bare className="chat-face" aria-label={`Show the picture of ${chat.name}`} disabled={!chat.avatarUrl} onClick={showPicture}><Face src={chat.avatarUrl} name={chat.name} className="size-8" /></button>
            <BotName chat={chat} />
          </div>
          <AppSelect<string> label="Model" className="chat-pick chat-model" value={active} disabled={known.length === 0} options={known.map((m) => [m.id, m.label] as const)} onChange={(id) => { setModel(id); setFavouriteModel(id) }}
            face={<><span className="truncate">{modelName}</span><ChevronDown aria-hidden className="size-3 shrink-0" /></>} />
        </div>
        <ChatActions chat={chat} rows={rows} onSwitch={onSwitch} onPanel={(tab) => { setPanel(tab); setFolded(false) }} />
      </header>

      <div className="relative min-h-0 min-w-0">
        <div ref={scroller} className="chat-list" onScroll={(e) => { stick.current = !far(e.currentTarget); setUp(!stick.current) }}>
          <ol aria-label="Messages">
            {chat.messages.length === 0 && chat.greetings[0] && <Message chat={chat} name={chat.name} face={chat.avatarUrl} onFace={showPicture} names={names} message={{ isBot: true, text: chat.greetings[0] }} />}
            {list.map((turn, i) => {
              const isLast = i === list.length - 1 && sending === null
              const at = Math.max(0, turn.findLastIndex((m) => m.isMain))
              const shown = turn[at]!
              // Pendant une nouvelle version, l'ancienne laisse sa place à celle qui arrive.
              if (busy && isLast && shown.isBot && live?.text && list.length > 1) return null
              const greeting = i === 0 && list.length === 1 && shown.isBot && chat.greetings.length > 1 ? Math.max(0, chat.greetings.indexOf(shown.text)) : -1
              const flip = turn.length > 1 && isLast ? { at, count: turn.length, go: (n: number) => attempt(() => api.chats.pick(chatId, turn[n]!.id)).then(update) }
                : greeting >= 0 ? { at: greeting, count: chat.greetings.length, go: (n: number) => attempt(() => api.chats.greeting(chatId, chat.greetings[n]!)).then(update) } : null
              return (
                <Message key={turn[0]!.id} chat={chat} onFace={showPicture} colorful={settings?.colorfulEditing} message={shown} {...who(shown)} names={names} tools={isLast && shown.isBot && !busy && !summing && (flip || list.length > 1) && (
                  <>
                    {flip && (
                      <>
                        <ActionButton size="icon-sm" variant="ghost" className={TOOL} aria-label="Previous version" disabled={flip.at === 0} action={() => flip.go(flip.at - 1)}><ChevronLeft /></ActionButton>
                        <span className="text-sm tabular-nums">{flip.at + 1}/{flip.count}</span>
                        <ActionButton size="icon-sm" variant="ghost" className={TOOL} aria-label="Next version" disabled={flip.at === flip.count - 1} action={() => flip.go(flip.at + 1)}><ChevronRight /></ActionButton>
                      </>
                    )}
                    {list.length > 1 && (
                      <>
                        <Button size="icon-sm" variant="ghost" className={TOOL} aria-label="Regenerate" title="Regenerate" onClick={() => void run('again')}><RefreshCw /></Button>
                        <Button size="icon-sm" variant="ghost" className={TOOL} aria-label="Continue" title="Continue" onClick={() => void run('continue')}><FastForward /></Button>
                      </>
                    )}
                  </>
                )} />
              )
            })}
            {sending !== null && <Message onFace={showPicture} chat={chat} name={me} face={persona ? persona.avatarUrl : myFace} names={names} message={{ isBot: false, text: sending }} />}
            {busy && (sending === null || live?.text) && <Message live onFace={showPicture} chat={chat} name={chat.name} face={chat.avatarUrl} names={names} message={{ isBot: true, text: live?.text ?? '' }} thinking={live?.thinking} />}
          </ol>
          {problem ? (
            <div role="alert" className="msg flex items-start gap-3 text-sm text-link">
              <p className="min-w-0 flex-1 self-center whitespace-pre-line [overflow-wrap:anywhere]">{problem.mode === 'send' && 'Not sent. '}{problem.message}</p>
              <Button size="sm" variant="secondary" onClick={() => void (problem.mode === 'send' ? send() : run(problem.mode))}><RefreshCw />Retry</Button>
            </div>
          ) : waiting && <div className="msg"><Button size="sm" variant="secondary" onClick={() => void run('new')}><RefreshCw />Get a reply</Button></div>}
        </div>
        {up && <button type="button" className="chat-down" aria-label="Go to the last message" title="Last message" onClick={() => { const el = scroller.current!; stick.current = true; el.scrollTop = el.scrollHeight }}><ArrowDown className="size-[18px]" /></button>}
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send() }} onClick={(e) => { if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest('button')) box.current?.focus() }}>
        <textarea ref={box} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Message ${chat.name}…`} aria-label="Your message" autoFocus={!MOBILE} enterKeyHint={MOBILE ? 'enter' : 'send'} onKeyDown={(e) => {
          // Au doigt, Entrée va à la ligne : la flèche envoie.
          if (MOBILE || e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          void send()
        }} />
        <div className="composer-row">
          <AppSelect<string> label="Persona" className="chat-pick chat-persona" value={persona?.id ?? ''} options={[['', models.data?.userName || 'My profile'] as const, ...mine.map((p) => [p.id, p.name] as const)]} onChange={(id) => { setPicked(id || null); setFavouritePersona(id || null) }}
            face={<><Face src={persona ? persona.avatarUrl : myFace} name={me} className="size-6 text-xs" /><span className="truncate">{me}</span></>} />
          {proxyRefused && <span className="min-w-0 flex-1 text-xs leading-4 text-link">This character doesn’t allow proxies.</span>}
          {/* La flèche ne prend pas le curseur : le clavier reste ouvert après l'envoi. */}
          <button type={halt ? 'button' : 'submit'} className={cn('chat-send', halt && 'is-stop')} aria-label={halt ?? 'Send'} title={halt ?? 'Send'} disabled={!halt && (!draft.trim() || sending !== null)} onMouseDown={(e) => e.preventDefault()} onClick={halt ? () => void api.chats.stop(chatId) : undefined}>
            <Swap on={Boolean(halt)} from={<ArrowUp className="size-5" />} to={<Square className="size-3.5 fill-current" />} />
          </button>
        </div>
      </form>
      {panel && <ChatPanel tab={panel} onTab={setPanel} onClose={() => setPanel(null)} folded={folded} onFold={setFolded} chat={chat} live={live} busy={busy || sending !== null} model={known.find((m) => m.id === active) ?? known[0]} modelName={modelName} options={options} />}
      {picture && chat.avatarUrl && <PictureWindow src={chat.avatarUrl.replace(/width=\d+/, 'width=1200')} name={chat.name} onClose={() => setPicture(false)} />}
    </div>
  )
}

/** Un bot choisi sans conversation précise : la plus récente s'ouvre. */
function Latest({ characterId, onShowList }: { characterId: string; onShowList?(): void }): ReactNode {
  const rows = useQuery({ queryKey: ['chatsWith', characterId], queryFn: () => api.chats.with(characterId), refetchOnMount: 'always' })
  const hidden = useHidden()
  // Une relecture ratée ne ferme pas la conversation déjà ouverte.
  if (rows.isError && !rows.data) return <Instead onShowList={onShowList}><Empty title="These chats couldn’t be read" action={<Button variant="secondary" onClick={() => void rows.refetch()}>Try again</Button>}>{rows.error.message}</Empty></Instead>
  if (rows.isPending) return <Instead onShowList={onShowList}><Waiting /></Instead>
  const first = rows.data.find((r) => !hidden.has(`chat:${r.id}`))
  if (!first) return <Instead onShowList={onShowList}><Empty title="No chat with this character" action={<ActionButton action={() => startChat(characterId)}>Start RP Chat</ActionButton>} /></Instead>
  return <Conversation key={first.id} chatId={first.id} onShowList={onShowList} onSwitch={(chatId) => go({ name: 'chats', tab: 'chats', characterId, chatId })} />
}

export default function Chats({ characterId, chatId, startModel, tabs }: { characterId?: string; chatId?: string; startModel?: string; tabs: ReactNode }): ReactNode {
  const open = Boolean(chatId || characterId)
  // Cachée seulement à côté d'une conversation : sans elle, l'écran serait vide.
  const [hide, setHide] = useState(() => localStorage.getItem(HIDE_KEY) === '1')
  const change = (next: boolean): void => {
    setHide(next)
    localStorage.setItem(HIDE_KEY, next ? '1' : '')
  }
  const onShowList = hide ? () => change(false) : undefined
  return (
    <div className="flex h-full">
      <aside aria-label="Your chats" className={cn('w-[300px] shrink-0 border-r border-edge max-[899px]:w-full max-[899px]:border-r-0', open && 'max-[899px]:hidden', open && hide && 'hidden')}><Partners current={characterId} tabs={tabs} onHide={open ? () => change(true) : undefined} /></aside>
      <section aria-label="Conversation" className={cn('min-w-0 flex-1', !open && 'max-[899px]:hidden')}>
        {chatId ? <Conversation key={chatId} chatId={chatId} startModel={startModel} onShowList={onShowList} onSwitch={(id) => go({ name: 'chats', tab: 'chats', characterId, chatId: id })} />
          : characterId ? <Latest key={characterId} characterId={characterId} onShowList={onShowList} />
            : <div className="grid h-full place-items-center p-8"><Empty title="Pick a chat">Your conversations are the same as on Janitor. To meet someone new, open a bot in Discover.</Empty></div>}
      </section>
    </div>
  )
}
