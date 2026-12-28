/** Toutes les durées et courbes de l'app, et le réglage Settings > General > Animations. Rien d'autre ne fixe un temps. */
import { create } from 'zustand'
import { calm } from './screen'

/** Bouton → menu, recherche, fenêtre : un ressort, sans rebond visible. */
export const morph = { type: 'spring', stiffness: 420, damping: 38 } as const
/** Onglets, icônes, états. */
export const quick = { ms: 180, easing: 'ease-out' } as const
/** Tout le reste. */
export const fade = { ms: 150, easing: 'ease' } as const
/** Panneaux qui montent du bas. */
export const sheet = { ms: 220, easing: 'ease-out' } as const

/** D'un thème à l'autre. */
const theme = { ms: 250, easing: 'ease' } as const

/** La pilule s'étire un peu en glissant d'un choix à l'autre. */
export const STRETCH = 1.08
/** « Copy » reste un ✓ ce temps-là. */
export const COPIED_MS = 1500

/** Une carte attend un peu avant de se soulever : la souris ne fait souvent que passer. */
const PAUSE_MS = 100

export const LEVELS = [['full', 'Full'], ['light', 'Light'], ['off', 'Off']] as const
/** light : pas de morphing. */
export type Level = (typeof LEVELS)[number][0]
/** calm : le système demande moins d'animations, il ne reste que des fondus. */
type Pace = Level | 'calm'

const KEY = 'jcs.motion'
const kept = (): Level => LEVELS.find(([id]) => id === localStorage.getItem(KEY))?.[0] ?? 'full'
export const useMotion = create<{ level: Level; pace: Pace }>(() => ({ level: 'full', pace: 'full' }))

const root = document.documentElement
/** Les styles lisent les temps en variables, et le rythme dans data-motion (styles/motion.css). */
function apply(level: Level): void {
  const pace = calm.matches && level !== 'off' ? 'calm' : level
  root.dataset.motion = pace
  useMotion.setState({ level, pace })
}
for (const [name, t] of Object.entries({ quick, fade, slide: sheet, theme })) {
  root.style.setProperty(`--${name}`, `${t.ms}ms`)
  root.style.setProperty(`--${name}-ease`, t.easing)
}
root.style.setProperty('--pause', `${PAUSE_MS}ms`)
apply(kept())
calm.addEventListener('change', () => apply(useMotion.getState().level))

export function setMotion(level: Level): void {
  localStorage.setItem(KEY, level)
  apply(level)
}
/** Rien ne doit bouger : ni glissement, ni clignotement. */
export const still = (): boolean => ['calm', 'off'].includes(useMotion.getState().pace)
