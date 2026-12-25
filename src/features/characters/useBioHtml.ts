import { useDeferredValue, useMemo } from 'react'
import { buildBio, makeBioContext, type BioResult } from '@rules/bio'
import { useBot, useEditor, useImages, useSettings } from '@/lib/state'
import { useCounter } from '@/lib/tokens'

/** HTML de la bio : `local` pour l'aperçu avec les fichiers du disque, sinon la version à publier. */
export function useBioHtml(local: boolean): BioResult {
  const bot = useDeferredValue(useBot())
  const messages = useDeferredValue(useEditor((s) => s.messages))
  const images = useImages(bot.id).data
  const links = useSettings().data?.discordLinks
  // Seul le bloc « Tokens » a besoin d'un compte.
  const count = useCounter(bot.bio.manualHtml === null && bot.bio.blocks.some((b) => b.type === 'info'))
  // Une bio écrite à la main ne dépend de rien d'autre : elle n'est pas reconstruite à chaque lettre de la fiche.
  const manual = bot.bio.manualHtml
  const source = manual === null ? bot : null
  return useMemo(() => (source === null ? { html: manual ?? '', missing: [] } : buildBio(source.bio, makeBioContext(source, messages, images ?? [], links ?? [], local, count))), [source, manual, source && messages, images, links, local, count])
}
