import { describe, expect, it } from 'vitest'
import { activate, append, changedOptions, combine, entryNote, keysPatch, learn, lorebookProblem, matcher, move, newEntry, openRegex, parseEntries, readJson, readText, sameEntries, splitKeys, tryMessages, view, withoutRepeats } from '@rules/lorebook'
import type { LoreEntry } from '@shared/types'

const entry = (id: string, patch: Partial<LoreEntry> = {}): LoreEntry => ({ ...newEntry(id), key: ['harbour'], content: 'Text', ...patch })
const book = (...entries: LoreEntry[]): { entries: LoreEntry[]; depth: number } => ({ entries, depth: 2 })
const states = (entries: LoreEntry[], ...messages: string[]): Record<string, string> => Object.fromEntries(tryMessages(book(...entries), messages).map((v) => [v.id, v.state]))
const why = (e: LoreEntry, ...messages: string[]): string => tryMessages(book(e), messages)[0]!.why
let n = 0
const id = (): string => `new-${++n}`
/** Une entrée telle que Janitor l'exporte, avec un champ que l'app ne connaît pas. */
const JANITOR = {
  activationMode: 'standard', activationScript: '', case_sensitive: false, category: 'other', comment: '', constant: true, content: '<Camp>\nA camp "deep" in the woods.\n</Camp>', enabled: true, extensions: {}, groupWeight: 100,
  id: 'cccccccc-1111-4222-8333-444444444444', inclusionGroupRaw: '', insertion_order: 100, key: ['setting', '/camp(site)?, now/i'], keyMatchPriority: false, keysecondary: [], keysecondaryRaw: '', keysRaw: 'setting, /camp(site)?, now/i',
  matchWholeWords: true, minMessages: 0, name: 'Pine Camp', prioritizeInclusion: false, priority: 1, probability: 100, selectiveLogic: 0, tags: ['world'], keywordsRaw: 'setting, /camp(site)?, now/i', brand_new_field: { deep: [1, null] }
}

describe('mots-clés', () => {
  it('garde une expression entière, même avec une virgule', () => {
    expect(splitKeys('a, /b{1,3}, c/i, d ,, e')).toEqual(['a', '/b{1,3}, c/i', 'd', 'e'])
    expect(splitKeys('and/or, 1/2, /x\\/y, z/')).toEqual(['and/or', '1/2', '/x\\/y, z/'])
    expect(splitKeys('/open, b')).toEqual(['/open', 'b'])
    expect(splitKeys(view(JANITOR).keys.join(', '))).toEqual(JANITOR.key)
    expect([openRegex('/a{1'), openRegex('/a/'), openRegex('a')]).toEqual([true, false, false])
  })
  it('lit les expressions, les mots entiers et la casse', () => {
    expect(matcher('/gun(s)?/i', true, false)!.test('GUNS')).toBe(true)
    expect(matcher('/(/', true, false)).toBeNull()
    expect(matcher('cat', true, false)!.test('category')).toBe(false)
    expect(matcher('cat', false, false)!.test('category')).toBe(true)
    expect(matcher('Émile', true, false)!.test('avec ÉMILE.')).toBe(true)
    expect(matcher('Rose', true, true)!.test('a rose')).toBe(false)
    expect(matcher('C++ (lang) a/b', true, false)!.test('in c++  (lang) a/b!')).toBe(true)
  })
  it('repère les doublons selon la casse', () => {
    expect(withoutRepeats(['Gun', 'gun', 'Gun', '/a/', '/A/'], false)).toEqual(['Gun', '/a/', '/A/'])
    expect(withoutRepeats(['Gun', 'gun', 'Gun'], true)).toEqual(['Gun', 'gun'])
  })
})

