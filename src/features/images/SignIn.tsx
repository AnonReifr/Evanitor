import { useEffect, type ReactNode } from 'react'
import { ClipboardPaste, KeyRound, Loader2, RotateCcw, X } from 'lucide-react'
import type { StudioState } from '@shared/types'
import { SITES } from '@rules/create'
import { api, onEvent } from '@/platform/api'
import { attempt, showError } from '@/lib/state'
import { Button } from '@/components/ui/button'
import { usePage } from '@/components/PageFrame'
import { heard, useLiveState } from './store'

type Page = NonNullable<StudioState['signIn']>
/** Ce qui se passe, et ce que j'ai à faire. */
function said({ site, checking, asked, filled, guest, missing }: Page): [string, string] {
  if (site === 'tensor') return checking ? ['Checking your key…', ''] : ['Sign in to Tensor.Art, then create an access key', 'The app picks it up as soon as it shows. If the page shows something else, click Key page.']
  if (!asked) return ['Sign in to PixAI', 'The app remembers your account, encrypted. Then close this page and make images from Create.']
  if (!filled) return ['Writing your settings on PixAI…', 'Nothing is spent until you click PixAI’s own Generate.']
  if (guest) return ['Your settings are written. Sign in to PixAI on this page', 'They are written again if the page reloads. Then click PixAI’s own Generate.']
  return missing.length ? ['Almost ready. Set the rest here, then click PixAI’s Generate', `To set on this page: ${missing.join(', ')}.`] : ['Ready. Click PixAI’s Generate, outlined in red', 'Download the images you like: they land in Studio.']
}
/** La vraie page du site, par-dessus l'app. Je m'y connecte moi-même. Chez Tensor.Art l'app n'attend que ma clé ; chez PixAI elle remplit, et c'est moi qui clique Generate. */
function Shown(page: Page): ReactNode {
  const { site, checking, asked, filled, missing } = page, { name } = SITES[site], [title, hint] = said(page)
  const frame = usePage(site, { show: (b) => api.studio.signShow(b).catch(showError), move: api.studio.signMove, hide: api.studio.signHide })
  return (
    <section aria-label={site === 'tensor' ? 'Sign in to Tensor.Art' : 'PixAI page'} className="absolute inset-0 z-30 flex flex-col bg-app">
      <div className="flex items-center gap-2 border-b border-edge px-4 py-2.5">
        {(checking || (asked && !filled)) && <Loader2 className="size-5 shrink-0 animate-spin text-link" />}
        <div className="min-w-0 flex-1 text-sm" role="status">
          <p className="font-semibold text-heading">{title}</p>
          {hint && <p className={missing.length ? 'text-link' : 'text-muted-foreground'}>{hint}</p>}
        </div>
        {site === 'tensor' ? <>
          <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.signReload())}><KeyRound />Key page</Button>
          <Button size="sm" variant="secondary" onClick={() => void attempt(async () => { await api.studio.pasteKey(site); await api.studio.signClose() }, `Your ${name} key works.`)}><ClipboardPaste />Paste key</Button>
        </> : asked && <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.studio.signReload())}><RotateCcw />Fill again</Button>}
        <Button size="icon-sm" variant="ghost" aria-label={`Close ${name}`} onClick={() => void attempt(() => api.studio.signClose())}><X /></Button>
      </div>
      <div ref={frame} className="m-2 min-h-0 flex-1 rounded-[18px] bg-well" />
    </section>
  )
}
export function SignIn(): ReactNode {
  const page = useLiveState((s) => s.state.signIn)
  useEffect(() => onEvent('studio', heard), [])
  return page && <Shown {...page} />
}
