import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { still } from '@/lib/motion'
import { hasMusicTag, themeOf, type CardDecor } from './cardThemes'
import { MessageSquare } from 'lucide-react'
import { siteCount } from '@rules/analysis'
import { formatNumber, plainText } from '@/lib/format'
import { thumb } from '@/platform'

export interface BotCardProps {
  title: string
  image: string | null
  tokens: number | null
  chats: number | null
  /** Janitor montre les messages sur ses cartes : le même nombre ici. */
  messages?: number | null
  /** HTML accepté : la carte n'en garde que le texte. */
  description?: string
  /** Choisissent le thème de la carte (lib/cardThemes.ts). */
  tags?: readonly string[]
  /** Piste SoundCloud du bot. Sans elle, pas de ♪. */
  music?: string
  badge?: 'PUBLIC' | 'PRIVATE' | null
  /** Le « ⋯ » de la carte. */
  menu?: ReactNode
  /** Sans lui, la carte est un simple aperçu. */
  onOpen?(): void
  creator?: string
  /** Mène à la page du créateur. */
  onCreator?(): void
  /** Le bot que la carte ouvre : au retour de sa page, le clavier la retrouve (app/Layers.tsx). */
  opens?: string
}

// ───────────── Décors ─────────────
/**
 * Guirlande : deux images (styles/cards.css) qui alternent. Une seule horloge pour toutes, et seulement pour celles à l'écran :
 * un fondu continu faisait redessiner chaque carte à chaque image.
 */
const seen = new Set<Element>()
let eye: IntersectionObserver | undefined
let clock: ReturnType<typeof setInterval> | undefined
const beat = (): void => { if (!still() && !document.hidden) for (const el of seen) el.classList.toggle('is-blink') }
function pace(): void {
  if (seen.size && clock === undefined) clock = setInterval(beat, 1600)
  if (!seen.size) { clearInterval(clock); clock = undefined }
}
const watch = (el: Element): (() => void) => {
  eye ??= new IntersectionObserver((list) => {
    for (const e of list) if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target)
    pace()
  })
  eye.observe(el)
  return () => { eye?.unobserve(el); seen.delete(el); pace() }
}
function Lights(): ReactNode {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => (ref.current ? watch(ref.current) : undefined), [])
  return <span ref={ref} className="bot-lights" aria-hidden="true" />
}
const Snowflake = (): ReactNode => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round">
    {[0, 60, 120].map((a) => <path key={a} transform={`rotate(${a} 12 12)`} d="M12 2v20M9.4 4.4 12 7l2.6-2.6M9.4 19.6 12 17l2.6 2.6" />)}
  </svg>
)
function Decor({ decor }: { decor: Exclude<CardDecor, 'lights'> }): ReactNode {
  if (decor === 'snowflake') return <span className="bot-decor" aria-hidden="true"><Snowflake /></span>
  if ('badge' in decor) return <span className="bot-decor bot-year" aria-hidden="true">{decor.badge}</span>
  return <span className="bot-decor" aria-hidden="true">{decor.emoji}</span>
}

/**
 * Carte de bot, la même partout : titre, image 4:5, texte, pied. Toutes ont la même hauteur (styles .bot-* dans styles/cards.css).
 * Hors de l'écran, elle n'est ni calculée ni dessinée.
 */
export function BotCard({ title, image, tokens, chats, messages, description, tags = [], music, badge, menu, onOpen, creator, onCreator, opens }: BotCardProps): ReactNode {
  const name = title || 'Untitled'
  const theme = themeOf(tags)
  const about = useMemo(() => plainText(description ?? '').slice(0, 400), [description])
  const style = theme && { '--bar': theme.bar, '--bar-text': theme.text, '--card-accent': theme.accent } as CSSProperties
  return (
    <article className="bot-card cut" data-theme={theme?.id} style={style}>
      {/* Couvre la carte : elle s'ouvre d'un clic n'importe où, et au clavier. */}
      {onOpen && <button type="button" className="bot-open" data-opens={opens} aria-label={name} onClick={onOpen} />}
      <div className={onOpen ? 'bot-head cursor-pointer' : 'bot-head'} title={name} onClick={onOpen}>
        <h3 className="bot-name">{name}</h3>
        {theme?.decor === 'lights' && <Lights />}
      </div>
      <div className="bot-pic">
        {image
          ? <img className="bot-img" src={thumb(image, 600)} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
          : <span className="bot-img bot-blank" aria-hidden="true">{name.charAt(0)}</span>}
        {badge && <span className={badge === 'PUBLIC' ? 'bot-badge is-public' : 'bot-badge'}>{badge}</span>}
        {music && hasMusicTag(tags) && <span className="bot-music" title="Has music">♪</span>}
        {theme?.decor && theme.decor !== 'lights' && <Decor decor={theme.decor} />}
      </div>
      <div className="bot-text">
        <div className="bot-creator">{creator && (onCreator
          ? <a role="link" tabIndex={0} title={`Open the page of @${creator}`} onClick={onCreator} onKeyDown={(e) => { if (e.key === 'Enter') onCreator() }}><span>@{creator}</span></a>
          : <span>@{creator}</span>)}</div>
        <p className="bot-desc">{about}</p>
      </div>
      <div className="bot-foot">
        <span className="bot-tokens">{short(tokens)} tokens</span>
        <span className="bot-chats" title={[chats !== null && `${formatNumber(chats)} chats`, messages != null && `${formatNumber(messages)} messages`].filter(Boolean).join(', ') || undefined}>
          <MessageSquare aria-hidden="true" />{messages != null ? <>{siteCount(messages)}<span className="sr-only"> messages</span></> : `${siteCount(chats)} chats`}
        </span>
      </div>
      {menu && <div className="bot-more">{menu}</div>}
    </article>
  )
}

/** 980, 1.5k, 50k, 123k : court, pour tenir sur une ligne à deux cartes de large. */
const short = (n: number | null): string => (n === null ? '–' : n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 99_950 ? 1 : 0).replace(/\.0$/, '')}k`)

/** Même taille que la vraie carte : rien ne bouge quand elle arrive. */
export function BotCardSkeleton(): ReactNode {
  return (
    <div className="bot-card cut animate-pulse" aria-hidden="true">
      <div className="bot-head"><span className="h-3 w-3/4 rounded-full bg-tint/10" /></div>
      <div className="bot-img bg-tint/5" />
      <div className="bot-text"><div className="bot-creator" /><div className="bot-desc" /></div>
      <div className="bot-foot"><span className="h-2.5 w-1/3 rounded-full bg-tint/10" /></div>
    </div>
  )
}

export const CARD_GRID = 'bot-grid'
