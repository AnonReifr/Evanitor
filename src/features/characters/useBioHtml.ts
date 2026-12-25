import { useDeferredValue, useMemo } from 'react'
import { buildBio, finalBio, makeBioContext } from '@rules/bio'
import type { BotImage } from '@shared/types'
import { useBot, useEditor, useImages, useSettings } from '@/lib/state'
import { useCounter } from '@/lib/tokens'

const NONE: BotImage[] = []
/** HTML de la bio. draft : tel qu'il se garde, avec ses images pas encore en ligne ; sinon tel qu'il part sur Janitor. */
export function useBioHtml(draft: boolean): string {
  const now = useBot()
  const bot = useDeferredValue(now)
  const messages = useDeferredValue(useEditor((s) => s.messages))
  const images = useImages(bot.id).data ?? NONE
  const links = useSettings().data?.discordLinks
  // Seul le bloc « Tokens » a besoin d'un compte.
  const count = useCounter(bot.bio.manualHtml === null && bot.bio.blocks.some((b) => b.type === 'info'))
  // Une bio écrite ne dépend de rien d'autre : elle n'est pas reconstruite à chaque lettre de la fiche.
  const manual = now.bio.manualHtml
  const source = manual === null ? bot : null
  return useMemo(() => {
    const html = source === null ? manual ?? '' : buildBio(source.bio, makeBioContext(source, messages, images, links ?? [], draft, count))
    return draft ? html : finalBio(html, images)
  }, [source, manual, source && messages, images, links, draft, count])
}
