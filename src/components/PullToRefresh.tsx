import { useRef, useState, type ReactNode, type TouchEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

const FAR = 70
/** Au doigt, tirer la page vers le bas la relit. Seulement depuis le haut de la page : ailleurs, elle défile. */
export function PullToRefresh({ onRefresh, on = true, children }: { onRefresh(): Promise<unknown>; on?: boolean; children: ReactNode }): ReactNode {
  const [pulled, setPulled] = useState(0)
  const [busy, setBusy] = useState(false)
  const from = useRef<{ x: number; y: number } | null>(null)
  const start = (e: TouchEvent<HTMLElement>): void => {
    const page = e.currentTarget.closest('.phone-page')
    const finger = e.touches[0]!
    from.current = on && !busy && e.touches.length === 1 && page && page.scrollTop <= 0 ? { x: finger.clientX, y: finger.clientY } : null
  }
  const move = (e: TouchEvent<HTMLElement>): void => {
    if (!from.current) return
    const finger = e.touches[0]!, y = finger.clientY - from.current.y
    // Le doigt part de côté ou vers le haut : ce n'est pas ce geste.
    if (y < -6 || Math.abs(finger.clientX - from.current.x) > Math.max(24, y)) { from.current = null; setPulled(0); return }
    setPulled(Math.min(FAR + 20, Math.max(0, y) / 1.6))
  }
  const end = (): void => {
    const enough = from.current !== null && pulled >= FAR
    from.current = null
    setPulled(0)
    if (!enough) return
    setBusy(true)
    void onRefresh().finally(() => setBusy(false))
  }
  const height = busy ? 48 : pulled
  return (
    <div onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={() => { from.current = null; setPulled(0) }}>
      <div role="status" aria-label={busy ? 'Refreshing' : undefined} className={cn('grid place-items-center overflow-hidden', !pulled && 'transition-[height] duration-200')} style={{ height }}>
        {height > 0 && <Loader2 className={cn('size-6', busy ? 'animate-spin text-primary' : pulled >= FAR ? 'text-primary' : 'text-muted-foreground')} style={busy ? undefined : { transform: `rotate(${pulled * 3}deg)` }} />}
      </div>
      {children}
    </div>
  )
}
