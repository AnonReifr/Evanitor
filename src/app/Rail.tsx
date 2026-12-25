import { useState, type ReactNode } from 'react'
import { Compass, MessagesSquare, Palette, ShieldAlert, UserRound, Users, WandSparkles, type LucideIcon } from 'lucide-react'
import { api } from '@/platform/api'
import { attempt, chatOpen, craftOpen, enter, enterCreate, entryOf, go, useUi, type Entry } from '@/lib/state'
import { useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const ENTRIES: [Entry, string, LucideIcon][] = [
  ['discover', 'Discover', Compass], ['chats', 'Chats', MessagesSquare], ['characters', 'Characters', Users], ['studio', 'Studio', Palette]
]
const ITEM = 'relative flex w-full flex-col items-center justify-center gap-1 rounded-[16px] py-3 text-[11px] leading-none font-medium max-[899px]:h-13 max-[899px]:min-w-0 max-[899px]:flex-1 max-[899px]:py-1 small:text-[11px]'
const ACTIVE = 'bg-white/10 font-semibold text-white'
/** Réunis sous « Create » dans la barre du bas. */
const MAKING: Entry[] = ['characters', 'studio']
const IDLE = 'text-muted-foreground hover:bg-hover hover:text-white'

/** Le seul menu de l'app : à gauche, à la taille de son contenu, ou en bas sous 900 px. */
export function Rail(): ReactNode {
  const view = useUi((s) => s.view)
  const auth = useUi((s) => s.auth)
  const unread = useUi((s) => s.unread)
  const busy = useUi((s) => s.queue.length > 0 || s.setup.running)
  /** Android peut vider les images gardées : la silhouette revient en attendant la prochaine synchronisation. */
  const [lost, setLost] = useState<string | null>(null)
  const current = entryOf(view)
  const making = current !== null && MAKING.includes(current)
  const small = useSmall()
  /** La page ouverte par l'avatar, et celles qu'elle contient. */
  const mine = ['settings', 'notifications', 'following', 'workers'].includes(view.name)
  const connected = auth.status === 'connected'
  const name = connected ? auth.username || 'Account' : 'Account'
  return (
    <nav aria-label="Main menu" className={cn(chatOpen(view) && 'max-[899px]:hidden', craftOpen(view) && 'small:hidden', 'glass-1 fixed left-4 z-40 flex w-[92px] flex-col items-center gap-1 rounded-[24px] p-2 min-[900px]:top-1/2 min-[900px]:-translate-y-1/2 max-[899px]:bottom-4 max-[899px]:right-4 max-[899px]:h-17 max-[899px]:w-auto max-[899px]:flex-row max-[899px]:gap-0 small:right-2 small:bottom-2 small:left-2 small:p-1')}>
      <div className="flex w-full flex-col gap-1.5 max-[899px]:contents">
        {ENTRIES.map(([id, label, Icon]) => (
          <button key={id} type="button" aria-current={current === id ? 'page' : undefined} onClick={() => enter(id)} className={cn(ITEM, current === id ? ACTIVE : IDLE, MAKING.includes(id) && 'max-[899px]:hidden')}>
            <Icon className={cn('size-[23px] stroke-[1.75] max-[899px]:size-5', current === id && 'text-link')} />{label}
          </button>
        ))}
        {/* Barre du bas : ce qui sert à créer tient en un bouton. Sur téléphone il rouvre le dernier onglet, sinon son menu s'ouvre au-dessus. */}
        {small ? (
          <button type="button" aria-current={making ? 'page' : undefined} className={cn(ITEM, making ? ACTIVE : IDLE)} onClick={enterCreate}>
            <WandSparkles className={cn('size-5 stroke-[1.75]', making && 'text-link')} />Create
          </button>
        ) : <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-current={making ? 'page' : undefined} className={cn(ITEM, making ? ACTIVE : IDLE, 'min-[900px]:hidden')}>
              <WandSparkles className={cn('size-5 stroke-[1.75]', making && 'text-link')} />Create
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="center" sideOffset={12} className="w-56 p-1.5">
            {ENTRIES.filter(([id]) => MAKING.includes(id)).map(([id, label, Icon]) => (
              <DropdownMenuItem key={id} className={cn(current === id && 'font-semibold text-white')} onSelect={() => enter(id)}><Icon className={cn(current === id && 'text-link')} />{label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>
      <span aria-hidden className="my-1 h-px w-11 bg-edge-strong max-[899px]:hidden" />
      <button type="button" aria-label={`Settings${unread ? `, ${unread} new notifications` : ''}`} aria-current={mine ? 'page' : undefined} className={cn(ITEM, mine ? ACTIVE : IDLE)} onClick={() => { if (view.name !== 'settings' || view.section) go({ name: 'settings' }) }}>
        <span className="relative">
          {auth.avatarUrl && lost !== auth.avatarUrl
            ? <img src={auth.avatarUrl} alt="" onError={() => setLost(auth.avatarUrl)} className="size-9 rounded-full border-2 border-primary object-cover max-[899px]:size-7" />
            : <span className="grid size-9 place-items-center rounded-full border-2 border-primary bg-card max-[899px]:size-7"><UserRound className="size-[18px] stroke-[1.75]" /></span>}
          {(unread > 0 || busy) && <span className={cn('absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-ink bg-primary', !unread && 'opacity-60')} />}
        </span>
        <span className="max-w-full truncate max-[899px]:hidden">{name}</span>
      </button>
    </nav>
  )
}

export function BlockedBanner(): ReactNode {
  const auth = useUi((s) => s.auth)
  if (!auth.blocked) return null
  return (
    <div role="alert" className="glass-3 mb-4 flex flex-wrap items-center gap-3 rounded-[18px] px-4 py-3 text-sm">
      <ShieldAlert className="size-[18px] shrink-0 text-link" />
      <span className="min-w-0 flex-1">{auth.blocked} Sort it out yourself in the Janitor window: the app sends nothing until you resume.</span>
      <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.janitor.openPage('home', ''))}>Show the window</Button>
      <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.auth.resume())}>Resume</Button>
    </div>
  )
}
