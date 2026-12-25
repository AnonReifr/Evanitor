/**
 * Thèmes de bio. Uniquement des styles en ligne : Janitor ne garde pas de feuille de style.
 * Toute animation est du SMIL dans un SVG placé en background-image.
 */
export interface ThemeParts {
  wrap(content: string): string
  heading(text: string): string
  divider(): string
  /** Ornement placé juste sous la top image, pour qu'aucun texte ne la touche. */
  opener(): string
  body(html: string): string
  quote(html: string): string
  card(input: { image: string; title: string; html: string }): string
  picture(src: string, wide: boolean): string
  button(input: { href: string; image: string; label: string }): string
}
export interface Theme {
  id: string
  name: string
  description: string
  accent: string
  build(accent: string): ThemeParts
}

/** SVG utilisable dans style="background-image:url('…')" : aucun guillemet, # ni chevron brut. */
function svgUrl(svg: string): string {
  const packed = svg.replace(/\s*\n\s*/g, ' ').replace(/"/g, "'").trim()
  return `url('data:image/svg+xml,${packed
    .replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/'/g, '%27')}')`
}

const svg = (w: number, h: number, inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`

const ornament = (h: number, image: string, extra = ''): string =>
  `<div style="height:${h}px;margin:18px auto;background-image:${image};background-repeat:no-repeat;background-position:center;background-size:contain;${extra}"></div>`

const img = (src: string, style: string): string => `<img src="${src}" style="display:block;width:100%;${style}">`

function range(count: number, make: (i: number) => string): string {
  return Array.from({ length: count }, (_, i) => make(i)).join('')
}
/** Suite pseudo-aléatoire fixe : le même thème donne toujours le même dessin. */
const noise = (i: number, salt = 1): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}

// ───────────── Grimoire gothique ─────────────
const grimoire: Theme = {
  id: 'grimoire',
  name: 'Gothic grimoire',
  description: 'Gold double frame, arched images, fleurons and a turning sigil.',
  accent: '#c9a45c',
  build(a) {
    const serif = "Georgia,'Times New Roman',serif"
    const sigil = svgUrl(svg(240, 240, `
      <g fill="none" stroke="${a}" stroke-width="1.4">
        <circle cx="120" cy="120" r="112"/><circle cx="120" cy="120" r="104" stroke-width=".7"/>
        <g><animateTransform attributeName="transform" type="rotate" from="0 120 120" to="360 120 120" dur="60s" repeatCount="indefinite"/>
          <path d="M120 22 L205 169 L35 169 Z"/><path d="M120 218 L35 71 L205 71 Z"/>
          ${range(12, (i) => `<path d="M120 10 v9" transform="rotate(${i * 30} 120 120)"/>`)}
        </g>
        <g><animateTransform attributeName="transform" type="rotate" from="360 120 120" to="0 120 120" dur="40s" repeatCount="indefinite"/>
          <circle cx="120" cy="120" r="48"/><path d="M120 72 C140 100 140 140 120 168 C100 140 100 100 120 72 Z M72 120 C100 100 140 100 168 120 C140 140 100 140 72 120 Z"/>
        </g>
      </g><circle cx="120" cy="120" r="6" fill="${a}"><animate attributeName="r" values="5;8;5" dur="5s" repeatCount="indefinite"/></circle>`))
    const fleuron = svgUrl(svg(420, 40, `
      <g fill="none" stroke="${a}" stroke-width="1.3" stroke-linecap="round">
        <path d="M10 20 H150"/><path d="M270 20 H410"/>
        <path d="M150 20 C168 20 172 6 186 8 C196 10 192 22 184 19"/><path d="M270 20 C252 20 248 6 234 8 C224 10 228 22 236 19"/>
        <path d="M150 20 C168 20 172 34 186 32"/><path d="M270 20 C252 20 248 34 234 32"/>
      </g><path d="M210 6 L218 20 L210 34 L202 20 Z" fill="${a}"><animate attributeName="opacity" values="1;.45;1" dur="6s" repeatCount="indefinite"/></path>`))
    return {
      wrap: (c) => `<div style="background-color:#17110f;color:#d9ccb8;font-family:${serif};font-size:16px;line-height:1.7;border:1px solid ${a};padding:7px"><div style="border:3px double ${a};padding:26px 22px">${c}</div></div>`,
      opener: () => ornament(200, sigil, 'margin-top:4px;'),
      heading: (t) => `<h2 style="font-family:${serif};font-weight:normal;font-style:italic;font-size:28px;line-height:1.25;color:${a};text-align:center;margin:34px 0 14px">${t}</h2>`,
      divider: () => ornament(40, fleuron),
      body: (h) => `<div style="max-width:620px;margin:0 auto">${h}</div>`,
      quote: (h) => `<div style="max-width:520px;margin:26px auto;padding:4px 0 4px 20px;border-left:3px double ${a};font-style:italic;font-size:19px;color:#efe4d0">${h}</div>`,
      card: ({ image, title, html }) => `<div style="max-width:460px;margin:30px auto;border:1px solid ${a};padding:10px;background-color:#1f1714">${image ? img(image, 'border-radius:50% 50% 0 0 / 28% 28% 0 0;') : ''}<h3 style="font-family:${serif};font-weight:normal;font-size:22px;color:${a};text-align:center;margin:16px 8px 6px">${title}</h3><div style="padding:0 12px 8px;font-size:15px">${html}</div></div>`,
      picture: (s, wide) => `<div style="border:1px solid ${a};padding:6px;margin:12px 0">${img(s, wide ? '' : 'border-radius:50% 50% 0 0 / 24% 24% 0 0;')}</div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;max-width:440px;margin:16px auto;border:1px solid ${a};padding:6px;color:${a};text-align:center;text-decoration:none">${image ? img(image, '') : ''}<span style="display:block;padding:8px 0 4px;font-style:italic">${label}</span></a>`
    }
  }
}

