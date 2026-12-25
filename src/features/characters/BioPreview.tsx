import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBot, useBots } from '@/lib/state'

/** Aperçu dans une iframe sans script. Le contenu est remplacé sur place pour garder le défilement. */
export function BioPreview({ html }: { html: string }): ReactNode {
  const bot = useBot()
  const avatar = useBots().data?.find((b) => b.id === bot.id)?.avatarImage ?? ''
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const doc = ready ? frame.current?.contentDocument : null
    if (!doc) return
    doc.getElementById('bio')!.innerHTML = html
    doc.getElementById('name')!.textContent = bot.title
    doc.getElementById('tags')!.replaceChildren(...[...bot.tags, ...bot.customTags].map((t) => Object.assign(doc.createElement('span'), { textContent: t })))
    const img = doc.getElementById('avatar') as HTMLImageElement
    img.hidden = !avatar
    if (avatar && img.src !== avatar) img.src = avatar
  }, [ready, html, bot.title, bot.tags, bot.customTags, avatar])
  return (
    <iframe ref={frame} title="Bot page preview" sandbox="allow-same-origin" className="h-full w-full border-0 bg-[#1a1a1d]" onLoad={() => setReady(true)}
      srcDoc={`<!doctype html><meta charset="utf-8"><style>
        body{margin:0;background:#1a1a1d;color:#ddd;font:16px/1.6 system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:18px}
        header{display:flex;gap:16px;margin-bottom:18px}#avatar{width:130px;height:180px;object-fit:cover;border-radius:8px}h1{font-size:21px;margin:0 0 10px;line-height:1.3}
        #tags{display:flex;flex-wrap:wrap;gap:6px}#tags span{background:#333338;border-radius:5px;padding:1px 8px;font-size:13px}#bio img{max-width:100%;height:auto}#bio a{color:#9db7ff}
      </style><main><header><img id="avatar" alt=""><div><h1 id="name"></h1><div id="tags"></div></div></header><div id="bio"></div></main>`} />
  )
}
