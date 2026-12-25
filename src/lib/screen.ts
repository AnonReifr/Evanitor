import { useSyncExternalStore } from 'react'

/** Téléphone : sous 700 px de large (variante « small: » dans styles/index.css). */
const small = matchMedia('(max-width: 699px)')
export const isSmall = (): boolean => small.matches
/** Réglage du système : moins d'animations. */
export const calm = matchMedia('(prefers-reduced-motion: reduce)')
const listen = (run: () => void): (() => void) => {
  small.addEventListener('change', run)
  return () => small.removeEventListener('change', run)
}
export const useSmall = (): boolean => useSyncExternalStore(listen, isSmall)
