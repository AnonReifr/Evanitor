import { moveCaret } from '@rules/merge'
import { safeBody } from '@/features/discover/BioFrame'

/** Ce que porte le texte où se trouve le curseur. */
export interface Marks { block: 'p' | 'h1' | 'h2' | 'h3'; bold: boolean; italic: boolean; underline: boolean; align: 'left' | 'center' | 'right' | 'justify'; link: string }
export const NO_MARKS: Marks = { block: 'p', bold: false, italic: false, underline: false, align: 'left', link: '' }
export interface Canvas {
  /** Montre ce HTML ; le curseur reste sur le mot où il était. */
  show(html: string): void
  run(command: string, value?: string): void
  /** Couleur du texte ou du surligneur ; null la retire. */
  colour(kind: 'foreColor' | 'hiliteColor', value: string | null): void
  /** Lien sur la sélection ; null le retire. */
  link(url: string | null): void
  insert(html: string): void
  focus(): void
  close(): void
}

/** Le fond et les tailles de la page d'un bot sur Janitor. */
export const CANVAS_PAGE = `<!doctype html><meta charset="utf-8"><style>:root{color-scheme:dark}html{background:transparent}body{margin:0;color:#e9e6ee;font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
  #bio{display:flow-root;box-sizing:border-box;min-height:240px;padding:16px 18px;outline:none;caret-color:#fff}#bio>:first-child{margin-top:0}#bio img{max-width:100%;height:auto}#bio a{color:#9db7ff}
  #bio img[src^="jcs:"]:not([src^="jcs://"]){width:96px;height:96px;background:#333338;border-radius:8px}
  [data-kept]{padding:1px 8px;border-radius:6px;background:#333338;color:#b9b5c4;font:13px ui-monospace,monospace}
  #bio[data-empty]::before{content:attr(data-empty);position:absolute;color:#8d8a9c;pointer-events:none}</style><div id="bio"></div>`

const MARK = { foreColor: '#010203', hiliteColor: '#010204' }
const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Un script ou un cadre d'un autre site ne s'exécute pas ici : une étiquette garde son code, qui revient tel quel dans la bio. */
const guarded = (html: string): HTMLElement => safeBody(html, (el) => {
  const tag = document.createElement('span')
  tag.contentEditable = 'false'
  tag.dataset.kept = encodeURIComponent(el.outerHTML)
  tag.textContent = `<${el.tagName.toLowerCase()}>`
  return [tag]
})
const released = (html: string): string => html.replace(/<span\b[^>]*\bdata-kept="([^"]*)"[^>]*>[^<]*<\/span>/g, (_, code: string) => decodeURIComponent(code))
/** Texte collé : du code HTML entre tel quel, le reste en paragraphes. */
const pasted = (text: string): string => (/<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/i.test(text) ? text
  : text.replace(/\r/g, '').split(/\n\s*\n/).map((p) => escape(p).replace(/\n/g, '<br>')).map((p, _, all) => (all.length > 1 ? `<p>${p}</p>` : p)).join(''))

/**
 * Rend un cadre modifiable. Tout s'écoute depuis ce côté : le cadre n'exécute rien de ce que contient la bio.
 * onInput ne part que sur un vrai changement, jamais à l'affichage.
 */
