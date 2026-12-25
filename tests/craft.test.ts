import { describe, expect, it } from 'vitest'
import type { CraftImage, Design, ImageLayer } from '@shared/types'
import { accentOf, angleTo, canUpscale, change, complete, move, newDesign, newShape, newText, NO_ADJUST, outputSize, placeImage, redo, resize, sharpen, snap, START, template, toPixel, undo, write } from '@rules/craft'
import { autoAdjust, blur, curve, tone } from '@rules/pixels'

const picture: CraftImage = { src: 'jcs://craft/a.png', width: 1000, height: 1000 }
const d = newDesign('Test', 1000, 1500)
const fit = (): { size: number; stretch: number; width: number; height: number } => ({ size: 100, stretch: 2, width: 900, height: 500 })
const near = (l: { x: number; y: number }, x: number, y: number): void => { expect(l.x).toBeCloseTo(x); expect(l.y).toBeCloseTo(y) }

describe('calques', () => {
  it('remplit la création sans déformer l’image', () => {
    const l = placeImage(d, picture, 'x', 'cover')
    expect([l.width, l.height]).toEqual([1000, 1500])
    expect((l.crop.width * 1000) / (l.crop.height * 1000)).toBeCloseTo(1000 / 1500)
  })
  it('garde le coin opposé en place, même tourné', () => {
    const l = { ...placeImage(d, picture, 'x'), rotation: 90 }
    // Tourné de 90°, le coin « nw » est en haut à droite.
    const corner = { x: l.x + l.height / 2, y: l.y - l.width / 2 }
    const next = resize(l, 'se', { x: -200, y: 200 })
    expect(next.width / next.height).toBeCloseTo(1)
    near({ x: next.x + next.height / 2, y: next.y - next.width / 2 }, corner.x, corner.y)
  })
  it('recadre par les côtés sans dépasser l’image', () => {
    const l = placeImage(d, picture, 'x'), cut = resize(l, 'w', { x: 250, y: 0 }) as ImageLayer
    expect(cut.crop).toMatchObject({ x: 0.25, width: 0.75, height: 1 })
    expect((resize(cut, 'w', { x: -900, y: 0 }) as ImageLayer).crop).toMatchObject({ x: 0, width: 1 })
    // Le milieu de ce qui reste, retrouvé dans l'image.
    near(toPixel(cut, { x: cut.x, y: cut.y }), 625, 500)
    near(toPixel({ ...l, flip: true }, { x: l.x - l.width / 2, y: l.y }), 1000, 500)
  })
  it('étire un texte en hauteur seulement', () => {
    const t = { ...newText(d, 'NAME', 'Anton', 100), width: 400, height: 100 }
    expect(resize(t, 's', { x: 0, y: 100 })).toMatchObject({ stretch: 2, width: 400, height: 200, size: 100 })
    expect(resize(t, 'e', { x: 100, y: 0 })).toBe(t)
  })
  it('colle au milieu et aux bords, puis lâche', () => {
    const l = { ...newShape(d, 'rect'), width: 200, height: 100 }
    expect(snap(d, { ...l, x: 504, y: 700 }, 8)).toEqual({ x: 500, y: 700, guides: { x: 500 } })
    expect(snap(d, { ...l, x: 103, y: 700 }, 8)).toMatchObject({ x: 100, guides: { x: 0 } })
    expect(snap(d, { ...l, x: 530, y: 700 }, 8).guides).toEqual({})
  })
  it('tourne droit quand c’est presque droit', () => {
    const l = newShape(d, 'rect')
    expect(angleTo(l, { x: l.x + 100, y: l.y + 2 })).toBe(90)
    expect(angleTo(l, { x: l.x, y: l.y - 50 })).toBe(0)
  })
  it('change l’ordre sans perdre de calque', () => {
    const layers = (['rect', 'line', 'dots'] as const).map((s) => newShape(d, s)), [a, b, c] = layers
    expect(move(layers, a!.id, 1)).toEqual([b, a, c])
    expect(move(layers, c!.id, 1)).toEqual([a, b, c])
    expect(move(layers, c!.id, 'bottom')).toEqual([c, a, b])
  })
})

