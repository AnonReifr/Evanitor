import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleX, Info, Loader2, MoreHorizontal, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSmall } from '@/lib/screen'
import { turned, turnTo } from '@/lib/turn'
import { BigTitle } from './BigTitle'
import { Pill } from './Morph'
import { PhoneHead, type Tools } from './PhoneHead'
import { keepTyping } from './Sheet'
import { Button } from './ui/button'
import { Switch } from './ui/switch'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export { AddChoice, Choice } from './AppSelect'
export { keepTyping }

/** Bouton qui reste désactivé pendant son action asynchrone. */
export function ActionButton({ action, children, disabled, ...props }: Omit<ComponentProps<typeof Button>, 'onClick'> & { action(): Promise<unknown> }): ReactNode {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={() => {
        setBusy(true)
        void action().finally(() => setBusy(false))
      }}
    >
      {busy && <Loader2 className="animate-spin" />}
      {children}
    </Button>
  )
}

export function Panel({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }): ReactNode {
  return (
    <section className={cn('glass-2 rounded-[22px] p-5', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">{title}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      )}
      {children}
    </section>
  )
}

/** En-tête de page : petit label japonais, grand titre. */
function PageHeader({ jp, title, intro, actions, size = 'text-[48px] max-[900px]:text-[38px]' }: { jp?: string; title: string; intro?: ReactNode; actions?: ReactNode; size?: string }): ReactNode {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {jp && <p className="jp-label mb-2" lang="ja">{jp}</p>}
        <BigTitle className={cn('page-title', size)}>{title}</BigTitle>
        {intro && <p className="mt-3 max-w-[68ch] text-muted-foreground">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/**
 * compact : onglets sur la ligne du titre et en-tête bas, pour laisser la place au contenu.
 * tools : ce que porte l'en-tête d'une ligne sur téléphone, où ni l'introduction ni le label japonais ne s'affichent.
 * back : l'écran d'où l'on vient, pour les pages sans onglets.
 */
export function Page({ jp, title, intro, actions, tabs, tools, back, compact = false, children }: { jp?: string; title: string; intro?: ReactNode; actions?: ReactNode; tabs?: ReactNode; tools?: Tools; back?(): void; compact?: boolean; children: ReactNode }): ReactNode {
  if (useSmall()) {
    return (
      <div className="phone-page">
        {tabs}
        <div data-slide>
          <PhoneHead title={title} back={back} {...(tools ?? { main: actions })} />
          <div className="px-4 pt-1 pb-8">{children}</div>
        </div>
      </div>
    )
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1400px] px-8 pt-6 pb-10 max-[900px]:px-4">
        {compact ? (
          <header className="mb-4">
            <div className="flex items-end justify-between gap-3">
              <div data-slide className="min-w-0">
                {jp && <p className="jp-label mb-1.5" lang="ja">{jp}</p>}
                <BigTitle className="page-title text-[38px]">{title}</BigTitle>
              </div>
              <div className="shrink-0">{tabs}</div>
            </div>
            {intro && <p data-slide className="mt-2 text-sm text-muted-foreground">{intro}</p>}
          </header>
        ) : (
          <>
            {tabs && <div className="mb-6">{tabs}</div>}
            <div data-slide><PageHeader jp={jp} title={title} intro={intro} actions={actions} /></div>
          </>
        )}
        <div data-slide>{children}</div>
      </div>
    </div>
  )
}

const ISSUE = {
  error: { icon: CircleX, tone: 'text-link', label: 'Blocking' },
  warning: { icon: AlertTriangle, tone: 'text-link', label: 'Warning' },
  info: { icon: Info, tone: 'text-muted-foreground', label: 'Info' },
  ok: { icon: CheckCircle2, tone: 'text-muted-foreground', label: 'OK' }
}
export function Issue({ level, children, detail }: { level: keyof typeof ISSUE; children: ReactNode; detail?: ReactNode }): ReactNode {
  const { icon: Icon, tone, label } = ISSUE[level]
  return (
    <li className="flex gap-2.5 py-1.5 text-sm">
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-label={label} />
      <div className="min-w-0">
        <div>{children}</div>
        {detail && <div className="mt-0.5 break-words text-muted-foreground">{detail}</div>}
      </div>
    </li>
  )
}

/** La signature d'un thème, montrée seulement par ceux qui en ont une (styles/themes). */
export const Mark = ({ className }: { className?: string }): ReactNode => <span aria-hidden className={cn('mark', className)} />

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): ReactNode {
  return (
    <div className="rounded-[22px] border border-dashed border-edge-strong bg-card px-6 py-12 text-center">
      <Mark />
      <p className="text-xl font-bold text-heading">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-[56ch] text-muted-foreground">{children}</p>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  )
}

export function Hint({ text, children }: { text: string; children: ReactNode }): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-72">{text}</TooltipContent>
    </Tooltip>
  )
}

/** Curseur : la partie choisie est en corail. */
export function Range({ id, value, min, max, step, onChange, label, disabled }: { id?: string; value: number; min: number; max: number; step: number; onChange(v: number): void; label?: string; disabled?: boolean }): ReactNode {
  const done = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
  return (
    <input id={id} type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}
      className="h-2 w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-40" style={{ background: `linear-gradient(90deg, var(--decor) ${done}%, var(--track) 0)`, borderRadius: 999 }} />
  )
}

