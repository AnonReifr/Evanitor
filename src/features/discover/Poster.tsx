import type { ReactNode } from 'react'
import { localUrl, thumb } from '@/platform'
import { cn } from '@/lib/utils'

/** Quelques pixels suffisent : agrandis, ils sont flous d'eux-mêmes. Un filtre de flou, lui, se recalcule à chaque image affichée. */
const tinyOf = (src: string): string => (src.startsWith(localUrl('')) ? thumb(src.split('?')[0]!, 32) : src.replace(/width=\d+/, 'width=40'))

/**
 * Image d'un bot, toujours entière : la même, floue, remplit ce qui reste du cadre.
 * low : la petite image de la carte, déjà chargée. Elle tient la place en attendant la grande.
 */
export function Poster({ src, low, className }: { src: string; low?: string; className?: string }): ReactNode {
  const tiny = tinyOf(src)
  return (
    <span className={cn('relative block size-full overflow-hidden', className)}>
      {tiny !== src && <img src={tiny} alt="" aria-hidden="true" loading="lazy" decoding="async" className="absolute inset-0 size-full max-w-none scale-125 object-cover opacity-50" />}
      {low && low !== src && <img src={low} alt="" aria-hidden="true" decoding="sync" className="absolute inset-0 size-full object-contain" />}
      <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-contain" />
    </span>
  )
}