// ───────────── Manga ─────────────
const manga: Theme = {
  id: 'manga',
  name: 'Manga page',
  description: 'Ink, halftone dots, offset panels and speed lines.',
  accent: '#e4505f',
  build(a) {
    const sans = "'Trebuchet MS','Segoe UI',sans-serif"
    const tone = svgUrl(svg(12, 12, '<circle cx="3" cy="3" r="1.5" fill="#2d2f38"/><circle cx="9" cy="9" r="1.5" fill="#2d2f38"/>'))
    const speed = svgUrl(svg(600, 130, `<rect width="600" height="130" fill="#e6e2da"/>${range(46, (i) => {
      const y = noise(i) * 130
      const w = 0.6 + noise(i, 2) * 3.4
      const x = noise(i, 3) * 260
      return `<path d="M${x.toFixed(0)} ${y.toFixed(0)} H600" stroke="#15161b" stroke-width="${w.toFixed(1)}"><animate attributeName="stroke-dasharray" values="0 700;700 0;700 0" keyTimes="0;.35;1" dur="${(2.4 + noise(i, 4) * 2).toFixed(1)}s" repeatCount="indefinite"/></path>`
    })}<path d="M0 0 H120 L60 130 H0 Z" fill="${a}"/>`))
    const slash = svgUrl(svg(500, 26, `<path d="M0 22 L500 4" stroke="#e6e2da" stroke-width="3"/><path d="M160 23 L340 10" stroke="${a}" stroke-width="7"><animate attributeName="stroke-dasharray" values="0 200;200 0;200 0" keyTimes="0;.2;1" dur="7s" repeatCount="indefinite"/></path>`))
    const frame = 'border:4px solid #e6e2da;'
    return {
      wrap: (c) => `<div style="background-color:#1b1c22;background-image:${tone};color:#e6e2da;font-family:${sans};font-size:16px;line-height:1.6;padding:16px">${c}</div>`,
      opener: () => ornament(130, speed, `${frame}background-size:cover;margin-top:0;`),
      heading: (t) => `<h2 style="display:inline-block;background-color:#e6e2da;color:#15161b;font-family:${sans};font-weight:900;font-size:25px;line-height:1.2;padding:6px 18px 7px;margin:30px 0 14px;transform:rotate(-1.5deg)">${t}</h2>`,
      divider: () => ornament(26, slash, 'background-size:100% 100%;'),
      body: (h) => `<div style="background-color:#15161b;${frame}padding:14px 20px">${h}</div>`,
      quote: (h) => `<div style="background-color:#e6e2da;color:#15161b;border-radius:50% / 42%;padding:32px 48px;margin:24px auto;max-width:460px;text-align:center;font-weight:bold;font-size:18px">${h}</div>`,
      card: ({ image, title, html }) => `<div style="${frame}background-color:#15161b;margin:22px 0">${image ? img(image, 'border-bottom:4px solid #e6e2da;') : ''}<div style="padding:12px 18px 14px"><h3 style="font-family:${sans};font-weight:900;font-size:21px;color:${a};margin:0 0 4px">${title}</h3>${html}</div></div>`,
      picture: (s, wide) => `<div style="${frame}margin:${wide ? '14px 0' : '6px'}">${img(s, '')}</div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;${frame}background-color:${a};color:#15161b;margin:16px 0;text-decoration:none;font-weight:900">${image ? img(image, 'border-bottom:4px solid #e6e2da;') : ''}<span style="display:block;padding:9px 16px">${label}</span></a>`
    }
  }
}

