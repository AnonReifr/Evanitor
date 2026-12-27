import { useEffect, useRef, type RefObject } from 'react'
import type { PlayBounds } from '@shared/types'

/** Menus, fenêtres de dialogue, recherche : une page web passerait par-dessus, on la cache pendant ce temps. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]'
interface Page { show(bounds: PlayBounds): Promise<unknown>; move(bounds: PlayBounds): Promise<unknown>; hide(): Promise<unknown> }

/** Pose une vraie page web sur un emplacement de l'écran, et l'y garde. key : une autre page la remplace ; null : rien à montrer. */
export function usePage(key: string | null | undefined, page: Page): RefObject<HTMLDivElement | null> {
  const frame = useRef<HTMLDivElement>(null), now = useRef(page)
  now.current = page
  useEffect(() => {
    const el = frame.current
    if (!el || !key) return
    let visible = false, alive = true
    const bounds = (): PlayBounds => {
      const r = el.getBoundingClientRect()
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    }
    const sync = (): void => {
      if (!alive) return
      if (document.querySelector(OVERLAY) !== null) {
        if (visible) void now.current.hide()
        visible = false
      } else if (!visible) {
        visible = true
        // La page a pu changer de place pendant que la vue se préparait.
        void now.current.show(bounds()).then(() => { if (alive && visible) void now.current.move(bounds()) })
      } else {
        void now.current.move(bounds())
      }
    }
    sync()
    // Ouverte pendant que l'écran entre en glissant : sa place n'est la bonne qu'à la fin.
    const sliding = document.getAnimations().filter((a) => a.effect instanceof KeyframeEffect && a.effect.target?.contains(el) && a.effect.getComputedTiming().iterations !== Infinity)
    if (sliding.length > 0) void Promise.allSettled(sliding.map((a) => a.finished)).then(sync)
    const resize = new ResizeObserver(sync)
    resize.observe(el)
    window.addEventListener('resize', sync)
    const overlays = new MutationObserver(sync)
    overlays.observe(document.body, { childList: true, subtree: false })
    return () => {
      alive = false
      resize.disconnect()
      overlays.disconnect()
      window.removeEventListener('resize', sync)
      void now.current.hide()
    }
  }, [key])
  return frame
}
