/** Les thèmes de l'app. Pour en ajouter un : une ligne ici, et un fichier dans styles/themes/ avec les mêmes variables que les autres (à importer dans styles/index.css). */
import district from '../assets/district-night.webp'
import tokyo from '../assets/wallpaper-blur.webp'

export interface Theme {
  id: string
  name: string
  dark: boolean
  /** Photo du fond. Sans elle, rien ne se charge. */
  photo?: string
  /** Pour l'aperçu dans Settings ; bg sert aussi à la fenêtre avant le premier affichage. */
  look: { bg: string; panel: string; card: string; title: string; accent: string }
  /** Coins coupés et lignes fines, dans l'aperçu aussi. */
  cut?: string
}
export const THEMES: readonly [Theme, ...Theme[]] = [
  { id: 'paris-3', name: 'Paris 3.0', dark: true, photo: tokyo, look: { bg: '#0b0c16', panel: '#161826', card: '#2a2540', title: '#ffffff', accent: '#f2645a' } },
  { id: 'district', name: 'District', dark: true, photo: district, cut: 'rgba(143, 84, 245, 0.6)', look: { bg: '#050408', panel: '#050408', card: '#1a1229', title: '#8f54f5', accent: '#f102a9' } }
]