describe('modèles', () => {
  const use = { image: picture, clean: { ...picture, src: 'jcs://craft/b.png' }, mask: { ...picture, src: 'jcs://craft/m.png' }, name: 'Mika', accent: '#ff0000', fit }
  it('met le nom entre le décor et le personnage', () => {
    const names = template(d, 'poster', { ...use, fonts: [] }).map((l) => l.name)
    expect(names).toEqual(['Background', 'Halftone', 'Big name', 'Mika', 'Signature'])
  })
  it('prend mes polices dès que je les ajoute', () => {
    const fonts = (known: string[]): string[] => template(d, 'poster', { ...use, fonts: known }).flatMap((l) => (l.type === 'text' ? [l.font] : []))
    expect(fonts([])).toEqual(['League Gothic', 'Mrs Saint Delafield'])
    expect(fonts(['Fatimi', 'Amsterdam Four'])).toEqual(['Fatimi', 'Amsterdam Four'])
  })
  it('garde le nom et la signature d’accord, sauf si je les sépare', () => {
    const texts = (l: ReturnType<typeof template>): string[] => l.flatMap((x) => (x.type === 'text' ? [x.text] : []))
    const layers = template(d, 'poster', { ...use, fonts: [] }), [big, sign] = layers.filter((l) => l.type === 'text')
    expect(texts(write(layers, big!.id, 'SERA'))).toEqual(['SERA', 'Sera'])
    const apart = write(layers, sign!.id, 'x').map((l) => (l.id === big!.id ? big! : l))
    expect(texts(write(apart, big!.id, 'SERA'))).toEqual(['SERA', 'x'])
  })
  it('tire une couleur vive de l’image', () => {
    const rgba = [...Array.from({ length: 50 }, () => [20, 20, 22, 255]), ...Array.from({ length: 10 }, () => [30, 60, 160, 255])].flat()
    expect(accentOf(rgba)).toMatch(/^#[0-9a-f]{4}eb$/)
    expect(accentOf([10, 10, 10, 255])).toBe('#ffffff')
    // Écrite sur du bleu, elle n'est pas bleue si l'image a autre chose, et reste lisible sinon.
    const orange = Array.from({ length: 5 }, () => [240, 130, 40, 255]).flat()
    expect(accentOf([...rgba, ...orange], [30, 60, 160, 255])).toMatch(/^#f0/)
    expect(parseInt(accentOf(rgba, [30, 60, 160, 255]).slice(1, 3), 16)).toBeGreaterThan(100)
  })
})

describe('annuler', () => {
  it('compte un geste entier pour une fois, puis refait', () => {
    let h = START(d)
    h = change(h, { ...d, name: 'a' }, 'name', 1000)
    h = change(h, { ...d, name: 'ab' }, 'name', 1200)
    h = change(h, { ...d, name: 'ab', background: null }, '', 1300)
    expect(h.past).toHaveLength(2)
    const back = undo(undo(h))
    expect(back.now.name).toBe('Test')
    expect(redo(redo(back)).now).toMatchObject({ name: 'ab', background: null })
    expect(undo(START(d)).now).toBe(d)
  })
})

describe('agrandir', () => {
  const big = (l: ImageLayer, n: number): ImageLayer => ({ ...l, image: { ...l.image, width: l.image.width * n, height: l.image.height * n } })
  const own = newDesign('Image', 1000, 1000), whole = placeImage(own, picture, 'x')
  it('agrandit le fichier quand l’image remplit la création', () => {
    const two = sharpen(own, big(whole, 2), 2)
    expect(outputSize(two)).toEqual({ width: 2000, height: 2000 })
    expect([two.width, two.height]).toEqual([1000, 1000])
    expect(outputSize(sharpen(two, big(whole, 4), 2))).toEqual({ width: 4000, height: 4000 })
    // Deux calques pleins, agrandis l'un après l'autre : une seule fois plus grand.
    expect(sharpen(two, big(whole, 2), 2).sharp).toBe(2)
  })
  it('laisse la création telle quelle pour un petit calque', () => {
    const small = placeImage(own, picture, 'x', 'contain', 0.4)
    expect(sharpen(own, big(small, 4), 4)).toBe(own)
  })
  it('n’invente pas de pixels, et reste dans les limites', () => {
    const poster = newDesign('P', 1024, 1536), stretched = placeImage(poster, { ...picture, width: 832, height: 1248 }, 'x', 'cover')
    expect(sharpen(poster, big(stretched, 2), 2).sharp).toBeCloseTo(1.625, 3)
    expect(canUpscale({ width: 832, height: 1216 }, 4)).toBe(true)
    expect(canUpscale({ width: 1536, height: 2048 }, 4)).toBe(false)
    expect(canUpscale({ width: 300, height: 2100 }, 4)).toBe(false)
  })
})

describe('retouches', () => {
  it('floute sans noircir le bord d’un détourage', () => {
    const w = 20, data = new Uint8ClampedArray(w * 4)
    for (let i = 10; i < w; i++) data.set([200, 100, 50, 255], i * 4)
    blur(data, w, 1, 2)
    expect(data[9 * 4 + 3]).toBeGreaterThan(0)
    expect(data[9 * 4 + 3]).toBeLessThan(255)
    for (const [c, v] of [200, 100, 50].entries()) expect(Math.abs(data[9 * 4 + c]! - v)).toBeLessThan(4)
  })
  it('ne touche à rien sans réglage, et jamais à l’opacité', () => {
    const start = [10, 120, 240, 255, 200, 30, 30, 90], same = new Uint8ClampedArray(start), grey = new Uint8ClampedArray(start)
    tone(same, 2, 1, NO_ADJUST)
    expect([...same]).toEqual(start)
    tone(grey, 2, 1, { ...NO_ADJUST, saturation: -1 })
    expect(grey[0]).toBe(grey[2])
    expect([grey[3], grey[7]]).toEqual([255, 90])
  })
  it('éclaire les ombres sans toucher les clairs, et n’inverse jamais deux tons', () => {
    const lift = curve({ ...NO_ADJUST, shadows: 1 })
    expect(lift[60]).toBeGreaterThan(40)
    expect(lift[250]).toBeLessThan(3)
    for (const a of [{ highlights: 1, shadows: -1, whites: -1, blacks: 1 }, { highlights: -1, shadows: 1, whites: 1, blacks: -1 }]) {
      const c = curve(a)
      for (let i = 1; i < 256; i++) expect(i + c[i]!).toBeGreaterThanOrEqual(i - 1 + c[i - 1]! - 1e-3)
    }
  })
  it('règle tout seul : une image terne s’étire, une image déjà bonne ne bouge presque pas', () => {
    const image = (low: number, high: number, cast = 0): number[] => Array.from({ length: 400 }, (_, i) => { const v = low + ((high - low) * i) / 399; return [v - cast, (v + 20) % 256, v + cast, 255] }).flat()
    const dull = autoAdjust(image(70, 150))
    expect(dull.whites).toBeGreaterThan(0.3)
    expect(dull.blacks).toBeLessThan(-0.3)
    const good = autoAdjust(Array.from({ length: 400 }, (_, i) => { const v = (i * 255) / 399, w = i % 2 ? 40 : -40; return [v + w, v, v - w, 255].map((x) => Math.min(255, Math.max(0, x))) }).flat())
    for (const v of Object.values(good)) expect(Math.abs(v)).toBeLessThan(0.16)
    expect(autoAdjust(image(60, 200, 25)).warmth).toBeGreaterThan(0)
    expect(Object.values(autoAdjust(new Array(400).fill(0))).every((v) => v === 0)).toBe(true)
    // Une image unie reste telle quelle.
    expect(Object.values(autoAdjust(Array.from({ length: 100 }, () => [90, 90, 90, 255]).flat())).every((v) => v === 0)).toBe(true)
  })
  it('complète une création d’avant ces réglages', () => {
    const old = { ...newDesign('x', 10, 10), layers: [{ ...placeImage(newDesign('x', 10, 10), { src: 'a', width: 1, height: 1 }, 'x'), adjust: { brightness: 0.2, blur: 3 } }] } as unknown as Design
    expect((complete(old).layers[0] as ImageLayer).adjust).toEqual({ ...NO_ADJUST, brightness: 0.2, blur: 3 })
  })
})
