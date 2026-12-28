import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { calm } from '@/lib/screen'
import type { CommentGif } from '@shared/types'
import { EMOJI, emojiUrl, type GifRef } from '@rules/comments'
import { api } from '@/platform/api'
import { cn } from '@/lib/utils'

const useCalm = (): boolean => useSyncExternalStore((run) => { calm.addEventListener('change', run); return () => calm.removeEventListener('change', run) }, () => calm.matches)

/** Les réponses déjà lues restent ici une semaine : revenir sur une page ne redemande rien à Janitor. */
const KEPT = 'jcs.gifs', WEEK = 7 * 86_400_000, MOST = 300
type Kept = Record<string, { at: number; gif: CommentGif }>
let kept: Kept | null = null
function remember(): Kept {
  if (kept) return kept
  try { kept = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as Kept } catch { kept = {} }
  for (const [k, v] of Object.entries(kept)) if (!v?.gif || Date.now() - v.at > WEEK) delete kept[k]
  return kept
}
async function read({ kind, slug }: GifRef): Promise<CommentGif | null> {
  const key = `${kind}:${slug}`, known = remember()[key]
  if (known) return known.gif
  const gif = await api.browse.gif(kind, slug)
  if (gif) {
    const all = remember()
    all[key] = { at: Date.now(), gif }
    for (const old of Object.keys(all).slice(0, -MOST)) delete all[old]
    localStorage.setItem(KEPT, JSON.stringify(all))
  }
  return gif
}

/** Le GIF ou le sticker d'un commentaire. Rien n'est demandé avant qu'il approche de l'écran ; son code ne se voit jamais. */
export function Gif({ gif: ref }: { gif: GifRef }): ReactNode {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false), [lost, setLost] = useState(false), [playing, setPlaying] = useState(false)
  const still = useCalm()
  useEffect(() => {
    if (near || !box.current) return
    const eye = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) setNear(true) }, { rootMargin: '500px' })
    eye.observe(box.current)
    return () => eye.disconnect()
  }, [near])
  const found = useQuery({ queryKey: ['gif', ref.kind, ref.slug], queryFn: () => read(ref), enabled: near, staleTime: Infinity, gcTime: Infinity, retry: false })
  const gif = found.data
  if (lost || found.isError || gif === null) return <p className="mt-1.5 text-sm text-faint">{ref.kind === 'sticker' ? 'Sticker unavailable' : 'GIF unavailable'}</p>
  const width = Math.min(ref.kind === 'sticker' ? 160 : 240, gif?.width ?? 240)
  const paused = still && !playing, src = gif && (paused ? gif.stillUrl : gif.animatedUrl)
  const title = gif?.title || (ref.kind === 'sticker' ? 'Sticker' : 'GIF')
  const body = src
    ? /\.(mp4|webm)$/i.test(new URL(src).pathname)
      ? <video src={src} aria-label={title} autoPlay loop muted playsInline className="size-full object-contain" onError={() => setLost(true)} />
      : <img src={src} alt={title} decoding="async" className="size-full object-contain" onError={() => setLost(true)} />
    : null
  return (
    <div ref={box} className="mt-1.5 max-w-full" style={{ width }}>
      <div className={cn('overflow-hidden rounded-[12px]', ref.kind === 'gif' && 'bg-well')} style={{ aspectRatio: gif ? `${gif.width} / ${gif.height}` : '4 / 3' }}>
        {gif && still ? <button type="button" data-bare aria-label={paused ? `Play ${title}` : `Pause ${title}`} onClick={() => setPlaying(!playing)} className="grid size-full place-items-center text-sm text-heading">{body ?? 'Play'}</button> : body}
      </div>
      <p aria-hidden className="mt-0.5 text-right text-[10px] leading-3 font-semibold tracking-wide text-faint">KLIPY</p>
    </div>
  )
}

/** « :nom: » devient son image animée. Si elle n'existe pas, le texte reste. */
const missing = new Set<string>()
function Emoji({ name }: { name: string }): ReactNode {
  const [lost, setLost] = useState(missing.has(name))
  if (lost) return `:${name}:`
  return <img src={emojiUrl(name)} alt={`:${name}:`} title={`:${name}:`} loading="lazy" className="mx-0.5 inline-block size-[1.6em] object-contain align-[-0.45em]" onError={() => { missing.add(name); setLost(true) }} />
}
export const withEmojis = (text: string): ReactNode => text.split(EMOJI).map((part, i) => (i % 2 ? <Emoji key={i} name={part} /> : <Fragment key={i}>{part}</Fragment>))
