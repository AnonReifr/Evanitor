import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import type { ChatDetail } from '@shared/types'
import { api } from '@/platform/api'
import { go } from '@/lib/state'
import { useSmall } from '@/lib/screen'
import { cn } from '@/lib/utils'
import { Opens } from '@/components/Pickers'
import { WithPictures } from '@/components/RichText'
import { Button } from '@/components/ui/button'
import { BioFrame } from '@/features/discover/BioFrame'

function About({ chat }: { chat: ChatDetail }): ReactNode {
  const page = useQuery({ queryKey: ['browseBot', chat.characterId], queryFn: () => api.browse.bot(chat.characterId), staleTime: 10 * 60_000 })
  const small = useSmall()
  const bot = page.data
  return (
    <div className="grid gap-3">
      {/* Sur téléphone, c'est le panneau entier qui défile. */}
      <div className={cn('grid gap-3', !small && 'max-h-[min(60vh,520px)] overflow-y-auto pr-1')}>
        <div className="flex items-start gap-3">
          {chat.avatarUrl && <img src={chat.avatarUrl} alt="" className="aspect-[4/5] w-24 shrink-0 rounded-[14px] bg-well object-cover object-top" />}
          <div className="min-w-0">
            <p className="leading-snug font-semibold text-heading [overflow-wrap:anywhere]">{chat.title}</p>
            {bot?.creator && <p className="mt-1 truncate text-sm text-link">@{bot.creator}</p>}
          </div>
        </div>
        {bot ? bot.bioHtml ? <BioFrame html={bot.bioHtml} /> : <p className="text-sm whitespace-pre-line">{bot.description ? <WithPictures text={bot.description} /> : 'No description.'}</p>
          : page.isError ? <p className="text-sm text-link">{page.error.message}</p>
            : <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" aria-label="Reading the description" />}
      </div>
      <Button variant="secondary" size="sm" className="w-full" onClick={() => go({ name: 'discoverBot', id: chat.characterId })}>Open the full page</Button>
    </div>
  )
}

/** Le nom du bot, en haut du chat : il ouvre un aperçu de sa description. */
export function BotName({ chat }: { chat: ChatDetail }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <Opens wide title={`About ${chat.name}`} open={open} setOpen={setOpen} button={
      <button type="button" data-bare className="chat-name" aria-label={`About ${chat.name}`} aria-haspopup="dialog" title={chat.title} onClick={() => setOpen(!open)}>{chat.name}</button>
    }>
      <About chat={chat} />
    </Opens>
  )
}
