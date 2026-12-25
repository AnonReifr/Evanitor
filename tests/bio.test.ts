import { describe, expect, it } from 'vitest'
import type { FirstMessage } from '@shared/types'
import { buildBio, escapeHtml, validateBio, type BioContext } from '@rules/bio'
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
const errors = (html: string): string[] => validateBio(html).filter((i) => i.level === 'error').map((i) => i.code)

describe('générateur de bio', () => {
  it.each(THEMES.map((t) => t.id))('le thème %s passe la validation', (theme) => {
    const { html, missing } = buildBio({ ...defaultBio(), theme }, ctx)
    expect(missing).toEqual([])
    expect(validateBio(html)).toEqual([])
    expect(html.startsWith(top)).toBe(true)
    expect(decodeURIComponent(html.replace(/%(?![0-9A-F]{2})/g, '%25'))).toMatch(/<animate/)
  })
  it.each(THEMES.map((t) => t.id))('les SVG du thème %s sont bien formés', (theme) => {
    const { html } = buildBio({ ...defaultBio(), theme }, ctx)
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
    const { html } = buildBio(defaultBio(), { ...ctx, messages })
    expect(html).toContain('She taps your sleeve and looks at you.')
    expect(html).not.toContain('{{')
    expect(html).not.toContain('Scenario 2')
    const doc = { ...defaultBio(), blocks: [{ id: 't', type: 'text' as const, title: 'Orphelin', body: ' ' }] }
    expect(buildBio(doc, ctx).html).not.toContain('Orphelin')
  })
  it('signale les images sans URL', () => {
    const { html, missing } = buildBio(defaultBio(), { ...ctx, images: { get: () => null, count: () => 0 } })
    expect(missing).toContain('Top image')
    expect(errors(html)).toContain('top-missing')
  })
  it('neutralise le HTML, les backticks et les gabarits dans les textes', () => {
    expect(escapeHtml('<b>`${x}')).toBe('&lt;b&gt;&#96;&#36;{x}')
    const doc = { ...defaultBio(), blocks: [{ id: 't', type: 'text' as const, title: 'a`b', body: '${x} <script>alert(1)</script>' }] }
    expect(errors(buildBio(doc, ctx).html)).toEqual([])
  })
})

describe('validateur de bio', () => {
  it.each([
    ['backtick', top + '<div>`</div>'],
    ['template', top + '<div>${x}</div>'],
    ['first-element', '<div>x</div>'],
    ['first-element', `<p style="margin:0"><img src="${URL_}"></p>`],
    ['first-element', `<p><img src="${URL_}" style="width:100%"></p>`],
    ['text-under-top', top + '<p>Hello</p>'],
    ['css-animation', top + '<div style="animation: spin 2s"></div>'],
    ['css-animation', top + "<div style=\"background-image:url('data:image/svg+xml,%3Cstyle%3E@keyframes a{}%3C/style%3E')\"></div>"],
    ['local-image', top + '<img src="jcs://bots/a/public/x.png">'],
    ['script', top + '<img src="x" onerror="alert(1)">'],
    ['empty-image', top + '<img src="">']
  ])('bloque %s', (code, html) => expect(errors(html)).toContain(code))
  it('prévient sur le look IA', () => {
    const codes = validateBio(top + `<div style="background:#fff"><img src="${URL_}"><h2 style="letter-spacing:6px;text-shadow:0 0 9px red">ABOUT HER</h2>🔥🔥🔥✨✨✨💋</div>`).map((i) => i.code)
    expect(codes).toEqual(expect.arrayContaining(['glow-caps', 'emoji', 'white-theme', 'images']))
  })
})
