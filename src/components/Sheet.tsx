import { useRef, type ReactNode, type TouchEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'

/** Un menu qui se ferme rend le curseur à son bouton, sauf si son action vient d'ouvrir une case à remplir. */
export const keepTyping = (e: Event): void => { if (document.activeElement?.matches('input, textarea, iframe')) e.preventDefault() }

/** Glisser vers le bas ferme le panneau, si rien ne défile encore sous le doigt. */
export function usePullDown(onClose: () => void): { onTouchStart(e: TouchEvent<HTMLElement>): void; onTouchMove(e: TouchEvent<HTMLElement>): void; onTouchEnd(e: TouchEvent<HTMLElement>): void; onTouchCancel(e: TouchEvent<HTMLElement>): void } {
  const from = useRef<number | null>(null)
  const pulled = useRef(0)
  const rest = (box: HTMLElement): void => {
    from.current = null
    pulled.current = 0
    box.style.transform = ''
  }
  return {
    onTouchStart: (e) => {
      const at = e.target as HTMLElement
      // Un menu ouvert depuis ce panneau remonte ses gestes jusqu'ici : ils ne sont pas pour lui.
      let scrolled = e.touches.length > 1 || !e.currentTarget.contains(at) || at.closest('input[type="range"], textarea, [data-hold]') !== null
      for (let box: HTMLElement | null = at; box && !scrolled; box = box === e.currentTarget ? null : box.parentElement) scrolled = box.scrollTop > 0
      from.current = scrolled ? null : e.touches[0]!.clientY
      pulled.current = 0
    },
    onTouchMove: (e) => {
      if (from.current === null) return
      pulled.current = Math.max(0, e.touches[0]!.clientY - from.current)
      e.currentTarget.style.transform = pulled.current > 6 ? `translateY(${pulled.current}px)` : ''
    },
    onTouchEnd: (e) => {
      const far = pulled.current > 70
      rest(e.currentTarget)
      if (far) onClose()
    },
    onTouchCancel: (e) => rest(e.currentTarget)
  }
}

/**
 * Panneau : il monte du bas sur téléphone, avec sa poignée, et s'ouvre sous le « ⋯ » sur ordinateur (styles .sheet).
 * heading : le titre se voit. Sinon il n'est lu que par les lecteurs d'écran.
 */
export function Sheet({ open, onClose, title, heading = false, aside, className, onOpenAutoFocus, onCloseAutoFocus = keepTyping, children }: {
  open: boolean; onClose(): void; title: string; heading?: boolean; aside?: ReactNode; className?: string; onOpenAutoFocus?(e: Event): void; onCloseAutoFocus?(e: Event): void; children: ReactNode
}): ReactNode {
  const pull = usePullDown(onClose)
  return (
    <Dialog open={open} onOpenChange={(on) => { if (!on) onClose() }}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus} className={cn('sheet', className)} {...pull}>
        <span aria-hidden className="sheet-handle" />
        <div className={cn('flex shrink-0 items-center justify-between gap-3 px-3', heading ? 'min-h-10 pb-1' : 'contents')}>
          <DialogTitle className={heading ? 'text-base leading-tight font-bold' : 'sr-only'}>{title}</DialogTitle>
          {aside}
        </div>
        <div className="sheet-body">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
export function SheetItem({ icon: Icon, danger, active, note, disabled, onClick, children }: { icon?: LucideIcon; danger?: boolean; active?: boolean; note?: ReactNode; disabled?: boolean; onClick(): void; children: ReactNode }): ReactNode {
  return (
    <button type="button" aria-current={active || undefined} disabled={disabled} onClick={onClick} className={cn('flex min-h-11 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[15px] hover:bg-hover disabled:opacity-45', danger ? 'text-destructive' : 'text-foreground', active && 'bg-tint/10 font-semibold text-heading')}>
      {Icon && <Icon className="size-[18px] shrink-0 stroke-[1.75]" />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {note !== undefined && <span className="shrink-0 text-sm text-faint tabular-nums">{note}</span>}
    </button>
  )
}
/** Une ligne d'un panneau de filtres : son nom, puis sa commande sur toute la largeur. */
export function SheetField({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return <div className="px-3 pb-3.5 last:pb-2"><p aria-hidden className="mb-1.5 text-sm font-medium text-muted-foreground">{label}</p>{children}</div>
}