describe('entrées', () => {
  it('importer puis exporter rend exactement le même texte', () => {
    const source = JSON.stringify([JANITOR, { ...JANITOR, id: 'b', insertion_order: 700, priority: 7 }], null, 2)
    const read = readJson(source, id)
    expect(read.converted).toBe(false)
    expect(JSON.stringify(append([newEntry('blank')], read.entries, id), null, 2)).toBe(source)
  })
  it('ajoute sans toucher aux anciennes', () => {
    const old = [entry('a', { priority: 9 })]
    const next = append(old, readJson(JSON.stringify([{ ...JANITOR, id: 'a' }]), id).entries, id)
    expect(next[0]).toBe(old[0])
    expect(next[1]).toMatchObject({ priority: 2, insertion_order: 200, brand_new_field: { deep: [1, null] } })
    expect(next[1]!.id).not.toBe('a')
  })
  it('convertit SillyTavern et Chub', () => {
    const st = readJson(JSON.stringify({ name: 'Tide', entries: { 0: { uid: 0, key: ['x'], comment: 'Low', content: 'T', disable: true, order: 9 }, 1: { uid: 1, key: ['y'], comment: 'High', content: 'U', order: 90, keysecondary: ['z'], selective: true, selectiveLogic: 3, group: 'g', groupOverride: true } } }), id)
    expect(st).toMatchObject({ title: 'Tide', converted: true, entries: [{ name: 'High', priority: 1, keysecondary: ['z'], selectiveLogic: 3, inclusionGroupRaw: 'g', prioritizeInclusion: true }, { name: 'Low', enabled: false, priority: 2 }] })
    expect(readJson('{"data":{"character_book":{"entries":[{"keys":["y","z"],"content":"T","insertion_order":3}]}}}', id).entries).toMatchObject([{ key: ['y', 'z'], keysRaw: 'y, z' }])
    for (const bad of ['12', 'null', '["a"]', '[]', '{"name":{"a":1}}', '[{}]']) expect(() => readJson(bad, id), bad).toThrow()
  })
  it('lit un texte et un Markdown', () => {
    expect(readText('Just a note.', 'Old Tower.txt', id).entries).toMatchObject([{ name: 'Old Tower', key: ['Old Tower'], content: 'Just a note.' }])
    expect(readText('# GunV\r\nKeys: hangar, /gun v?, now/i\r\n\r\nA mech.\n## Rose ##\nA pilot.', 'x.md', id).entries).toMatchObject([
      { name: 'GunV', key: ['hangar', '/gun v?, now/i'], content: 'A mech.' }, { name: 'Rose', key: ['Rose'], content: 'A pilot.' }
    ])
  })
  it('change le rang, et sait quand rien n’a changé', () => {
    const list = ['a', 'b', 'c'].map((x) => entry(x))
    const moved = move(list, 2, 0)
    expect(moved.map((e) => [e.id, e.priority, e.insertion_order])).toEqual([['c', 1, 100], ['a', 2, 200], ['b', 3, 300]])
    expect(sameEntries(list, moved)).toBe(false)
    expect(sameEntries(list, move(moved, 0, 2))).toBe(true)
    expect(sameEntries([entry('a')], [entry('a', { matchWholeWords: true, probability: 100, tags: [] })])).toBe(true)
    expect(sameEntries([entry('a')], [entry('a', { content: 'New' })])).toBe(false)
  })
  it('compte les réglages changés et signale sans bloquer', () => {
    expect(changedOptions(JANITOR as LoreEntry, {})).toBe(1)
    expect(changedOptions(entry('a', { case_sensitive: true, probability: 40 }), {})).toBe(2)
    expect(entryNote(entry('a', { key: [] }))).toBe('No keys yet')
    expect(entryNote(entry('a', { key: [], constant: true }))).toBeNull()
    expect(lorebookProblem({ title: ' ' })?.field).toBe('lb-title')
    expect(keysPatch(JANITOR as LoreEntry, ['a'])).toEqual({ key: ['a'], keysRaw: 'a', keywordsRaw: 'a' })
  })
  it('apprend de Janitor les noms qu’il ne connaît pas, sans rien deviner', () => {
    expect(learn([JANITOR as LoreEntry])).toEqual({})
    const late = learn([entry('a', { someDepth: 5, somePlacement: 'scenario' })], {})
    expect(late).toEqual({ depth: { field: 'someDepth', values: [5] }, placement: { field: 'somePlacement', values: ['scenario'] } })
    expect(tryMessages(book(entry('a', { someDepth: 3 })), ['harbour', 'x', 'y'], late)[0]!.state).toBe('on')
  })
})

