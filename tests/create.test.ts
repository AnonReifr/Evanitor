import { describe, expect, it } from 'vitest'
import type { StudioCatalog, StudioImage, StudioSettings } from '@shared/types'
import { clash, creditsText, stepsFree, EMPTY, engineOf, findFile, fit, fitted, forModel, fromPreset, initials, lasts, nameOf, nearest, loraQuery, reuse, reweigh, rowsOf, splitTags } from '@rules/create'

const file = (name: string, family = 'Anima'): StudioCatalog['loras'][number] => ({ name, title: name, family, thumb: null })
const format = (value: string, width: number, height: number): StudioCatalog['formats'][number] => ({ value, label: value, ratio: value.split(' ')[0]!, width, height })
const c: StudioCatalog = {
  flow: 'bleh', name: 'Bleh', mode: 'text', missing: [], absent: [], models: [file('hosekiLustrousmixAnima_animaV10.safetensors')],
  loras: [file('anima-turbo-lora-v0.2(1).safetensors'), file('Nyantatat2.safetensors'), file('MoriiMee_Anima_epoch_10.safetensors')],
  samplers: ['euler', 'euler_ancestral'], schedulers: ['simple', 'normal'], formats: [format('3:4 (Portrait Standard)', 968, 1296), format('16:9 (Widescreen)', 1496, 840)], otherFormats: [format('2:3 (Portrait Photo)', 912, 1376)],
  more: [], embeddings: [], accepts: { loras: true, negative: true, steps: true, cfg: true, seed: true, size: true, image: false, denoise: false },
  preset: { model: 'hosekiLustrousmixAnima_animaV10.safetensors', loras: [{ name: 'Nyantatat2.safetensors', strength: 0.25, on: true }, { name: 'gone', strength: 1, on: true }], format: '3:4 (Portrait Standard)', steps: 14, cfg: 1, sampler: 'euler_ancestral', scheduler: 'normal' },
  qualityTags: 'score_9, (masterpiece), best quality', warnings: {}
}
const start: StudioSettings = fromPreset(c, { prompt: 'a cat' })

describe('réglages', () => {
  it('part du preset, sans les fichiers absents, et garde mon prompt', () => {
    expect(start).toMatchObject({ prompt: 'a cat', width: 968, height: 1296, scheduler: 'normal', seed: null })
    expect(start.loras).toHaveLength(1)
  })
  it('garde ce que ComfyUI connaît, remplace le reste', () => {
    expect(fit(c, { ...start, scheduler: 'karras', format: 'gone', steps: 20 })).toMatchObject({ scheduler: 'normal', format: '3:4 (Portrait Standard)', steps: 20 })
    expect(fit(c, EMPTY)).toMatchObject({ sampler: 'euler_ancestral', model: c.models[0]!.name })
  })
  it('remet une image : prompt, modèle, LoRA, format et seed', () => {
    const { next, tagged, lost } = reuse(c, start, { prompt: 'a dog', tags: c.qualityTags, model: 'hosekiLustrousmixAnima', loras: [{ name: 'MoriiMee', strength: 0.4, on: true }, { name: 'Other', strength: 1, on: true }], width: 1496, height: 840, seed: 77 }, c.qualityTags)
    expect(next).toMatchObject({ prompt: 'a dog', format: '16:9 (Widescreen)', seed: 77, model: c.models[0]!.name, loras: [{ name: 'MoriiMee_Anima_epoch_10.safetensors', strength: 0.4 }] })
    expect(tagged).toBe(true)
    expect(lost).toEqual(['LoRA: Other isn’t in ComfyUI'])
  })
  it('garde mes LoRA quand une vieille image n’en parle pas', () => {
    const { next, tagged } = reuse(c, start, { prompt: 'nsfw, a dog', loras: [], seed: 3, width: 500, height: 600 }, c.qualityTags)
    expect(next.loras).toEqual(start.loras)
    expect(next).toMatchObject({ prompt: 'nsfw, a dog', format: 'custom', width: 500 })
    expect(tagged).toBe(false)
  })
})

