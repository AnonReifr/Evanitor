/** L'activité Discord : une phrase sur ce que je fais. Rust la montre, seulement si le réglage est ouvert. */
import { useEffect } from 'react'
import { create } from 'zustand'
import { MOBILE } from '@/platform'
import { api } from '@/platform/api'
import { chatOpen, useUi, type View } from './state'

/** Le nom de ce qui est ouvert : la page le connaît, pas l'adresse de l'écran. */
const useName = create<{ name: string }>(() => ({ name: '' }))
/** À appeler par la page qui montre un personnage. */
export function useDoing(name: string | undefined): void {
  useEffect(() => {
    useName.setState({ name: name ?? '' })
    return () => useName.setState({ name: '' })
  }, [name])
}

const STUDIO = { lorebooks: 'Writing lorebooks', create: 'Making images', gallery: 'Looking through images', photocraft: 'Designing in PhotoCraft' }
function phrase(view: View, name: string): string {
  switch (view.name) {
    case 'discover': case 'creator': case 'following': return 'Browsing characters'
    case 'discoverBot': return name ? `Looking at ${name}` : 'Browsing characters'
    case 'chats': return chatOpen(view) && name ? `Chatting with ${name}` : 'Choosing a chat'
    case 'bots': return 'Choosing a character'
    case 'bot': return name ? `Creating ${name}` : 'Creating a character'
    case 'lorebook': return STUDIO.lorebooks
    case 'studio': return STUDIO[view.tab]
    default: return 'In the menus'
  }
}
export function useDiscord(): void {
  const view = useUi((s) => s.view), name = useName((s) => s.name)
  const text = phrase(view, name), botId = view.name === 'bot' || view.name === 'lorebook' ? view.id : ''
  useEffect(() => {
    if (MOBILE) return
    // D'une page à l'autre, le nom arrive juste après : une seule phrase part.
    const timer = window.setTimeout(() => void api.discord.doing(text, botId).catch(() => undefined), 300)
    return () => window.clearTimeout(timer)
  }, [text, botId])
}
