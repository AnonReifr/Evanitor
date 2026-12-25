import { useEffect, useRef } from 'react'

/** Ce qui flotte, dans l'ordre d'ouverture : Échap ferme le dernier ouvert, un seul à la fois. */
const open: { run(): void }[] = []
window.addEventListener('keydown', (e) => {
  const last = open.at(-1)
  if (e.key !== 'Escape' || e.defaultPrevented || !last) return
  e.preventDefault()
  last.run()
})

/** Échap, ou le retour d'Android, ferme ce qui flotte. Un menu ouvert par-dessus passe d'abord : il a déjà pris la touche. */
export function useEscape(run: () => void, on = true): void {
  const now = useRef(run)
  useEffect(() => { now.current = run })
  useEffect(() => {
    if (!on) return
    const mine = { run: () => now.current() }
    open.push(mine)
    return () => { open.splice(open.indexOf(mine), 1) }
  }, [on])
}