// ───────────── Néon urbain ─────────────
const neon: Theme = {
  id: 'neon',
  name: 'Urban neon',
  description: 'A wet street at night, one lit sign, windows going dark.',
  accent: '#e9738f',
  build(a) {
    const sans = "'Segoe UI',Roboto,'Helvetica Neue',sans-serif"
    const city = svgUrl(svg(640, 190, `<rect width="640" height="190" fill="#151d2b"/>${range(13, (i) => {
      const h = 60 + noise(i, 5) * 90
      const x = i * 50 - 6
      return `<rect x="${x}" y="${(160 - h).toFixed(0)}" width="${(38 + noise(i, 6) * 18).toFixed(0)}" height="${h.toFixed(0)}" fill="#0f1520"/>${range(5, (j) =>
        noise(i * 9 + j, 7) > 0.45 ? `<rect x="${x + 8 + (j % 2) * 14}" y="${(168 - h + j * 15).toFixed(0)}" width="7" height="8" fill="#d9b878"><animate attributeName="opacity" values="1;1;.12;.12;1" keyTimes="0;.4;.42;.8;1" dur="${(9 + noise(i + j, 8) * 14).toFixed(0)}s" repeatCount="indefinite"/></rect>` : '')}`
    })}<rect y="160" width="640" height="30" fill="#111826"/>
      <g fill="none" stroke="${a}" stroke-width="4" stroke-linecap="round"><path d="M262 60 h116 M276 60 v34 h88 v-34"><animate attributeName="opacity" values="1;1;.25;1;.4;1;1" keyTimes="0;.82;.84;.87;.89;.91;1" dur="8s" repeatCount="indefinite"/></path>
      <path d="M280 172 h80" stroke-width="3" opacity=".35"><animate attributeName="stroke-dasharray" values="80 0;30 8;80 0" dur="5s" repeatCount="indefinite"/></path></g>`))
    const tube = svgUrl(svg(420, 16, `<path d="M10 8 H410" stroke="#2c384c" stroke-width="5" stroke-linecap="round"/><path d="M10 8 H140" stroke="${a}" stroke-width="3" stroke-linecap="round"><animate attributeName="opacity" values="1;1;.3;1" keyTimes="0;.9;.93;1" dur="7s" repeatCount="indefinite"/></path>`))
    return {
      wrap: (c) => `<div style="background-color:#121926;color:#c6cedb;font-family:${sans};font-size:16px;line-height:1.65;padding:0 0 30px">${c}</div>`,
      opener: () => ornament(190, city, 'margin:0 0 12px;background-size:cover;'),
      heading: (t) => `<h2 style="font-family:${sans};font-weight:600;font-size:26px;line-height:1.25;color:#f1eef0;margin:34px 24px 12px;padding-left:14px;border-left:4px solid ${a}">${t}</h2>`,
      divider: () => ornament(16, tube),
      body: (h) => `<div style="padding:0 24px;max-width:680px">${h}</div>`,
      quote: (h) => `<div style="margin:26px 24px;font-size:22px;line-height:1.4;font-weight:300;color:#f1eef0">${h}</div>`,
      card: ({ image, title, html }) => `<div style="background-color:#1a2333;margin:20px 24px;border-radius:3px">${image ? img(image, 'border-radius:3px 3px 0 0;') : ''}<div style="padding:16px 18px;border-top:2px solid ${a}"><h3 style="font-family:${sans};font-weight:600;font-size:20px;color:#f1eef0;margin:0 0 6px">${title}</h3>${html}</div></div>`,
      picture: (s, wide) => `<div style="margin:${wide ? '14px 24px' : '6px'}">${img(s, 'border-radius:3px;')}</div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;margin:16px 24px;border-radius:3px;background-color:#1a2333;color:#f1eef0;text-decoration:none">${image ? img(image, 'border-radius:3px 3px 0 0;') : ''}<span style="display:block;padding:12px 18px;border-top:2px solid ${a}">${label}</span></a>`
    }
  }
}

