import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Plus, Search, SlidersHorizontal, X, type LucideIcon } from 'lucide-react'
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

/** L'en-tête d'une page sur téléphone : une ligne de 56 px. */
export function PhoneHead({ title, back, search, filter, main, extra }: Tools & { title: ReactNode; back?(): void }): ReactNode {
  const [typing, setTyping] = useState(() => Boolean(search?.value))
  const [filtering, setFiltering] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const open = typing && search !== undefined
  useEffect(() => { if (open && !search.value) field.current?.focus() }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (open) {
    return (
      <header className="phone-head">
        <label className="app-find m-0 min-w-0 flex-1">
          <Search aria-hidden className="size-4 shrink-0" />
          <input ref={field} type="search" enterKeyHint="search" aria-label={search.label} placeholder={search.placeholder ?? search.label} autoComplete="off" value={search.value} onChange={(e) => search.onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        </label>
        <Button variant="ghost" size="icon" aria-label="Close the search" onClick={() => { search.onChange(''); setTyping(false) }}><X /></Button>
      </header>
    )
  }
  return (
    <header className="phone-head">
      {back && <Button variant="ghost" size="icon" className="-ml-2" aria-label="Back" onClick={back}><ArrowLeft /></Button>}
      <h1 className="min-w-0 flex-1 truncate text-[22px] leading-tight font-bold">{title}</h1>
      {search && <Button variant="ghost" size="icon" aria-label={search.label} onClick={() => setTyping(true)}><Search /></Button>}
      {filter && (
        <>
          <Button variant="ghost" size="icon" aria-label={filter.label ?? 'Filter and sort'} aria-haspopup="dialog" onClick={() => setFiltering(true)}><span className="relative"><SlidersHorizontal />{filter.on && <span aria-hidden className="absolute -top-1 -right-1 size-2 rounded-full bg-primary" />}</span></Button>
          <Sheet heading open={filtering} onClose={() => setFiltering(false)} title={filter.label ?? 'Filter and sort'}>{filter.body}</Sheet>
        </>
      )}
      {extra}
      {main}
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