export function openCanvas(frame: HTMLIFrameElement, on: { input(html: string): void; marks(marks: Marks): void; height(px: number): void }, placeholder: string): Canvas {
  const doc = frame.contentDocument!, win = frame.contentWindow!
  const root = doc.getElementById('bio')!
  root.contentEditable = 'true'
  root.setAttribute('role', 'textbox')
  root.setAttribute('aria-multiline', 'true')
  root.setAttribute('aria-label', 'Bio')
  let told = '', copied = '', range: Range | null = null

  const blank = (): boolean => !root.textContent!.trim() && !root.querySelector('img, hr, svg, video, details, [data-kept], [style*="background"]')
  const read = (): string => (blank() ? '' : released(root.innerHTML))
  const place = (node: Node, at?: number): void => {
    const next = doc.createRange()
    next.selectNodeContents(node)
    if (at === undefined) next.collapse(false)
    else { next.setStart(node, at); next.collapse(true) }
    const selection = doc.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(next)
  }
  const tidy = (): void => {
    if (/^(<br>)?$/.test(root.innerHTML)) {
      const writing = doc.activeElement === root
      root.innerHTML = '<p><br></p>'
      if (writing) place(root.firstChild!, 0)
    }
    if (blank() && root.textContent === '' && root.childElementCount === 1) root.dataset.empty = placeholder
    else delete root.dataset.empty
  }
  const changed = (): void => {
    tidy()
    const html = read()
    if (html === told) return
    told = html
    on.input(html)
  }

  const here = (): Element | null => { const at = doc.getSelection()?.anchorNode; return at && root.contains(at) ? (at.nodeType === 1 ? at as Element : at.parentElement) : null }
  const look = (): void => {
    const at = here()
    if (!at) return
    range = doc.getSelection()!.getRangeAt(0).cloneRange()
    const block = at.closest('h1, h2, h3'), align = win.getComputedStyle(at).textAlign.replace(/^-webkit-/, '')
    on.marks({
      block: block && root.contains(block) ? block.tagName.toLowerCase() as Marks['block'] : 'p', bold: doc.queryCommandState('bold'), italic: doc.queryCommandState('italic'), underline: doc.queryCommandState('underline'),
      align: align === 'center' || align === 'right' || align === 'justify' ? align : 'left', link: at.closest('a')?.getAttribute('href') ?? ''
    })
  }
  /** Un menu a pu prendre la main : la sélection revient avant la commande, au bout du texte s'il n'y en a jamais eu. */
  const ready = (): void => {
    if (here()) return
    if (range && root.contains(range.startContainer)) {
      doc.getSelection()?.removeAllRanges()
      doc.getSelection()?.addRange(range)
    } else place(root.lastElementChild ?? root)
  }
  const exec = (command: string, value = '', css = false): void => {
    doc.execCommand('styleWithCSS', false, String(css))
    doc.execCommand(command, false, value)
  }
  const act = (work: () => void): void => {
    ready()
    work()
    changed()
    look()
  }

  /** Place du curseur, en lettres depuis le début. */
  const caret = (): number | null => {
    const at = doc.getSelection()
    if (doc.activeElement !== root || !here()) return null
    const before = doc.createRange()
    before.setStart(root, 0)
    before.setEnd(at!.anchorNode!, at!.anchorOffset)
    return before.toString().length
  }
  const goTo = (letters: number): void => {
    const texts = doc.createTreeWalker(root, 4)
    let left = letters, last: Text | null = null
    while (texts.nextNode()) {
      last = texts.currentNode as Text
      if (left <= last.length) return place(last, left)
      left -= last.length
    }
    if (last) place(last, last.length)
  }

  const say = (name: string): void => { frame.dispatchEvent(new Event(name, { bubbles: true })) }
  const listeners: Partial<{ [K in keyof DocumentEventMap]: (e: DocumentEventMap[K]) => void }> = {
    input: changed,
    selectionchange: look,
    // Ce que le reste de l'app écoute s'arrête au bord du cadre : c'est redit de l'autre côté.
    focusin: () => say('focusin'),
    focusout: () => say('focusout'),
    compositionstart: () => say('compositionstart'),
    compositionend: () => say('compositionend'),
    pointerdown: (e) => { frame.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: e.pointerType })) },
    keydown: (e) => {
      if (!(e.ctrlKey || e.metaKey) || !/^[kns]$/i.test(e.key)) return
      e.preventDefault()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }))
    },
    click: (e) => {
      const at = e.target as Element
      if (at.closest('a, summary')) e.preventDefault()
      // Une image touchée est choisie : elle s'aligne, se remplace ou s'efface.
      if (at.tagName === 'IMG') {
        const all = doc.createRange()
        all.selectNode(at)
        doc.getSelection()?.removeAllRanges()
        doc.getSelection()?.addRange(all)
      }
    },
    copy: () => { copied = doc.getSelection()?.toString() ?? '' },
    cut: () => { copied = doc.getSelection()?.toString() ?? '' },
    paste: (e) => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      // Mon propre texte garde sa mise en forme ; celle d'un autre site ne suit pas.
      if (text && copied && text.trim() === copied.trim()) return
      e.preventDefault()
      if (text) act(() => exec('insertHTML', guarded(pasted(text)).innerHTML))
    },
    // Un fichier lâché ici remplacerait la page du cadre.
    dragover: (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() },
    drop: (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
  }
  for (const [name, run] of Object.entries(listeners)) doc.addEventListener(name, run as EventListener)
  doc.execCommand('defaultParagraphSeparator', false, 'p')
  const size = new ResizeObserver(() => on.height(root.offsetHeight))
  size.observe(root)
  // Le clavier du téléphone rétrécit la page : la ligne où j'écris reste au-dessus.
  let tall = window.innerHeight
  const follow = (): void => {
    const shorter = window.innerHeight < tall
    tall = window.innerHeight
    if (shorter && document.activeElement === frame) requestAnimationFrame(() => here()?.scrollIntoView({ block: 'center' }))
  }
  window.addEventListener('resize', follow)

  return {
    show: (html) => {
      if (html === told && root.childNodes.length > 0) return
      const at = caret(), before = root.textContent!
      root.replaceChildren(...guarded(html).childNodes)
      range = null
      tidy()
      told = read()
      if (at !== null) goTo(moveCaret(before, root.textContent!, at))
    },
    run: (command, value) => act(() => exec(command, value, command.startsWith('justify'))),
    colour: (kind, value) => act(() => {
      exec(kind, value ?? MARK[kind], true)
      if (value) return
      // Retirer une couleur : la sélection en prend une à part, puis la perd et retrouve celle du texte autour.
      const key = kind === 'foreColor' ? 'color' : 'backgroundColor', mark = kind === 'foreColor' ? 'rgb(1, 2, 3)' : 'rgb(1, 2, 4)'
      for (const el of root.querySelectorAll<HTMLElement>('[style]')) {
        if (el.style[key] !== mark) continue
        el.style[key] = ''
        if (!el.getAttribute('style')) el.removeAttribute('style')
        if (el.tagName === 'SPAN' && el.attributes.length === 0) el.replaceWith(...el.childNodes)
      }
    }),
    link: (url) => act(() => {
      const link = here()?.closest('a')
      if (link && url) link.setAttribute('href', url)
      else if (link) link.replaceWith(...link.childNodes)
      else if (url && doc.getSelection()!.isCollapsed) exec('insertHTML', `<a href="${escape(url)}">${escape(url)}</a>`)
      else if (url) exec('createLink', url)
    }),
    insert: (html) => act(() => exec('insertHTML', html)),
    focus: () => { win.focus(); root.focus({ preventScroll: true }) },
    close: () => {
      for (const [name, run] of Object.entries(listeners)) doc.removeEventListener(name, run as EventListener)
      size.disconnect()
      window.removeEventListener('resize', follow)
    }
  }
}
