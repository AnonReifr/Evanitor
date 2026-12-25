export type StripLayout = 'row' | 'column' | 'grid'
export const STRIP_LAYOUTS: [StripLayout, string][] = [['row', 'Side by side'], ['column', 'Stacked'], ['grid', 'Grid']]

export interface Box { x: number; y: number; width: number; height: number }
/** Place les images sans les couper en ligne ou en colonne ; en grille, chaque case a la même taille. */
export function layoutStrip(sizes: { width: number; height: number }[], layout: StripLayout, gap: number): { width: number; height: number; boxes: Box[] } {
  const boxes: Box[] = []
  if (layout === 'grid') {
    const cols = Math.ceil(Math.sqrt(sizes.length))
    const [w, h] = [640, 800]
    sizes.forEach((_, i) => boxes.push({ x: (i % cols) * (w + gap), y: Math.floor(i / cols) * (h + gap), width: w, height: h }))
  } else {
    const side = layout === 'row' ? 1024 : 1080
    let at = 0
    for (const s of sizes) {
      const long = Math.round(side * (layout === 'row' ? s.width / s.height : s.height / s.width))
      boxes.push(layout === 'row' ? { x: at, y: 0, width: long, height: side } : { x: 0, y: at, width: side, height: long })
      at += long + gap
    }
  }
  const width = Math.max(...boxes.map((b) => b.x + b.width))
  const height = Math.max(...boxes.map((b) => b.y + b.height))
  // 16 383 px est la limite d'un WebP ; 8 192 suffit pour une bio.
  const ratio = Math.min(1, 8192 / Math.max(width, height))
  const scale = (n: number): number => Math.round(n * ratio)
  return { width: scale(width), height: scale(height), boxes: boxes.map((b) => ({ x: scale(b.x), y: scale(b.y), width: scale(b.width), height: scale(b.height) })) }
}

export async function composeStrip(images: ImageBitmap[], layout: StripLayout, gap: number): Promise<Blob> {
  const plan = layoutStrip(images, layout, gap)
  const canvas = new OffscreenCanvas(plan.width, plan.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#0b0c16'
  ctx.fillRect(0, 0, plan.width, plan.height)
  images.forEach((image, i) => {
    const b = plan.boxes[i]!
    // La case est remplie en gardant les proportions : le débord est coupé au centre.
    const zoom = Math.max(b.width / image.width, b.height / image.height)
    const [w, h] = [b.width / zoom, b.height / zoom]
    ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 3, w, h, b.x, b.y, b.width, b.height)
  })
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.92 })
}
