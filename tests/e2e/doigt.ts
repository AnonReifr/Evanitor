/** Ce qu'un écran de téléphone doit respecter ; partagé par les essais du téléphone. */
import { page } from './harness'

/** Ce qui déborde, défile deux fois, se coupe, ou reste trop petit pour un doigt. */
export const flaws = (): Promise<string[]> => page.evaluate(() => {
  const out: string[] = []
  const name = (el: Element): string => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)
  const what = (el: Element): string => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class')).slice(0, 60)}`
  const seen = (el: HTMLElement): boolean => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length > 0
  if (document.documentElement.scrollWidth > innerWidth) out.push(`la page déborde : ${document.documentElement.scrollWidth}`)
  if (document.querySelector('select')) out.push('une liste native')
  const top = document.querySelector('[role="dialog"]') ?? document.querySelector('main')!
  // Les zones qui défilent : jamais de côté (sauf la ligne d'onglets et les rangées d'images), jamais l'une dans l'autre.
  const tall: HTMLElement[] = []
  for (const el of document.querySelectorAll<HTMLElement>('body, body *')) {
    if (!seen(el)) continue
    const style = getComputedStyle(el)
    if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.closest('[role="tablist"], [data-row]')) {
      const right = el.getBoundingClientRect().right
      const wide = [...el.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > right + 1).slice(0, 3).map(what)
      out.push(`déborde de ${el.scrollWidth - el.clientWidth} px : ${what(el)} ← ${wide.join(' | ')}`)
    }
    if (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 && top.contains(el)) {
      const outer = tall.find((t) => t.contains(el))
      if (outer) out.push(`défile dans une autre zone : ${what(el)} dans ${what(outer)}`)
      tall.push(el)
    }
  }
  for (const el of top.querySelectorAll<HTMLElement>('button, [role=button], [role=tab], [role=menuitem], [role=option], input:not([type=file])')) {
    if (!seen(el) || el.closest('[aria-hidden="true"], .sr-only')) continue
    // Une case réagit sur toute son étiquette.
    const box = (el.getAttribute('type') === 'checkbox' ? el.closest('label') ?? el : el).getBoundingClientRect()
    if (!box.width || /switch|checkbox|radio/.test(el.getAttribute('role') ?? '')) continue
    // La zone du doigt peut dépasser le bouton dessiné (::after).
    const after = getComputedStyle(el, '::after'), at = (side: 'top' | 'right' | 'bottom' | 'left'): number => (after.content !== 'none' && after.position === 'absolute' ? Math.min(0, parseFloat(after[side]) || 0) : 0)
    const width = box.width - at('left') - at('right'), height = box.height - at('top') - at('bottom')
    if (width < 39.5 || height < 43.5) out.push(`trop petit (${width.toFixed(0)}×${height.toFixed(0)}) : ${name(el)}`)
    if ((box.right > innerWidth + 1 || box.left < -1) && !el.closest('[role="tablist"], [data-row]')) out.push(`sort de l'écran (${box.left.toFixed(0)}–${box.right.toFixed(0)}) : ${name(el)}`)
  }
  // Un choix côte à côte se lit en entier.
  for (const el of top.querySelectorAll<HTMLElement>('[role="radio"]')) if (seen(el) && [el, ...el.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 2 && s.clientWidth > 0)) out.push(`choix coupé : ${name(el)}`)
  return [...new Set(out)]
})

/** Le grand texte d'Android : la vue web multiplie chaque taille de texte. */
export const bigText = (by: number): Promise<void> => page.evaluate((by) => {
  // Un élément gardé d'une page à l'autre ne grandit qu'une fois.
  for (const el of document.querySelectorAll<HTMLElement>('[data-big]')) { el.style.fontSize = ''; el.style.lineHeight = '' }
  const all = [...document.querySelectorAll<HTMLElement>('body *')].map((el) => { const s = getComputedStyle(el); return [el, parseFloat(s.fontSize), parseFloat(s.lineHeight)] as const })
  for (const [el, size, line] of all) {
    el.dataset.big = ''
    el.style.fontSize = `${size * by}px`
    if (line) el.style.lineHeight = `${line * by}px`
  }
}, by)
