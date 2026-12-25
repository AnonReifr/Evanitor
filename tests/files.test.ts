import { crc32 as zlibCrc } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTrack } from '@rules/music'
import { addPngText, crc32 } from '@rules/png'
import { layoutStrip } from '../src/features/characters/strip'

describe('carte PNG', () => {
  it('ajoute le texte avant la fin, avec une somme de contrôle juste', () => {
    const png = readFileSync('src-tauri/icons/icon.png')
    const out = Buffer.from(addPngText(png, 'chara', 'YWJj'))
    const at = out.indexOf('tEXtchara\0YWJj')
    expect(out.readUInt32BE(at - 4)).toBe(10)
    expect(out.readUInt32BE(at + 14)).toBe(zlibCrc(out.subarray(at, at + 14)))
    expect(out.subarray(-12)).toEqual(png.subarray(-12))
    expect(crc32(Buffer.from('abc'))).toBe(zlibCrc('abc'))
  })
  it('refuse un autre format', () => expect(() => addPngText(new Uint8Array(40), 'a', 'b')).toThrow('Not a PNG'))
})

describe('musique', () => {
  it('lit l’identifiant, le lecteur et le code Embed', () => {
    expect(parseTrack('293000111')).toEqual({ id: '293000111', name: 'Track 293000111' })
    expect(parseTrack('https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/293&x=1')?.id).toBe('293')
    expect(parseTrack('<iframe src="https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/soundcloud%253Atracks%253A42"></iframe><a title="A &amp; B">x</a><a title="Song">y</a>')).toEqual({ id: '42', name: 'A & B – Song' })
    expect(parseTrack('https://soundcloud.com/artist/song')).toBeNull()
  })
})

describe('strip', () => {
  const sizes = [{ width: 800, height: 1000 }, { width: 1000, height: 1000 }]
  it('ne coupe pas en ligne ni en colonne', () => {
    expect(layoutStrip(sizes, 'row', 10).boxes).toEqual([{ x: 0, y: 0, width: 819, height: 1024 }, { x: 829, y: 0, width: 1024, height: 1024 }])
    expect(layoutStrip(sizes, 'column', 0)).toMatchObject({ width: 1080, height: 1350 + 1080 })
  })
  it('range en grille et reste sous 8 192 px', () => {
    expect(layoutStrip([...sizes, ...sizes], 'grid', 0)).toMatchObject({ width: 1280, height: 1600 })
    expect(layoutStrip(Array(30).fill(sizes[0]), 'column', 0).height).toBe(8192)
  })
})
