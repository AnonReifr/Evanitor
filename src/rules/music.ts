import type { Track } from '@shared/types'

/**
 * Piste SoundCloud lue dans ce que l'on colle : identifiant seul, code « Embed » ou adresse du lecteur.
 * L'adresse d'une page SoundCloud ne contient pas l'identifiant : null.
 */
export function parseTrack(text: string): Track | null {
  const raw = text.trim()
  const id = /^\d{5,}$/.exec(raw)?.[0] ??
    [/soundcloud(?:%253A|%3A|:)tracks(?:%253A|%3A|:)(\d+)/i, /tracks(?:%2F|\/)(\d+)/i].map((re) => re.exec(raw)?.[1]).find(Boolean)
  if (!id) return null
  // Le code Embed cite l'artiste puis le morceau, chacun dans un lien avec un titre.
  const name = [...raw.matchAll(/<a\b[^>]*\btitle="([^"]+)"/gi)].map((m) => m[1]!.replace(/&amp;/g, '&').replace(/&#39;/g, '’').trim()).join(' – ')
  return { id, name: name || `Track ${id}` }
}
