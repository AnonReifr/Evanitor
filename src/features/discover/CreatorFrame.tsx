import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { marked } from 'marked'
import type { BrowseBot, Creator, CreatorCustom } from '@shared/types'
import { creatorDocument, pageLink } from '@rules/creatorPage'
import { api, onEvent } from '@/platform/api'
import { showError } from '@/lib/state'
import { openLink } from '@/lib/browse'
import { cleanHtml } from './BioFrame'

/** « À propos » est du Markdown où les créateurs mettent leur HTML et leur CSS, comme sur Janitor. */
function aboutHtml(text: string): string {
  const box = document.createElement('div')
  box.append(cleanHtml(marked.parse(text, { async: false, gfm: true })))
  box.querySelectorAll('[target]').forEach((el) => el.removeAttribute('target'))
  for (const link of box.querySelectorAll('a[href], area[href]')) {
    const href = link.getAttribute('href')!
    if (!href.startsWith('#')) link.setAttribute('href', pageLink(href))
  }
  return box.innerHTML
}

/** Page perso d'un créateur, telle qu'il l'a décorée : un document isolé, sans script, qui remplit l'écran. */
export function CreatorFrame({ creator, custom, following, onFollow, bots, page, pages, onPage }: {
  creator: Creator; custom: CreatorCustom; following: boolean; onFollow(): void; bots: BrowseBot[]; page: number; pages: number; onPage(page: number): void
}): ReactNode {
  const [src, setSrc] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const action = useMemo(() => `https://janitorai.com/${crypto.randomUUID()}`, [])
  const about = useMemo(() => aboutHtml(custom.about), [custom.about])
  const html = useMemo(() => creatorDocument({
    id: creator.id, name: creator.name, avatarUrl: creator.avatarUrl?.replace(/width=\d+/, 'width=600') ?? null, followers: creator.followers, following, custom, about, bots, page, pages, action
  }), [creator, following, custom, about, bots, page, pages, action])
  const turned = useRef(false)
  useEffect(() => {
    let live = true
    // Une page de bots tournée s'ouvre sur les bots, pas en haut du profil.
    api.browse.framePage(html).then((url) => { if (live) setSrc(url + (turned.current ? '#bots' : '')) }, showError)
    return () => { live = false }
  }, [html])
  useEffect(() => onEvent('frameLink', (url) => {
    if (url === `${action}/follow`) return onFollow()
    const turn = url.startsWith(`${action}/page/`) ? Number(url.slice(action.length + 6)) : 0
    if (!turn) return openLink(url)
    turned.current = true
    onPage(turn)
  }), [action, onFollow, onPage])
  return (
    <div className="relative min-h-0 flex-1">
      {!shown && <Loader2 className="absolute top-20 left-1/2 size-6 animate-spin text-muted-foreground" aria-label="Loading" />}
      {src && <iframe title={`Page of ${creator.name}`} src={src} sandbox="" onLoad={() => setShown(true)} className="size-full border-0" />}
    </div>
  )
}
