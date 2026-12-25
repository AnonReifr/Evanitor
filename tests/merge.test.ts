import { expect, it } from 'vitest'
import { merge3, mergeText, moveCaret, type Json } from '@rules/merge'

it('garde ce que chacun a écrit', () => {
  const base = 'She runs the last bar on the pier.'
  expect(mergeText(base, 'She runs the last bar on the old pier.', 'He runs the last bar on the pier.')).toBe('He runs the last bar on the old pier.')
  expect(mergeText(base, `${base} It rains.`, `${base} She hums.`)).toBe(`${base} She hums. It rains.`)
  expect(mergeText('hello', 'hello!', 'hello!')).toBe('hello!')
  expect(mergeText('', 'mine', 'theirs')).toBe('theirsmine')
})
it('deux tags ajoutés en même temps restent tous les deux', () => {
  expect(merge3({ tags: ['Male'] }, { tags: ['Male', 'Angst'] }, { tags: ['OC'] })).toEqual({ tags: ['OC', 'Angst'] })
})
it('un message supprimé pendant qu’un ami l’écrit n’est pas perdu', () => {
  const m = (id: string, content: string): Json => ({ id, content })
  expect(merge3([m('a', 'x'), m('b', 'y')], [m('a', 'x')], [m('a', 'x'), m('b', 'y and more')])).toEqual([m('a', 'x'), m('b', 'y and more')])
  expect(merge3([m('a', 'x'), m('b', 'y')], [m('a', 'x')], [m('a', 'z'), m('b', 'y')])).toEqual([m('a', 'z')])
})
it('le curseur reste où j’écris', () => {
  expect(moveCaret('one two', 'zero one two', 3)).toBe(8)
  expect(moveCaret('one two', 'one two three', 3)).toBe(3)
  expect(moveCaret('one two', 'one two', 7)).toBe(7)
})

/** Un poste relié à l'hôte : le même échange que l'app, avec un réseau lent. */
it('tout le monde finit avec le même texte', () => {
  let seed = 7
  const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
  type Doc = { t: string; tags: string[]; m: { id: string; c: string }[] }
  const start: Doc = { t: 'the quick brown fox jumps over the lazy dog', tags: ['a', 'b'], m: [{ id: 'm0', c: 'hello there' }] }
  let ids = 0
  const typed = (d: Doc): Doc => {
    const put = (s: string): string => { const at = rnd(s.length + 1); return rnd(4) ? s.slice(0, at) + ['x', ' new', 'été ', '.'][rnd(4)]! + s.slice(at) : s.slice(0, at) + s.slice(at + rnd(5)) }
    switch (rnd(5)) {
      case 0: return { ...d, tags: rnd(2) ? [...d.tags, `t${ids++}`] : d.tags.slice(1) }
      case 1: return { ...d, m: rnd(2) ? [...d.m, { id: `m${++ids}`, c: 'n' }] : d.m.toReversed() }
      case 2: return { ...d, m: d.m.map((x, i) => (i ? x : { ...x, c: put(x.c) })) }
      default: return { ...d, t: put(d.t) }
    }
  }
  for (let round = 0; round < 300; round++) {
    let host = start
    const peers = [0, 1, 2].map(() => ({ known: start, local: start, sent: null as Doc | null, up: [] as { base: Doc; mine: Doc }[], down: [] as { doc: Doc; ack: boolean }[] }))
    const step = (p: (typeof peers)[number], work: number): void => {
      if (work === 0) p.local = typed(p.local)
      if (work === 1 && !p.sent && p.local !== p.known) { p.sent = p.local; p.up.push({ base: p.known, mine: p.local }) }
      const up = work === 2 ? p.up.shift() : undefined
      if (up) {
        host = merge3(up.base, up.mine, host) as Doc
        for (const q of peers) q.down.push({ doc: host, ack: q === p })
      }
      const down = work === 3 ? p.down.shift() : undefined
      if (down) {
        const sent = p.sent && !down.ack ? merge3(p.known, p.sent, down.doc) as Doc : down.doc
        p.local = merge3(p.sent ?? p.known, p.local, sent) as Doc
        p.sent = p.sent && !down.ack ? sent : null
        p.known = down.doc
      }
    }
    for (let i = 0; i < 60; i++) step(peers[rnd(3)]!, rnd(4))
    for (let i = 0; i < 40; i++) for (const p of peers) for (const work of [1, 2, 3, 3, 3]) step(p, work)
    for (const p of peers) expect(p.local).toEqual(host)
  }
})
