import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import type { ScriptDoc, ScriptRule } from '@shared/types'
import { generateScript, ruleProblem, SCRIPT_LIMIT } from '@rules/script'

const rule = (patch: Partial<ScriptRule>): ScriptRule => ({
  id: 'r', kind: 'lore', enabled: true, label: '', keywords: [], from: null, to: null,
  hourFrom: null, hourTo: null, chance: 100, target: 'scenario', text: 'HIT', ...patch
})
const doc = (rules: Partial<ScriptRule>[], extra: Partial<ScriptDoc> = {}): ScriptDoc =>
  ({ timezone: 'paris', offsetHours: 0, rules: rules.map(rule), ...extra })

function run(d: ScriptDoc, opts: { last?: string; count?: number; now?: string; random?: number } = {}): { scenario: string; personality: string } {
  const at = Date.parse(opts.now ?? '2026-01-15T12:00:00Z')
  class FakeDate extends Date {
    constructor(...args: number[]) { super(args.length ? args[0]! : at) }
  }
  const context = { character: { scenario: '', personality: '' }, chat: { last_message: opts.last ?? '', message_count: opts.count ?? 1 } }
  const math = Object.create(Math) as Math
  math.random = () => opts.random ?? 0
  vm.runInNewContext(generateScript(d), { context, Date: FakeDate, Math: math })
  return context.character
}
const hit = (...args: Parameters<typeof run>): boolean => run(...args).scenario.includes('HIT')

describe('générateur de scripts', () => {
  it('déclenche un lorebook sur un mot entier, sans casse ni ponctuation', () => {
    const d = doc([{ keywords: ['Coffee shop', 'café'] }])
    expect(hit(d, { last: 'Let’s go to the COFFEE shop!' })).toBe(true)
    expect(hit(d, { last: 'un café?' })).toBe(true)
    expect(hit(d, { last: 'coffee shops' })).toBe(false)
  })
  it('injecte dans la cible choisie', () => {
    expect(run(doc([{ keywords: ['a'], target: 'personality' }]), { last: 'a' })).toEqual({ scenario: '', personality: '\nHIT' })
  })
  it('respecte les phases et les événements uniques', () => {
    const phase = doc([{ kind: 'phase', from: 5, to: 10 }])
    expect([4, 5, 10, 11].map((count) => hit(phase, { count }))).toEqual([false, true, true, false])
    const once = doc([{ kind: 'once', from: 7 }])
    expect([6, 7, 8].map((count) => hit(once, { count }))).toEqual([false, true, false])
  })
  it('convertit l’heure UTC en heure de Paris, été comme hiver', () => {
    const night = doc([{ kind: 'time', hourFrom: 22, hourTo: 6 }])
    expect(hit(night, { now: '2026-01-15T21:30:00Z' })).toBe(true)
    expect(hit(night, { now: '2026-01-15T20:30:00Z' })).toBe(false)
    expect(hit(night, { now: '2026-07-15T20:30:00Z' })).toBe(true)
    // Bascule : dernier dimanche de mars 2026 = 29 mars, 1 h UTC
    expect(hit(doc([{ kind: 'time', hourFrom: 1, hourTo: 2 }]), { now: '2026-03-29T00:59:00Z' })).toBe(true)
    expect(hit(doc([{ kind: 'time', hourFrom: 3, hourTo: 4 }]), { now: '2026-03-29T01:00:00Z' })).toBe(true)
  })
  it('accepte un décalage fixe négatif', () => {
    expect(hit(doc([{ kind: 'time', hourFrom: 20, hourTo: 21 }], { timezone: 'fixed', offsetHours: -5 }), { now: '2026-01-15T01:10:00Z' })).toBe(true)
  })
  it('applique la probabilité', () => {
    const d = doc([{ kind: 'random', chance: 20 }])
    expect(hit(d, { random: 0.19 })).toBe(true)
    expect(hit(d, { random: 0.2 })).toBe(false)
  })
  it('exige toutes les conditions combinées', () => {
    const d = doc([{ kind: 'combo', keywords: ['rain'], hourFrom: 20, hourTo: 23, from: 3 }])
    const ok = { last: 'rain', count: 3, now: '2026-01-15T20:00:00Z' }
    expect(hit(d, ok)).toBe(true)
    expect(hit(d, { ...ok, last: 'sun' })).toBe(false)
    expect(hit(d, { ...ok, count: 2 })).toBe(false)
    expect(hit(d, { ...ok, now: '2026-01-15T10:00:00Z' })).toBe(false)
  })
  it('échappe le texte et ignore les règles incomplètes', () => {
    const text = 'She says "hi" \\ `x` ${y}\nline end'
    expect(run(doc([{ keywords: ['a'], text }]), { last: 'a' }).scenario).toBe('\n' + text)
    expect(generateScript(doc([{ keywords: [] }]))).toBe('')
    expect(ruleProblem(rule({ kind: 'combo', keywords: ['a'] }))).toMatch(/two conditions/)
  })
  it('reste compact', () => {
    const many = doc(Array.from({ length: 40 }, (_, i) => ({ keywords: [`word${i}`], text: 'x'.repeat(120) })))
    expect(generateScript(many).length).toBeLessThan(SCRIPT_LIMIT)
  })
})
