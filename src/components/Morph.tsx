/** Ce qui se transforme : la pilule d'une barre, une icône en une autre. Les temps viennent de lib/motion.ts. */
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Check, Copy, Heart, UserPlus } from 'lucide-react'
import { LazyMotion, MotionConfig, MotionGlobalConfig } from 'motion/react'
import * as m from 'motion/react-m'
import { COPIED_MS, quick, STRETCH, useMotion } from '@/lib/motion'
import { copyText } from '@/lib/state'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

const features = (): Promise<typeof import('@/lib/motionFeatures').default> => import('@/lib/motionFeatures').then((all) => all.default)
/** Light, Off et « moins d'animations » : rien ne change de forme. */
export function Moving({ children }: { children: ReactNode }): ReactNode {
  const pace = useMotion((s) => s.pace)
  MotionGlobalConfig.skipAnimations = pace === 'off'
  return <LazyMotion features={features} strict><MotionConfig reducedMotion={pace === 'full' ? 'never' : 'always'}>{children}</MotionConfig></LazyMotion>
}

const GLIDE = { duration: quick.ms / 1000, ease: 'easeOut' } as const
/** Le fond du choix actif : un seul par barre, il glisse de l'un à l'autre en s'étirant un peu. on : ce choix ; tant qu'il ne change pas, rien ne bouge. */
export function Pill({ bar, on, stretch, className }: { bar: string; on: string | number; stretch: boolean; className: string }): ReactNode {
  return (
    <m.span aria-hidden layoutId={bar} layoutDependency={on} transition={GLIDE} className="absolute inset-0 -z-1">
      <m.span initial={false} animate={stretch ? { scaleX: [1, STRETCH, 1] } : undefined} transition={GLIDE} className={cn('absolute', className)} />
    </m.span>
  )
}

/** Deux choses à la même place : l'une devient l'autre. Le bouton garde sa taille, rien ne bouge autour. Celle qui part n'est déjà plus lue. */
export function Swap({ on, from, to, className }: { on: boolean; from: ReactNode; to: ReactNode; className?: string }): ReactNode {
  return <span className={cn('swap', className)} data-on={on || undefined}><span aria-hidden={on || undefined}>{from}</span><span aria-hidden={!on || undefined}>{to}</span></span>
}
export const HeartIcon = ({ on, className }: { on: boolean; className?: string }): ReactNode => (
  <Swap on={on} from={<Heart className={className} />} to={<Heart className={cn('fill-primary text-primary', className)} />} />
)
export const FollowFace = ({ on, plain = false }: { on: boolean; plain?: boolean }): ReactNode => (
  <Swap on={on} className="is-words" from={<>{!plain && <UserPlus />}Follow</>} to={<>Following<Check /></>} />
)

/** ✓ un moment après une copie réussie. */
export function useCopied(): [boolean, (text: string, said?: string) => void] {
  const [done, setDone] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return [done, (text, said) => void copyText(text, said).then((ok) => {
    if (!ok) return
    setDone(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setDone(false), COPIED_MS)
  })]
}
export const CopyIcon = ({ done, className }: { done: boolean; className?: string }): ReactNode => <Swap on={done} from={<Copy className={className} />} to={<Check className={className} />} />
export function CopyButton({ text, said, children, ...props }: Omit<ComponentProps<typeof Button>, 'onClick'> & { text: string | (() => string); said?: string }): ReactNode {
  const [done, copy] = useCopied()
  return <Button {...props} onClick={() => copy(typeof text === 'string' ? text : text(), said)}><CopyIcon done={done} />{children}</Button>
}
