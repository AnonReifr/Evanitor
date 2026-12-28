/** Le thème choisi sur cet appareil. public/theme-boot.js le pose avant le premier affichage, à partir des mêmes clés. */
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { api } from '@/platform/api'
import { useMotion } from './motion'
import { THEMES, type Theme } from './themes'

const KEY = 'jcs.theme', SCHEME = 'jcs.theme.scheme'
/** Inconnu ou absent : le premier de la liste. */
const find = (id: string | null): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]
const root = document.documentElement
export const useTheme = create<Theme>(() => find(localStorage.getItem(KEY)))

function wear(theme: Theme): void {
  root.dataset.theme = theme.id
  root.classList.toggle('dark', theme.dark)
}
/** La fenêtre garde cette couleur pour son prochain démarrage. */
const tellWindow = ({ look, dark }: Theme): void => void api.app.look(look.bg, dark).catch(() => undefined)
wear(useTheme.getState())

/** Tout de suite, sans rien recharger : la page, sa position et le texte en cours restent. */
export function setTheme(id: string): void {
  const theme = find(id)
  if (theme === useTheme.getState()) return
  localStorage.setItem(KEY, theme.id)
  localStorage.setItem(SCHEME, theme.dark ? 'dark' : 'light')
  const change = (): void => {
    wear(theme)
    flushSync(() => useTheme.setState(theme, true))
  }
  const { pace } = useMotion.getState()
  // Un fondu d'une image à l'autre (styles/motion.css). Animations réduites, ou moteur trop ancien : d'un coup.
  if (pace === 'calm' || pace === 'off' || !document.startViewTransition) change()
  else document.startViewTransition(change)
  tellWindow(theme)
}
