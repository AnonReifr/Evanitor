import type { ReactNode } from 'react'
import { useTheme } from '@/lib/theme'

/** Lecteur SoundCloud d'un bot. Affiché seulement sur la page du bot ouvert : un seul à la fois, et rien ne démarre sans moi. */
export function MusicPlayer({ track }: { track: string }): ReactNode {
  const colour = useTheme((t) => t.look.accent)
  if (!/^\d+$/.test(track)) return null
  const query = new URLSearchParams({ url: `https://api.soundcloud.com/tracks/${track}`, auto_play: 'false', show_comments: 'false', hide_related: 'true', visual: 'false', color: colour })
  return <iframe key={track} title="Music, on SoundCloud" src={`https://w.soundcloud.com/player/?${query}`} sandbox="allow-scripts allow-same-origin allow-popups" allow="autoplay; encrypted-media" referrerPolicy="no-referrer" loading="lazy" className="h-[120px] w-full rounded-[14px] border border-edge bg-well" />
}
