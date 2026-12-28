import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { ArrowLeft, Plus, Search, SlidersHorizontal, X, type LucideIcon } from 'lucide-react'
import { useEscape } from '@/lib/escape'
import { fade, morph } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { Sheet, SheetItem } from './Sheet'
import { Button } from './ui/button'

export interface Tools {
  /** La recherche tient dans une icône, qui ouvre le champ sur la ligne du titre. */
  search?: { value: string; onChange(value: string): void; label: string; placeholder?: string }
  /** Filtres et tri : un seul panneau. on : un choix cache ou reclasse quelque chose, l'icône le montre. */
  filter?: { on: boolean; body: ReactNode; label?: string }
  /** L'action principale, ou un « + » qui en ouvre plusieurs. */
  main?: ReactNode
  /** Une icône de plus, quand la page n'a pas les deux autres. */
  extra?: ReactNode
}

/** Le texte ne s'étire jamais, et n'est jamais mêlé au titre : il arrive quand le titre est parti, et part avant qu'il revienne. */
const LEAVES = { opacity: 0, transition: { duration: fade.ms / 1000 } }
const COMES = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: LEAVES, transition: { duration: fade.ms / 1000 } } as const
const COMES_AFTER = { ...COMES, transition: { duration: fade.ms / 1000, delay: fade.ms / 1000 } } as const

/** L'en-tête d'une page sur téléphone : une ligne de 56 px. La loupe s'étire en champ de recherche et prend toute la ligne ; ×, Échap ou le retour la ramènent. */
export function PhoneHead({ title, back, search, filter, main, extra }: Tools & { title: ReactNode; back?(): void }): ReactNode {
  const [typing, setTyping] = useState(() => Boolean(search?.value))
  const [filtering, setFiltering] = useState(false)
  const field = useRef<HTMLInputElement>(null), loupe = useRef<HTMLButtonElement>(null)
  const open = typing && search !== undefined
  const id = useId()
  const shut = (): void => {
    search?.onChange('')
    setTyping(false)
  }
  useEscape(shut, open)
  // Le clavier s'ouvre tout de suite, sans attendre que le champ ait fini de s'étirer.
  const was = useRef(open)
  useLayoutEffect(() => {
    if (open && !search.value) field.current?.focus()
    if (was.current && !open) loupe.current?.focus()
    was.current = open
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <header className="phone-head" data-finding={open || undefined}>
      {back && <Button variant="ghost" size="icon" className="-ml-2" aria-label="Back" onClick={back}><ArrowLeft /></Button>}
      <h1 className="phone-title min-w-0 flex-1 truncate text-[22px] leading-tight font-bold">{title}</h1>
      {search && <Button variant="ghost" size="icon" aria-label={search.label} ref={loupe} className="relative" onClick={() => setTyping(true)}><m.span layoutId={`find${id}`} transition={morph} className="absolute inset-0" style={{ borderRadius: 14 }} /><m.span layoutId={`loupe${id}`} layoutCrossfade={false} transition={morph}><Search /></m.span></Button>}
      {filter && (
        <>
          <Button variant="ghost" size="icon" aria-label={filter.label ?? 'Filter and sort'} aria-haspopup="dialog" onClick={() => setFiltering(true)}><span className="relative"><SlidersHorizontal />{filter.on && <span aria-hidden className="absolute -top-1 -right-1 size-2 rounded-full bg-primary" />}</span></Button>
          <Sheet heading open={filtering} onClose={() => setFiltering(false)} title={filter.label ?? 'Filter and sort'}>{filter.body}</Sheet>
        </>
      )}
      {extra}
      {main}
      <AnimatePresence initial={false}>
        {open && (
          <label key="find" className="phone-find">
            <m.span layoutId={`find${id}`} transition={morph} className="phone-find-frame" style={{ borderRadius: 14 }} />
            <m.span layoutId={`loupe${id}`} layoutCrossfade={false} transition={morph} className="relative shrink-0"><Search aria-hidden className="size-[18px]" /></m.span>
            <m.input ref={field} {...COMES_AFTER} type="search" enterKeyHint="search" aria-label={search.label} placeholder={search.placeholder ?? search.label} autoComplete="off" value={search.value} onChange={(e) => search.onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
            <m.span {...COMES} className="relative"><Button variant="ghost" size="icon" aria-label="Close the search" onClick={shut}><X /></Button></m.span>
          </label>
        )}
      </AnimatePresence>
    </header>
  )
}

/** Le « + » corail : une action part tout de suite, plusieurs s'ouvrent dans un panneau. */
export function PlusButton({ label, items, className }: { label: string; items: { label: string; icon: LucideIcon; run(): unknown }[]; className?: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const only = items.length === 1 ? items[0] : undefined
  return (
    <>
      <Button size="icon" className={cn('ml-1', className)} aria-label={label} onClick={() => (only ? void only.run() : setOpen(true))}><Plus /></Button>
      <Sheet heading open={open} onClose={() => setOpen(false)} title={label}>
        {items.map((item) => <SheetItem key={item.label} icon={item.icon} onClick={() => { setOpen(false); void item.run() }}>{item.label}</SheetItem>)}
      </Sheet>
    </>
  )
}
