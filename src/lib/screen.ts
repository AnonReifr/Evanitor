import { useSyncExternalStore } from 'react'

/** Téléphone : sous 700 px de large (variante « small: » dans styles/index.css). */
const small = matchMedia('(max-width: 699px)')
/** Le menu passe en bas. */
const narrow = matchMedia('(max-width: 899px)')
export const isSmall = (): boolean => small.matches
/** Réglage du système : moins d'animations. */
export const calm = matchMedia('(prefers-reduced-motion: reduce)')
const listen = (to: MediaQueryList) => (run: () => void): (() => void) => {
  to.addEventListener('change', run)
  return () => to.removeEventListener('change', run)
}
const onSmall = listen(small), onNarrow = listen(narrow)
export const useSmall = (): boolean => useSyncExternalStore(onSmall, isSmall)
export const useNarrow = (): boolean => useSyncExternalStore(onNarrow, () => narrow.matches)
