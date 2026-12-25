/**
 * Page perso d'un créateur. Sur Janitor, les créateurs décorent leur profil avec du CSS écrit pour les classes « pp-… »
 * du site. Ce module reconstruit la même structure, avec les mêmes classes et les mêmes tailles de base, dans un
 * document à part : il est affiché dans un cadre isolé, sans aucun script.
 */
import type { BrowseBot, CreatorCustom } from '@shared/types'
import { compact, siteCount } from './analysis'
import { object, type Json } from './chat'
import { toNumber, toText } from './endpoints'

const ASSETS = 'https://ella.janitorai.com'
const EFFECTS: Record<string, [string, string]> = { stars: ['stars', 'color-dodge'], autumnLeaves: ['fallleaves', 'normal'], timeWarp: ['time', 'normal'] }
/** Polices que Janitor met à disposition des profils, chargées seulement si la page les nomme. */
const FONTS = ['Aldrich', 'Cardo', 'Caveat', 'Caveat Brush', 'DM Sans', 'DM Serif Text', 'Jua', 'Jura']

/** Rien si le profil n'est pas décoré : l'app montre alors sa propre page. */
export function customOf(profile: Json): CreatorCustom | null {
  const style = object(profile.style)
  const about = toText(profile.about_me)
  const css = toText(style.custom_style).trim()
  const image = toText(style.background_image).trim()
  const custom: CreatorCustom = {
    about, css, image: !image || /^https:\/\//.test(image) || image.includes('(') ? image : `${ASSETS}/${image.startsWith('/background-image') ? '' : 'background-image/'}${image.replace(/^\//, '')}`,
    opacity: toNumber(style.background_opacity) ?? 10, blur: toNumber(style.background_blur) ?? 0,
    color: toText(style.background_color), text: toText(style.text_color), effect: toText(style.effect), since: toText(profile.created_at)
  }
  const decorated = css || image || custom.effect || custom.color || custom.text || /<style|<img|<div|<table|\sstyle\s*=|\sclass\s*=|!\[/i.test(about)
  return decorated ? custom : null
}

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Du CSS dans une balise style : il ne peut pas la refermer. */
const inStyle = (css: string): string => css.replaceAll('<', '\\3c ')
/** « red.500 » est une couleur du thème de Janitor ; le reste est du CSS ordinaire. */
const color = (value: string): string => (/^[A-Za-z][\w-]*(\.[\w-]+)+$/.test(value) ? `var(--chakra-colors-${value.replaceAll('.', '-')})` : value)

/** Les trois couches que Janitor calcule à partir de la couleur choisie. */
function layers(base: string): [string, string, string] {
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(base)) {
    return ['linear-gradient(140deg,#99999f 0%,#33333d 20%,rgba(51,51,61,.9) 90%,#99999f 100%)', 'rgba(0,0,0,.84)', 'linear-gradient(141deg,rgba(26,26,36,.8) 12%,rgba(26,26,36,.32) 37%,rgba(51,51,61,.46) 80%,rgba(153,153,163,.14) 100%)']
  }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16)) as [number, number, number]
  const own = base.length === 9 ? parseInt(base.slice(7), 16) / 255 : 1
  const tint = (more: number, alpha: number): string => `rgba(${[r, g, b].map((c) => Math.min(255, Math.max(0, c + Math.round(2.55 * more)))).join(',')},${+(alpha * own).toFixed(3)})`
  return [
    `linear-gradient(140deg,${tint(60, 1)} 0%,${tint(20, 1)} 20%,${tint(20, 0.9)} 90%,${tint(60, 1)} 100%)`, tint(-10, 0.84),
    `linear-gradient(141deg,${tint(10, 0.8)} 12%,${tint(10, 0.32)} 37%,${tint(20, 0.46)} 80%,${tint(60, 0.14)} 100%)`
  ]
}