describe('PixAI', () => {
  const online: StudioCatalog = {
    ...c, flow: 'pixai', name: 'PixAI', engine: 'pixai', models: [{ ...file('2084', 'Tsubaki.3'), title: 'Tsubaki 3.5' }], loras: [], samplers: [], schedulers: [],
    formats: [format('3:4', 864, 1152), format('16:9', 1280, 720)], otherFormats: [format('2:3', 848, 1280)], preset: { model: '2084', format: '3:4', loras: [] }, qualityTags: ''
  }
  it('prend toujours un de ses formats, le plus proche', () => {
    expect(nearest(online, 1456, 816)?.value).toBe('16:9')
    expect(fit(online, { ...fromPreset(online), format: 'custom', width: 832, height: 1216 })).toMatchObject({ format: '2:3', width: 848, height: 1280 })
    expect(nearest({ ...online, formats: [format('1:1', 1024, 1024), format('9:16', 768, 1344)], otherFormats: [] }, 896, 1152)?.value).toBe('9:16')
    expect(nearest(online, 0, 0)).toBeUndefined()
  })
  it('dit ce que PixAI n’a pas, avec son nom', () => {
    const files = [{ ...file('77', 'SDXL'), title: 'Old Ink' }]
    const { next, lost } = reuse(online, fromPreset(online), { flow: 'pixai', prompt: 'a dog', model: '2084', loras: [{ name: '77', strength: 1, on: true }], width: 1280, height: 720, sampler: 'euler', files }, '')
    expect(next).toMatchObject({ model: '2084', format: '16:9', loras: [] })
    expect(lost).toEqual(['LoRA: Old Ink isn’t on PixAI'])
    expect(nameOf({ files }, '77')).toBe('Old Ink')
    expect([engineOf('pixai'), engineOf('bleh'), engineOf(undefined)]).toEqual(['pixai', 'comfy', 'comfy'])
  })
})

describe('prompt', () => {
  it('sépare mes tags, même séparés autrement', () => {
    expect(splitTags('score_9,  (masterpiece), best quality,\n\n1girl, solo', c.qualityTags)).toEqual({ prompt: '1girl, solo', tagged: true })
    expect(splitTags('score_9, 1girl', c.qualityTags)).toEqual({ prompt: 'score_9, 1girl', tagged: false })
    expect(splitTags('1girl', '')).toEqual({ prompt: '1girl', tagged: false })
  })
  it('change le poids du mot, jamais en négatif', () => {
    const up = reweigh('1girl, red hair, solo', 9, 9, 0.1)
    expect(up.text).toBe('1girl, (red hair:1.1), solo')
    expect(up.text.slice(up.start, up.end)).toBe('(red hair:1.1)')
    expect(reweigh(up.text, up.start, up.end, 0.1).text).toBe('1girl, (red hair:1.2), solo')
    expect(reweigh('1girl, (red hair:1.1), solo', 12, 12, -0.1).text).toBe('1girl, red hair, solo')
    expect(reweigh('(red hair:1.1)', 1, 9, 0.1).text).toBe('(red hair:1.2)')
    expect(reweigh('(x:0.1)', 0, 7, -0.1).text).toBe('(x:0.1)')
    expect(reweigh('', 0, 0, 0.1).text).toBe('')
  })
  it('propose mes LoRA après « < »', () => {
    expect(loraQuery('a cat <nya', 10)).toEqual({ from: 6, words: 'nya' })
    expect(loraQuery('a <lora:nya', 11)).toEqual({ from: 2, words: 'nya' })
    expect(loraQuery('a <b>, c', 8)).toBeNull()
  })
})

