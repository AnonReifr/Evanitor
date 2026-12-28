import { Fragment, useState, type ReactNode } from 'react'
import { IMAGES, MARKDOWN_IMAGE, pictureOf, picturesIn } from '@/lib/format'

/** Gras, italique, répliques entre guillemets, code et images de Janitor. Aucun HTML n'est interprété. */
export const INLINE = new RegExp(`(${MARKDOWN_IMAGE}|\\*\\*\\*[^*]+\\*\\*\\*|\\*\\*[^*]+\\*\\*|\\*[^*\\n]+\\*|(?<![\\w])_[^_\\n]+_(?![\\w])|"[^"\\n]+"|“[^”\\n]+”|\`[^\`\\n]+\`)`, 'g')

/** Une image du texte. Illisible : son adresse, plutôt qu'un vide. */
function Picture({ src, alt, small = false }: { src: string; alt: string; small?: boolean }): ReactNode {
  const [lost, setLost] = useState(false)
  if (lost) return <span className="my-2 block text-sm break-all text-faint">This image didn’t load: {src}</span>
  return <img src={src} alt={alt} loading="lazy" className={small ? 'max-h-40 max-w-full rounded-[12px]' : 'my-2 block max-h-96 max-w-full rounded-[14px]'} onError={() => setLost(true)} />
}
/** plain : ce que devient un morceau sans mise en forme (les emojis d'un commentaire). */
function inline(text: string, depth = 0, plain: (text: string) => ReactNode = (t) => t): ReactNode {
  if (depth > 3) return plain(text)
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return <Fragment key={i}>{plain(part)}</Fragment>
    const image = pictureOf(part)
    if (image) return <Picture key={i} {...image} />
    if (part.startsWith('***')) return <strong key={i}><em>{inline(part.slice(3, -3), depth + 1, plain)}</em></strong>
    if (part.startsWith('**')) return <strong key={i} className="font-semibold text-heading">{inline(part.slice(2, -2), depth + 1, plain)}</strong>
    if (part.startsWith('*') || part.startsWith('_')) return <em key={i} className="text-muted-foreground">{inline(part.slice(1, -1), depth + 1, plain)}</em>
    if (part.startsWith('`')) return <code key={i} className="rounded bg-tint/10 px-1 font-mono text-[0.9em]">{part.slice(1, -1)}</code>
    return <span key={i} className="text-heading">{part.charAt(0)}{inline(part.slice(1, -1), depth + 1, plain)}{part.at(-1)}</span>
  })
}
export function RichText({ text, plain }: { text: string; plain?(text: string): ReactNode }): ReactNode {
  return text.split(/\n{2,}/).map((block, i) => {
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(block)) return <hr key={i} className="my-3 border-edge" />
    const heading = /^#{1,6}\s+(.+)$/.exec(block)
    if (heading) return <p key={i} className="mb-3 font-semibold text-heading last:mb-0">{inline(heading[1]!, 0, plain)}</p>
    return <p key={i} className="mb-3 last:mb-0">{block.split('\n').map((line, n) => <Fragment key={n}>{n > 0 && <br />}{inline(line.replace(/^>\s?/, ''), 0, plain)}</Fragment>)}</p>
  })
}
/** Le texte tel quel, où seules les images deviennent des images. */
export function WithPictures({ text }: { text: string }): ReactNode {
  return text.split(IMAGES).map((part, i) => { const image = i % 2 ? pictureOf(part) : null; return image ? <Picture key={i} {...image} /> : <Fragment key={i}>{part}</Fragment> })
}
/** Sous un champ : les images que son texte montrera. */
export function PicturesOf({ text }: { text: string }): ReactNode {
  const found = text.includes('](') ? picturesIn(text) : []
  return found.length > 0 && <div role="group" aria-label="Images in this text" className="mt-2 flex flex-wrap items-start gap-2">{found.map((p) => <Picture key={p.src} small {...p} />)}</div>
}
