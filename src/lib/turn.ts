/** D'un onglet ou d'un choix du menu à l'autre : le contenu glisse un peu dans le sens de la pilule, avec un fondu. */
import { fade, quick, useMotion } from './motion'

const SLIDE_PX = 16
/** Un écran chargé à la demande arrive un peu après le clic. Au-delà, il n'a plus à glisser. */
const LATE_MS = 1000

interface Turn { group: string; axis: 'x' | 'y'; way: number; at: number }
let next: Turn | null = null

/** Au clic, avant de changer d'écran. from et to : les rangs dans la barre. */
export function turnTo(group: string, from: number, to: number, axis: 'x' | 'y' = 'x'): void {
  next = from < 0 || to < 0 || from === to ? null : { group, axis, way: Math.sign(to - from), at: performance.now() }
}
/** Le nouvel écran est là : ces morceaux y entrent. Rend vrai si un clic l'a demandé et que la pilule doit s'étirer. */
export function turned(group: string, parts: Iterable<Element>): boolean {
  const turn = next
  if (!turn || turn.group !== group) return false
  next = null
  const { pace } = useMotion.getState()
  if (pace === 'off' || performance.now() - turn.at > LATE_MS) return false
  const time = pace === 'calm' ? fade : quick
  for (const el of parts) {
    // Une vraie page du site est posée par-dessus, là où sa place est mesurée : elle ne glisse pas.
    const moves = pace === 'full' && !el.matches('[data-page]') && !el.querySelector('[data-page]')
    const from = moves ? { opacity: 0, transform: `translate${turn.axis.toUpperCase()}(${-SLIDE_PX * turn.way}px)` } : { opacity: 0 }
    el.animate([from, moves ? { opacity: 1, transform: 'none' } : { opacity: 1 }], { duration: time.ms, easing: time.easing })
  }
  return pace === 'full'
}
