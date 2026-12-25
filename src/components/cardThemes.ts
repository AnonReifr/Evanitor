/**
 * Thèmes des cartes de bots, choisis par tag.
 *
 * Pour en ajouter un : copie un bloc de THEMES et change ses valeurs.
 * - tags   : tags entiers, en minuscules, sans le #. « 2025 » n'active pas « holidays2025 ».
 * - bar    : fond de la barre du titre (une couleur ou un dégradé CSS).
 * - text   : couleur du titre.
 * - accent : bordure, point des chats et @créateur.
 * - decor  : 'lights' (guirlande sous le titre), 'snowflake', { emoji: '🌸' }, { badge: '2025' }, ou rien.
 * Une carte prend un seul thème : celui du premier tag trouvé dans la liste du bot.
 */
export type CardDecor = 'lights' | 'snowflake' | { emoji: string } | { badge: string }
export interface CardTheme { id: string; tags: string[]; bar: string; text: string; accent: string; decor?: CardDecor }

export const THEMES: CardTheme[] = [
  {
    id: 'christmas', tags: ['christmas', 'xmas', 'santa', 'merrychristmas', 'christmas2024'],
    bar: 'linear-gradient(90deg, #7A1220, #4A0B14)', text: '#FFFFFF', accent: '#E5484D', decor: 'lights'
  },
  {
    id: 'winter', tags: ['holidays2025', 'holiday2025', 'winterholiday2025'],
    // Les deux premières couches font le givre : un reflet en biais et un bord blanc.
    bar: 'linear-gradient(115deg, rgba(255,255,255,.7), rgba(255,255,255,0) 30%, rgba(255,255,255,.5) 48%, rgba(255,255,255,0) 66%), linear-gradient(0deg, rgba(255,255,255,.6), rgba(255,255,255,0) 30%), linear-gradient(90deg, #DCE4EC, #B9C5D2)',
    text: '#12141F', accent: '#DCE8F5', decor: 'snowflake'
  },
  {
    id: 'spring', tags: ['springfever'],
    bar: 'linear-gradient(90deg, #F6C6D6, #CFE6C8)', text: '#2A1A24', accent: '#F2A9C2', decor: { emoji: '🌸' }
  },
  {
    id: 'valentine', tags: ['thevalentine'],
    bar: '#3D0A1C', text: '#FFC2D4', accent: '#FF6F9C'
  },
  {
    id: 'beach', tags: ['passporttopages', 'reddit', 'redditevent', 'redditevents'],
    bar: 'linear-gradient(90deg, #4FD0C8, #E9CF9C)', text: '#0B2A2E', accent: '#4FD0C8', decor: { emoji: '🌴🐚' }
  },
  {
    id: 'matrix', tags: ['2025'],
    bar: '#020A04', text: '#39FF6A', accent: '#1FD655', decor: { badge: '2025' }
  },
  {
    id: 'halloween', tags: ['halloween', 'halloween2024', 'spooktober', 'kinktober', 'kinktober2024'],
    bar: '#0A0705', text: '#FF9A3D', accent: '#FF7A1A', decor: { emoji: '🎃' }
  }
]

/** Le petit ♪ s'ajoute à n'importe quel thème, si le bot a une piste SoundCloud. */
const MUSIC_TAGS = ['musicmania2']

const clean = (tag: string): string => tag.trim().replace(/^#+/, '').toLowerCase()
const byTag = new Map(THEMES.flatMap((theme) => theme.tags.map((tag) => [clean(tag), theme] as const)))

export function themeOf(tags: readonly string[]): CardTheme | undefined {
  for (const tag of tags) {
    const theme = byTag.get(clean(tag))
    if (theme) return theme
  }
  return undefined
}
export const hasMusicTag = (tags: readonly string[]): boolean => tags.some((tag) => MUSIC_TAGS.includes(clean(tag)))