const BASE = `:root{color-scheme:dark;--colour-white:#fff;--colour-grey-900:#1c1c1e;--colour-grey-550:#313338;--colour-cyan-400:#22d3ee;--chakra-colors-main:#d6bcfa;--chakra-colors-white:#fff}
*,*::before,*::after{box-sizing:border-box;border:0 solid}
html{line-height:1.5;-webkit-text-size-adjust:100%;font-family:system-ui,sans-serif;background:var(--colour-grey-550)}
body{margin:0;min-height:100vh;position:relative;color:#fff;font-size:16px;overflow-x:hidden}
h1,h2,h3,h4,h5,h6,p,ul,ol,figure,blockquote,dl,dd{margin:0}ul,ol{padding:0}img,video{max-width:100%;height:auto}img,svg,video{display:block}a{color:inherit;text-decoration:none}
hr{border-top-width:1px;opacity:.6}table{border-collapse:collapse}summary{cursor:pointer}
.pp-page-background{position:fixed;inset:0;width:100vw;height:100vh;background-position:50%;background-size:cover}
.profile-page-container{position:relative;padding:24px}
.profile-page-flex{display:flex;flex-direction:column;gap:2rem;width:100%}
.pp-uc-background{position:relative;display:flex;flex-direction:column;align-items:start;gap:1rem;width:auto;min-width:100%;max-width:100%;height:fit-content;padding:.75rem;border-radius:10px;text-align:left;background:var(--pp-card-bg)}
.profile-background-box-1{position:absolute;inset:-1px;border-radius:8px;pointer-events:none}
.profile-background-box-2,.profile-background-box-3{position:absolute;inset:0;border-radius:8px;overflow:hidden;pointer-events:none}
.profile-background-effect-image{width:100%;height:100%;object-fit:cover}
.profile-info-wrapper-box{position:relative;width:100%}
.profile-info-stack,.profile-info-stack-inner{display:flex;flex-direction:column;gap:.5rem}
.profile-info-stack-inner{flex:1;min-width:0;overflow:hidden}
.profile-info-hstack{display:flex;align-items:center;gap:.5rem}
.profile-info-stack-inner-flex{display:flex;align-items:center;min-width:0;margin-right:3rem;overflow:hidden}
.pp-uc-avatar-container{position:relative}
.pp-uc-avatar{width:120px;height:120px;border-radius:4px;object-fit:cover;box-shadow:0 0 0 1px #0000001a,0 5px 10px #0003,0 15px 40px #0006}
span.pp-uc-avatar{display:inline-flex;align-items:center;justify-content:center;background:#a0aec0;font-size:1.6rem;font-weight:500;text-transform:uppercase}
.pp-uc-title{font-weight:700;font-size:1.5rem;line-height:1.33;color:var(--pp-text-color);white-space:nowrap;text-overflow:ellipsis;min-width:0;overflow:hidden}
.pp-uc-followers-count{font-family:Jura,sans-serif;font-weight:700;color:var(--pp-text-color)}
.pp-uc-member-since{font-family:Jura,sans-serif;font-weight:700;font-size:.875rem;color:var(--pp-text-color)}
.pp-uc-about-me{font-size:.875rem;overflow-wrap:anywhere}.pp-uc-about-me:not(:empty){margin-top:1rem}
.pp-uc-about-me p:not(:last-of-type){margin-bottom:.5rem;line-height:150%}.pp-uc-about-me a{color:var(--chakra-colors-main);text-decoration:underline}.pp-uc-about-me ul,.pp-uc-about-me ol{padding-left:1.5rem}
:where(.pp-uc-about-me :is(p,h1,h2,h3,h4,h5,h6)[style*="center"])>img{margin-inline:auto}:where(.pp-uc-about-me :is(p,h1,h2,h3,h4,h5,h6)[style*="right"])>img{margin-left:auto}
h1,h2,h3,h4,h5,h6{font-weight:700;line-height:1.2}h1{font-size:2.25rem}h2{font-size:1.875rem}h3{font-size:1.25rem}h4{font-size:1rem}h5,h6{font-size:.875rem}
.profile-uc-actions{display:flex;flex-wrap:wrap;gap:1rem;margin-top:1.25rem}
.pp-uc-follow-flex{display:flex;gap:.5rem}
.pp-uc-follow-button{display:inline-flex;align-items:center;justify-content:center;min-width:120px;height:40px;padding:0 1rem;border-radius:6px;background:#7c3aed;color:#fff;font-family:Jura,sans-serif;font-weight:700}
.pp-uc-follow-button[data-following=true]{background:#ffffff29}
.profile-page-container-flex-box{position:relative;flex-grow:1;width:100%;min-width:0;text-align:left}
.pp-tabs-wrapper{position:relative;display:flex;width:max-content;max-width:100%;border-bottom:1px solid var(--colour-cyan-400);background:#0000}
.pp-tabs-button{display:flex;align-items:center;justify-content:center;width:140px;height:32px;padding:.5rem 1rem;font-family:Jura,sans-serif;font-size:14px;font-weight:500;letter-spacing:1px;text-transform:uppercase;color:var(--colour-cyan-400)}
.pp-tabs-indicator{position:absolute;left:0;bottom:-1px;width:140px;height:2px;background:var(--colour-cyan-400);box-shadow:0 0 8px var(--colour-cyan-400)}
.pp-tabs-panels{width:100%;margin-top:1rem}
.pp-cc-list-container{display:grid;grid-template-columns:1fr 1fr;gap:.75rem;align-items:stretch}
.pp-cc-wrapper{position:relative;display:flex;flex-direction:column;gap:.5rem;min-width:160px;border-radius:8px;background:#0c0b0bd6}
.pp-cc-gradient-1{position:absolute;inset:-1px;border-radius:8px;pointer-events:none;background:linear-gradient(140deg,#F786F4 0%,rgb(29,12,49) 40%,rgb(96,83,143) 90%,rgb(168,151,244) 100%)}
.pp-cc-gradient-2,.pp-cc-gradient-3{position:absolute;width:100%;height:100%;border-radius:8px;overflow:hidden;pointer-events:none;background:#0c0b0bd6}
.pp-cc-gradient-3{background:linear-gradient(141deg,#ff59d31f 12%,#4400ff38 37%,#250d5075 80%,#8f5bb538 100%)}
.profile-character-card-stack{position:relative;display:flex;flex-direction:column;gap:.5rem;width:100%;height:100%;border-radius:8px}
.profile-character-card-stack-link-component-box{padding:.5rem}
.pp-cc-name{font-size:13px;font-weight:700;color:#f786f4;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.profile-character-card-stats-box{position:absolute;top:2.5rem;right:0;z-index:1;padding:2px 6px;border-radius:4px 0 0 4px;background:#000000a6}
.pp-cc-chats{display:flex;align-items:center;gap:.25rem;font-family:Jura,sans-serif;font-size:13px;font-weight:700;white-space:nowrap}
.profile-character-card-avatar-aspect-ratio{position:relative;overflow:hidden}.profile-character-card-avatar-aspect-ratio::before{content:"";display:block;padding-bottom:100%}
.pp-cc-avatar{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top;border-radius:5px}
.profile-character-card-creator-name-link{display:inline-flex;padding:0 .5rem;font-size:.75rem;font-weight:700;color:var(--chakra-colors-main);overflow:hidden}
.pp-cc-creator-name{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.profile-character-card-description-box{padding:0 .5rem}
.pp-cc-description{margin-top:-.25rem;font-size:.7rem;color:#d7cfef;overflow-wrap:anywhere}
.pp-cc-star-line{position:relative;width:80%;margin:.75rem 0;border-top:1px solid #af95e6}
.pp-cc-star{position:absolute;top:-38px;right:-45px;max-width:none;pointer-events:none}
.pp-cc-tags{margin-bottom:1rem;padding:0 .5rem}.pp-cc-tags ul{display:flex;flex-wrap:wrap;gap:.25rem;list-style:none}
.pp-cc-tags-item{display:inline-flex;align-items:center;min-height:1.25rem;padding:0 .5rem;border-radius:10px;border:1px solid #8b45ff4d;background:#8b45ff26;color:#e6d7ff;font-size:.75rem;line-height:1.2}
.profile-character-card-box{position:absolute;bottom:0;left:0;right:0;display:flex;justify-content:center;padding-bottom:.125rem}
.pp-cc-tokens-count{font-family:"Share Tech Mono",monospace;font-size:.6rem;line-height:1;letter-spacing:.5px;color:#fff9;opacity:.8}
.pp-pg-container{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.5rem;margin-top:1.5rem}
.pp-pg-page-button,.pp-pg-page-button-active,.pp-pg-prev-button,.pp-pg-next-button{display:inline-flex;align-items:center;justify-content:center;min-width:40px;height:40px;padding:0 .75rem;border-radius:6px;background:#ffffff14}
.pp-pg-page-button-active{background:#ffffff3d;font-weight:700}
@media(min-width:48em){.pp-uc-background{min-width:36rem;max-width:40rem}.pp-uc-avatar{width:150px;height:150px}}
@media(min-width:30em){.pp-uc-about-me{font-size:1rem}.pp-cc-tokens-count{font-size:.7rem}}
@media(min-width:42rem){.pp-uc-title{font-size:1.875rem;line-height:1.2}.pp-cc-list-container{grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))}}
@media(min-width:62em){.profile-page-flex{flex-direction:row}}`

