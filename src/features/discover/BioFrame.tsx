import { useEffect, useRef, useState, type ReactNode } from 'react'
import { openLink } from '@/lib/browse'
import { IMAGES, pictureOf } from '@/lib/format'
import { useTheme } from '@/lib/theme'

/** Du HTML inconnu, sans script ni formulaire. instead : ce qui prend la place de ce qui est retiré. */
export function safeBody(html: string, instead: (el: Element) => Node[] = () => []): HTMLElement {
  const doc = new DOMParser().parseFromString(`<body>${html}`, 'text/html')
  doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form, input, button, textarea, select').forEach((el) => el.replaceWith(...instead(el)))
  for (const el of doc.body.querySelectorAll('*')) for (const { name } of [...el.attributes]) if (/^on|^srcdoc$|^srcset$/i.test(name)) el.removeAttribute(name)
  return doc.body
}
/** Bio d'un autre créateur, pour un cadre isolé. */
export function cleanHtml(html: string): DocumentFragment {
  const body = safeBody(html), doc = body.ownerDocument
  // Un ![](adresse) laissé dans le texte est une image, comme sur Janitor.
  const texts = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT), found: Text[] = []
  while (texts.nextNode()) { const node = texts.currentNode as Text; if (node.data.includes('![') && !node.parentElement?.closest('style, pre, code')) found.push(node) }
  for (const node of found) node.replaceWith(...node.data.split(IMAGES).map((part, i) => {
    const image = i % 2 ? pictureOf(part) : null
    return image ? Object.assign(doc.createElement('img'), image) : part
  }))
  const out = document.createDocumentFragment()
  out.append(...body.childNodes)
  return out
}
/** Une bio posée sur son propre fond : sa couleur, « transparent » si c'est une image, null si elle n'en a pas. */
function ownFill(root: HTMLElement): string | null {
  const tall = root.offsetHeight
  let box: HTMLElement | undefined = root
  for (let depth = 0; box && depth < 4; depth++) {
    box = ([...box.children] as HTMLElement[]).find((el) => el.offsetHeight > tall * 0.8 && el.offsetWidth > root.offsetWidth * 0.5)
    const css = box && root.ownerDocument.defaultView?.getComputedStyle(box)
    if (!css) return null
    if (css.backgroundImage !== 'none') return 'transparent'
    if (css.backgroundColor !== 'transparent' && !/, 0\)$/.test(css.backgroundColor)) return css.backgroundColor
  }
  return null
}
/** onFill : le fond de la bio, pour qu'elle remplisse son bloc au lieu d'y poser un rectangle. */
export function BioFrame({ html, onFill }: { html: string; onFill?(fill: string | null): void }): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [height, setHeight] = useState(200)
  const theme = useTheme((t) => t.id)
  useEffect(() => {
    const own = ready ? frame.current?.contentDocument?.documentElement.style : undefined, tones = getComputedStyle(document.documentElement)
    for (const name of ['--bio-text', '--accent-text']) own?.setProperty(name, tones.getPropertyValue(name))
  }, [ready, theme])
  useEffect(() => {
    const doc = ready ? frame.current?.contentDocument : null
    const root = doc?.getElementById('bio')
    if (!doc || !root) return
    root.replaceChildren(doc.importNode(cleanHtml(html), true))
    const open = (e: MouseEvent): void => {
      const link = (e.target as Element).closest('a')
      if (!link) return
      e.preventDefault()
      openLink(link.href)
    }
    doc.addEventListener('click', open)
    // Observé depuis ce côté : le cadre lui-même n'exécute rien.
    const size = new ResizeObserver(() => { setHeight(Math.min(root.scrollHeight + 4, 60_000)); onFill?.(ownFill(root)) })
    size.observe(root)
    return () => {
      doc.removeEventListener('click', open)
      size.disconnect()
    }
  }, [ready, html, onFill])
  return (
    <iframe ref={frame} title="Character bio" sandbox="allow-same-origin" onLoad={() => setReady(true)} style={{ height }} className="w-full border-0"
      srcDoc={`<!doctype html><meta charset="utf-8"><style>:root{color-scheme:dark}html{background:transparent;overflow:hidden}body{margin:0;color:var(--bio-text);font:16px/1.65 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
        #bio{display:flow-root;overflow-x:auto}#bio *{box-sizing:border-box}#bio :is(div,p,section,center,table,figure,details){max-width:100%}#bio img{max-width:100%;height:auto;object-fit:contain}#bio a{color:var(--accent-text)}#bio>:first-child{margin-top:0}</style><div id="bio"></div>`} />
  )
}
