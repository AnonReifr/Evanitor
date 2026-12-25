export const formatDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '–'
export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** Date courte : « now », « 5m », « 3h », « 2d », puis « Dec 23 », avec l'année si ce n'est pas celle-ci. */
export const shortDate = (iso: string | null, now = Date.now()): string => {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const minutes = Math.floor((now - at.getTime()) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`
  if (minutes < 7 * 1440) return `${Math.floor(minutes / 1440)}d`
  return dayOf(iso!, now)
}
/** « Dec 23 », avec l'année si ce n'est pas celle-ci. */
export const dayOf = (iso: string, now = Date.now()): string => {
  const at = new Date(iso)
  return at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}
export const formatTime = (at: number): string => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const formatNumber = (value: number | null | undefined): string => (value === null || value === undefined ? '–' : value.toLocaleString('en-US'))
/** ![texte](adresse), avec les variantes qu'on croise : espaces, <adresse>, titre, taille, parenthèses dans l'adresse. */
export const MARKDOWN_IMAGE = String.raw`!\[[^\]\n]*\]\(\s*<?https?:\/\/(?:\([^\s()]*\)|[^\s()<>])+>?(?:[ \t]+[^()\n]*)?\s*\)`
/** Découpe un texte : une part sur deux est une image. */
export const IMAGES = new RegExp(`(${MARKDOWN_IMAGE})`, 'g')
const ONE_IMAGE = /^!\[([^\]\n]*)\]\(\s*<?(https?:\/\/(?:\([^\s()]*\)|[^\s()<>])+)/
export interface TextPicture { src: string; alt: string }
/** L'app n'ouvre que des adresses sûres : http devient https. */
export const pictureOf = (part: string): TextPicture | null => {
  const found = ONE_IMAGE.exec(part)
  return found && { src: found[2]!.replace(/^http:/, 'https:'), alt: found[1]! }
}
/** Les images d'un texte, chacune une fois. */
export const picturesIn = (text: string): TextPicture[] =>
  [...new Map((text.match(new RegExp(MARKDOWN_IMAGE, 'g')) ?? []).flatMap((m) => { const p = pictureOf(m); return p ? [[p.src, p] as const] : [] })).values()]
/** Texte simple d'une bio : sans balises, images Markdown ni retours à la ligne. */
export const plainText = (html: string): string => {
  const text = html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  const decoded = text.includes('&') ? new DOMParser().parseFromString(text.replaceAll('<', '&lt;'), 'text/html').body.textContent : text
  return decoded.replace(/\s+/g, ' ').trim()
}

export interface ImageAnalysis {
  luminance: number
  dark: number
  saturation: number
}
/** Mesure locale d'une image jcs:// : luminance moyenne, part de pixels presque noirs, saturation. */
export async function analyseImage(src: string): Promise<ImageAnalysis> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = src
  await img.decode()
  const canvas = new OffscreenCanvas(64, 64)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, 64, 64)
  const { data } = ctx.getImageData(0, 0, 64, 64)
  let luminance = 0
  let dark = 0
  let saturation = 0
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255]
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const max = Math.max(r, g, b)
    luminance += lum
    if (lum < 0.06) dark++
    saturation += max === 0 ? 0 : (max - Math.min(r, g, b)) / max
  }
  const n = data.length / 4
  return { luminance: luminance / n, dark: dark / n, saturation: saturation / n }
}
/** Un nombre tapé : « 0,7 » vaut 0.7. null si ce n'en est pas un. */
export function readNumber(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() && Number.isFinite(n) ? n : null
}
