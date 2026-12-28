import type { CSSProperties } from 'react'
import type { ChatSettings } from '@shared/types'

/** Les mêmes polices, dans le même ordre, avec la valeur exacte que Janitor enregistre. */
export const FONTS: readonly (readonly [string, string])[] = [
  ['inherit', 'Default'], ['"Lexend", -apple-system, sans-serif', 'Lexend (Eye-Friendly)'], ['Arial, sans-serif', 'Arial'], ['"Courier New", monospace', 'Courier New'], ['Georgia, serif', 'Georgia'],
  ['"Comic Sans MS", cursive', 'Comic Sans'], ['Impact, sans-serif', 'Impact'], ['"Trebuchet MS", sans-serif', 'Trebuchet MS'], ['"Crimson Text", serif', 'Crimson Text'], ['"Poppins", sans-serif', 'Poppins'],
  ['"Jura", sans-serif', 'Jura'], ['"Dancing Script", cursive', 'Dancing Script'], ['"Berkshire Swash", cursive', 'Berkshire Swash'], ['"Rock Salt", cursive', 'Rock Salt'], ['"VT323", monospace', 'VT323 (Retro)'],
  ['"Press Start 2P", monospace', 'Press Start 2P (Pixel)'], ['"Monoton", cursive', 'Monoton']
]
/** Polices de Windows absentes de Linux et d'Android : la plus proche, fournie avec l'app. */
const NEAR: Record<string, string> = { '"Comic Sans MS", cursive': '"Comic Sans MS", "Comic Neue", cursive', 'Impact, sans-serif': 'Impact, Anton, sans-serif' }

/** Valeurs de départ de Janitor. Une couleur vide suit celle du texte. */
export const TEXT_DEFAULTS = { fontSize: 16, fontFamily: 'inherit', textColor: '#FFFFFF', italicColor: '#93959c', editColor: '#c2b3ff', boldColor: '', codeColor: '', dialogueColor: '' } as const
export type TextKey = keyof typeof TEXT_DEFAULTS
export const BACKGROUND_DEFAULTS = { backgroundOpacity: 10, backgroundBlur: 0 } as const

/** Couleurs de l'app tant que le compte garde celles de départ de Janitor : récit plus doux, dialogues en blanc. */
const OURS = { text: 'var(--text)', italic: 'var(--muted)', strong: 'var(--title)' }
const chosen = (colour: string | null | undefined, start: string): string | null => (colour && colour.toLowerCase() !== start.toLowerCase() ? colour : null)
/** Style à poser sur un bloc `chat-text`. */
export function textLook(s: ChatSettings | undefined): CSSProperties {
  if (!s) return {}
  const mine = chosen(s.textColor, TEXT_DEFAULTS.textColor)
  const strong = mine ?? OURS.strong
  const font = s.fontFamily || TEXT_DEFAULTS.fontFamily
  return {
    '--chat-text': mine ?? OURS.text, '--chat-italic': chosen(s.italicColor, TEXT_DEFAULTS.italicColor) ?? OURS.italic, '--chat-edit': s.editColor || TEXT_DEFAULTS.editColor,
    '--chat-bold': s.boldColor || strong, '--chat-code': s.codeColor || strong, '--chat-dialogue': s.dialogueColor || strong,
    '--chat-size': `${s.fontSize ?? TEXT_DEFAULTS.fontSize}px`, '--chat-font': NEAR[font] ?? font
  } as CSSProperties
}