/** Onglets d'une entrée du menu. Sur téléphone, une ligne soulignée : la seule de l'app qui glisse de côté. */
/** plain : sans son cadre de verre, dans une barre qui en a déjà un. */
export function TabBar<T extends string>({ value, tabs, plain = false, className, onChange }: { value: T; tabs: readonly (readonly [NoInfer<T>, string])[]; plain?: boolean; className?: string; onChange(tab: NoInfer<T>): void }): ReactNode {
  const small = useSmall()
  const bar = useRef<HTMLDivElement>(null)
  /** Les mêmes onglets, d'un écran à l'autre : la pilule passe de l'ancien au nouveau. */
  const group = `tabs-${tabs.map(([id]) => id).join('-')}`
  const [stretch, setStretch] = useState(false)
  useLayoutEffect(() => {
    if (bar.current) setStretch(turned(group, (bar.current.closest('[role="dialog"]') ?? document).querySelectorAll('[data-slide]')))
  }, [group, value])
  const choose = (id: T): void => {
    const rank = (tab: T): number => tabs.findIndex(([t]) => t === tab)
    turnTo(group, rank(value), rank(id))
    onChange(id)
  }
  useLayoutEffect(() => {
    const line = bar.current
    const tab = line?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (small && line && tab) line.scrollLeft = tab.offsetLeft - (line.clientWidth - tab.offsetWidth) / 2
  }, [small, value])
  return (
    <div ref={bar} role="tablist" className={cn(small ? 'phone-tabs' : plain ? 'tab-bar isolate inline-flex gap-0.5' : 'tab-bar glass-2 isolate inline-flex rounded-full p-1', className)}>
      {tabs.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => choose(id)}
          className={small ? undefined : cn('relative h-8 rounded-full text-sm', plain ? 'px-3.5' : 'px-5', 'font-semibold transition-colors', value === id ? 'text-on-selected' : 'text-muted-foreground hover:bg-hover hover:text-heading')}>{value === id && <Pill bar={group} on={value} stretch={stretch} className={small ? 'phone-line' : 'tab-pill inset-0 rounded-full bg-selected'} />}{label}</button>
      ))}
    </div>
  )
}