describe('Tensor.Art', () => {
  const accepts = { loras: false, negative: false, steps: false, cfg: false, seed: false, size: true, image: true, denoise: false, prompt: true }
  const tensor: StudioCatalog = { ...c, flow: 'tensor-video', engine: 'tensor', mode: 'video', models: [file('ltx23', '15 credits'), file('wan27', '193 credits'), file('757279507095956705', 'SDXL')], loras: [], samplers: ['default', 'euler'], schedulers: [],
    formats: [format('3:4', 896, 1152), format('1:1', 1024, 1024), format('16:9', 1344, 768)], otherFormats: [format('2:3', 832, 1216), format('9:16', 768, 1344)],
    only: { ltx23: { accepts, samplers: [], schedulers: [], more: [{ key: 'seconds', label: 'Seconds', value: '5', options: ['5', '8'] }], ratios: ['9:16', '16:9', '1:1'] } },
    preset: { model: 'ltx23', format: '16:9', loras: [], sampler: 'default', scheduler: 'default' } }
  it('chaque modèle a ses réglages, un autre garde ceux du mode', () => {
    const own = forModel(tensor, 'ltx23')
    expect([own.formats, own.otherFormats].map((l) => l.map((f) => f.value))).toEqual([['1:1', '16:9', '9:16'], []])
    expect([own.accepts.loras, own.samplers, own.more[0]?.key]).toEqual([false, [], 'seconds'])
    expect(forModel(tensor, '757279507095956705')).toBe(tensor)
  })
  it('un format que le modèle ne prend pas devient le plus proche', () => {
    const now = fromPreset(tensor, { prompt: 'waves' })
    expect(fitted(tensor, { ...now, model: 'ltx23', format: '2:3', width: 832, height: 1216 })).toMatchObject({ model: 'ltx23', format: '9:16', prompt: 'waves' })
    expect(fitted(tensor, { ...now, model: '757279507095956705', format: '2:3', width: 832, height: 1216 }).format).toBe('2:3')
    expect(fitted(tensor, { ...now, model: 'gone' })).toMatchObject({ model: 'ltx23', format: '16:9' })
  })
  it('un modèle qui en remplace un autre vient avec ses réglages, sans les LoRA de l’ancien', () => {
    const edit: StudioCatalog = { ...tensor, flow: 'tensor-edit', mode: 'edit', models: [{ ...file('qwen', '1.2 credits'), best: { steps: 8, cfg: 1 } }], preset: { ...tensor.preset, model: 'qwen', steps: 8, cfg: 1 },
      only: { qwen: { accepts: { ...accepts, loras: true, steps: true, cfg: true }, samplers: [], schedulers: [], more: [], ratios: [], limits: { steps: [1, 60], cfg: [1, 4] }, family: 'Qwen-Image' } } }
    const mine = { ...fromPreset(tensor), steps: 30, cfg: 7, loras: [{ name: '77', strength: 1, on: true }] }
    expect(fitted(edit, { ...mine, model: '757279507095956705' })).toMatchObject({ model: 'qwen', steps: 8, cfg: 1, loras: [] })
    // Un CFG qu'il ne connaît pas venait d'ailleurs.
    expect(fitted(edit, { ...mine, model: 'qwen' })).toMatchObject({ steps: 8, cfg: 1, loras: mine.loras })
    expect(fitted(edit, { ...mine, model: 'qwen', steps: 20, cfg: 3 })).toMatchObject({ steps: 20, cfg: 3 })
    expect(forModel(edit, 'qwen').family).toBe('Qwen-Image')
  })
  it('MiniMax H3 ne règle ses étapes qu’en mode normal', () => {
    const h3 = { ...fromPreset(tensor), model: 'minimax_h3' }
    expect([stepsFree(h3), stepsFree({ ...h3, more: { mode: 'FAST' } }), stepsFree({ ...h3, more: { resolution: '1080p' } }), stepsFree({ ...h3, model: 'x', more: { mode: 'FAST' } })]).toEqual([true, false, false, true])
  })
  it('quatre modes, un seul moteur ; un prix se lit', () => {
    expect(['tensor', 'tensor-image', 'tensor-edit', 'tensor-video'].map(engineOf)).toEqual(Array(4).fill('tensor'))
    expect([creditsText(1), creditsText(1.333), creditsText(1240)]).toEqual(['1 credit', '1.33 credits', '1,240 credits'])
  })
})

it('retrouve un fichier sous un nom proche, et seulement s’il est seul', () => {
  expect(findFile('anima-turbo-lora-v0.2', c.loras)?.name).toBe('anima-turbo-lora-v0.2(1).safetensors')
  expect(findFile('nope', c.loras)).toBeUndefined()
  expect(findFile('style', [file('style_a'), file('style_b')])).toBeUndefined()
})
it('prévient quand une LoRA vient d’une autre famille', () => {
  expect([clash('SDXL', 'Anima'), clash('Unknown', 'Anima'), clash('NoobAI', 'Illustrious'), clash('Anima', 'Anima')]).toEqual([true, false, false, false])
})
it('dit le temps et les initiales', () => {
  expect([lasts(0.4), lasts(42), lasts(95)]).toEqual(['1 s', '42 s', '1 min 35 s'])
  expect([initials('S1 Dramatic Lighting'), initials('Nyantatat2')]).toEqual(['SD', 'N'])
})
it('range les images en lignes pleines, sans en couper', () => {
  const of = (width: number, height: number): StudioImage => ({ width, height, kind: 'image' }) as StudioImage
  const rows = rowsOf([of(968, 1296), of(1496, 840), of(968, 1296), of(1120, 1120), of(968, 1296)], 1000, 300, 10)
  expect(rows.flatMap((r) => r.images)).toHaveLength(5)
  for (const r of rows.slice(0, -1)) expect(Math.abs(r.images.reduce((sum, i) => sum + (r.height * i.width!) / i.height!, 0) + 10 * (r.images.length - 1) - 1000)).toBeLessThan(6)
  expect(rows.at(-1)!.height).toBeLessThanOrEqual(300)
})