// ───────────── Journal kraft ─────────────
const journal: Theme = {
  id: 'journal',
  name: 'Annotated journal',
  description: 'Kraft paper, taped photos and pen notes that draw themselves.',
  accent: '#8e2b21',
  build(a) {
    const type = "'Courier New',Courier,monospace"
    const serif = "'Palatino Linotype',Palatino,Georgia,serif"
    const paper = svgUrl(svg(160, 160, range(40, (i) => `<path d="M${(noise(i, 1) * 160).toFixed(0)} ${(noise(i, 2) * 160).toFixed(0)} l${(noise(i, 3) * 9 - 4).toFixed(1)} ${(noise(i, 4) * 5 - 2).toFixed(1)}" stroke="#8d7650" stroke-width=".7" opacity=".55"/>`)))
    const pen = svgUrl(svg(460, 110, `<g fill="none" stroke="${a}" stroke-width="3.2" stroke-linecap="round">
      <path d="M60 62 C70 22 250 6 370 30 C440 46 410 92 260 98 C130 102 44 88 66 52 C74 38 110 26 150 22" stroke-dasharray="900" stroke-dashoffset="900"><animate attributeName="stroke-dashoffset" values="900;0;0;900" keyTimes="0;.25;.94;1" dur="12s" repeatCount="indefinite"/></path></g>
      <g fill="none" stroke="#3a2d1f" stroke-width="2" stroke-linecap="round"><path d="M140 50 q8 -14 16 0 t16 0 t16 0 t16 0 t16 0 M146 70 q10 -12 20 0 t20 0 t20 0 t20 0 t20 0 t20 0"/></g>`))
    const under = svgUrl(svg(420, 22, `<path d="M20 12 C120 4 220 18 400 8" fill="none" stroke="${a}" stroke-width="3" stroke-linecap="round" stroke-dasharray="400" stroke-dashoffset="400"><animate attributeName="stroke-dashoffset" values="400;0;0;400" keyTimes="0;.15;.95;1" dur="10s" repeatCount="indefinite"/></path>`))
    const tape = '<div style="width:92px;height:22px;margin:-12px auto 0;background-color:#e0cf9f;opacity:.75;transform:rotate(-3deg)"></div>'
    return {
      wrap: (c) => `<div style="background-color:#b9a27a;background-image:${paper};color:#271c12;font-family:${serif};font-size:17px;line-height:1.6;padding:20px 22px 34px">${c}</div>`,
      opener: () => ornament(110, pen, 'margin-top:0;'),
      heading: (t) => `<h2 style="font-family:${type};font-weight:bold;font-size:25px;line-height:1.25;color:#271c12;margin:32px 0 10px">${t}</h2>`,
      divider: () => ornament(22, under),
      body: (h) => `<div style="max-width:640px">${h}</div>`,
      quote: (h) => `<div style="margin:22px 0 22px 26px;font-family:${type};font-size:18px;color:${a};transform:rotate(-.8deg)">${h}</div>`,
      card: ({ image, title, html }) => `<div style="background-color:#cdb98f;margin:34px auto;max-width:500px;padding:0 14px 14px;box-shadow:2px 3px 0 #8d7650;transform:rotate(-.6deg)">${tape}${image ? `<div style="padding-top:8px">${img(image, '')}</div>` : ''}<h3 style="font-family:${type};font-weight:bold;font-size:20px;margin:14px 0 4px;color:${a}">${title}</h3>${html}</div>`,
      picture: (s, wide) => `<div style="background-color:#cdb98f;padding:0 9px 26px;margin:${wide ? '26px 0' : '20px 6px'};box-shadow:2px 3px 0 #8d7650;transform:rotate(${wide ? '.5' : '-1'}deg)">${tape}<div style="padding-top:4px">${img(s, '')}</div></div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;max-width:460px;margin:22px 0;padding:9px;background-color:#271c12;color:#e6d6b0;text-decoration:none;font-family:${type}">${image ? img(image, '') : ''}<span style="display:block;padding:9px 4px 3px">${label}</span></a>`
    }
  }
}

