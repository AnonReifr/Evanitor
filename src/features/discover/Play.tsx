import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Loader2, RotateCw } from 'lucide-react'
import type { PlayState } from '@shared/types'
import { api, onEvent } from '@/platform/api'
import { showError, useSettings } from '@/lib/state'
import { Button } from '@/components/ui/button'
import { useSmall } from '@/lib/screen'
import { usePage } from '@/components/PageFrame'

/**
 * La vraie page janitorai.com, dans l'app : mes chats, ou les créateurs que je suis. Les chats lancés ici
 * sont de vrais chats Janitor (ils comptent) et utilisent les réglages de proxy de mon compte.
 */
export default function Play({ page: start, url, tabs }: { page: 'chats' | 'following'; url?: string; tabs?: ReactNode }): ReactNode {
  const settings = useSettings().data
  const [page, setPage] = useState<PlayState | null>(null)
  const target = url ?? settings?.pages[start]

  useEffect(() => onEvent('play', setPage), [])

  const small = useSmall()
  const loaded = useRef('')
  const frame = usePage(target, {
    show: (bounds) => {
      const first = loaded.current !== target
      loaded.current = target ?? ''
      return api.play.show(first ? loaded.current : '', bounds).then(setPage, showError)
    },
    move: api.play.move, hide: api.play.hide
  })

  const navigate = (action: 'back' | 'forward' | 'reload'): void => {
    void api.play.navigate(action).then(setPage, showError)
  }
  return (
    <div className="flex h-full flex-col">
      {small && tabs}
      <div className="flex items-center gap-1 border-b border-edge px-4 py-2.5 small:px-2 small:py-1">
        {small && tabs ? null : tabs ?? <h1 className="px-2 text-lg">Following</h1>}
        <span className="w-2" />
        <Button size="icon-sm" variant="ghost" aria-label="Back" disabled={!page?.canGoBack} onClick={() => navigate('back')}><ArrowLeft /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Forward" disabled={!page?.canGoForward} onClick={() => navigate('forward')}><ArrowRight /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Reload" onClick={() => navigate('reload')}>{page?.loading ? <Loader2 className="animate-spin" /> : <RotateCw />}</Button>
        <p className="ml-2 min-w-0 flex-1 truncate text-sm font-medium text-heading max-[899px]:hidden">{page?.title || 'Janitor'}</p>
        {start === 'chats' && <p className="hidden shrink-0 text-xs text-faint min-[1100px]:block">Real Janitor chats: they count, and use your Janitor proxy settings.</p>}
      </div>
      {/* Emplacement de la page Janitor, posée par-dessus par le process principal. */}
      <div ref={frame} data-page data-slide className="m-2 min-h-0 flex-1 rounded-[18px] bg-well small:m-0 small:rounded-none" aria-label="Janitor page" role="region" />
    </div>
  )
}
