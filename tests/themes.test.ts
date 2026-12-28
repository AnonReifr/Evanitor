import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { THEMES } from '../src/lib/themes'

const read = (path: string): string => readFileSync(path, 'utf8')
/** Les variables d'un thème : son premier bloc, le reste du fichier est son décor. */
const variables = (id: string): Map<string, string> => {
  const text = read(`src/styles/themes/${id}.css`).replace(/\/\*[\s\S]*?\*\//g, ''), start = text.indexOf('{')
  return new Map([...text.slice(start, text.indexOf('}', start)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}
const light = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string): number => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}

/** Des couleurs qui ne sont pas celles de l'app : contenu écrit par l'utilisateur, thèmes de cartes par tag, données de Janitor, dessin d'une affiche. */
const CONTENT = [
  'src/components/cardThemes.ts', 'src/lib/themes.ts', 'src/features/chats/chatLook.ts', 'src/features/lorebooks/menu.ts', 'src/features/characters/strip.ts',
  'src/features/characters/Bio.tsx', 'src/features/photocraft/Panel.tsx', 'src/features/photocraft/PhotoCraft.tsx', 'src/features/photocraft/render.ts', 'src/features/photocraft/store.ts'
]
/** Une ligne ou deux seulement : la neige d'une carte de Noël, l'année d'une carte 2025, l'arc-en-ciel d'un choix de couleur. */
const LINES: Record<string, RegExp> = {
  'src/components/BotCard.tsx': /viewBox="0 0 24 24"/, 'src/styles/cards.css': /#1fd655|#020a04|#39ff6a/, 'src/components/Pickers.tsx': /#f00, #ff0|#000, transparent/
}
/** Documents à part, faits pour le fond sombre de Janitor. À revoir avec le reste de District (étape 5). */
const LATER = ['src/features/characters/bioCanvas.ts']
const HARD = /#[0-9a-f]{6}(?:[0-9a-f]{2})?\b|#[0-9a-f]{3,4}(?=['"; ),\]])|\brgba?\(|\bhsla?\(|\b(?:bg|text|border|from|via|to|fill|stroke|ring|shadow|outline|divide|decoration|caret)-(?:white|black|(?:gray|zinc|neutral|slate|stone|red|green|emerald|amber|yellow|orange|pink|rose|blue|sky|violet|purple|indigo|teal|cyan)-\d+)\b/i

describe('thèmes', () => {
  it('ont tous exactement les mêmes variables', () => {
    const [first, ...others] = THEMES.map((t) => [...variables(t.id).keys()])
    expect(first!.length).toBeGreaterThan(60)
    for (const names of others) expect(names).toEqual(first)
  })
  it('ont dans la liste la couleur de fond de leur fichier', () => {
    for (const t of THEMES) expect(variables(t.id).get('--bg'), t.id).toBe(t.look.bg)
  })
  it('sont chargés, et aucune variable utilisée ne manque', () => {
    const index = read('src/styles/index.css'), files = globSync('src/**/*.{css,tsx,ts}')
    for (const t of THEMES) expect(index).toContain(`./themes/${t.id}.css`)
    const all = files.map(read).join('\n'), known = new Set([...all.matchAll(/(--[\w-]+)['"]?\s*:/g)].map((m) => m[1]!))
    const motion = ['quick', 'fade', 'slide', 'theme'].flatMap((n) => [`--${n}`, `--${n}-ease`])
    const used = [...all.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!)
    expect([...new Set(used)].filter((n) => !known.has(n) && !motion.includes(n) && !['--pause'].includes(n) && !n.startsWith('--radix-'))).toEqual([])
  })
  it('aucune couleur écrite en dur dans les composants et les styles', () => {
    const found = globSync('src/**/*.{css,tsx,ts}').filter((f) => !f.includes('/rules/') && !f.includes('/themes/') && !CONTENT.includes(f) && !LATER.includes(f))
      .flatMap((f) => read(f).split('\n').flatMap((line, n) => (HARD.test(line) && !LINES[f]?.test(line) ? [`${f}:${n + 1} ${line.trim().slice(0, 120)}`] : [])))
    expect(found).toEqual([])
  })
  it('District se lit : 4,5 pour un texte, 3 pour une icône ou un grand titre', () => {
    const v = variables('district'), at = (n: string): string => v.get(`--${n}`)!
    const texts: [string, string][] = [
      ...['title', 'text', 'muted', 'faint', 'accent-text', 'danger', 'success', 'alert'].flatMap((t) => ['panel', 'field', 'sheet'].map((on) => [t, on] as [string, string])),
      ['on-accent', 'accent'], ['on-accent', 'accent-hover'], ['on-accent', 'selected'], ['on-selected', 'selected'], ['on-button', 'button'], ['on-danger', 'danger'], ['on-chip', 'chip'],
      ['on-card', 'card'], ['on-card-soft', 'card'], ['on-card-faint', 'card'], ['card-link', 'card'], ['on-count', 'card'], ['on-nav', 'nav'], ['on-nav-active', 'nav'],
      ['on-nav-low', 'nav-low'], ['on-nav-low-active', 'nav-low'], ['text', 'mine'], ['muted', 'mine'], ['bio-text', 'read'], ['text', 'bg'], ['muted', 'bg'], ['accent-text', 'bg']
    ]
    const icons: [string, string][] = [['accent', 'panel'], ['accent', 'bg'], ['decor', 'panel'], ['decor', 'bg'], ['border-strong', 'bg'], ['border-strong', 'panel'], ['nav-icon-active', 'nav'], ['nav-low-icon-active', 'nav-low'], ['focus', 'panel'], ['focus', 'bg'], ['focus', 'mine']]
    const low = (pairs: [string, string][], least: number): string[] => pairs.flatMap(([a, b]) => { const c = contrast(at(a), at(b)); return c < least ? [`${a} sur ${b} : ${c.toFixed(2)}`] : [] })
    expect([...low(texts, 4.5), ...low(icons, 3)]).toEqual([])
  })
})