// ───────────── Velours ─────────────
const velours: Theme = {
  id: 'velours',
  name: 'Velvet curtain',
  description: 'A closed theatre: burgundy folds, a sweeping spotlight, ticket-shaped cards.',
  accent: '#d8b27a',
  build(a) {
    const serif = "'Book Antiqua','Palatino Linotype',Palatino,serif"
    const folds = svgUrl(svg(80, 20, '<defs><linearGradient id="v"><stop offset="0" stop-color="#3a0f18"/><stop offset=".45" stop-color="#5a1a27"/><stop offset=".6" stop-color="#4a1520"/><stop offset="1" stop-color="#3a0f18"/></linearGradient></defs><rect width="80" height="20" fill="url(#v)"/>'))
    const stage = svgUrl(svg(640, 210, `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3dfb4" stop-opacity=".75"/><stop offset="1" stop-color="#f3dfb4" stop-opacity=".08"/></linearGradient></defs>
      <path d="M320 -10 L250 190 H390 Z" fill="url(#b)"><animateTransform attributeName="transform" type="rotate" values="-24 320 -10;22 320 -10;-24 320 -10" keyTimes="0;.5;1" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1" dur="14s" repeatCount="indefinite"/></path>
      <path d="M0 190 H640" stroke="${a}" stroke-width="3"/>${range(17, (i) => `<path d="M${i * 40} 0 q20 34 40 0" fill="#2c0a12" stroke="${a}" stroke-width="1.6"/>`)}
      ${range(16, (i) => `<circle cx="${20 + i * 40}" cy="201" r="3.4" fill="${a}"><animate attributeName="opacity" values=".35;1;.35" begin="${(i * 0.25).toFixed(2)}s" dur="4s" repeatCount="indefinite"/></circle>`)}`))
    const rope = svgUrl(svg(440, 44, `<path d="M20 8 Q220 62 420 8" fill="none" stroke="${a}" stroke-width="5"/><path d="M20 8 Q220 62 420 8" fill="none" stroke="#7d5c31" stroke-width="5" stroke-dasharray="5 7"><animate attributeName="stroke-dashoffset" from="0" to="24" dur="6s" repeatCount="indefinite"/></path><circle cx="20" cy="8" r="7" fill="${a}"/><circle cx="420" cy="8" r="7" fill="${a}"/>`))
    return {
      wrap: (c) => `<div style="background-color:#4a1520;background-image:${folds};background-size:80px 20px;color:#ecd9c9;font-family:${serif};font-size:17px;line-height:1.65;padding:0 20px 34px">${c}</div>`,
      opener: () => ornament(210, stage, 'margin:0 -20px 14px;background-size:cover;'),
      heading: (t) => `<h2 style="font-family:${serif};font-weight:bold;font-size:29px;line-height:1.2;color:${a};margin:32px 0 12px;text-align:center">${t}</h2>`,
      divider: () => ornament(44, rope),
      body: (h) => `<div style="background-color:#2c0a12;max-width:640px;margin:0 auto;padding:12px 24px;border-top:2px solid ${a};border-bottom:2px solid ${a}">${h}</div>`,
      quote: (h) => `<div style="max-width:520px;margin:26px auto;text-align:center;font-style:italic;font-size:22px;line-height:1.4;color:#f6e8d4">${h}</div>`,
      card: ({ image, title, html }) => `<div style="background-color:#e2c592;color:#31101a;max-width:480px;margin:26px auto;padding:12px;border-radius:14px"><div style="border:2px dashed #7a3a35;border-radius:8px;padding:10px">${image ? img(image, 'border-radius:4px;') : ''}<h3 style="font-family:${serif};font-weight:bold;font-size:22px;line-height:1.25;margin:12px 6px 4px;color:#5a1a27">${title}</h3><div style="padding:0 6px;font-size:16px">${html}</div></div></div>`,
      picture: (s, wide) => `<div style="border:5px solid #2c0a12;outline:1px solid ${a};margin:${wide ? '18px 0' : '9px'}">${img(s, '')}</div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;max-width:460px;margin:20px auto;background-color:#2c0a12;border:2px solid ${a};color:${a};text-align:center;text-decoration:none">${image ? img(image, '') : ''}<span style="display:block;padding:10px">${label}</span></a>`
    }
  }
}

