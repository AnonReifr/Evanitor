import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useTheme } from './theme'

const SMALLEST = 16
/**
 * Le titre ne doit pas avoir de marge intérieure à gauche ni à droite : elle fausserait la mesure.
 * Réduit un grand titre pour qu'il tienne sur le nombre de lignes du thème (--title-fit), sans couper un mot.
 * Un thème qui met 0 ne change rien.
 */
export function useFit<T extends HTMLElement>(text: string): RefObject<T | null> {
  const ref = useRef<T>(null)
  const theme = useTheme((t) => t.id)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.fontSize = ''
    const lines = Number(getComputedStyle(el).getPropertyValue('--title-fit'))
    if (!lines) return
    let width = -1
    const fit = (): void => {
      el.style.fontSize = ''
      // Le temps de mesurer : pas de transition, qui rendrait l'ancienne taille, et un mot trop long dépasse au lieu de se couper.
      el.style.transition = 'none'
      el.style.overflowWrap = 'normal'
      const css = getComputedStyle(el), pads = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom)
      const ratio = parseFloat(css.lineHeight) / parseFloat(css.fontSize), biggest = parseFloat(css.fontSize)
      const holds = (size: number): boolean => {
        el.style.fontSize = `${size}px`
        return el.scrollWidth <= el.clientWidth && el.clientHeight - pads <= size * ratio * lines + 2
      }
      let size = biggest
      if (!holds(size)) {
        let low = SMALLEST
        while (size - low > 1) { const half = Math.round((low + size) / 2); if (holds(half)) low = half; else size = half }
        // Un pixel de moins : la largeur mesurée est arrondie.
        size = Math.max(SMALLEST, low - 1)
      }
      el.style.fontSize = size === biggest ? '' : `${size}px`
      el.style.overflowWrap = ''
      void el.offsetWidth
      el.style.transition = ''
    }
    const eye = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit() } })
    eye.observe(el)
    // La police arrive parfois après le premier affichage : le titre se remesure avec elle.
    document.fonts.addEventListener('loadingdone', fit)
    return () => { document.fonts.removeEventListener('loadingdone', fit); eye.disconnect() }
  }, [text, theme])
  return ref
}