describe('essai d’une phrase', () => {
  it('dit ce qui s’active et pourquoi', () => {
    expect(why(entry('a'), 'The HARBOUR, tonight.')).toBe('matched “harbour”')
    expect(why(entry('a'), 'nothing')).toBe('None of its keys is present')
    expect(why(entry('a'), 'harbour', 'x', 'y')).toBe('None of its keys is in the last 2 messages')
    expect(why(entry('a', { enabled: false }), 'harbour')).toBe('Switched off')
    expect(why(entry('a', { minMessages: 5 }), 'harbour')).toContain('waits for message 5')
    expect(states([entry('a', { constant: true, key: [] }), entry('b', { activationMode: 'advanced' })], 'x')).toEqual({ a: 'on', b: 'maybe' })
  })
  it('suit les quatre règles des mots-clés secondaires', () => {
    const rule = (selectiveLogic: number, text: string): string => states([entry('a', { keysecondary: ['red', 'blue'], selectiveLogic })], `harbour ${text}`).a!
    expect([0, 3, 2, 1].map((l) => [rule(l, ''), rule(l, 'red'), rule(l, 'red blue')])).toEqual([['off', 'on', 'on'], ['off', 'off', 'on'], ['on', 'off', 'off'], ['on', 'on', 'off']])
  })
  it('annonce le hasard, sans le décider', () => {
    expect(why(entry('a', { probability: 40 }), 'harbour')).toBe('matched “harbour” · 40% chance')
    const g = { inclusionGroupRaw: 'g' }
    expect(states([entry('a', g), entry('b', g), entry('c')], 'harbour')).toEqual({ a: 'maybe', b: 'maybe', c: 'on' })
    expect(states([entry('a', { ...g, prioritizeInclusion: true }), entry('b', g)], 'harbour')).toEqual({ a: 'on', b: 'off' })
    expect(states([entry('a', { ...g, keyMatchPriority: true }), entry('b', { ...g, key: ['harbour', 'storm'] })], 'harbour storm')).toEqual({ a: 'off', b: 'on' })
  })
  it('tire une seule entrée par groupe dans le chat', () => {
    const g = { inclusionGroupRaw: 'g' }
    const list = book(entry('a', { ...g, groupWeight: 10 }), entry('b', { ...g, groupWeight: 90 }), entry('c', { probability: 50 }))
    expect(activate(list, ['harbour'], () => 0.05).map((e) => e.id)).toEqual(['a', 'c'])
    expect(activate(list, ['harbour'], () => 0.6).map((e) => e.id)).toEqual(['b'])
  })
  it('reste rapide avec 200 entrées', () => {
    const list = book(...Array.from({ length: 200 }, (_, i) => entry(`e${i}`, { key: [`word${i}`, `other ${i}`], content: 'x'.repeat(10_000) })))
    tryMessages(list, ['word7'])
    const at = performance.now()
    expect(tryMessages(list, ['word7 and word9']).filter((v) => v.state === 'on')).toHaveLength(2)
    expect(performance.now() - at).toBeLessThan(50)
  })
})

describe('réunir deux versions', () => {
  const base = ['a', 'b', 'c', 'd'].map((x) => entry(x, { name: x }))
  const set = (list: LoreEntry[], which: string, content: string): LoreEntry[] => list.map((e) => (e.id === which ? { ...e, content } : e))
  it('garde ce que chacun a changé, ajouté et supprimé', () => {
    const mine = [...set(base, 'a', 'mine').filter((e) => e.id !== 'c'), entry('m', { name: 'm' })]
    const theirs = [entry('s', { name: 's' }), ...set(base, 'b', 'theirs').filter((e) => e.id !== 'd')]
    const { entries, both } = combine(base, mine, theirs, id)
    expect(entries.map((e) => [e.id, e.content])).toEqual([['s', 'Text'], ['a', 'mine'], ['b', 'theirs'], ['m', 'Text']])
    expect(entries.map((e) => e.priority)).toEqual([1, 2, 3, 4])
    expect(both).toBe(0)
  })
  it('changée des deux côtés : la leur reste, la mienne suit, éteinte', () => {
    const { entries, both } = combine(base, set(base, 'a', 'mine'), set(base, 'a', 'theirs'), id)
    expect(both).toBe(1)
    expect(entries.slice(0, 2).map((e) => [e.name, e.content, e.enabled])).toEqual([['a', 'theirs', true], ['a (my version)', 'mine', false]])
    expect(new Set(entries.map((e) => e.id)).size).toBe(5)
  })
  it('supprimée là-bas mais changée ici : je la garde ; supprimée ici mais changée là-bas : elle reste', () => {
    expect(combine(base, set(base, 'a', 'mine'), base.slice(1), id).entries.at(-1)).toMatchObject({ id: 'a', content: 'mine' })
    expect(combine(base, base.slice(1), set(base, 'a', 'theirs'), id).entries[0]).toMatchObject({ id: 'a', content: 'theirs' })
  })
})
it('la vue JSON rend les mêmes objets, et ne complète qu’un identifiant absent ou répété', () => {
  const text = JSON.stringify([JANITOR, { ...JANITOR, name: 'copy' }, { content: 'x' }])
  const list = parseEntries(text, id)!
  expect(list[0]).toEqual(JANITOR)
  expect(new Set(list.map((e) => e.id)).size).toBe(3)
  for (const bad of ['{', '{"a":1}', '[1]', 'null']) expect(parseEntries(bad, id)).toBeNull()
})