// ───────────── Herbier nocturne ─────────────
const herbier: Theme = {
  id: 'herbier',
  name: 'Night herbarium',
  description: 'Dark green botanical plates, drifting fireflies, specimen labels.',
  accent: '#d6c26a',
  build(a) {
    const serif = "Garamond,'EB Garamond','Times New Roman',serif"
    const leaf = (x: number, y: number, r: number, s: number): string =>
      `<path d="M0 0 C14 -10 30 -8 40 0 C30 8 14 10 0 0 Z M2 0 H36" transform="translate(${x} ${y}) rotate(${r}) scale(${s})"/>`
    const vine = svgUrl(svg(640, 180, `<g fill="#26473a" stroke="#6f9c7c" stroke-width="1.1"><path d="M-10 150 C120 60 220 170 340 96 S560 40 660 110" fill="none" stroke-width="2.2"/>
      ${range(14, (i) => leaf(18 + i * 46, 122 - Math.sin(i / 1.7) * 26 - i * 2, i % 2 ? 48 + noise(i) * 24 : -58 - noise(i) * 24, 0.9 + noise(i, 2) * 0.6))}</g>
      ${range(9, (i) => `<circle r="${(1.8 + noise(i, 3) * 1.8).toFixed(1)}" fill="${a}"><animateMotion dur="${(11 + noise(i, 4) * 12).toFixed(0)}s" repeatCount="indefinite" path="M${(noise(i, 5) * 600).toFixed(0)} ${(noise(i, 6) * 150 + 15).toFixed(0)} q40 -50 80 -10 t-30 40 t-50 -30 Z"/><animate attributeName="opacity" values="0;1;.2;1;0" dur="${(4 + noise(i, 7) * 5).toFixed(0)}s" repeatCount="indefinite"/></circle>`)}`))
    const sprig = svgUrl(svg(360, 46, `<g fill="#315946" stroke="#7fa98a" stroke-width="1"><path d="M30 24 H330" fill="none"/>${range(9, (i) => leaf(50 + i * 30, 24, i % 2 ? 38 : -38, 0.55))}</g><circle r="2.6" fill="${a}"><animateMotion dur="13s" repeatCount="indefinite" path="M30 12 C120 -6 240 50 330 14 C240 54 120 0 30 12 Z"/></circle>`))
    return {
      wrap: (c) => `<div style="background-color:#132720;color:#d5dccb;font-family:${serif};font-size:18px;line-height:1.6;padding:0 22px 34px">${c}</div>`,
      opener: () => ornament(180, vine, 'margin:0 -22px 10px;background-size:cover;'),
      heading: (t) => `<h2 style="font-family:${serif};font-weight:normal;font-size:31px;line-height:1.2;color:#f0ecd2;margin:30px 0 10px;padding-bottom:8px;border-bottom:1px solid #4d7560">${t}</h2>`,
      divider: () => ornament(46, sprig),
      body: (h) => `<div style="max-width:620px">${h}</div>`,
      quote: (h) => `<div style="margin:24px 0 24px 40px;font-style:italic;font-size:22px;line-height:1.4;color:${a}">${h}</div>`,
      card: ({ image, title, html }) => `<div style="background-color:#1c382d;border:1px solid #4d7560;margin:26px 0;padding:14px">${image ? img(image, '') : ''}<div style="background-color:#d9d3b4;color:#1d2b22;margin:${image ? '-26px' : '0'} 18px 0;padding:10px 16px 12px;position:relative"><h3 style="font-family:${serif};font-weight:bold;font-style:italic;font-size:22px;line-height:1.2;margin:0 0 4px;color:#1d2b22">${title}</h3><div style="font-size:16px;line-height:1.5">${html}</div></div></div>`,
      picture: (s, wide) => `<div style="background-color:#1c382d;border:1px solid #4d7560;padding:10px;margin:${wide ? '18px 0' : '6px'}">${img(s, '')}</div>`,
      button: ({ href, image, label }) => `<a href="${href}" style="display:block;max-width:460px;margin:18px 0;background-color:#1c382d;border:1px solid #4d7560;padding:8px;color:#f0ecd2;text-decoration:none">${image ? img(image, '') : ''}<span style="display:block;padding:9px 6px 3px">${label}</span></a>`
    }
  }
}

export const THEMES: Theme[] = [grimoire, manga, neon, journal, velours, herbier]
export const themeById = (id: string): Theme => THEMES.find((t) => t.id === id) ?? grimoire
