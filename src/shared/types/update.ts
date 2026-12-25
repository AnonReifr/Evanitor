export interface UpdateState {
  version: string
  /** Version plus récente trouvée sur GitHub, signée par ma clé. Rien n'est téléchargé avant « Update ». */
  found: { version: string; notes: string } | null
  /** off : cette app, compilée à la main, ne se met pas à jour. */
  look: 'off' | 'idle' | 'looking' | 'ok' | 'failed'
  /** Dernière fois que GitHub a répondu. */
  checkedAt: string | null
  /** page : le paquet .deb se télécharge sur la page GitHub. */
  how: 'install' | 'page'
  /** Téléchargement en cours, en pour cent. */
  progress: number | null
}