export interface CreatorPageInput {
  id: string
  name: string
  avatarUrl: string | null
  followers: number | null
  following: boolean
  custom: CreatorCustom
  /** « À propos » déjà lu comme du Markdown et nettoyé de tout script. */
  about: string
  bots: BrowseBot[]
  page: number
  pages: number
  /** Adresse des actions de l'app, imprévisible : une page ne peut pas en fabriquer une. */
  action: string
}

/** Un lien suivi dans la page revient à l'app sous cette adresse interne : la page, elle, ne va nulle part. */
const LINK = 'jcs://link/'
export const pageLink = (url: string): string => LINK + encodeURIComponent(url)
const site = (path: string, id: string): string => pageLink(`https://janitorai.com/${path}/${encodeURIComponent(id)}`)
function card(bot: BrowseBot, author: string, authorId: string): string {
  const link = site('characters', bot.id)
  const image = bot.avatarUrl ? `<img class="pp-cc-avatar profile-character-card-avatar-image" alt="" loading="lazy" src="${escape(bot.avatarUrl)}">` : ''
  return `<div role="group" class="pp-cc-wrapper profile-character-card-wrapper"><div class="pp-cc-gradient-1"></div><div class="pp-cc-gradient-2"></div><div class="pp-cc-gradient-3"></div>
<div class="chakra-stack profile-character-card-stack"><a class="profile-character-card-stack-link-component" href="${link}"><div class="profile-character-card-stack-link-component-box"><div class="pp-cc-name profile-character-card-name-box">${escape(bot.title)}</div></div>
${bot.messageCount == null ? '' : `<div class="profile-character-card-stats-box"><div class="chakra-stack pp-cc-chats profile-character-card-chats-hstack"><span class="pp-cc-chats-count profile-character-card-chats-count">${siteCount(bot.messageCount)}</span></div></div>`}
<div class="chakra-aspect-ratio profile-character-card-avatar-aspect-ratio">${image}</div></a>
<a class="chakra-link profile-character-card-creator-name-link" href="${site('profiles', authorId)}"><span class="pp-cc-creator-name profile-character-card-creator-name-box">@${escape(author)}</span></a>
${bot.description ? `<div class="profile-character-card-description-box"><div class="pp-cc-description profile-character-card-description-markdown-container"><p>${escape(bot.description.slice(0, 225))}</p></div></div>` : ''}
<div class="pp-cc-star-line profile-character-card-star-line"><img class="pp-cc-star profile-character-card-star" alt="" src="${ASSETS}/hotlink-ok/star-card.svg"></div>
<div class="chakra-wrap pp-cc-tags profile-character-card-tags"><ul class="chakra-wrap__list">${bot.tags.map((t) => `<li class="chakra-wrap__listitem pp-cc-tags-wrap profile-character-card-tags-wrap"><span class="pp-cc-tags-item profile-character-card-tags-item">${escape(t)}</span></li>`).join('')}</ul></div>
${bot.tokens === null ? '' : `<div class="profile-character-card-box"><p class="chakra-text pp-cc-tokens-count profile-character-card-tokens-count">${compact(bot.tokens)} tokens</p></div>`}</div></div>`
}

