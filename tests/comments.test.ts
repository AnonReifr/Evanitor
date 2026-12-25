import { expect, it } from 'vitest'
import { EMOJI, groupNotices, noticeLine, splitComment } from '@rules/comments'
import { dayOf, shortDate } from '../src/lib/format'

it('sépare le GIF ou le sticker de la fin d’un commentaire', () => {
  expect(splitComment('Love it [[gif:klipy:a-B_1]] ')).toEqual({ text: 'Love it', gif: { kind: 'gif', slug: 'a-B_1' } })
  expect(splitComment('[[gif:klipy:sticker:hop--9]]')).toEqual({ text: '', gif: { kind: 'sticker', slug: 'hop--9' } })
  // Ailleurs qu'à la fin, ce n'est pas un GIF de Janitor.
  expect(splitComment('[[gif:klipy:a]] then text').gif).toBeNull()
  expect(splitComment('nothing here')).toEqual({ text: 'nothing here', gif: null })
  expect([...'so :Cat_love: at 10:30'.matchAll(EMOJI)].map((m) => m[1])).toEqual(['Cat_love'])
})
it('dit une notification en une seule phrase', () => {
  const say = (title: string, body: string, name = ''): string => { const l = noticeLine({ title, body, name }); return `${l.before}[${l.name}]${l.after}` }
  expect(say('8 new favorites', 'Your Brother Owed received 8 new favorites', 'Your Brother Owed')).toBe('8 new favorites on [Your Brother Owed]')
  expect(say('@mia commented on Your Brother Owed!', 'So good', 'Your Brother Owed')).toBe('@mia commented on [Your Brother Owed]!')
  expect(say('@dev published a bot', 'Not My Bot At All')).toBe('@dev published a bot: [Not My Bot At All]')
  expect(say('You got 8 new favorites', 'You got 8 new favorites today')).toBe('You got 8 new favorites[]')
})
it('réunit les notifications identiques', () => {
  const one = { id: '1', title: '3 new likes', body: '', name: 'Kai', at: '2026-12-20T10:00:00Z', read: true, avatarUrl: null, url: 'https://janitorai.com/characters/x' }
  const [g, ...rest] = groupNotices([one, { ...one, id: '2', at: '2026-12-21T10:00:00Z', read: false }, { ...one, id: '3', url: '' }])
  expect([g!.ids, g!.read, g!.at, rest.length]).toEqual([['1', '2'], false, '2026-12-21T10:00:00Z', 1])
})
it('écrit des dates courtes', () => {
  const now = new Date(2026, 11, 23, 12).getTime(), ago = (minutes: number): string => shortDate(new Date(now - minutes * 60_000).toISOString(), now)
  expect([ago(0), ago(5), ago(180), ago(2 * 1440), ago(8 * 1440)]).toEqual(['now', '5m', '3h', '2d', 'Dec 15'])
  expect(shortDate(null)).toBe('')
  expect(dayOf(new Date(2025, 0, 2, 12).toISOString(), now)).toBe('Jan 2, 2025')
})