export interface MoreItem { label: string; icon: LucideIcon; run(): unknown; danger?: boolean; disabled?: boolean }
/** Le bouton « ⋯ » : les actions rares, à trois clics du menu. plain : sans cadre, pour une ligne de liste ou un message. */
export function More({ label, items, className, plain = false }: { label: string; items: (MoreItem | false | null | undefined)[]; className?: string; plain?: boolean }): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant={plain ? 'ghost' : 'secondary'} size={plain ? 'icon-sm' : 'icon'} className={className} aria-label={label}><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 p-1.5" onCloseAutoFocus={keepTyping}>
        {items.filter((i) => Boolean(i)).map((item, i) => {
          const { label: text, icon: Icon, run, danger, disabled } = item as MoreItem
          return <DropdownMenuItem key={`${i} ${text}`} disabled={disabled} className={cn(danger && 'text-destructive focus:text-destructive')} onSelect={() => void run()}><Icon /><span className="truncate">{text}</span></DropdownMenuItem>
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Field({ label, hint, htmlFor, children, aside }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode; aside?: ReactNode }): ReactNode {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
        {aside}
      </div>
      {children}
      {hint && <p className="mt-1.5 text-sm text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** Un groupe de réglages : un titre discret, puis une ligne par réglage dans un même cadre. */
export function SettingGroup({ title, hint, action, children }: { title?: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }): ReactNode {
  return (
    <section className="mb-8 last:mb-0 small:mb-5">
      {(title || action) && <div className="mb-2 flex min-h-8 items-end justify-between gap-3 px-1">{title && <h2 className="text-base">{title}</h2>}{action}</div>}
      <div className="glass-2 @container divide-y divide-edge rounded-[22px] px-5 small:rounded-[18px] small:px-4">{children}</div>
      {hint && <p className="mt-2 px-1 text-sm text-faint">{hint}</p>}
    </section>
  )
}
/** Où se garde un réglage du chat : sur le compte, que le site suit aussi, ou ici seulement. */
export type KeptIn = 'janitor' | 'app'
export const Kept = createContext<KeptIn | null>(null)
function KeptNote({ at }: { at?: KeptIn }): ReactNode {
  const around = useContext(Kept), kept = at ?? around
  return kept && <span className="text-xs font-normal text-faint">{kept === 'janitor' ? 'Synced with Janitor' : 'This app only'}</span>
}
/** Nom et aide à gauche, commande à droite. stack : la commande prend toute la largeur, dessous. quiet : le nom est déjà écrit juste au-dessus. */
export function SettingRow({ label, hint, htmlFor, aside, kept, stack = false, quiet = false, children }: { label: string; hint?: ReactNode; htmlFor?: string; aside?: ReactNode; kept?: KeptIn; stack?: boolean; quiet?: boolean; children?: ReactNode }): ReactNode {
  return (
    <div className={cn('grid gap-x-8 gap-y-2.5 py-3.5', !stack && children && 'items-center @lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]')}>
      <div className="min-w-0">
        <div className={cn('flex items-baseline justify-between gap-3', quiet && 'sr-only')}><span className="flex min-w-0 flex-wrap items-baseline gap-x-2"><label htmlFor={htmlFor} className="text-sm font-medium text-heading">{label}</label><KeptNote at={kept} /></span>{aside}</div>
        {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children && <div className="min-w-0">{children}</div>}
    </div>
  )
}
/** Un réglage oui ou non : toute la ligne se clique. */
export function SettingSwitch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange(on: boolean): void }): ReactNode {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 py-3.5">
      <span className="min-w-0"><span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-heading">{label}<KeptNote /></span>{hint && <span className="mt-0.5 block text-sm text-muted-foreground">{hint}</span>}</span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  )
}

/** Garde la place d'un bloc lourd, et ne le monte que lorsqu'il approche de l'écran. */
export function WhenSeen({ className, children }: { className?: string; children: ReactNode }): ReactNode {
  const [seen, setSeen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (seen || !box.current) return
    const eye = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) setSeen(true) }, { rootMargin: '200px' })
    eye.observe(box.current)
    return () => eye.disconnect()
  }, [seen])
  return <div ref={box} className={className}>{seen && children}</div>
}
