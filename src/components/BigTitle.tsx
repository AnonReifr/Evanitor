import type { ReactNode } from 'react'
import { useFit } from '@/lib/fit'

/** Un emoji garde ses couleurs quand le thème peint le titre en dégradé. */
const EMOJI = /(\p{Extended_Pictographic}(?:[\uFE0F\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*)/u
/** Grand titre : d'une page, ou d'un bot. Sa police et ses couleurs viennent du thème. */
export function BigTitle({ children, className, as: Tag = 'h1' }: { children: string; className: string; as?: 'h1' | 'p' }): ReactNode {
  const ref = useFit<HTMLHeadingElement & HTMLParagraphElement>(children)
  return <Tag ref={ref} className={`big-title ${className}`}>{children.split(EMOJI).map((part, i) => (i % 2 ? <span key={i} className="title-emoji">{part}</span> : part))}</Tag>
}
