import { useEffect, useState, type ReactNode } from 'react'
import { go, showError, useEditor, type BotTool } from '@/lib/state'
import { useDoing } from '@/lib/doing'
import { Character } from './Character'

export default function BotWorkspace({ id, tool }: { id: string; tool?: BotTool }): ReactNode {
  const loaded = useEditor((s) => s.bot?.id === id)
  useDoing(useEditor((s) => (s.bot?.id === id ? s.bot.title : undefined)))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const { bot: open, flush, load } = useEditor.getState()
    if (open?.id === id) return
    // On termine l'enregistrement du bot précédent avant d'ouvrir le suivant.
    flush().then(() => load(id)).catch((error: unknown) => {
      showError(error)
      setFailed(true)
      go({ name: 'bots' })
    })
  }, [id])
  if (!loaded || failed) return null
  return <Character key={`${id}-${tool ?? ''}`} startTool={tool} />
}