/** Le document complet. Il ne contient aucun script et sa politique de sécurité les interdit. */
export function creatorDocument(p: CreatorPageInput): string {
  const { custom } = p
  const [edge, tint, sheen] = layers(custom.color)
  const named = `${custom.css}${custom.about}`
  const fonts = FONTS.filter((f) => new RegExp(`font[^;{}]*${f}\\b`, 'i').test(named))
  const image = custom.image.includes('(') ? custom.image : `url('${custom.image.replace(/['\\\n]/g, encodeURIComponent)}')`
  const effect = EFFECTS[custom.effect]
  const near = [...new Set([1, p.page - 1, p.page, p.page + 1, p.pages])].filter((n) => n >= 1 && n <= p.pages).sort((a, b) => a - b)
  const goTo = (n: number, label: string, name: string): string => `<a class="${name}" href="${pageLink(`${p.action}/page/${n}`)}">${label}</a>`
  const pager = p.pages < 2 ? '' : `<div class="pp-pg-container">${p.page > 1 ? goTo(p.page - 1, '‹', 'pp-pg-prev-button profile-pagination-prev-button') : ''}${near.map((n, i) =>
    `${i > 0 && n - near[i - 1]! > 1 ? '<span class="pp-pg-dots">…</span>' : ''}${goTo(n, String(n), n === p.page ? 'pp-pg-page-button-active profile-pagination-page-button-active' : 'pp-pg-page-button profile-pagination-page-button')}`).join('')}${p.page < p.pages ? goTo(p.page + 1, '›', 'pp-pg-next-button profile-pagination-next-button') : ''}</div>`
  const since = Date.parse(custom.since)
  return `<!doctype html><html lang="en" class="dark" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>@${escape(p.name)}</title>
${fonts.length ? `<style>@import url("https://fonts.googleapis.com/css2?${fonts.map((f) => `family=${f.replaceAll(' ', '+')}`).join('&')}&display=swap");</style>` : ''}<style>${BASE}</style>${custom.css ? `<style id="custom-css">${inStyle(custom.css)}</style>` : ''}</head>
<body class="chakra-ui-dark"><div id="root"><div class="profile-page-container">
<div class="pp-page-background profile-page-background"${custom.image ? ` style="${escape(`background-image:${image};opacity:${custom.opacity / 100};filter:blur(${custom.blur}px)`)}"` : ''}></div>
<div class="profile-page-flex"><div class="pp-uc-background profile-uc-background profile-uc-background-flex" style="${escape(`--pp-card-bg:${color(custom.color) || 'var(--colour-grey-900)'};--pp-text-color:${color(custom.text) || '#fff'}`)}">
<div class="profile-background-box-1" style="background:${edge}"></div><div class="profile-background-box-2" style="background:${tint}">${effect ? `<img class="profile-background-effect-image" alt="" src="${ASSETS}/anouncements/${effect[0]}.webp" style="mix-blend-mode:${effect[1]}">` : ''}</div><div class="profile-background-box-3" style="background:${sheen}"></div>
<div class="profile-info-wrapper-box"><div class="chakra-stack profile-info-stack"><div class="chakra-stack profile-info-hstack">
<div class="pp-uc-avatar-container profile-avatar-container">${p.avatarUrl ? `<img class="pp-uc-avatar profile-avatar" alt="" src="${escape(p.avatarUrl)}">` : `<span class="pp-uc-avatar profile-avatar">${escape(p.name.slice(0, 1))}</span>`}</div>
<div class="chakra-stack profile-info-stack-inner"><div class="profile-info-stack-inner-flex"><h2 class="chakra-heading pp-uc-title profile-title-heading">@${escape(p.name)}</h2></div>
<div class="pp-uc-followers-count profile-followers-count"><span>${compact(p.followers ?? 0)} </span><span>followers</span></div>
${Number.isNaN(since) ? '' : `<div class="pp-uc-member-since profile-member-since-box">Member since ${new Date(since).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })}</div>`}</div></div>
<div class="pp-uc-about-me profile-about-me">${p.about}</div>
<div class="profile-uc-actions"><div class="pp-uc-follow-flex profile-uc-follow-flex"><a class="Btn pp-uc-follow-button profile-uc-follow-button" data-following="${p.following}" href="${pageLink(`${p.action}/follow`)}"><span class="chakra-text pp-uc-follow-text profile-uc-follow-text">${p.following ? 'FOLLOWING' : 'FOLLOW'}</span></a></div></div>
</div></div></div>
<div class="profile-page-container-flex-box" id="bots"><div class="profile-tabs-chakra-tabs"><div class="pp-tabs-wrapper profile-tabs-wrapper"><div class="pp-tabs-button profile-tabs-button" aria-selected="true" data-tab="characters">Characters</div><div class="pp-tabs-indicator profile-tabs-indicator"></div></div>
<div class="pp-tabs-panels profile-tabs-panels"><div class="profile-tab-panel" data-tab="characters"><div class="characters-list-container-flex">
${p.bots.length ? `<div class="pp-cc-list-container">${p.bots.map((b) => card(b, p.name, p.id)).join('\n')}</div>` : '<p class="chakra-text pp-cc-list-empty">No public bot.</p>'}${pager}
</div></div></div></div></div></div></div></div></body></html>`
}
