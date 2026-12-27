import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Asleep } from '@/lib/asleep'
import { useEscape } from '@/lib/escape'
import { fade, useMotion } from '@/lib/motion'
import { useUi, type View } from '@/lib/state'

type Base = Extract<View, { name: 'discover' }>
type Top = Extract<View, { name: 'discoverBot' | 'creator' }>
export type Layer = Base | Top
const isTop = (view: Layer): view is Top => view.name !== 'discover'
const keyOf = (view: Top): string => `${view.name}-${view.id}`

/** La grille sur laquelle cette page est posée, s'il y en a une : la dernière, si je n'ai ouvert que des bots et des créateurs depuis. */
function baseOf(view: Layer, past: View[]): Base | null {
  if (!isTop(view)) return view
  const at = past.findLastIndex((v) => v.name !== 'discoverBot' && v.name !== 'creator'), found = past[at]
  return found?.name === 'discover' ? found : null
}

/** Une touche fait d'abord sortir de la case où j'écris : fermer la page effacerait mon texte. */
function leave(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea, [contenteditable]')) document.activeElement.blur()
  else if (['discoverBot', 'creator'].includes(useUi.getState().view.name)) useUi.getState().back()
}

/**
 * Une page posée sur la grille de Discover, qui arrive en fondu. La grille reste là, cachée et au repos : au retour, elle est à la même place.
 * grid et page dessinent chacune leur couche.
 */
export function Layers({ view, grid, page }: { view: Layer; grid(view: Base): ReactNode; page(view: Top): ReactNode }): ReactNode {
  const past = useUi((s) => s.past)
  const base = baseOf(view, past), top = isTop(view) ? view : null
  // La grille ne se redessine pas à chaque départ et à chaque arrivée.
  const cards = useMemo(() => base && grid(base), [base]) // eslint-disable-line react-hooks/exhaustive-deps
  const under = useRef<HTMLDivElement>(null), over = useRef<HTMLDivElement>(null)
  const before = useRef(view)
  useLayoutEffect(() => {
    const from = before.current
    before.current = view
    if (isTop(from) === isTop(view)) return
    const shown = isTop(view) ? over.current : under.current
    if (useMotion.getState().pace !== 'off') shown?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade.ms, easing: fade.easing })
    // Le clavier suit : sur la page ouverte, puis de nouveau sur la carte.
    const back = isTop(from) && under.current?.querySelector<HTMLElement>(`[data-opens="${CSS.escape(from.id)}"]`)
    ;(isTop(view) ? over.current : back || null)?.focus({ preventScroll: true })
  }, [view])
  useEscape(leave, top !== null && past.length > 0)
  return (
    <div className="relative h-full">
      {base && <div ref={under} className={top ? 'is-asleep absolute inset-0' : 'absolute inset-0'}><Asleep value={top !== null}>{cards}</Asleep></div>}
      {top && <div key={keyOf(top)} ref={over} tabIndex={-1} className="absolute inset-0 outline-none">{page(top)}</div>}
    </div>
  )
}
