import { useEffect, useRef, type ReactNode } from 'react'
import { useTheme } from '@/lib/theme'

/** Fond d'écran d'un thème qui a une photo, fixe, déjà flouté et livré avec l'app : seul le contenu défile au-dessus.
 * Photo et voile sont dessinés une fois, à la taille de la fenêtre : les afficher n'est plus qu'une copie, sans mise à l'échelle ni dégradé à recalculer. */
export function Backdrop(): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null)
  const wallpaper = useTheme((t) => t.photo)
  useEffect(() => {
    if (!wallpaper) return
    // La photo du thème d'avant s'efface tout de suite : la nouvelle se dessine même à la même taille.
    if (ref.current) ref.current.width = 0
    const photo = new Image()
    const draw = (): void => {
      const canvas = ref.current
      if (!canvas || !photo.complete || !photo.naturalWidth) return
      const w = Math.round(window.innerWidth * devicePixelRatio), h = Math.round(window.innerHeight * devicePixelRatio)
      if (!w || !h || (canvas.width === w && canvas.height === h)) return
      canvas.width = w
      canvas.height = h
      const pen = canvas.getContext('2d', { alpha: false })!
      const scale = Math.max(w / photo.naturalWidth, h / photo.naturalHeight)
      const pw = photo.naturalWidth * scale, ph = photo.naturalHeight * scale
      pen.drawImage(photo, (w - pw) / 2, (h - ph) * 0.45, pw, ph)
      const veil = pen.createLinearGradient(0, 0, 0, h)
      const tones = getComputedStyle(document.documentElement)
      veil.addColorStop(0, tones.getPropertyValue('--photo-top').trim())
      veil.addColorStop(1, tones.getPropertyValue('--photo-bottom').trim())
      pen.fillStyle = veil
      pen.fillRect(0, 0, w, h)
    }
    photo.onload = draw
    photo.src = wallpaper
    window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [wallpaper])
  return wallpaper && <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 size-full bg-app" />
}
