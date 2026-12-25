import { useDeferredValue, useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'
import { api } from '@/platform/api'

/** Le compte se fait dans le moteur Rust, sur un autre cœur : la page ne s'arrête jamais pour lui. */
const known = new Map<string, number>([['', 0]])
const waiting = new Set<string>()
let asking = false
const useBatches = create<{ n: number }>(() => ({ n: 0 }))

async function ask(): Promise<void> {
  if (asking) return
  asking = true
  try {
    // Les demandes d'un même affichage partent ensemble.
    await Promise.resolve()
    while (waiting.size) {
      const texts = [...waiting]
      waiting.clear()
      const counts = await api.app.tokens(texts)
      if (known.size > 800) { known.clear(); known.set('', 0) }
      texts.forEach((text, i) => known.set(text, counts[i] ?? 0))
      useBatches.setState((s) => ({ n: s.n + 1 }))
    }
  } catch {
    waiting.clear()
  } finally {
    asking = false
  }
}
const total = (texts: readonly string[]): number | null => {
  let sum = 0
  for (const text of texts) {
    const n = known.get(text)
    if (n === undefined) return null
    sum += n
  }
  return sum
}
/** Tokens de ces textes réunis. Pendant un nouveau compte, le dernier nombre reste ; null au tout début. */
export function useTokens(...texts: string[]): number | null {
  const settled = useDeferredValue(texts.join('\u0000'))
  const list = settled.split('\u0000')
  const now = useBatches(() => total(list))
  const last = useRef<number | null>(null)
  useEffect(() => {
    if (now !== null) { last.current = now; return }
    const timer = window.setTimeout(() => {
      for (const text of settled.split('\u0000')) if (!known.has(text)) waiting.add(text)
      void ask()
    }, last.current === null ? 0 : 250)
    return () => window.clearTimeout(timer)
  }, [settled, now])
  return now ?? last.current
}
/** Pour un texte construit d'un bloc : vrai compte s'il est connu, estimation en attendant. */
export function useCounter(on: boolean): (text: string) => number {
  const n = useBatches((s) => (on ? s.n : 0))
  // Un nouveau compte rend une nouvelle fonction : ce qui en dépend est refait.
  return useMemo(() => (text: string) => (n < 0 ? 0 : count(text)), [n])
}
const count = (text: string): number => {
  const n = known.get(text)
  if (n !== undefined) return n
  waiting.add(text)
  void ask()
  return Math.round(text.length / 4)
}
