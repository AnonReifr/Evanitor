import { describe, expect, it } from 'vitest'
import type { BotImage, FirstMessage } from '@shared/types'
import { buildBio, escapeHtml, finalBio, imageRef, keptBio, shownBio, type BioContext } from '@rules/bio'
import { THEMES } from '@rules/bioThemes'
import { defaultBio } from '@rules/sheet'

const URL_ = 'https://ella.janitorai.com/media-approved/x.webp'
const message = (i: number, extra: Partial<FirstMessage> = {}): FirstMessage => ({
  id: `m${i}`, botId: 'b', position: i, cardTitle: `Card ${i}`, content: '*She waits.* "Well?"', isCustom: false, isSelected: i === 0, ...extra
})
const ctx: BioContext = {
  title: 'T', chatName: 'Roxane', count: (text) => text.length, permanentTokens: () => 1500,
  messages: [message(0), message(1), message(2), message(3, { isCustom: true, cardTitle: '' })],
  images: { get: () => URL_, count: (slot) => (slot === 'gallery' ? 8 : 1) },
  discordLinks: [{ id: 'd', label: 'Server', url: 'https://discord.gg/x', image: URL_, mine: true }]
}
const top = `<p><img src="${URL_}"></p>`

describe('générateur de bio', () => {
  it.each(THEMES.map((t) => t.id))('le thème %s garde ses images et son animation', (theme) => {
    const html = buildBio({ ...defaultBio(), theme }, ctx)
    expect(html).not.toMatch(/src=""|`|\$\{/)
    expect(html.startsWith(top)).toBe(true)
    expect(decodeURIComponent(html.replace(/%(?![0-9A-F]{2})/g, '%25'))).toMatch(/<animate/)
  })
  it.each(THEMES.map((t) => t.id))('les SVG du thème %s sont bien formés', (theme) => {
    const html = buildBio({ ...defaultBio(), theme }, ctx)
    for (const m of html.matchAll(/url\('data:image\/svg\+xml,([^']*)'\)/g)) {
      expect(m[1]).not.toMatch(/["<>#]/)
      const svg = decodeURIComponent(m[1]!)
      const open = svg.match(/<[a-zA-Z](?:[^>]*[^/])?>/g)?.length ?? 0
      expect(open).toBe(svg.match(/<\/[a-zA-Z]+>/g)?.length ?? 0)
      expect(svg).not.toMatch(/NaN|undefined/)
    }
  })
  it('ne laisse ni macro ni titre orphelin', () => {
    const messages = [message(0, { content: '*She taps {{user}}’s sleeve and looks at {{user}}.* "Well?"' }), message(1, { content: '', cardTitle: '' })]
    const html = buildBio(defaultBio(), { ...ctx, messages })
    expect(html).toContain('She taps your sleeve and looks at you.')
    expect(html).not.toContain('{{')
    expect(html).not.toContain('Scenario 2')
    const doc = { ...defaultBio(), blocks: [{ id: 't', type: 'text' as const, title: 'Orphelin', body: ' ' }] }
    expect(buildBio(doc, ctx)).not.toContain('Orphelin')
  })
  it('neutralise le HTML, les backticks et les gabarits dans les textes', () => {
    expect(escapeHtml('<b>`${x}')).toBe('&lt;b&gt;&#96;&#36;{x}')
    const doc = { ...defaultBio(), blocks: [{ id: 't', type: 'text' as const, title: 'a`b', body: '${x} <script>alert(1)</script>' }] }
    expect(buildBio(doc, ctx)).not.toMatch(/`|\$\{|<script/)
  })
})

describe('images pas encore en ligne', () => {
  const at = (n: number, extra: Partial<BotImage> = {}): BotImage => ({ id: `00000000-0000-4000-8000-00000000000${n}`, slot: 'gallery', isPrivate: false, mediaUrl: '', src: `jcs://bots/a/public/${n}.png`, ...extra }) as BotImage
  const images = [at(1), at(2, { mediaUrl: 'https://ella.janitorai.com/2.webp?a=1&b=2' }), at(3, { slot: 'perso', isPrivate: true, mediaUrl: 'https://x.test/3.webp' })]
  const [here, online, perso] = images as [BotImage, BotImage, BotImage]
  const html = (i: BotImage): string => `<p>a<img src="jcs:${i.id}">b</p>`
  it('la bio cite une image par son numéro, puis par son adresse', () => {
    expect(imageRef(here)).toBe(`jcs:${here.id}`)
    expect(imageRef(online)).toBe(online.mediaUrl)
    expect(finalBio(html(online), images)).toBe('<p>a<img src="https://ella.janitorai.com/2.webp?a=1&amp;b=2">b</p>')
  })
  it('sans adresse, disparue ou perso : elle ne part pas', () => {
    for (const image of [here, perso, at(9)]) expect(finalBio(html(image), images)).toBe('<p>ab</p>')
  })
  it('l’éditeur montre le fichier et garde le numéro', () => {
    expect(shownBio(html(here), images)).toBe(`<p>a<img src="${here.src}">b</p>`)
    expect(keptBio(shownBio(html(here), images), images)).toBe(html(here))
    expect(shownBio(html(at(9)), images)).toBe(html(at(9)))
  })
})
